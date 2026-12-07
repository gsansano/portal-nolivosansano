import type { Env } from './tipos';

type Mail = { para: string; asunto: string; texto: string };

// Envío de emails. En desarrollo se imprimen en la consola.
export async function enviarMail(env: Env, m: Mail): Promise<void> {
  if (env.MAIL_PROVEEDOR === 'consola' || !env.RESEND_API_KEY) {
    console.log(`\n--- EMAIL para ${m.para} ---\nAsunto: ${m.asunto}\n\n${m.texto}\n---------------\n`);
    return;
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_REMITENTE, to: [m.para], subject: m.asunto, text: m.texto }),
  });
  if (!r.ok) console.error('Fallo al enviar email', r.status, await r.text());
}

const pie = `\n\n--\nNolivo, Sansano & Asociados\nDon Bosco 12, 1º piso, Cinco Saltos, Río Negro\nTel. +54 299 627-2282\n\nEste es un mensaje automático. Si usted no realizó esta acción, puede ignorarlo.`;

export const plantillas = {
  verificacion: (nombre: string, enlace: string) => ({
    asunto: 'Confirme su email en el portal de clientes',
    texto: `Estimado/a ${nombre}:\n\nGracias por registrarse en el portal de clientes del estudio. Para confirmar su email, ingrese al siguiente enlace (vence en 24 horas):\n\n${enlace}\n\nUna vez confirmado, el estudio revisará su solicitud y le avisaremos cuando su cuenta esté habilitada.${pie}`,
  }),
  yaRegistrado: (enlace: string) => ({
    asunto: 'Intento de registro con su email',
    texto: `Alguien intentó registrarse en el portal de clientes con este email, que ya tiene una cuenta.\n\nSi fue usted y no recuerda su contraseña, puede crear una nueva aquí:\n\n${enlace}${pie}`,
  }),
  recuperacion: (nombre: string, enlace: string) => ({
    asunto: 'Restablecer su contraseña del portal de clientes',
    texto: `Estimado/a ${nombre}:\n\nRecibimos un pedido para restablecer su contraseña. Para elegir una nueva, ingrese al siguiente enlace (vence en 1 hora):\n\n${enlace}${pie}`,
  }),
  aprobada: (nombre: string, enlace: string) => ({
    asunto: 'Su cuenta del portal de clientes está habilitada',
    texto: `Estimado/a ${nombre}:\n\nSu cuenta en el portal de clientes ya está habilitada. Puede ingresar en:\n\n${enlace}${pie}`,
  }),
  mensajeNuevo: (nombre: string, enlace: string) => ({
    asunto: 'Tiene un mensaje nuevo del estudio',
    texto: `Estimado/a ${nombre}:\n\nEl estudio le dejó un mensaje en el portal de clientes. Por confidencialidad, no lo incluimos en este email. Puede leerlo en:\n\n${enlace}${pie}`,
  }),
  avisoEstudio: (asunto: string, detalle: string, enlace: string) => ({
    asunto: `[Portal] ${asunto}`,
    texto: `${detalle}\n\n${enlace}`,
  }),
};
