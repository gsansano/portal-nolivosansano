// Registro, ingreso, verificación de email y recuperación de contraseña.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { App } from '../tipos';
import { Pagina, Aviso, Csrf } from '../vistas/base';
import {
  hashClave,
  verificarClave,
  validarClave,
  emailValido,
  tokenAleatorio,
  sha256,
  superaLimite,
  registrarIntento,
  auditar,
  ipDe,
} from '../seguridad';
import { iniciarSesion, cerrarSesion, cerrarTodas, requiereSesion } from '../sesion';
import { enviarMail, plantillas } from '../correo';

const r = new Hono<App>();

const Acceso = (p: { titulo: string; children?: any }) => (
  <Pagina titulo={p.titulo} completo>
    <div class="acceso">
      <div class="tarjeta">
        {p.children}
      </div>
    </div>
  </Pagina>
);

const texto = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function crearToken(db: D1Database, clienteId: number, tipo: 'verificacion' | 'recuperacion', horas: number) {
  const token = tokenAleatorio();
  // Un solo token vigente por tipo.
  await db.prepare('DELETE FROM tokens_email WHERE cliente_id = ? AND tipo = ?').bind(clienteId, tipo).run();
  await db
    .prepare('INSERT INTO tokens_email (token_hash, cliente_id, tipo, vence_en) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), clienteId, tipo, new Date(Date.now() + horas * 3_600_000).toISOString())
    .run();
  return token;
}

async function usarToken(db: D1Database, token: string, tipo: string, consumir: boolean) {
  const hash = await sha256(token);
  const fila = await db
    .prepare('SELECT cliente_id, vence_en, usado_en FROM tokens_email WHERE token_hash = ? AND tipo = ?')
    .bind(hash, tipo)
    .first<{ cliente_id: number; vence_en: string; usado_en: string | null }>();
  if (!fila || fila.usado_en || fila.vence_en < new Date().toISOString()) return null;
  if (consumir) await db.prepare('UPDATE tokens_email SET usado_en = ? WHERE token_hash = ?').bind(new Date().toISOString(), hash).run();
  return fila.cliente_id;
}

// ---------- Ingreso ----------

const FormIngreso = (p: { error?: string; aviso?: string; email?: string }) => (
  <Acceso titulo="Ingresar">
    <h1>Ingresar al portal</h1>
    <p class="ayuda" style="margin-bottom:12px">
      Consulte el estado de sus expedientes, sus documentos y sus mensajes con el estudio.
    </p>
    {p.aviso && <Aviso tipo="ok">{p.aviso}</Aviso>}
    {p.error && <Aviso tipo="error">{p.error}</Aviso>}
    <form method="post" action="/ingresar">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required value={p.email ?? ''} />
      <label for="clave">Contraseña</label>
      <input id="clave" name="clave" type="password" autocomplete="current-password" required />
      <button class="boton ancho" type="submit">
        Ingresar
      </button>
    </form>
    <div class="enlaces">
      <a href="/registro">¿Primera vez? Regístrese</a>
      <a href="/recuperar">Olvidé mi contraseña</a>
    </div>
    <div class="enlaces segunda">
      <a href="/estudio" title="Acceso para los abogados del estudio">Ingreso miembros</a>
      <a href="mailto:estudio@nolivosansano.com?subject=Problema%20con%20el%20portal%20de%20clientes">Reportar un problema</a>
    </div>
  </Acceso>
);

r.get('/ingresar', (c) => {
  if (c.var.cliente) return c.redirect('/inicio');
  const msj: Record<string, string> = {
    salio: 'Cerró su sesión.',
    clave: 'Su contraseña se actualizó. Ya puede ingresar.',
    verificado: 'Su email quedó confirmado. Ya puede ingresar.',
  };
  return c.html(<FormIngreso aviso={msj[c.req.query('m') ?? '']} />);
});

r.post('/ingresar', async (c) => {
  const b = await c.req.parseBody();
  const email = texto(b.email, 254).toLowerCase();
  const clave = typeof b.clave === 'string' ? b.clave : '';
  const ip = ipDe(c);
  const error = 'Email o contraseña incorrectos.';

  if ((await superaLimite(c.env.DB, `ip:${ip}`, 20, 15)) || (await superaLimite(c.env.DB, `email:${email}`, 5, 15))) {
    return c.html(<FormIngreso email={email} error="Demasiados intentos. Espere 15 minutos y vuelva a probar." />, 429);
  }
  const cl = await c.env.DB.prepare('SELECT id, clave_hash, estado FROM clientes WHERE email = ?')
    .bind(email)
    .first<{ id: number; clave_hash: string; estado: string }>();
  const ok = await verificarClave(clave, cl?.clave_hash ?? null);
  if (!cl || !ok) {
    await registrarIntento(c.env.DB, `ip:${ip}`, `email:${email}`);
    if (cl) await auditar(c.env.DB, `cliente:${cl.id}`, 'ingreso_fallido', undefined, ip);
    return c.html(<FormIngreso email={email} error={error} />, 401);
  }
  if (cl.estado === 'bloqueado') {
    await auditar(c.env.DB, `cliente:${cl.id}`, 'ingreso_bloqueado', undefined, ip);
    return c.html(<FormIngreso email={email} error="Su cuenta no está habilitada. Comuníquese con el estudio." />, 403);
  }
  await cerrarSesion(c); // por si había otra sesión en este navegador
  await iniciarSesion(c, cl.id);
  await c.env.DB.prepare('UPDATE clientes SET ultimo_ingreso = ? WHERE id = ?').bind(new Date().toISOString(), cl.id).run();
  await auditar(c.env.DB, `cliente:${cl.id}`, 'ingreso', undefined, ip);
  return c.redirect('/inicio', 303);
});

r.post('/salir', requiereSesion, async (c) => {
  await auditar(c.env.DB, `cliente:${c.var.cliente!.id}`, 'salida', undefined, ipDe(c));
  await cerrarSesion(c);
  return c.redirect('/ingresar?m=salio', 303);
});

// ---------- Registro ----------

type DatosRegistro = { nombre?: string; email?: string; documento?: string; telefono?: string };

const FormRegistro = (p: { error?: string; d?: DatosRegistro }) => (
  <Acceso titulo="Registrarse">
    <h1>Crear su cuenta</h1>
    <p class="ayuda">
      Una vez que confirme su email, el estudio verificará sus datos y habilitará su acceso a sus expedientes.
    </p>
    {p.error && <Aviso tipo="error">{p.error}</Aviso>}
    <form method="post" action="/registro">
      <label for="nombre">Nombre y apellido o razón social</label>
      <input id="nombre" name="nombre" type="text" autocomplete="name" required maxlength={120} value={p.d?.nombre ?? ''} />
      <label for="documento">DNI o CUIT</label>
      <input id="documento" name="documento" type="text" inputmode="numeric" required maxlength={20} value={p.d?.documento ?? ''} />
      <p class="ayuda">Lo usamos solo para identificarlo y vincular sus expedientes.</p>
      <label for="telefono">Teléfono (opcional)</label>
      <input id="telefono" name="telefono" type="tel" autocomplete="tel" maxlength={30} value={p.d?.telefono ?? ''} />
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required maxlength={254} value={p.d?.email ?? ''} />
      <label for="clave">Contraseña</label>
      <input id="clave" name="clave" type="password" autocomplete="new-password" required minlength={10} />
      <p class="ayuda">Al menos 10 caracteres. Le recomendamos una frase fácil de recordar.</p>
      <label for="clave2">Repita la contraseña</label>
      <input id="clave2" name="clave2" type="password" autocomplete="new-password" required minlength={10} />
      <label style="font-weight:400;display:flex;gap:8px;align-items:flex-start">
        <input type="checkbox" name="acepto" value="si" required style="margin-top:5px" />
        <span>
          Leí la <a href="https://nolivosansano.com.ar/privacidad.html">política de privacidad</a> y acepto que el estudio trate mis datos para
          brindarme este servicio.
        </span>
      </label>
      <button class="boton ancho" type="submit">
        Registrarme
      </button>
    </form>
    <div class="enlaces">
      <a href="/ingresar">Ya tengo cuenta</a>
    </div>
  </Acceso>
);

const Revise = (p: { email: string }) => (
  <Acceso titulo="Revise su email">
    <h1>Revise su email</h1>
    <p>
      Si los datos son correctos, enviamos un enlace de confirmación a <strong>{p.email}</strong>. Ábralo para continuar. Si no lo ve en unos
      minutos, revise la carpeta de correo no deseado.
    </p>
    <div class="enlaces">
      <a href="/ingresar">Volver al ingreso</a>
    </div>
  </Acceso>
);

r.get('/registro', (c) => (c.var.cliente ? c.redirect('/inicio') : c.html(<FormRegistro />)));

r.post('/registro', async (c) => {
  const b = await c.req.parseBody();
  const d: DatosRegistro = {
    nombre: texto(b.nombre, 120),
    email: texto(b.email, 254).toLowerCase(),
    documento: texto(b.documento, 20).replace(/[^\d-]/g, ''),
    telefono: texto(b.telefono, 30),
  };
  const clave = typeof b.clave === 'string' ? b.clave : '';
  const ip = ipDe(c);

  if (await superaLimite(c.env.DB, `registro:${ip}`, 5, 60))
    return c.html(<FormRegistro d={d} error="Demasiados registros desde esta conexión. Intente más tarde." />, 429);
  let error: string | null = null;
  if (!d.nombre || d.nombre.length < 3) error = 'Ingrese su nombre completo.';
  else if (!d.documento || d.documento.replace(/\D/g, '').length < 7) error = 'Ingrese un DNI o CUIT válido.';
  else if (!emailValido(d.email!)) error = 'Ingrese un email válido.';
  else if (clave !== b.clave2) error = 'Las contraseñas no coinciden.';
  else if (b.acepto !== 'si') error = 'Debe aceptar la política de privacidad.';
  else error = validarClave(clave, d.email!);
  if (error) return c.html(<FormRegistro d={d} error={error} />, 400);

  await registrarIntento(c.env.DB, `registro:${ip}`);
  const existente = await c.env.DB.prepare('SELECT id FROM clientes WHERE email = ?').bind(d.email).first<{ id: number }>();
  if (existente) {
    // No revelamos que el email existe: avisamos al titular por email.
    const token = await crearToken(c.env.DB, existente.id, 'recuperacion', 1);
    await enviarMail(c.env, { para: d.email!, ...plantillas.yaRegistrado(`${c.env.URL_BASE}/recuperar/nueva?t=${token}`) });
    return c.html(<Revise email={d.email!} />);
  }
  const res = await c.env.DB.prepare('INSERT INTO clientes (email, nombre, documento, telefono, clave_hash) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(d.email, d.nombre, d.documento, d.telefono || null, await hashClave(clave))
    .first<{ id: number }>();
  const id = res!.id;
  await auditar(c.env.DB, `cliente:${id}`, 'registro', d.email, ip);
  const token = await crearToken(c.env.DB, id, 'verificacion', 24);
  await enviarMail(c.env, { para: d.email!, ...plantillas.verificacion(d.nombre!, `${c.env.URL_BASE}/verificar?t=${token}`) });
  return c.html(<Revise email={d.email!} />);
});

// ---------- Verificación de email ----------

r.get('/verificar', async (c) => {
  const id = await usarToken(c.env.DB, c.req.query('t') ?? '', 'verificacion', true);
  if (!id)
    return c.html(
      <Acceso titulo="Enlace vencido">
        <h1>El enlace no es válido</h1>
        <p>Puede haber vencido o ya haberse usado. Ingrese con su email y contraseña para pedir uno nuevo.</p>
        <a class="boton" href="/ingresar">
          Ir al ingreso
        </a>
      </Acceso>,
      400
    );
  await c.env.DB.prepare('UPDATE clientes SET email_verificado_en = ? WHERE id = ? AND email_verificado_en IS NULL')
    .bind(new Date().toISOString(), id)
    .run();
  await auditar(c.env.DB, `cliente:${id}`, 'email_verificado', undefined, ipDe(c));
  const cl = await c.env.DB.prepare('SELECT nombre, email, documento FROM clientes WHERE id = ?').bind(id).first<{ nombre: string; email: string; documento: string }>();
  if (c.env.AVISOS_EMAIL && cl)
    await enviarMail(c.env, {
      para: c.env.AVISOS_EMAIL,
      ...plantillas.avisoEstudio(
        `Nuevo cliente para aprobar: ${cl.nombre}`,
        `${cl.nombre} (${cl.email}, DNI/CUIT ${cl.documento}) se registró y confirmó su email. Revise sus datos y apruebe la cuenta en el panel.`,
        `${c.env.URL_BASE}/estudio/clientes/${id}`
      ),
    });
  return c.redirect('/ingresar?m=verificado', 303);
});

r.post('/reenviar-verificacion', requiereSesion, async (c) => {
  const cl = c.var.cliente!;
  if (!cl.email_verificado_en && !(await superaLimite(c.env.DB, `reenvio:${cl.id}`, 3, 60))) {
    await registrarIntento(c.env.DB, `reenvio:${cl.id}`);
    const token = await crearToken(c.env.DB, cl.id, 'verificacion', 24);
    await enviarMail(c.env, { para: cl.email, ...plantillas.verificacion(cl.nombre, `${c.env.URL_BASE}/verificar?t=${token}`) });
  }
  return c.redirect('/pendiente?m=reenviado', 303);
});

// ---------- Recuperación de contraseña ----------

r.get('/recuperar', (c) =>
  c.html(
    <Acceso titulo="Recuperar contraseña">
      <h1>Recuperar contraseña</h1>
      <p>Ingrese su email y le enviaremos un enlace para elegir una contraseña nueva.</p>
      <form method="post" action="/recuperar">
        <label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required />
        <button class="boton ancho" type="submit">
          Enviar enlace
        </button>
      </form>
      <div class="enlaces">
        <a href="/ingresar">Volver al ingreso</a>
      </div>
    </Acceso>
  )
);

r.post('/recuperar', async (c) => {
  const b = await c.req.parseBody();
  const email = texto(b.email, 254).toLowerCase();
  const ip = ipDe(c);
  const limitado = (await superaLimite(c.env.DB, `recuperar:${email}`, 3, 60)) || (await superaLimite(c.env.DB, `recuperar-ip:${ip}`, 10, 60));
  if (!limitado && emailValido(email)) {
    await registrarIntento(c.env.DB, `recuperar:${email}`, `recuperar-ip:${ip}`);
    const cl = await c.env.DB.prepare("SELECT id, nombre FROM clientes WHERE email = ? AND estado != 'bloqueado'").bind(email).first<{ id: number; nombre: string }>();
    if (cl) {
      const token = await crearToken(c.env.DB, cl.id, 'recuperacion', 1);
      await enviarMail(c.env, { para: email, ...plantillas.recuperacion(cl.nombre, `${c.env.URL_BASE}/recuperar/nueva?t=${token}`) });
      await auditar(c.env.DB, `cliente:${cl.id}`, 'recuperacion_pedida', undefined, ip);
    }
  }
  return c.html(<Revise email={email} />);
});

const FormNueva = (p: { token: string; error?: string }) => (
  <Acceso titulo="Nueva contraseña">
    <h1>Elija una contraseña nueva</h1>
    {p.error && <Aviso tipo="error">{p.error}</Aviso>}
    <form method="post" action="/recuperar/nueva">
      <input type="hidden" name="t" value={p.token} />
      <label for="clave">Contraseña nueva</label>
      <input id="clave" name="clave" type="password" autocomplete="new-password" required minlength={10} />
      <p class="ayuda">Al menos 10 caracteres.</p>
      <label for="clave2">Repita la contraseña</label>
      <input id="clave2" name="clave2" type="password" autocomplete="new-password" required minlength={10} />
      <button class="boton ancho" type="submit">
        Guardar
      </button>
    </form>
  </Acceso>
);

const EnlaceInvalido = () => (
  <Acceso titulo="Enlace vencido">
    <h1>El enlace no es válido</h1>
    <p>Puede haber vencido o ya haberse usado.</p>
    <a class="boton" href="/recuperar">
      Pedir uno nuevo
    </a>
  </Acceso>
);

r.get('/recuperar/nueva', async (c) => {
  const t = c.req.query('t') ?? '';
  if (!(await usarToken(c.env.DB, t, 'recuperacion', false))) return c.html(<EnlaceInvalido />, 400);
  return c.html(<FormNueva token={t} />);
});

r.post('/recuperar/nueva', async (c) => {
  const b = await c.req.parseBody();
  const t = texto(b.t, 100);
  const clave = typeof b.clave === 'string' ? b.clave : '';
  const id = await usarToken(c.env.DB, t, 'recuperacion', false);
  if (!id) return c.html(<EnlaceInvalido />, 400);
  const cl = await c.env.DB.prepare('SELECT email FROM clientes WHERE id = ?').bind(id).first<{ email: string }>();
  const error = clave !== b.clave2 ? 'Las contraseñas no coinciden.' : validarClave(clave, cl!.email);
  if (error) return c.html(<FormNueva token={t} error={error} />, 400);
  await usarToken(c.env.DB, t, 'recuperacion', true);
  // Recuperar por email también prueba que el email es suyo.
  await c.env.DB.prepare('UPDATE clientes SET clave_hash = ?, email_verificado_en = COALESCE(email_verificado_en, ?) WHERE id = ?')
    .bind(await hashClave(clave), new Date().toISOString(), id)
    .run();
  await cerrarTodas(c.env.DB, id);
  await auditar(c.env.DB, `cliente:${id}`, 'clave_restablecida', undefined, ipDe(c));
  return c.redirect('/ingresar?m=clave', 303);
});

// ---------- Cuenta pendiente ----------

r.get('/pendiente', requiereSesion, (c: Context<App>) => {
  const cl = c.var.cliente!;
  if (cl.email_verificado_en && cl.estado === 'activo') return c.redirect('/inicio');
  return c.html(
    <Pagina titulo="Cuenta pendiente" nav={[]} salir="/salir" csrf={c.var.csrf} completo>
      <div class="acceso">
        <div class="tarjeta">
          {!cl.email_verificado_en ? (
            <>
              <h1>Confirme su email</h1>
              {c.req.query('m') === 'reenviado' && <Aviso tipo="ok">Le enviamos un nuevo enlace.</Aviso>}
              <p>
                Le enviamos un enlace a <strong>{cl.email}</strong>. Ábralo para confirmar su dirección.
              </p>
              <form method="post" action="/reenviar-verificacion">
                <Csrf valor={c.var.csrf} />
                <button class="boton secundario" type="submit">
                  Reenviar el enlace
                </button>
              </form>
            </>
          ) : (
            <>
              <h1>Estamos revisando su solicitud</h1>
              <p>
                Gracias, {cl.nombre}. Su email ya está confirmado. El estudio verificará sus datos y le avisaremos por email cuando su cuenta esté
                habilitada.
              </p>
              <p class="ayuda">
                Si lo necesita con urgencia, comuníquese al <a href="tel:+542996272282">+54 299 627-2282</a>.
              </p>
            </>
          )}
        </div>
      </div>
    </Pagina>
  );
});

export default r;
