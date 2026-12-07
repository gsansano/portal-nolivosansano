# Portal de clientes · Nolivo, Sansano & Asociados

Portal privado en `portal.nolivosansano.com.ar` donde los clientes del estudio consultan sus expedientes, descargan documentos y se comunican con el estudio.

## Cómo está hecho

- **Cloudflare Workers** (TypeScript + [Hono](https://hono.dev)), páginas generadas en el servidor y **sin JavaScript en el navegador**.
- **D1** (SQLite de Cloudflare) para los datos y **R2** para los documentos.
- Mismo lenguaje visual que el sitio (paleta, Red Hat Display/Text, logo, paisaje del Alto Valle y la diagonal de la pluma).

| Ruta | Quién | Qué hace |
|---|---|---|
| `/ingresar`, `/registro`, `/recuperar` | Público | Ingreso, registro y recuperación de contraseña |
| `/inicio`, `/expedientes/:id`, `/mensajes`, `/cuenta` | Cliente aprobado | Expedientes, movimientos, documentos, mensajes |
| `/estudio/...` | Abogados del estudio | Aprobar cuentas, cargar expedientes, movimientos y documentos, responder mensajes, auditoría |

## Seguridad

- **Registro propio con aprobación**: el cliente se registra, confirma su email y la cuenta queda *pendiente* hasta que el estudio la aprueba y le vincula sus expedientes. Hasta entonces no ve nada.
- Contraseñas con PBKDF2-SHA256 (100.000 iteraciones, sal propia). Mínimo 10 caracteres.
- Sesiones en cookie `__Host-` HttpOnly, Secure, SameSite=Lax; en la base solo se guarda el hash del token. Vencen a la hora sin uso y a las 12 horas como máximo.
- Límite de intentos por email y por IP; mensajes que no revelan si un email está registrado.
- Protección CSRF (token por sesión + control de origen).
- Cada consulta filtra por el cliente de la sesión: un cliente no puede ver expedientes ni documentos ajenos aunque cambie la URL.
- Documentos: solo PDF, Word, Excel, JPG, PNG y TXT, hasta 25 MB, siempre descargados como adjunto.
- CSP estricta (`default-src 'none'`), HSTS, sin scripts propios ni de terceros, `noindex`.
- Panel `/estudio` protegido por **Cloudflare Access** con las cuentas Microsoft 365 del estudio; el Worker además valida la firma del token de Access y exige un email `@nolivosansano.com(.ar)`.
- Registro de auditoría de ingresos, descargas, aprobaciones y cambios.
- Los emails al cliente nunca incluyen el contenido de los mensajes.

## Desarrollo local

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:local          # crea la base local
npm run dev               # http://localhost:8787
```

En desarrollo los emails se imprimen en la consola y `/estudio` entra con `DEV_EMAIL_ESTUDIO` sin Cloudflare Access.

Prueba de punta a punta (con `npm run dev` corriendo; usa Playwright):

```bash
node pruebas/e2e.cjs /tmp/capturas
```

## Publicación (una sola vez)

1. **Base y archivos**: `npx wrangler d1 create portal` (copiar el `database_id` a `wrangler.jsonc`), `npx wrangler r2 bucket create portal-documentos`, `npm run db:remote`.
2. **Email**: crear cuenta en Resend, verificar el dominio `nolivosansano.com.ar` (registros DNS que indica Resend) y `npx wrangler secret put RESEND_API_KEY`. Completar `AVISOS_EMAIL` con la casilla que recibe los avisos.
3. **Panel del estudio**: en Cloudflare Zero Trust, agregar Microsoft Entra ID como método de ingreso y crear una aplicación de Access para `portal.nolivosansano.com.ar/estudio*`, permitida solo a los emails del estudio. Copiar el *team domain* y el *AUD* a `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD`.
4. **Dominio**: descomentar `routes` en `wrangler.jsonc` y publicar (`npm run deploy`, o conectar el repo en Workers Builds).

## Pendiente

- Sincronización con Lex Doctor (agente en el servidor del estudio que envía movimientos al portal; las tablas ya tienen `origen`/`origen_id` para eso).
