// Panel interno del estudio. Protegido por Cloudflare Access (cuentas Microsoft 365).
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { App } from '../tipos';
import { Pagina, Aviso, EtiquetaEstado, fecha, fechaHora, tamano } from '../vistas/base';
import { requiereEstudio } from '../acceso';
import { auditar, ipDe } from '../seguridad';
import { cerrarTodas } from '../sesion';
import { enviarMail, plantillas } from '../correo';

const r = new Hono<App>();
r.use('*', requiereEstudio);

const NAV = [
  { href: '/estudio', texto: 'Resumen' },
  { href: '/estudio/clientes', texto: 'Clientes' },
  { href: '/estudio/expedientes', texto: 'Expedientes' },
  { href: '/estudio/auditoria', texto: 'Auditoría' },
];

const Panel = (c: Context<App>, titulo: string, actual: string, cuerpo: any, status: 200 | 400 = 200) =>
  c.html(
    <Pagina titulo={titulo} nav={NAV} actual={actual}
      salirEnlace={c.env.ACCESS_TEAM_DOMAIN ? `https://${c.env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/logout` : "/"}
      franja={`Panel del estudio · ${c.var.estudio}`}
    >
      {cuerpo}
    </Pagina>,
    status
  );

const actor = (c: Context<App>) => `estudio:${c.var.estudio}`;
const txt = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MAX_DOC = 25 * 1024 * 1024;
const TIPOS_DOC: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
};

// ---------- Resumen ----------

