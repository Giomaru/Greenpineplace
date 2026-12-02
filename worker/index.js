// Greenpine Place en Cloudflare Workers.
//
// Los archivos de dist/ los sirve Cloudflare como estáticos. Todo lo que tiene
// estado (API, sesiones y panel de administración) pasa a un Durable Object:
// una sola instancia con su propio almacenamiento, que cumple el papel del
// servidor Node (server.cjs) con la misma lógica y las mismas reglas.
import { DurableObject } from 'cloudflare:workers';
import crypto from 'node:crypto';
import venues from '../venues.json';
import adminHtml from '../private/admin.html';
import loginHtml from '../private/login.html';

const DEMO_USER = 'demo';
const DEMO_PASSWORD = 'Greenpine-Demo-2026!';
const SESSION_MS = 8 * 3600 * 1000;
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function json(status, data, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}
function html(text) {
  return new Response(text, { headers: { ...SECURITY, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function redirect(location) {
  return new Response(null, { status: 302, headers: { ...SECURITY, Location: location, 'Cache-Control': 'no-store' } });
}

async function body(request) {
  const text = await request.text();
  if (text.length > 12000) fail(413, 'El formulario es demasiado grande.');
  try {
    return JSON.parse(text || '{}');
  } catch {
    fail(400, 'Datos inválidos.');
  }
}

function clean(value, max, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, 'Revisa los campos del formulario.');
  return value.trim();
}

function validateRequest(data) {
  const capacity = Object.fromEntries(venues.map((v) => [v.id, v.capacity]));
  const venue = clean(data.venue, 20), kind = clean(data.kind, 10);
  if (!capacity[venue] || !['Visita', 'Evento'].includes(kind)) fail(400, 'Selecciona un espacio y un tipo de solicitud válidos.');
  const name = clean(data.name, 80), email = clean(data.email, 120), notes = clean(data.notes ?? '', 600, false), event = clean(data.event, 40);
  if (!['Boda', 'Celebración social', 'Evento corporativo'].includes(event) || !/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Revisa el tipo de evento y el correo.');
  const guests = Number(data.guests);
  if (!Number.isInteger(guests) || guests < 10 || guests > capacity[venue]) fail(400, `El aforo de este espacio es de 10 a ${capacity[venue]} personas.`);
  const date = clean(data.date, 10), time = clean(data.time, 5);
  const instant = new Date(`${date}T${time}:00-05:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['10:00', '12:00', '15:00', '17:00'].includes(time) || !Number.isFinite(+instant) || instant.toISOString().slice(0, 10) !== date || instant <= new Date())
    fail(400, 'Elige una fecha y horario futuros válidos (hora de Lima).');
  if (data.consent !== 'on') fail(400, 'Acepta el tratamiento de los datos de prueba.');
  return { venue, kind, name, email, notes, event, guests, date, time };
}

const conflicts = (a, b) => a.id !== b.id && a.venue === b.venue && a.date === b.date && (a.kind === 'Evento' || b.kind === 'Evento' || a.time === b.time);
const hash = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');

export class Greenpine extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sessions = new Map();
    this.limits = new Map();
    this.state = ctx.storage.kv.get('state') ?? { admin: null, requests: [] };
    // Demo pública: la cuenta compartida "demo" existe desde el arranque, así
    // nadie puede tomar la administración en el primer acceso.
    if (!this.state.admin) {
      const salt = crypto.randomBytes(16).toString('hex');
      this.state.admin = { username: DEMO_USER, salt, demo: true, hash: hash(DEMO_PASSWORD, salt) };
      this.persist();
    }
  }

  persist() {
    this.ctx.storage.kv.put('state', this.state);
  }

  limited(ip, name, max) {
    const key = name + ip;
    let l = this.limits.get(key);
    if (!l || l.until < Date.now()) {
      l = { count: 0, until: Date.now() + 15 * 60 * 1000 };
      this.limits.set(key, l);
    }
    if (++l.count > max) fail(429, 'Demasiados intentos. Inténtalo dentro de 15 minutos.');
  }

  session(request) {
    const token = (request.headers.get('Cookie') || '').split(';').map((x) => x.trim()).find((x) => x.startsWith('gp_session='))?.slice(11);
    if (!token) return null;
    const id = crypto.createHash('sha256').update(token).digest('hex');
    const entry = this.sessions.get(id);
    if (!entry || entry.expires < Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    return { id, ...entry };
  }

  startSession() {
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(crypto.createHash('sha256').update(token).digest('hex'), { expires: Date.now() + SESSION_MS });
    return { 'Set-Cookie': `gp_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800` };
  }

  requireAdmin(request) {
    if (!this.session(request)) fail(401, 'Inicia sesión para continuar.');
  }

  async fetch(request) {
    try {
      return await this.route(request);
    } catch (e) {
      return json(e.status || 500, { error: e.status ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.' });
    }
  }

  async route(request) {
    const url = new URL(request.url);
    const pathname = decodeURIComponent(url.pathname);
    const method = request.method;
    const ip = request.headers.get('CF-Connecting-IP') || 'local';

    if (pathname === '/catalog.js') {
      return new Response('window.GREENPINE_VENUES=' + JSON.stringify(venues) + ';', {
        headers: { ...SECURITY, 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (['/admin', '/admin/', '/admin.html'].includes(pathname)) return this.session(request) ? html(adminHtml) : redirect('/admin/login');
    if (pathname === '/admin/login') return this.session(request) ? redirect('/admin') : html(loginHtml);
    if (!pathname.startsWith('/api/')) fail(404, 'No encontrado.');

    // Las escrituras solo se aceptan desde la propia página.
    if (!['GET', 'HEAD'].includes(method) && request.headers.get('Origin') !== url.origin) fail(403, 'Origen no autorizado.');

    const { state } = this;
    if (pathname === '/api/setup-state' && method === 'GET') return json(200, { needsSetup: !state.admin, demoAvailable: state.admin?.demo === true });
    if (pathname === '/api/setup' && method === 'POST') fail(409, 'La administración ya está configurada.');
    if (pathname === '/api/login' && method === 'POST') {
      this.limited(ip, 'login', 8);
      const d = await body(request);
      if (typeof d.username !== 'string' || typeof d.password !== 'string' || d.password.length > 128) fail(401, 'Usuario o contraseña incorrectos.');
      const a = state.admin;
      const candidate = crypto.scryptSync(d.password, a.salt, 64);
      if (!crypto.timingSafeEqual(candidate, Buffer.from(a.hash, 'hex')) || d.username !== a.username) fail(401, 'Usuario o contraseña incorrectos.');
      return json(200, { ok: true }, this.startSession());
    }
    if (pathname === '/api/logout' && method === 'POST') {
      const s = this.session(request);
      if (s) this.sessions.delete(s.id);
      return json(200, { ok: true }, { 'Set-Cookie': 'gp_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });
    }
    if (pathname === '/api/session' && method === 'GET') {
      this.requireAdmin(request);
      return json(200, { username: state.admin.username });
    }
    if (pathname === '/api/requests' && method === 'POST') {
      this.limited(ip, 'booking', 40);
      const d = validateRequest(await body(request));
      if (state.requests.some((r) => r.status === 'Confirmada' && conflicts(r, d))) fail(409, 'Ese horario no está disponible. Elige otra fecha u hora.');
      const r = { ...d, id: crypto.randomUUID(), status: 'Pendiente', created: new Date().toISOString() };
      state.requests.push(r);
      this.persist();
      return json(201, { id: r.id, status: r.status });
    }
    if (pathname === '/api/requests' && method === 'GET') {
      this.requireAdmin(request);
      return json(200, { requests: state.requests });
    }
    const match = pathname.match(/^\/api\/requests\/([\w-]+)$/);
    if (match && ['PATCH', 'DELETE'].includes(method)) {
      this.requireAdmin(request);
      const i = state.requests.findIndex((r) => r.id === match[1]);
      if (i < 0) fail(404, 'Solicitud no encontrada.');
      if (method === 'DELETE') state.requests.splice(i, 1);
      else {
        const d = await body(request);
        if (!['Pendiente', 'Confirmada', 'Cancelada'].includes(d.status)) fail(400, 'Estado inválido.');
        const r = state.requests[i];
        if (d.status === 'Confirmada' && state.requests.some((other) => other.status === 'Confirmada' && conflicts(other, r)))
          fail(409, 'Ya hay una reserva confirmada que se cruza con este horario.');
        r.status = d.status;
      }
      this.persist();
      return json(200, { ok: true });
    }
    fail(404, 'No encontrado.');
  }
}

export default {
  // Solo llegan aquí las rutas de "run_worker_first" (wrangler.jsonc); el resto son archivos estáticos.
  fetch(request, env) {
    return env.GREENPINE.get(env.GREENPINE.idFromName('principal')).fetch(request);
  },
};
