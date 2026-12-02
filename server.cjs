const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, 'dist');
const venues = require('./venues.json');
const dataDir = path.resolve(process.env.GREENPINE_DATA_DIR || path.join(__dirname, '.local-data'));
const port = Number(process.env.PORT || 3000);
// En local escucha solo en este equipo; al publicarla se usa HOST=0.0.0.0.
const host = process.env.HOST || '127.0.0.1';
// Detrás de un proxy (Render, etc.) la IP real del visitante llega en X-Forwarded-For.
const trustProxy = process.env.TRUST_PROXY === '1';
function clientIp(req){return (trustProxy&&String(req.headers['x-forwarded-for']||'').split(',')[0].trim())||req.socket.remoteAddress;}
function allowedOrigin(req){return new Set([`http://localhost:${port}`,`http://127.0.0.1:${port}`,`http://${req.headers.host}`,`https://${req.headers.host}`]).has(req.headers.origin);}
fs.mkdirSync(dataDir, {recursive:true});
const statePath = path.join(dataDir, 'state.json');
let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath,'utf8')) : {admin:null,requests:[]};
// Demo pública: con DEMO_ADMIN=1 la cuenta compartida "demo" queda creada al arrancar,
// así nadie puede tomar la administración en el primer acceso.
if(process.env.DEMO_ADMIN==='1'&&!state.admin){const salt=crypto.randomBytes(16).toString('hex');state.admin={username:'demo',salt,demo:true,hash:crypto.scryptSync('Greenpine-Demo-2026!',salt,64).toString('hex')};}
const sessions = new Map(), limits = new Map();
function persist(){const temp=statePath+'.tmp';fs.writeFileSync(temp,JSON.stringify(state,null,2),{mode:0o600});fs.renameSync(temp,statePath);}
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function fail(status,message){throw Object.assign(new Error(message),{status});}
function body(req){return new Promise((resolve,reject)=>{let text='';req.on('data',chunk=>{text+=chunk;if(text.length>12000){reject(Object.assign(new Error('El formulario es demasiado grande.'),{status:413}));req.destroy();}});req.on('end',()=>{try{resolve(JSON.parse(text||'{}'));}catch{reject(Object.assign(new Error('Datos inválidos.'),{status:400}));}});req.on('error',reject);});}
function limited(req,name,max){const key=name+clientIp(req);let l=limits.get(key);if(!l||l.until<Date.now()){l={count:0,until:Date.now()+15*60*1000};limits.set(key,l);}if(++l.count>max)fail(429,'Demasiados intentos. Inténtalo dentro de 15 minutos.');}
function session(req){const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('gp_session='))?.slice(11);if(!token)return null;const id=crypto.createHash('sha256').update(token).digest('hex');const entry=sessions.get(id);if(!entry||entry.expires<Date.now()){sessions.delete(id);return null;}return {id,...entry};}
function startSession(res){const token=crypto.randomBytes(32).toString('hex');sessions.set(crypto.createHash('sha256').update(token).digest('hex'),{expires:Date.now()+8*3600*1000});res.setHeader('Set-Cookie',`gp_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);}
function requireAdmin(req){if(!session(req))fail(401,'Inicia sesión para continuar.');}
function clean(value,max,required=true){if(typeof value!=='string'||value.length>max||(required&&!value.trim()))fail(400,'Revisa los campos del formulario.');return value.trim();}
function validateRequest(data){const capacity=Object.fromEntries(venues.map(v=>[v.id,v.capacity]));const venue=clean(data.venue,20),kind=clean(data.kind,10);if(!capacity[venue]||!['Visita','Evento'].includes(kind))fail(400,'Selecciona un espacio y un tipo de solicitud válidos.');const name=clean(data.name,80),email=clean(data.email,120),notes=clean(data.notes??'',600,false),event=clean(data.event,40);if(!['Boda','Celebración social','Evento corporativo'].includes(event)||!/^\S+@\S+\.\S+$/.test(email))fail(400,'Revisa el tipo de evento y el correo.');const guests=Number(data.guests);if(!Number.isInteger(guests)||guests<10||guests>capacity[venue])fail(400,`El aforo de este espacio es de 10 a ${capacity[venue]} personas.`);const date=clean(data.date,10),time=clean(data.time,5);const instant=new Date(`${date}T${time}:00-05:00`);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!['10:00','12:00','15:00','17:00'].includes(time)||!Number.isFinite(+instant)||instant.toISOString().slice(0,10)!==date||instant<=new Date())fail(400,'Elige una fecha y horario futuros válidos (hora de Lima).');if(data.consent!=='on')fail(400,'Acepta el tratamiento de los datos de prueba.');return {venue,kind,name,email,notes,event,guests,date,time};}
function conflicts(a,b){return a.id!==b.id&&a.venue===b.venue&&a.date===b.date&&(a.kind==='Evento'||b.kind==='Evento'||a.time===b.time);}
const server=http.createServer(async(req,res)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');try{const url=new URL(req.url,'http://localhost');const pathname=decodeURIComponent(url.pathname);if(pathname.startsWith('/api/')){
 if(!['GET','HEAD'].includes(req.method)&&!allowedOrigin(req))fail(403,'Origen no autorizado.');
 if(pathname==='/api/setup-state'&&req.method==='GET')return send(res,200,{needsSetup:!state.admin,demoAvailable:state.admin?.demo===true});
 if(pathname==='/api/setup'&&req.method==='POST'){limited(req,'setup',8);if(state.admin)fail(409,'La administración ya está configurada.');const d=await body(req);if(state.admin)fail(409,'La administración ya está configurada.');const username=clean(d.username,60);const password=clean(d.password,128);if(password.length<12)fail(400,'Usa una contraseña de al menos 12 caracteres.');const salt=crypto.randomBytes(16).toString('hex');state.admin={username,salt,demo:username==='demo'&&password==='Greenpine-Demo-2026!',hash:crypto.scryptSync(password,salt,64).toString('hex')};persist();startSession(res);return send(res,201,{ok:true});}
 if(pathname==='/api/login'&&req.method==='POST'){limited(req,'login',8);const d=await body(req);if(typeof d.username!=='string'||typeof d.password!=='string'||d.password.length>128)fail(401,'Usuario o contraseña incorrectos.');const a=state.admin;const candidate=crypto.scryptSync(d.password,a?.salt||'unconfigured',64);if(!a||!crypto.timingSafeEqual(candidate,Buffer.from(a.hash,'hex'))||d.username!==a.username)fail(401,'Usuario o contraseña incorrectos.');startSession(res);return send(res,200,{ok:true});}
 if(pathname==='/api/logout'&&req.method==='POST'){const s=session(req);if(s)sessions.delete(s.id);res.setHeader('Set-Cookie','gp_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(res,200,{ok:true});}
 if(pathname==='/api/session'&&req.method==='GET'){requireAdmin(req);return send(res,200,{username:state.admin.username});}
 if(pathname==='/api/requests'&&req.method==='POST'){limited(req,'booking',40);const d=validateRequest(await body(req));if(state.requests.some(r=>r.status==='Confirmada'&&conflicts(r,d)))fail(409,'Ese horario no está disponible. Elige otra fecha u hora.');const r={...d,id:crypto.randomUUID(),status:'Pendiente',created:new Date().toISOString()};state.requests.push(r);try{persist();}catch(e){state.requests.pop();throw e;}return send(res,201,{id:r.id,status:r.status});}
 if(pathname==='/api/requests'&&req.method==='GET'){requireAdmin(req);return send(res,200,{requests:state.requests});}
 const match=pathname.match(/^\/api\/requests\/([\w-]+)$/);if(match&&['PATCH','DELETE'].includes(req.method)){requireAdmin(req);const i=state.requests.findIndex(r=>r.id===match[1]);if(i<0)fail(404,'Solicitud no encontrada.');const previous=JSON.stringify(state.requests);if(req.method==='DELETE')state.requests.splice(i,1);else{const d=await body(req);if(!['Pendiente','Confirmada','Cancelada'].includes(d.status))fail(400,'Estado inválido.');const r=state.requests[i];if(d.status==='Confirmada'&&state.requests.some(other=>other.status==='Confirmada'&&conflicts(other,r)))fail(409,'Ya hay una reserva confirmada que se cruza con este horario.');r.status=d.status;}try{persist();}catch(e){state.requests=JSON.parse(previous);throw e;}return send(res,200,{ok:true});}
 fail(404,'No encontrado.');
 }
 if(!['GET','HEAD'].includes(req.method))fail(405,'Método no permitido.');
 if(pathname==='/catalog.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});return res.end('window.GREENPINE_VENUES='+JSON.stringify(venues)+';');}
 if(['/admin','/admin/','/admin.html'].includes(pathname)){if(!session(req)){res.writeHead(302,{Location:'/admin/login','Cache-Control':'no-store'});return res.end();}return serve(res,path.join(__dirname,'private/admin.html'));}
 if(pathname==='/admin/login'){if(session(req)){res.writeHead(302,{Location:'/admin'});return res.end();}return serve(res,path.join(__dirname,'private/login.html'));}
 const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+path.sep))fail(403,'Acceso denegado.');serve(res,file);
 }catch(e){if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'No se pudo completar la operación. Inténtalo de nuevo.'});else res.end();}});
function serve(res,file){fs.readFile(file,(err,data)=>{if(err)return send(res,404,{error:'No encontrado.'});const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);});}
server.listen(port,host,()=>console.log(`Greenpine Place: http://localhost:${port}`));
