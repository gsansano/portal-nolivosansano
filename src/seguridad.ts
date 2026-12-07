import type { MiddlewareHandler } from 'hono';
import type { App } from './tipos';

const enc = new TextEncoder();

// Workers limita PBKDF2 a 100.000 iteraciones.
const ITERACIONES = 100_000;

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function deB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export function tokenAleatorio(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(texto: string): Promise<string> {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(texto)));
}

export function igualesTiempoConstante(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let r = 0;
  for (let i = 0; i < x.length; i++) r |= x[i] ^ y[i];
  return r === 0;
}

async function derivar(clave: string, sal: Uint8Array, iteraciones: number): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(clave.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteraciones }, k, 256);
  return b64url(bits);
}

export async function hashClave(clave: string): Promise<string> {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERACIONES}$${b64url(sal)}$${await derivar(clave, sal, ITERACIONES)}`;
}

// Hash ficticio para que un email inexistente tarde lo mismo que uno real.
const HASH_FICTICIO = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export async function verificarClave(clave: string, guardado: string | null): Promise<boolean> {
  const [alg, it, sal, hash] = (guardado ?? HASH_FICTICIO).split('$');
  if (alg !== 'pbkdf2') return false;
  const calculado = await derivar(clave, deB64url(sal), Number(it));
  return guardado !== null && igualesTiempoConstante(calculado, hash);
}

// Reglas mínimas de contraseña. Devuelve el error o null.
export function validarClave(clave: string, email: string): string | null {
  if (clave.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (clave.length > 200) return 'La contraseña es demasiado larga.';
  if (clave.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4)
    return 'La contraseña no puede contener su email.';
  if (/^(.)\1+$/.test(clave) || /^(0123456789|1234567890|qwertyuiop)/i.test(clave))
    return 'Elija una contraseña menos predecible.';
  return null;
}

export const emailValido = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

export function ipDe(c: { req: { header: (n: string) => string | undefined } }): string {
  return c.req.header('cf-connecting-ip') ?? 'local';
}

// Encabezados de seguridad. El portal no usa JavaScript propio ni de terceros.
export const encabezados: MiddlewareHandler<App> = async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  );
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (c.env.ENTORNO === 'produccion') h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  h.set('X-Robots-Tag', 'noindex, nofollow');
};

// Rechaza cualquier POST que no venga de este mismo sitio (protección CSRF básica).
export const mismoOrigen: MiddlewareHandler<App> = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const esperado = new URL(c.req.url).origin;
    const origen = c.req.header('origin');
    const sitio = c.req.header('sec-fetch-site');
    if (origen ? origen !== esperado : sitio && sitio !== 'same-origin') {
      return c.text('Solicitud rechazada.', 403);
    }
  }
  await next();
};

// Límite de intentos: cuenta eventos de una clave en una ventana de minutos.
export async function superaLimite(db: D1Database, clave: string, max: number, minutos: number): Promise<boolean> {
  const desde = new Date(Date.now() - minutos * 60_000).toISOString();
  const r = await db.prepare('SELECT COUNT(*) AS n FROM intentos WHERE clave = ? AND fecha > ?').bind(clave, desde).first<{ n: number }>();
  return (r?.n ?? 0) >= max;
}

export async function registrarIntento(db: D1Database, ...claves: string[]) {
  const ahora = new Date().toISOString();
  await db.batch(claves.map((k) => db.prepare('INSERT INTO intentos (clave, fecha) VALUES (?, ?)').bind(k, ahora)));
}

export async function auditar(db: D1Database, actor: string, accion: string, detalle?: string, ip?: string) {
  await db.prepare('INSERT INTO auditoria (actor, accion, detalle, ip) VALUES (?, ?, ?, ?)').bind(actor, accion, detalle ?? null, ip ?? null).run();
}