r.get('/', async (c) => {
  const db = c.env.DB;
  const [pend, sinResp, exps] = await Promise.all([
    db
      .prepare("SELECT id, nombre, email, documento, creado_en, email_verificado_en FROM clientes WHERE estado = 'pendiente' ORDER BY creado_en")
      .all<{ id: number; nombre: string; email: string; documento: string; creado_en: string; email_verificado_en: string | null }>(),
    db
      .prepare(
        `SELECT c.id, c.nombre, m.creado_en FROM mensajes m JOIN clientes c ON c.id = m.cliente_id
         WHERE m.id IN (SELECT MAX(id) FROM mensajes GROUP BY cliente_id) AND m.autor = 'cliente' ORDER BY m.creado_en`
      )
      .all<{ id: number; nombre: string; creado_en: string }>(),
    db.prepare('SELECT COUNT(*) AS n FROM expedientes').first<{ n: number }>(),
  ]);
  return Panel(
    c,
    'Resumen',
    '/estudio',
    <>
      <h1>Resumen</h1>
      <div class="resumen">
        <div class="tarjeta">
          <div class="cifra">{pend.results.length}</div>Cuentas por aprobar
        </div>
        <div class="tarjeta">
          <div class="cifra">{sinResp.results.length}</div>Conversaciones sin responder
        </div>
        <div class="tarjeta">
          <div class="cifra">{exps?.n ?? 0}</div>Expedientes cargados
        </div>
      </div>
      <h2>Cuentas por aprobar</h2>
      {pend.results.length === 0 ? (
        <p class="vacio">No hay cuentas pendientes.</p>
      ) : (
        <div class="tabla">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Email</th>
                <th>DNI/CUIT</th>
                <th>Registro</th>
                <th>Email confirmado</th>
              </tr>
            </thead>
            <tbody>
              {pend.results.map((p) => (
                <tr>
                  <td>
                    <a href={`/estudio/clientes/${p.id}`}>{p.nombre}</a>
                  </td>
                  <td>{p.email}</td>
                  <td>{p.documento}</td>
                  <td>{fecha(p.creado_en)}</td>
                  <td>{p.email_verificado_en ? 'Sí' : 'Todavía no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>Mensajes sin responder</h2>
      {sinResp.results.length === 0 ? (
        <p class="vacio">Nada pendiente.</p>
      ) : (
        <ul>
          {sinResp.results.map((m) => (
            <li>
              <a href={`/estudio/clientes/${m.id}#mensajes`}>{m.nombre}</a> · {fechaHora(m.creado_en)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
});

// ---------- Clientes ----------

r.get('/clientes', async (c) => {
  const q = txt(c.req.query('q'), 100);
  const estado = c.req.query('estado') ?? '';
  let sql = 'SELECT id, nombre, email, documento, estado, ultimo_ingreso FROM clientes WHERE 1=1';
  const args: string[] = [];
  if (q) {
    sql += ' AND (nombre LIKE ? OR email LIKE ? OR documento LIKE ?)';
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (['pendiente', 'activo', 'bloqueado'].includes(estado)) {
    sql += ' AND estado = ?';
    args.push(estado);
  }
  const { results } = await c.env.DB.prepare(sql + ' ORDER BY nombre LIMIT 200')
    .bind(...args)
    .all<{ id: number; nombre: string; email: string; documento: string; estado: string; ultimo_ingreso: string | null }>();
  return Panel(
    c,
    'Clientes',
    '/estudio/clientes',
    <>
      <h1>Clientes</h1>
      <form method="get" class="acciones" style="margin-bottom:18px">
        <input type="search" name="q" value={q} placeholder="Buscar por nombre, email o DNI/CUIT" aria-label="Buscar" style="max-width:340px" />
        <select name="estado" aria-label="Estado" style="max-width:180px">
          <option value="">Todos</option>
          <option value="pendiente" selected={estado === 'pendiente'}>
            Pendientes
          </option>
          <option value="activo" selected={estado === 'activo'}>
            Activos
          </option>
          <option value="bloqueado" selected={estado === 'bloqueado'}>
            Bloqueados
          </option>
        </select>
        <button class="boton chico" type="submit">
          Filtrar
        </button>
      </form>
      <div class="tabla">
        <table>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Email</th>
              <th>DNI/CUIT</th>
              <th>Estado</th>
              <th>Último ingreso</th>
            </tr>
          </thead>
          <tbody>
            {results.map((x) => (
              <tr>
                <td>
                  <a href={`/estudio/clientes/${x.id}`}>{x.nombre}</a>
                </td>
                <td>{x.email}</td>
                <td>{x.documento}</td>
                <td>
                  <EtiquetaEstado estado={x.estado} />
                </td>
                <td>{fechaHora(x.ultimo_ingreso) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {results.length === 0 && <p class="vacio">Sin resultados.</p>}
    </>
  );
});

r.get('/clientes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const db = c.env.DB;
  const cl = await db
    .prepare('SELECT * FROM clientes WHERE id = ?')
    .bind(id)
    .first<{
      id: number;
      nombre: string;
      email: string;
      documento: string;
      telefono: string | null;
      estado: string;
      email_verificado_en: string | null;
      aprobado_por: string | null;
      aprobado_en: string | null;
      creado_en: string;
      ultimo_ingreso: string | null;
    }>();
  if (!cl) return c.notFound();
  const [vinc, todos, msjs] = await Promise.all([
    db
      .prepare('SELECT e.id, e.numero, e.caratula FROM expedientes e JOIN cliente_expediente ce ON ce.expediente_id = e.id WHERE ce.cliente_id = ? ORDER BY e.caratula')
      .bind(id)
      .all<{ id: number; numero: string; caratula: string }>(),
    db
      .prepare('SELECT id, numero, caratula FROM expedientes WHERE id NOT IN (SELECT expediente_id FROM cliente_expediente WHERE cliente_id = ?) ORDER BY caratula')
      .bind(id)
      .all<{ id: number; numero: string; caratula: string }>(),
    db
      .prepare('SELECT autor, autor_nombre, texto, creado_en FROM mensajes WHERE cliente_id = ? ORDER BY creado_en')
      .bind(id)
      .all<{ autor: string; autor_nombre: string; texto: string; creado_en: string }>(),
  ]);
  const m = c.req.query('m');
  return Panel(
    c,
    cl.nombre,
    '/estudio/clientes',
    <>
      <p class="miga">
        <a href="/estudio/clientes">Clientes</a> › {cl.nombre}
      </p>
      <h1>
        {cl.nombre} <EtiquetaEstado estado={cl.estado} />
      </h1>
      {m === 'aprobado' && <Aviso tipo="ok">Cuenta aprobada. Le avisamos al cliente por email.</Aviso>}
      {m === 'respondido' && <Aviso tipo="ok">Mensaje enviado.</Aviso>}
      <div class="columnas">
        <div>
          <div class="tarjeta">
            <dl class="datos">
              <dt>Email</dt>
              <dd>
                {cl.email} {cl.email_verificado_en ? '(confirmado)' : '(sin confirmar)'}
              </dd>
              <dt>DNI/CUIT</dt>
              <dd>{cl.documento}</dd>
              <dt>Teléfono</dt>
              <dd>{cl.telefono ?? '—'}</dd>
              <dt>Registro</dt>
              <dd>{fechaHora(cl.creado_en)}</dd>
              <dt>Aprobación</dt>
              <dd>{cl.aprobado_en ? `${fechaHora(cl.aprobado_en)} por ${cl.aprobado_por}` : '—'}</dd>
              <dt>Último ingreso</dt>
              <dd>{fechaHora(cl.ultimo_ingreso) || '—'}</dd>
            </dl>
            <div class="acciones" style="margin-top:18px">
              {cl.estado !== 'activo' && (
                <form method="post" action={`/estudio/clientes/${cl.id}/estado`}>
                  <input type="hidden" name="estado" value="activo" />
                  <button class="boton chico" type="submit">
                    {cl.estado === 'pendiente' ? 'Aprobar cuenta' : 'Rehabilitar'}
                  </button>
                </form>
              )}
              {cl.estado !== 'bloqueado' && (
                <form method="post" action={`/estudio/clientes/${cl.id}/estado`}>
                  <input type="hidden" name="estado" value="bloqueado" />
                  <button class="boton chico peligro" type="submit">
                    Bloquear
                  </button>
                </form>
              )}
            </div>
            {cl.estado === 'pendiente' && (
              <p class="ayuda" style="margin-top:12px">
                Antes de aprobar, confirme que el DNI/CUIT corresponde a un cliente del estudio.
              </p>
            )}
          </div>

          <h2 id="mensajes">Mensajes</h2>
          <div class="mensajes">
            {msjs.results.length === 0 && <p class="vacio">Sin mensajes.</p>}
            {msjs.results.map((x) => (
              <div class={`mensaje${x.autor === 'estudio' ? ' propio' : ''}`}>
                <span class="meta">
                  {x.autor_nombre} · {fechaHora(x.creado_en)}
                </span>
                {x.texto}
              </div>
            ))}
          </div>
          <form method="post" action={`/estudio/clientes/${cl.id}/mensajes`} class="tarjeta">
            <label for="texto">Responder</label>
            <textarea id="texto" name="texto" required maxlength={4000}></textarea>
            <p class="ayuda">El cliente recibe un aviso por email, sin el contenido del mensaje.</p>
            <button class="boton" type="submit">
              Enviar
            </button>
          </form>
        </div>

        <aside class="tarjeta">
          <h3>Expedientes que ve</h3>
          {vinc.results.length === 0 ? (
            <p class="vacio">Ninguno.</p>
          ) : (
            <ul class="docs">
              {vinc.results.map((e) => (
                <li>
                  <a href={`/estudio/expedientes/${e.id}`}>
                    {e.caratula} <small>({e.numero})</small>
                  </a>
                  <form method="post" action={`/estudio/clientes/${cl.id}/desvincular`}>
                    <input type="hidden" name="expediente" value={String(e.id)} />
                    <button class="boton-link" type="submit">
                      Quitar
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {todos.results.length > 0 && (
            <form method="post" action={`/estudio/clientes/${cl.id}/vincular`}>
              <label for="expediente">Agregar expediente</label>
              <select id="expediente" name="expediente" required>
                {todos.results.map((e) => (
                  <option value={String(e.id)}>
                    {e.caratula} ({e.numero})
                  </option>
                ))}
              </select>
              <button class="boton chico" type="submit" style="margin-top:12px">
                Vincular
              </button>
            </form>
          )}
          <p class="ayuda" style="margin-top:12px">
            <a href="/estudio/expedientes/nuevo">Cargar un expediente nuevo</a>
          </p>
        </aside>
      </div>
    </>
  );
});

r.post('/clientes/:id/estado', async (c) => {
  const id = Number(c.req.param('id'));
  const estado = txt((await c.req.parseBody()).estado);
  if (!['activo', 'bloqueado'].includes(estado)) return c.text('Estado inválido', 400);
  const cl = await c.env.DB.prepare('SELECT nombre, email, estado, aprobado_en FROM clientes WHERE id = ?')
    .bind(id)
    .first<{ nombre: string; email: string; estado: string; aprobado_en: string | null }>();
  if (!cl) return c.notFound();
  if (estado === 'activo') {
    await c.env.DB.prepare('UPDATE clientes SET estado = ?, aprobado_por = ?, aprobado_en = ? WHERE id = ?')
      .bind('activo', c.var.estudio, new Date().toISOString(), id)
      .run();
    if (!cl.aprobado_en) await enviarMail(c.env, { para: cl.email, ...plantillas.aprobada(cl.nombre, `${c.env.URL_BASE}/ingresar`) });
  } else {
    await c.env.DB.prepare("UPDATE clientes SET estado = 'bloqueado' WHERE id = ?").bind(id).run();
    await cerrarTodas(c.env.DB, id);
  }
  await auditar(c.env.DB, actor(c), estado === 'activo' ? 'cliente_aprobado' : 'cliente_bloqueado', `cliente:${id}`, ipDe(c));
  return c.redirect(`/estudio/clientes/${id}${estado === 'activo' ? '?m=aprobado' : ''}`, 303);
});

r.post('/clientes/:id/vincular', async (c) => {
  const id = Number(c.req.param('id'));
  const exp = Number((await c.req.parseBody()).expediente);
  await c.env.DB.prepare('INSERT OR IGNORE INTO cliente_expediente (cliente_id, expediente_id) SELECT ?, id FROM expedientes WHERE id = ?').bind(id, exp).run();
  await auditar(c.env.DB, actor(c), 'expediente_vinculado', `cliente:${id} expediente:${exp}`, ipDe(c));
  return c.redirect(c.req.header('referer')?.includes('/estudio/expedientes/') ? `/estudio/expedientes/${exp}` : `/estudio/clientes/${id}`, 303);
});

r.post('/clientes/:id/desvincular', async (c) => {
  const id = Number(c.req.param('id'));
  const exp = Number((await c.req.parseBody()).expediente);
  await c.env.DB.prepare('DELETE FROM cliente_expediente WHERE cliente_id = ? AND expediente_id = ?').bind(id, exp).run();
  await auditar(c.env.DB, actor(c), 'expediente_desvinculado', `cliente:${id} expediente:${exp}`, ipDe(c));
  return c.redirect(c.req.header('referer')?.includes('/estudio/expedientes/') ? `/estudio/expedientes/${exp}` : `/estudio/clientes/${id}`, 303);
});

r.post('/clientes/:id/mensajes', async (c) => {
  const id = Number(c.req.param('id'));
  const texto = txt((await c.req.parseBody()).texto, 4000);
  const cl = await c.env.DB.prepare('SELECT nombre, email FROM clientes WHERE id = ?').bind(id).first<{ nombre: string; email: string }>();
  if (!cl) return c.notFound();
  if (texto) {
    await c.env.DB.prepare("INSERT INTO mensajes (cliente_id, autor, autor_nombre, texto) VALUES (?, 'estudio', ?, ?)")
      .bind(id, 'Nolivo, Sansano & Asociados', texto)
      .run();
    await auditar(c.env.DB, actor(c), 'mensaje_respondido', `cliente:${id}`, ipDe(c));
    await enviarMail(c.env, { para: cl.email, ...plantillas.mensajeNuevo(cl.nombre, `${c.env.URL_BASE}/mensajes`) });
  }
  return c.redirect(`/estudio/clientes/${id}?m=respondido#mensajes`, 303);
});

// ---------- Expedientes ----------

type Exp = { id: number; numero: string; caratula: string; juzgado: string | null; estado: string; abogado: string | null; origen: string; actualizado_en: string };

r.get('/expedientes', async (c) => {
  const q = txt(c.req.query('q'), 100);
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, (SELECT COUNT(*) FROM cliente_expediente ce WHERE ce.expediente_id = e.id) AS clientes
     FROM expedientes e WHERE (? = '' OR e.caratula LIKE ? OR e.numero LIKE ?) ORDER BY e.actualizado_en DESC LIMIT 300`
  )
    .bind(q, `%${q}%`, `%${q}%`)
    .all<Exp & { clientes: number }>();
  return Panel(
    c,
    'Expedientes',
    '/estudio/expedientes',
    <>
      <div class="acciones" style="justify-content:space-between">
        <h1>Expedientes</h1>
        <a class="boton chico" href="/estudio/expedientes/nuevo">
          Cargar expediente
        </a>
      </div>
      <form method="get" class="acciones" style="margin:12px 0 18px">
        <input type="search" name="q" value={q} placeholder="Buscar por carátula o número" aria-label="Buscar" style="max-width:340px" />
        <button class="boton chico" type="submit">
          Buscar
        </button>
      </form>
      <div class="tabla">
        <table>
          <thead>
            <tr>
              <th>Número</th>
              <th>Carátula</th>
              <th>Estado</th>
              <th>Clientes</th>
              <th>Actualizado</th>
            </tr>
          </thead>
          <tbody>
            {results.map((e) => (
              <tr>
                <td>{e.numero}</td>
                <td>
                  <a href={`/estudio/expedientes/${e.id}`}>{e.caratula}</a>
                </td>
                <td>{e.estado}</td>
                <td>{e.clientes}</td>
                <td>{fecha(e.actualizado_en)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {results.length === 0 && <p class="vacio">No hay expedientes cargados.</p>}
    </>
  );
});

const FormExpediente = (p: { e?: Partial<Exp>; accion: string; boton: string }) => (
  <form method="post" action={p.accion} class="tarjeta">
    <label for="numero">Número</label>
    <input id="numero" name="numero" type="text" required maxlength={60} value={p.e?.numero ?? ''} />
    <label for="caratula">Carátula</label>
    <input id="caratula" name="caratula" type="text" required maxlength={300} value={p.e?.caratula ?? ''} />
    <label for="juzgado">Juzgado</label>
    <input id="juzgado" name="juzgado" type="text" maxlength={200} value={p.e?.juzgado ?? ''} />
    <label for="estado">Estado</label>
    <input id="estado" name="estado" type="text" required maxlength={80} value={p.e?.estado ?? 'En trámite'} />
    <label for="abogado">Abogado a cargo</label>
    <input id="abogado" name="abogado" type="text" maxlength={120} value={p.e?.abogado ?? ''} />
    <button class="boton" type="submit">
      {p.boton}
    </button>
  </form>
);

const datosExp = (b: Record<string, unknown>) => ({
  numero: txt(b.numero, 60),
  caratula: txt(b.caratula, 300),
  juzgado: txt(b.juzgado, 200) || null,
  estado: txt(b.estado, 80) || 'En trámite',
  abogado: txt(b.abogado, 120) || null,
});

r.get('/expedientes/nuevo', (c) =>
  Panel(
    c,
    'Cargar expediente',
    '/estudio/expedientes',
    <>
      <p class="miga">
        <a href="/estudio/expedientes">Expedientes</a> › Nuevo
      </p>
      <h1>Cargar expediente</h1>
      <div style="max-width:640px">
        <FormExpediente accion="/estudio/expedientes/nuevo" boton="Guardar" />
      </div>
    </>
  )
);

r.post('/expedientes/nuevo', async (c) => {
  const d = datosExp(await c.req.parseBody());
  if (!d.numero || !d.caratula) return c.text('Faltan datos', 400);
  const res = await c.env.DB.prepare('INSERT INTO expedientes (numero, caratula, juzgado, estado, abogado) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(d.numero, d.caratula, d.juzgado, d.estado, d.abogado)
    .first<{ id: number }>();
  await auditar(c.env.DB, actor(c), 'expediente_creado', `expediente:${res!.id}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${res!.id}`, 303);
});

r.get('/expedientes/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const db = c.env.DB;
  const e = await db.prepare('SELECT * FROM expedientes WHERE id = ?').bind(id).first<Exp>();
  if (!e) return c.notFound();
  const [movs, docs, clientes, otros] = await Promise.all([
    db.prepare('SELECT id, fecha, descripcion, cargado_por FROM movimientos WHERE expediente_id = ? ORDER BY fecha DESC, id DESC').bind(id).all<{ id: number; fecha: string; descripcion: string; cargado_por: string | null }>(),
    db.prepare('SELECT id, nombre, tamano, subido_por, subido_en FROM documentos WHERE expediente_id = ? ORDER BY subido_en DESC').bind(id).all<{ id: number; nombre: string; tamano: number; subido_por: string; subido_en: string }>(),
    db.prepare('SELECT c.id, c.nombre FROM clientes c JOIN cliente_expediente ce ON ce.cliente_id = c.id WHERE ce.expediente_id = ? ORDER BY c.nombre').bind(id).all<{ id: number; nombre: string }>(),
    db
      .prepare("SELECT id, nombre, documento FROM clientes WHERE estado = 'activo' AND id NOT IN (SELECT cliente_id FROM cliente_expediente WHERE expediente_id = ?) ORDER BY nombre")
      .bind(id)
      .all<{ id: number; nombre: string; documento: string }>(),
  ]);
  const hoy = new Date().toISOString().slice(0, 10);
  const m = c.req.query('m');
  return Panel(
    c,
    e.caratula,
    '/estudio/expedientes',
    <>
      <p class="miga">
        <a href="/estudio/expedientes">Expedientes</a> › {e.numero}
      </p>
      <h1>{e.caratula}</h1>
      {m === 'doc' && <Aviso tipo="ok">Documento subido.</Aviso>}
      {m === 'doc-error' && <Aviso tipo="error">El archivo no es válido. Formatos: PDF, Word, Excel, JPG o PNG, hasta 25 MB.</Aviso>}
      <div class="columnas">
        <div>
          <h2>Movimientos</h2>
          <form method="post" action={`/estudio/expedientes/${id}/movimientos`} class="tarjeta" style="margin-bottom:18px">
            <div style="display:grid;grid-template-columns:180px 1fr;gap:0 18px">
              <div>
                <label for="fecha">Fecha</label>
                <input id="fecha" name="fecha" type="date" required value={hoy} />
              </div>
              <div>
                <label for="descripcion">Descripción</label>
                <input id="descripcion" name="descripcion" type="text" required maxlength={1000} />
              </div>
            </div>
            <p class="ayuda">El cliente ve este texto tal cual. Use un lenguaje claro.</p>
            <button class="boton chico" type="submit" style="margin-top:12px">
              Agregar movimiento
            </button>
          </form>
          {movs.results.length === 0 ? (
            <p class="vacio">Sin movimientos.</p>
          ) : (
            <ol class="linea-tiempo">
              {movs.results.map((x) => (
                <li>
                  <time datetime={x.fecha}>
                    {fecha(x.fecha)}
                    {x.cargado_por && ` · ${x.cargado_por}`}
                  </time>
                  {x.descripcion}
                  <form method="post" action={`/estudio/movimientos/${x.id}/borrar`} style="display:inline;margin-left:10px">
                    <button class="boton-link" type="submit" style="font-size:.85rem">
                      Borrar
                    </button>
                  </form>
                </li>
              ))}
            </ol>
          )}

          <h2>Documentos</h2>
          <form method="post" action={`/estudio/expedientes/${id}/documentos`} enctype="multipart/form-data" class="tarjeta" style="margin-bottom:18px">
            <label for="archivo">Subir documento</label>
            <input id="archivo" name="archivo" type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.txt" />
            <p class="ayuda">Lo verán todos los clientes vinculados a este expediente. Hasta 25 MB.</p>
            <button class="boton chico" type="submit" style="margin-top:12px">
              Subir
            </button>
          </form>
          {docs.results.length === 0 ? (
            <p class="vacio">Sin documentos.</p>
          ) : (
            <ul class="docs">
              {docs.results.map((d) => (
                <li>
                  <span>
                    <a href={`/estudio/documentos/${d.id}`}>{d.nombre}</a>
                    <br />
                    <small>
                      {fechaHora(d.subido_en)} · {tamano(d.tamano)} · {d.subido_por}
                    </small>
                  </span>
                  <form method="post" action={`/estudio/documentos/${d.id}/borrar`}>
                    <button class="boton-link" type="submit">
                      Borrar
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside>
          <div class="tarjeta">
            <h3>Clientes que lo ven</h3>
            {clientes.results.length === 0 ? (
              <p class="vacio">Ninguno.</p>
            ) : (
              <ul class="docs">
                {clientes.results.map((x) => (
                  <li>
                    <a href={`/estudio/clientes/${x.id}`}>{x.nombre}</a>
                    <form method="post" action={`/estudio/clientes/${x.id}/desvincular`}>
                      <input type="hidden" name="expediente" value={String(id)} />
                      <button class="boton-link" type="submit">
                        Quitar
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            {otros.results.length > 0 && (
              <form method="post" action={`/estudio/expedientes/${id}/vincular`}>
                <label for="cliente">Agregar cliente</label>
                <select id="cliente" name="cliente" required>
                  {otros.results.map((x) => (
                    <option value={String(x.id)}>
                      {x.nombre} ({x.documento})
                    </option>
                  ))}
                </select>
                <button class="boton chico" type="submit" style="margin-top:12px">
                  Vincular
                </button>
              </form>
            )}
          </div>
          <h2>Datos</h2>
          <FormExpediente e={e} accion={`/estudio/expedientes/${id}`} boton="Guardar cambios" />
        </aside>
      </div>
    </>
  );
});

r.post('/expedientes/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const d = datosExp(await c.req.parseBody());
  if (!d.numero || !d.caratula) return c.text('Faltan datos', 400);
  await c.env.DB.prepare('UPDATE expedientes SET numero = ?, caratula = ?, juzgado = ?, estado = ?, abogado = ?, actualizado_en = ? WHERE id = ?')
    .bind(d.numero, d.caratula, d.juzgado, d.estado, d.abogado, new Date().toISOString(), id)
    .run();
  await auditar(c.env.DB, actor(c), 'expediente_editado', `expediente:${id}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${id}`, 303);
});

r.post('/expedientes/:id/vincular', async (c) => {
  const id = Number(c.req.param('id'));
  const cliente = Number((await c.req.parseBody()).cliente);
  await c.env.DB.prepare('INSERT OR IGNORE INTO cliente_expediente (cliente_id, expediente_id) SELECT id, ? FROM clientes WHERE id = ?').bind(id, cliente).run();
  await auditar(c.env.DB, actor(c), 'expediente_vinculado', `cliente:${cliente} expediente:${id}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${id}`, 303);
});

r.post('/expedientes/:id/movimientos', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.parseBody();
  const f = txt(b.fecha, 10);
  const desc = txt(b.descripcion, 1000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !desc) return c.redirect(`/estudio/expedientes/${id}`, 303);
  const ahora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO movimientos (expediente_id, fecha, descripcion, cargado_por) VALUES (?, ?, ?, ?)').bind(id, f, desc, c.var.estudio),
    c.env.DB.prepare('UPDATE expedientes SET actualizado_en = ? WHERE id = ?').bind(ahora, id),
  ]);
  await auditar(c.env.DB, actor(c), 'movimiento_agregado', `expediente:${id}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${id}`, 303);
});

r.post('/movimientos/:id/borrar', async (c) => {
  const id = Number(c.req.param('id'));
  const m = await c.env.DB.prepare('SELECT expediente_id FROM movimientos WHERE id = ?').bind(id).first<{ expediente_id: number }>();
  if (!m) return c.notFound();
  await c.env.DB.prepare('DELETE FROM movimientos WHERE id = ?').bind(id).run();
  await auditar(c.env.DB, actor(c), 'movimiento_borrado', `expediente:${m.expediente_id} movimiento:${id}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${m.expediente_id}`, 303);
});

// ---------- Documentos ----------

r.post('/expedientes/:id/documentos', async (c) => {
  const id = Number(c.req.param('id'));
  const existe = await c.env.DB.prepare('SELECT id FROM expedientes WHERE id = ?').bind(id).first();
  if (!existe) return c.notFound();
  const largo = Number(c.req.header('content-length') ?? 0);
  if (largo > MAX_DOC + 100_000) return c.redirect(`/estudio/expedientes/${id}?m=doc-error`, 303);
  const archivo = (await c.req.parseBody()).archivo;
  if (!(archivo instanceof File) || archivo.size === 0 || archivo.size > MAX_DOC) return c.redirect(`/estudio/expedientes/${id}?m=doc-error`, 303);
  const nombre = archivo.name.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 200);
  const ext = nombre.split('.').pop()?.toLowerCase() ?? '';
  const mime = TIPOS_DOC[ext];
  if (!mime) return c.redirect(`/estudio/expedientes/${id}?m=doc-error`, 303);
  const clave = `expedientes/${id}/${crypto.randomUUID()}.${ext}`;
  await c.env.DOCS.put(clave, archivo.stream(), { httpMetadata: { contentType: mime } });
  await c.env.DB.prepare('INSERT INTO documentos (expediente_id, nombre, r2_clave, tipo_mime, tamano, subido_por) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, nombre, clave, mime, archivo.size, c.var.estudio)
    .run();
  await auditar(c.env.DB, actor(c), 'documento_subido', `expediente:${id} ${nombre}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${id}?m=doc`, 303);
});

r.get('/documentos/:id', async (c) => {
  const d = await c.env.DB.prepare('SELECT nombre, r2_clave, tipo_mime FROM documentos WHERE id = ?')
    .bind(Number(c.req.param('id')))
    .first<{ nombre: string; r2_clave: string; tipo_mime: string }>();
  if (!d) return c.notFound();
  const obj = await c.env.DOCS.get(d.r2_clave);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      'Content-Type': d.tipo_mime,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.nombre)}`,
      'Cache-Control': 'private, no-store',
    },
  });
});

r.post('/documentos/:id/borrar', async (c) => {
  const id = Number(c.req.param('id'));
  const d = await c.env.DB.prepare('SELECT expediente_id, r2_clave, nombre FROM documentos WHERE id = ?')
    .bind(id)
    .first<{ expediente_id: number; r2_clave: string; nombre: string }>();
  if (!d) return c.notFound();
  await c.env.DOCS.delete(d.r2_clave);
  await c.env.DB.prepare('DELETE FROM documentos WHERE id = ?').bind(id).run();
  await auditar(c.env.DB, actor(c), 'documento_borrado', `expediente:${d.expediente_id} ${d.nombre}`, ipDe(c));
  return c.redirect(`/estudio/expedientes/${d.expediente_id}`, 303);
});

// ---------- Auditoría ----------

r.get('/auditoria', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT fecha, actor, accion, detalle, ip FROM auditoria ORDER BY id DESC LIMIT 300').all<{
    fecha: string;
    actor: string;
    accion: string;
    detalle: string | null;
    ip: string | null;
  }>();
  return Panel(
    c,
    'Auditoría',
    '/estudio/auditoria',
    <>
      <h1>Registro de auditoría</h1>
      <p class="ayuda">Últimos 300 eventos: ingresos, descargas, aprobaciones y cambios.</p>
      <div class="tabla" style="margin-top:14px">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Quién</th>
              <th>Acción</th>
              <th>Detalle</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {results.map((a) => (
              <tr>
                <td>{fechaHora(a.fecha)}</td>
                <td>{a.actor}</td>
                <td>{a.accion.replace(/_/g, ' ')}</td>
                <td>{a.detalle ?? ''}</td>
                <td>{a.ip ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
});

export default r;
