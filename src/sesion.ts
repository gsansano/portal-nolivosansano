import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { App, Cliente } from './tipos';
import { sha256, tokenAleatorio, ipDe } from './seguridad';

const INACTIVIDAD_MIN = 60; // la sesión vence tras 1 hora sin uso
const MAXIMO_HORAS = 12; // y como máximo a las 12 horas

const nombreCookie = (c: Context<App>) => (c.env.ENTORNO === 'produccion' ? '__Host-sesion' : 'sesion');

export async function iniciarSesion(c: Context<App>, clienteId: number) {
  const token = tokenAleatorio();
  const ahora = Date.now();
  await c.env.DB.prepare(
    'INSERT INTO sesiones (token_hash, cliente_id, csrf, creada_en, vence_en, vence_max, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      await sha256(token),
      clienteId,
      tokenAleatorio(18),
      new Date(ahora).toISOString(),
      new Date(ahora + INACTIVIDAD_MIN * 60_000).toISOString(),
      new Date(ahora + MAXIMO_HORAS * 3_600_000).toISOString(),
      ipDe(c),
      (c.req.header('user-agent') ?? '').slice(0, 200)
    )
    .run();
  setCookie(c, nombreCookie(c), token, {
    path: '/',
    httpOnly: true,
    secure: c.env.ENTORNO === 'produccion',
    sameSite: 'Lax',
    maxAge: MAXIMO_HORAS * 3600,
  });
}

export async function cerrarSesion(c: Context<App>) {
  const token = getCookie(c, nombreCookie(c));
  if (token) await c.env.DB.prepare('DELETE FROM sesiones WHERE token_hash = ?').bind(await sha256(token)).run();
  deleteCookie(c, nombreCookie(c), { path: '/', secure: c.env.ENTORNO === 'produccion' });
}

export async function cerrarTodas(db: D1Database, clienteId: number) {
  await db.prepare('DELETE FROM sesiones WHERE cliente_id = ?').bind(clienteId).run();
}

// Carga el cliente de la sesión (si hay) en c.var.cliente y renueva la inactividad.
export const cargarSesion: MiddlewareHandler<App> = async (c, next) => {
  const token = getCookie(c, nombreCookie(c));
  if (token) {
    const hash = await sha256(token);
    const ahora = new Date().toISOString();
    const fila = await c.env.DB.prepare(
      `SELECT s.csrf, s.vence_en, s.vence_max, c.id, c.email, c.nombre, c.documento, c.telefono, c.estado, c.email_verificado_en
       FROM sesiones s JOIN clientes c ON c.id = s.cliente_id WHERE s.token_hash = ?`
    )
      .bind(hash)
      .first<Cliente & { csrf: string; vence_en: string; vence_max: string }>();
    if (fila && fila.vence_en > ahora && fila.vence_max > ahora && fila.estado !== 'bloqueado') {
      const { csrf, vence_en, vence_max, ...cliente } = fila;
      c.set('cliente', cliente);
      c.set('csrf', csrf);
      await c.env.DB.prepare('UPDATE sesiones SET vence_en = ? WHERE token_hash = ?')
        .bind(new Date(Date.now() + INACTIVIDAD_MIN * 60_000).toISOString(), hash)
        .run();
    } else if (fila) {
      await c.env.DB.prepare('DELETE FROM sesiones WHERE token_hash = ?').bind(hash).run();
    }
  }
  await next();
};

// Exige sesión. Además verifica el token CSRF en los POST.
export const requiereSesion: MiddlewareHandler<App> = async (c, next) => {
  if (!c.var.cliente) return c.redirect('/ingresar');
  if (c.req.method === 'POST') {
    const ct = c.req.header('content-type') ?? '';
    const body = ct.includes('form') ? await c.req.parseBody() : {};
    if (body['csrf'] !== c.var.csrf) return c.text('La sesión expiró. Vuelva a cargar la página.', 403);
  }
  await next();
};

// Exige además email verificado y cuenta aprobada por el estudio.
export const requiereActivo: MiddlewareHandler<App> = async (c, next) => {
  const cl = c.var.cliente!;
  if (!cl.email_verificado_en || cl.estado !== 'activo') return c.redirect('/pendiente');
  await next();
};
