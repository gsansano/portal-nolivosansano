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

## Publicación

Cada push a `main` se publica con **Workers Builds** de Cloudflare (comando de deploy: `npm run deploy`, que publica y aplica las migraciones de D1). En el primer deploy wrangler crea solo la base D1 `portal` y el bucket R2 `portal-documentos`.

- **Email**: dominio `nolivosansano.com.ar` verificado en Resend (región sa-east-1). La clave de solo envío va como secreto `RESEND_API_KEY` del Worker. `AVISOS_EMAIL` es la casilla del estudio que recibe los avisos.
- **Panel del estudio**: aplicación de Cloudflare Access para `portal.nolivosansano.com.ar/estudio*` con Microsoft Entra ID; copiar *team domain* y *AUD* a `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD`. Mientras no esté configurado, `/estudio` responde 403.
- **Dominio**: `portal.nolivosansano.com.ar` como dominio propio del Worker (`routes` en `wrangler.jsonc`).

## Pendiente

- Sincronización con Lex Doctor (agente en el servidor del estudio que envía movimientos al portal; las tablas ya tienen `origen`/`origen_id` para eso).
