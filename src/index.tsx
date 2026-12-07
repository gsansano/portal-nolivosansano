import { Hono } from 'hono';
import type { App } from './tipos';
import { encabezados, mismoOrigen } from './seguridad';
import { cargarSesion } from './sesion';
import { Pagina } from './vistas/base';
import cuenta from './rutas/cuenta';
import cliente from './rutas/cliente';
import estudio from './rutas/estudio';

const app = new Hono<App>();

app.use('*', encabezados, mismoOrigen);

// Panel del estudio (no usa la sesión de clientes).
app.route('/estudio', estudio);

app.use('*', cargarSesion);
app.get('/', (c) => c.redirect(c.var.cliente ? '/inicio' : '/ingresar'));
app.route('/', cuenta);
app.route('/', cliente);

app.notFound((c) =>
  c.html(
    <Pagina titulo="Página no encontrada">
      <h1>No encontramos esa página</h1>
      <p>
        Puede que el enlace sea incorrecto o que no tenga permiso para verla. <a href="/">Volver al inicio</a>
      </p>
    </Pagina>,
    404
  )
);

app.onError((err, c) => {
  console.error(err);
  return c.html(
    <Pagina titulo="Error">
      <h1>Ocurrió un error</h1>
      <p>
        No pudimos completar la operación. Intente nuevamente en unos minutos o comuníquese al{' '}
        <a href="tel:+542996272282">+54 299 627-2282</a>.
      </p>
    </Pagina>,
    500
  );
});

// Limpieza diaria de sesiones, tokens e intentos vencidos.
async function limpiar(db: D1Database) {
  const ahora = new Date().toISOString();
  const dia = new Date(Date.now() - 86_400_000).toISOString();
  await db.batch([
    db.prepare('DELETE FROM sesiones WHERE vence_en < ? OR vence_max < ?').bind(ahora, ahora),
    db.prepare('DELETE FROM tokens_email WHERE vence_en < ?').bind(dia),
    db.prepare('DELETE FROM intentos WHERE fecha < ?').bind(dia),
  ]);
}

export default {
  fetch: app.fetch,
  scheduled: async (_e: ScheduledController, env: App['Bindings']) => limpiar(env.DB),
} satisfies ExportedHandler<App['Bindings']>;
