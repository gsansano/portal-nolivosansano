import type { MiddlewareHandler } from 'hono';
import type { App } from './tipos';
import { deB64url } from './seguridad';

// Verificación del JWT de Cloudflare Access para el panel del estudio.
// Access se configura para pedir login con las cuentas Microsoft 365 del estudio;
// aun así el Worker valida la firma para no depender solo de la configuración.

type Jwk = JsonWebKey & { kid: string };
let cacheClaves: { claves: Jwk[]; hasta: number } | null = null;

async function clavesAccess(dominio: string): Promise<Jwk[]> {
  if (cacheClaves && cacheClaves.hasta > Date.now()) return cacheClaves.claves;
  const r = await fetch(`https://${dominio}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('No se pudieron obtener las claves de Access');
  const { keys } = (await r.json()) as { keys: Jwk[] };
  cacheClaves = { claves: keys, hasta: Date.now() + 3_600_000 };
  return keys;
}

async function verificarJwt(jwt: string, dominio: string, aud: string): Promise<string | null> {
  const partes = jwt.split('.');
  if (partes.length !== 3) return null;
  const dec = new TextDecoder();
  const cab = JSON.parse(dec.decode(deB64url(partes[0])));
  const datos = JSON.parse(dec.decode(deB64url(partes[1])));
  if (cab.alg !== 'RS256') return null;
  const jwk = (await clavesAccess(dominio)).find((k) => k.kid === cab.kid);
  if (!jwk) return null;
  const clave = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    clave,
    deB64url(partes[2]),
    new TextEncoder().encode(`${partes[0]}.${partes[1]}`)
  );
  const ahora = Date.now() / 1000;
  const auds: string[] = Array.isArray(datos.aud) ? datos.aud : [datos.aud];
  if (!ok || !auds.includes(aud) || datos.iss !== `https://${dominio}` || !(datos.exp > ahora)) return null;
  return typeof datos.email === 'string' ? datos.email.toLowerCase() : null;
}

export const requiereEstudio: MiddlewareHandler<App> = async (c, next) => {
  let email: string | null = null;
  if (c.env.ENTORNO === 'desarrollo' && c.env.DEV_EMAIL_ESTUDIO) {
    email = c.env.DEV_EMAIL_ESTUDIO;
  } else if (c.env.ACCESS_TEAM_DOMAIN && c.env.ACCESS_AUD) {
    const jwt = c.req.header('cf-access-jwt-assertion');
    if (jwt) {
      try {
        email = await verificarJwt(jwt, c.env.ACCESS_TEAM_DOMAIN, c.env.ACCESS_AUD);
      } catch {
        email = null;
      }
    }
  }
  // Solo cuentas del estudio, aunque Access estuviera mal configurado.
  if (!email || !/@nolivosansano\.com(\.ar)?$/.test(email)) return c.text('Acceso restringido al estudio.', 403);
  c.set('estudio', email);
  await next();
};
