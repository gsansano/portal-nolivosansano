// Área privada del cliente: expedientes, documentos, mensajes y cuenta.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { App } from '../tipos';
import { Pagina, Aviso, Csrf, fecha, fechaHora, tamano } from '../vistas/base';
import { requiereSesion, requiereActivo, cerrarTodas, iniciarSesion, cerrarSesion } from '../sesion';
import { auditar, ipDe, verificarClave, hashClave, validarClave } from '../seguridad';
import { enviarMail, plantillas } from '../correo';

const r = new Hono<App>();
r.use('*', requiereSesion, requiereActivo);

const NAV = [
  { href: '/inicio', texto: 'Mis expedientes' },
  { href: '/mensajes', texto: 'Mensajes' },
  { href: '/cuenta', texto: 'Mi cuenta' },
];

const Area = (c: Context<App>, titulo: string, actual: string, cuerpo: any) =>
  c.html(
    <Pagina titulo={titulo} nav={NAV} actual={actual} salir="/salir" csrf={c.var.csrf}>
      {cuerpo}
    </Pagina>
  );

type Exp = { id: number; numero: string; caratula: string; juzgado: string | null; estado: string; abogado: string | null; actualizado_en: string };

// Devuelve el expediente solo si pertenece al cliente.
async function expedienteDe(db: D1Database, clienteId: number, expId: number) {
  return db
    .prepare(
      `SELECT e.* FROM expedientes e JOIN cliente_expediente ce ON ce.expediente_id = e.id
       WHERE ce.cliente_id = ? AND e.id = ?`
    )
    .bind(clienteId, expId)
    .first<Exp>();
}

r.get('/inicio', async (c) => {
  const cl = c.var.cliente!;
  const { results: exps } = await c.env.DB.prepare(
    `SELECT e.*, (SELECT MAX(fecha) FROM movimientos m WHERE m.expediente_id = e.id) AS ultimo
     FROM expedientes e JOIN cliente_expediente ce ON ce.expediente_id = e.id
     WHERE ce.cliente_id = ? ORDER BY e.actualizado_en DESC`
  )
    .bind(cl.id)
    .all<Exp & { ultimo: string | null }>();
  const sinLeer = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM mensajes WHERE cliente_id = ? AND autor = 'estudio' AND leido_en IS NULL")
    .bind(cl.id)
    .first<{ n: number }>();
  return Area(
    c,
    'Mis expedientes',
    '/inicio',
    <>
      <h1>Hola, {cl.nombre.split(' ')[0]}</h1>
      {(sinLeer?.n ?? 0) > 0 && (
        <Aviso tipo="info">
          Tiene {sinLeer!.n === 1 ? 'un mensaje nuevo' : `${sinLeer!.n} mensajes nuevos`} del estudio. <a href="/mensajes">Leer</a>
        </Aviso>
      )}
      <h2>Mis expedientes</h2>
      {exps.length === 0 ? (
        <p class="vacio">Todavía no hay expedientes asociados a su cuenta. Si cree que es un error, escríbanos desde Mensajes.</p>
      ) : (
        <div class="grilla">
          {exps.map((e) => (
            <a class="tarjeta expediente" href={`/expedientes/${e.id}`}>
              <span class="numero">Expte. {e.numero}</span>
              <h3>{e.caratula}</h3>
              <p style="margin:.4em 0">
                <span class="etiqueta">{e.estado}</span>
              </p>
              {e.juzgado && <p class="ayuda">{e.juzgado}</p>}
              <p class="ayuda">{e.ultimo ? `Último movimiento: ${fecha(e.ultimo)}` : 'Sin movimientos cargados'}</p>
            </a>
          ))}
        </div>
      )}
    </>
  );
});

