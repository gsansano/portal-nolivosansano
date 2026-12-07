import type { Child, FC } from 'hono/jsx';
import { raw } from 'hono/html';

type Nav = { href: string; texto: string }[];

export const Pagina: FC<{
  titulo: string;
  nav?: Nav;
  actual?: string;
  csrf?: string;
  salir?: string; // acción del botón "Salir"
  salirEnlace?: string; // enlace de "Salir" (panel del estudio: cierra la sesión de Cloudflare Access)
  franja?: string;
  completo?: boolean; // contenido a todo el ancho (pantallas de acceso)
  children?: Child;
}> = ({ titulo, nav, actual, csrf, salir, salirEnlace, franja, completo, children }) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang="es-AR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>{`${titulo} · Portal de clientes · Nolivo, Sansano & Asociados`}</title>
        <link rel="icon" href="/favicon.png" type="image/png" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,500&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
        <link rel="stylesheet" href="/estilos.css" />
      </head>
      <body>
        <a class="saltar" href="#contenido">
          Saltar al contenido
        </a>
        <header class="encabezado">
          <div class="contenedor">
            <a class="marca" href="https://nolivosansano.com.ar/" title="Ir al sitio del estudio">
              <img src="/logo-blanco.png" alt="" width="38" height="38" />
              <span>
                <strong>Nolivo, Sansano &amp; Asociados</strong>
                <small>Portal de clientes</small>
              </span>
            </a>
            {nav && (
              <nav class="nav" aria-label="Principal">
                {nav.map((n) => (
                  <a href={n.href} aria-current={actual === n.href ? 'page' : undefined}>
                    {n.texto}
                  </a>
                ))}
                {salir && (
                  <form method="post" action={salir}>
                    {csrf && <input type="hidden" name="csrf" value={csrf} />}
                    <button class="boton-link" type="submit">
                      Salir
                    </button>
                  </form>
                )}
                {salirEnlace && (
                  <a class="boton-link" href={salirEnlace}>
                    Salir
                  </a>
                )}
              </nav>
            )}
          </div>
        </header>
        {franja && (
          <div class="franja">
            <div class="contenedor">{franja}</div>
          </div>
        )}
        <main id="contenido" class={completo ? 'completo' : undefined}>
          {completo ? children : <div class="contenedor">{children}</div>}
        </main>
        <footer class="pie">
          <div class="contenedor">
            <span>Nolivo, Sansano &amp; Asociados · Don Bosco 12, 1º piso, Cinco Saltos, Río Negro</span>
            <span>
              Tel. <a href="tel:+542996272282">+54 299 627-2282</a> ·{' '}
              <a href="https://nolivosansano.com.ar/privacidad.html">Privacidad</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  </>
);

export const Aviso: FC<{ tipo: 'error' | 'ok' | 'info'; children?: Child }> = ({ tipo, children }) => (
  <div class={`aviso ${tipo}`} role={tipo === 'error' ? 'alert' : 'status'}>
    {children}
  </div>
);

export const Csrf: FC<{ valor?: string }> = ({ valor }) => <input type="hidden" name="csrf" value={valor ?? ''} />;

const fmtFecha = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
const fmtFechaHora = new Intl.DateTimeFormat('es-AR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export const fecha = (iso: string | null) => {
  if (!iso) return '';
  // Fechas sin hora (AAAA-MM-DD) se muestran tal cual, sin corrimiento de zona.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split('-').reverse().join('/');
  return fmtFecha.format(new Date(iso));
};
export const fechaHora = (iso: string | null) => (iso ? fmtFechaHora.format(new Date(iso)) : '');

export const tamano = (b: number) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;

export const EtiquetaEstado: FC<{ estado: string }> = ({ estado }) => (
  <span class={`etiqueta ${estado}`}>{{ pendiente: 'Pendiente', activo: 'Activa', bloqueado: 'Bloqueada' }[estado] ?? estado}</span>
);
