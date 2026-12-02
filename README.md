# Greenpine Place

**Demo en vivo:** https://greenpineplace.giomaru.workers.dev · Panel: [/admin](https://greenpineplace.giomaru.workers.dev/admin) (botón «Llenar datos de demo»)

![Sitio web de Greenpine Place](preview.png)

Web para una empresa ficticia de locales para eventos en Lima: nueve espacios (jardines, salones y terrazas), galería, solicitudes de visita y de evento, y un panel privado para gestionar reservas sin cruces de horario.

**Tecnologías:** Node.js (sin dependencias externas) · Cloudflare Workers + Durable Objects · HTML, CSS y JavaScript · Contraseñas con scrypt y sal, cookies HttpOnly/SameSite, control de origen y límite de intentos · Pruebas automatizadas · Imágenes generadas con IA

Proyecto de demostración de **[WebFons](https://webfons.com)**, desarrollado por **[Giomar Ramirez](https://github.com/Giomaru)**.

Demo de una web de locales para eventos en Lima. El proyecto está directamente en esta carpeta. No requiere instalar dependencias.

## Ejecutar

`npm run dev` abre un servidor en http://localhost:3000. `npm run check` verifica la sintaxis de las interacciones.

## Funciones de demostración

Página pública con nueve espacios conceptuales (tres jardines, tres salones y tres terrazas), galería, formulario de visitas y solicitudes de evento. Las solicitudes se validan y guardan en el servidor, en `.local-data/state.json`, fuera de los archivos públicos.

## Administración privada

Accede a http://localhost:3000/admin. En el primer acceso, crea personalmente tu usuario y contraseña (mínimo 12 caracteres). Esa configuración se permite una sola vez. El servidor guarda un hash scrypt con sal y usa una cookie de sesión HttpOnly/SameSite=Strict con duración de ocho horas. Cerrar sesión o reiniciar el servidor invalida la sesión. El panel permite filtrar, confirmar, cancelar, eliminar y exportar solicitudes. Una reserva confirmada bloquea horarios incompatibles. El servidor verifica autenticación en cada operación administrativa, origen en las operaciones de escritura y limita intentos de acceso.

El botón «Llenar datos de demo» completa una cuenta de prueba compartida. No envía el formulario: el usuario pulsa Crear administrador en el primer acceso, o Iniciar sesión posteriormente. El botón solo aparece si falta configurar la cuenta o si se creó esa cuenta demo. Si se configura una cuenta personal, el autollenado demo queda oculto. La cuenta y las solicitudes sobreviven a reinicios. Para reiniciar completamente una demo, detener el servidor y conservar una copia de `.local-data` antes de retirarla. No subir ese directorio al repositorio.

`npm test` comprueba autenticación, protección de rutas, validaciones, disponibilidad, persistencia y cierre de sesión con un servidor y datos temporales separados. `npm run check` revisa sintaxis.

En local la demo se sirve solo en la interfaz del equipo. WhatsApp y redes esperan datos oficiales; no se envían correos ni se procesan pagos. Usa datos ficticios. El sitio necesita el servidor Node; no funciona como un alojamiento puramente estático.

## Publicarla

La demo en vivo corre en **Cloudflare Workers** (plan gratuito): `npm run deploy`.

- `dist/` se sirve como archivos estáticos desde el CDN de Cloudflare.
- La API, las sesiones y el panel pasan por `worker/index.js`, que replica la lógica de `server.cjs` dentro de un **Durable Object**: una sola instancia con su propio almacenamiento, donde se guardan las solicitudes. Las sesiones viven en su memoria, igual que en el servidor Node.
- La cuenta compartida `demo` queda creada desde el arranque, así nadie puede tomar la administración en el primer acceso. Las cookies llevan `Secure` y el límite de intentos usa la IP real del visitante (`CF-Connecting-IP`).
- Para probar la versión de Cloudflare en local: `npx wrangler dev`.

El servidor Node también puede publicarse en cualquier hosting con `HOST=0.0.0.0`, `TRUST_PROXY=1` y `DEMO_ADMIN=1`.

## Dirección creativa

Identidad de pino en arco, verde bosque y marfil, tipografía editorial, propuesta centrada en jardines de celebración. Pachacámac es una ubicación conceptual sugerida; no se afirma la existencia de locales. El contenido distingue todos los datos ilustrativos. No se utilizan testimonios ni cifras comerciales inventadas.

## Imágenes generadas

Herramienta integrada image_gen. Archivos finales: `dist/assets/garden.png` y `dist/assets/interior.png`.

Prompt jardín: “Use case: photorealistic-natural. Asset: wide website hero photograph for Greenpine Place, premium garden event venue. A breathtaking elegant outdoor wedding reception in a lush garden of tall pine trees, long cream linen tables and refined white florals, warm candles, delicate festoon lights, glass garden pavilion in background. Twilight golden hour, cinematic editorial architectural photography, believable natural materials, forest green and warm ivory palette. Landscape 16:9, wide immersive composition, no people, no text, no logos or watermarks. This is a conceptual venue illustration.”

Prompt interior: “Use case: photorealistic-natural. Asset: website editorial photograph for Greenpine Place concept event venue. Premium glass garden conservatory interior set for an intimate celebration, round tables, pale linen, sculptural ivory flowers and olive foliage, champagne glassware, airy sheer drapery, garden visible through tall arched windows. Warm afternoon sunlight and subtle candlelight. Refined architectural editorial photography, natural believable textures. Horizontal landscape, no people, no text, no logo. Distinct close architectural view of the indoor reception.”

Para producción: reemplazar espacios, capacidades, fotos y contactos por datos reales; desplegar con HTTPS y cookies Secure, usar almacenamiento transaccional, sesiones persistentes y notificaciones. Revisar disponibilidad comercial con el equipo antes de confirmar reservas.

El catálogo compartido de la página, formulario, administrador y validaciones del servidor está en `venues.json`. Los aforos y las imágenes son conceptuales; cada espacio tiene una imagen conceptual diferente.

Imagen de terrazas: `dist/assets/terrace.png`, generada con image_gen integrado. Prompt: fotografía editorial arquitectónica de una terraza conceptual para Greenpine Place en Lima, mesas de lino crema, flores blancas, olivos, pérgola de madera, luces cálidas y jardín al atardecer; horizontal, sin personas, texto ni logos.