r.get('/expedientes/:id', async (c) => {
  const cl = c.var.cliente!;
  const e = await expedienteDe(c.env.DB, cl.id, Number(c.req.param('id')));
  if (!e) return c.notFound();
  const [movs, docs] = await Promise.all([
    c.env.DB.prepare('SELECT fecha, descripcion FROM movimientos WHERE expediente_id = ? ORDER BY fecha DESC, id DESC').bind(e.id).all<{ fecha: string; descripcion: string }>(),
    c.env.DB.prepare('SELECT id, nombre, tamano, subido_en FROM documentos WHERE expediente_id = ? ORDER BY subido_en DESC')
      .bind(e.id)
      .all<{ id: number; nombre: string; tamano: number; subido_en: string }>(),
  ]);
  await auditar(c.env.DB, `cliente:${cl.id}`, 'ver_expediente', String(e.id), ipDe(c));
  return Area(
    c,
    e.caratula,
    '/inicio',
    <>
      <p class="miga">
        <a href="/inicio">Mis expedientes</a> › Expte. {e.numero}
      </p>
      <h1>{e.caratula}</h1>
      <div class="columnas">
        <div>
          <h2>Movimientos</h2>
          {movs.results.length === 0 ? (
            <p class="vacio">Todavía no hay movimientos cargados.</p>
          ) : (
            <ol class="linea-tiempo">
              {movs.results.map((m) => (
                <li>
                  <time datetime={m.fecha}>{fecha(m.fecha)}</time>
                  {m.descripcion}
                </li>
              ))}
            </ol>
          )}
          <h2>Documentos</h2>
          {docs.results.length === 0 ? (
            <p class="vacio">No hay documentos disponibles.</p>
          ) : (
            <ul class="docs">
              {docs.results.map((d) => (
                <li>
                  <span>
                    {d.nombre}
                    <br />
                    <small>
                      {fecha(d.subido_en)} · {tamano(d.tamano)}
                    </small>
                  </span>
                  <a class="boton secundario chico" href={`/documentos/${d.id}`}>
                    Descargar
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <aside class="tarjeta">
          <h3>Datos del expediente</h3>
          <dl class="datos">
            <dt>Número</dt>
            <dd>{e.numero}</dd>
            <dt>Estado</dt>
            <dd>{e.estado}</dd>
            {e.juzgado && (
              <>
                <dt>Juzgado</dt>
                <dd>{e.juzgado}</dd>
              </>
            )}
            {e.abogado && (
              <>
                <dt>Abogado</dt>
                <dd>{e.abogado}</dd>
              </>
            )}
            <dt>Actualizado</dt>
            <dd>{fecha(e.actualizado_en)}</dd>
          </dl>
          <a class="boton secundario" href="/mensajes">
            Consultar al estudio
          </a>
        </aside>
      </div>
    </>
  );
});

// Descarga: se verifica que el documento sea de un expediente del cliente.
r.get('/documentos/:id', async (c) => {
  const cl = c.var.cliente!;
  const d = await c.env.DB.prepare(
    `SELECT d.* FROM documentos d JOIN cliente_expediente ce ON ce.expediente_id = d.expediente_id
     WHERE d.id = ? AND ce.cliente_id = ?`
  )
    .bind(Number(c.req.param('id')), cl.id)
    .first<{ id: number; nombre: string; r2_clave: string; tipo_mime: string }>();
  if (!d) return c.notFound();
  const obj = await c.env.DOCS.get(d.r2_clave);
  if (!obj) return c.notFound();
  await auditar(c.env.DB, `cliente:${cl.id}`, 'descarga', String(d.id), ipDe(c));
  return new Response(obj.body, {
    headers: {
      'Content-Type': d.tipo_mime,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.nombre)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// ---------- Mensajes ----------

r.get('/mensajes', async (c) => {
  const cl = c.var.cliente!;
  const { results } = await c.env.DB.prepare('SELECT autor, autor_nombre, texto, creado_en FROM mensajes WHERE cliente_id = ? ORDER BY creado_en')
    .bind(cl.id)
    .all<{ autor: string; autor_nombre: string; texto: string; creado_en: string }>();
  await c.env.DB.prepare("UPDATE mensajes SET leido_en = ? WHERE cliente_id = ? AND autor = 'estudio' AND leido_en IS NULL")
    .bind(new Date().toISOString(), cl.id)
    .run();
  return Area(
    c,
    'Mensajes',
    '/mensajes',
    <>
      <h1>Mensajes con el estudio</h1>
      {c.req.query('m') === 'enviado' && <Aviso tipo="ok">Su mensaje fue enviado. Le responderemos a la brevedad.</Aviso>}
      <div class="mensajes">
        {results.length === 0 && <p class="vacio">Todavía no hay mensajes.</p>}
        {results.map((m) => (
          <div class={`mensaje${m.autor === 'cliente' ? ' propio' : ''}`}>
            <span class="meta">
              {m.autor === 'cliente' ? 'Usted' : m.autor_nombre} · {fechaHora(m.creado_en)}
            </span>
            {m.texto}
          </div>
        ))}
      </div>
      <form method="post" action="/mensajes" class="tarjeta">
        <Csrf valor={c.var.csrf} />
        <label for="texto">Nuevo mensaje</label>
        <textarea id="texto" name="texto" required maxlength={4000}></textarea>
        <p class="ayuda">Para temas urgentes, llámenos al +54 299 627-2282.</p>
        <button class="boton" type="submit">
          Enviar
        </button>
      </form>
    </>
  );
});

r.post('/mensajes', async (c) => {
  const cl = c.var.cliente!;
  const b = await c.req.parseBody();
  const texto = typeof b.texto === 'string' ? b.texto.trim().slice(0, 4000) : '';
  if (!texto) return c.redirect('/mensajes', 303);
  await c.env.DB.prepare("INSERT INTO mensajes (cliente_id, autor, autor_nombre, texto) VALUES (?, 'cliente', ?, ?)").bind(cl.id, cl.nombre, texto).run();
  await auditar(c.env.DB, `cliente:${cl.id}`, 'mensaje_enviado', undefined, ipDe(c));
  if (c.env.AVISOS_EMAIL)
    await enviarMail(c.env, {
      para: c.env.AVISOS_EMAIL,
      ...plantillas.avisoEstudio(`Mensaje de ${cl.nombre}`, `${cl.nombre} dejó un mensaje en el portal.`, `${c.env.URL_BASE}/estudio/clientes/${cl.id}`),
    });
  return c.redirect('/mensajes?m=enviado', 303);
});

// ---------- Mi cuenta ----------

const Cuenta = (c: Context<App>, aviso?: { tipo: 'ok' | 'error'; texto: string }) => {
  const cl = c.var.cliente!;
  return Area(
    c,
    'Mi cuenta',
    '/cuenta',
    <>
      <h1>Mi cuenta</h1>
      {aviso && <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso>}
      <div class="columnas">
        <form method="post" action="/cuenta/clave" class="tarjeta">
          <h3>Cambiar contraseña</h3>
          <Csrf valor={c.var.csrf} />
          <input type="text" name="usuario" autocomplete="username" value={cl.email} hidden />
          <label for="actual">Contraseña actual</label>
          <input id="actual" name="actual" type="password" autocomplete="current-password" required />
          <label for="clave">Contraseña nueva</label>
          <input id="clave" name="clave" type="password" autocomplete="new-password" required minlength={10} />
          <label for="clave2">Repita la contraseña nueva</label>
          <input id="clave2" name="clave2" type="password" autocomplete="new-password" required minlength={10} />
          <p class="ayuda">Al cambiarla se cierran sus sesiones en otros dispositivos.</p>
          <button class="boton" type="submit">
            Guardar
          </button>
        </form>
        <div class="tarjeta">
          <h3>Sus datos</h3>
          <dl class="datos">
            <dt>Nombre</dt>
            <dd>{cl.nombre}</dd>
            <dt>Email</dt>
            <dd>{cl.email}</dd>
            <dt>DNI/CUIT</dt>
            <dd>{cl.documento}</dd>
            {cl.telefono && (
              <>
                <dt>Teléfono</dt>
                <dd>{cl.telefono}</dd>
              </>
            )}
          </dl>
          <p class="ayuda" style="margin-top:14px">
            Para corregir sus datos, escríbanos desde Mensajes.
          </p>
        </div>
      </div>
    </>
  );
};

r.get('/cuenta', (c) => Cuenta(c, c.req.query('m') === 'clave' ? { tipo: 'ok', texto: 'Su contraseña se actualizó.' } : undefined));

r.post('/cuenta/clave', async (c) => {
  const cl = c.var.cliente!;
  const b = await c.req.parseBody();
  const actual = typeof b.actual === 'string' ? b.actual : '';
  const clave = typeof b.clave === 'string' ? b.clave : '';
  const fila = await c.env.DB.prepare('SELECT clave_hash FROM clientes WHERE id = ?').bind(cl.id).first<{ clave_hash: string }>();
  if (!(await verificarClave(actual, fila!.clave_hash))) return Cuenta(c, { tipo: 'error', texto: 'La contraseña actual no es correcta.' });
  const error = clave !== b.clave2 ? 'Las contraseñas nuevas no coinciden.' : validarClave(clave, cl.email);
  if (error) return Cuenta(c, { tipo: 'error', texto: error });
  await c.env.DB.prepare('UPDATE clientes SET clave_hash = ? WHERE id = ?').bind(await hashClave(clave), cl.id).run();
  await cerrarTodas(c.env.DB, cl.id);
  await cerrarSesion(c);
  await iniciarSesion(c, cl.id);
  await auditar(c.env.DB, `cliente:${cl.id}`, 'clave_cambiada', undefined, ipDe(c));
  return c.redirect('/cuenta?m=clave', 303);
});

export default r;
