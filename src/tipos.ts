export type Env = {
  DB: D1Database;
  DOCS: R2Bucket;
  ASSETS: Fetcher;
  ENTORNO: string; // 'produccion' | 'desarrollo'
  URL_BASE: string;
  MAIL_REMITENTE: string;
  MAIL_PROVEEDOR: string; // 'resend' | 'consola'
  AVISOS_EMAIL?: string; // a quién avisar de registros nuevos y mensajes
  RESEND_API_KEY?: string;
  ACCESS_TEAM_DOMAIN: string; // p. ej. nolivosansano.cloudflareaccess.com
  ACCESS_AUD: string;
  DEV_EMAIL_ESTUDIO?: string;
};

export type Cliente = {
  id: number;
  email: string;
  nombre: string;
  documento: string | null;
  telefono: string | null;
  estado: 'pendiente' | 'activo' | 'bloqueado';
  email_verificado_en: string | null;
};

export type Vars = {
  cliente?: Cliente;
  csrf?: string;
  estudio?: string; // email del abogado autenticado por Cloudflare Access
};

export type App = { Bindings: Env; Variables: Vars };
