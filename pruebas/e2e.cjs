const { chromium } = require('playwright');
const fs = require('fs');
const B = 'http://127.0.0.1:8787';
const OUT = process.argv[2] || '/tmp/caps';
fs.mkdirSync(OUT, { recursive: true });
const ultimoLink = (re) => { const l = fs.readFileSync('/tmp/dev.log', 'utf8').match(re); if (!l) throw new Error('sin link'); return l[l.length-1]; };
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  const ok = (cond, msg) => { if (!cond) throw new Error('FALLO: ' + msg); console.log('ok -', msg); };
  await p.goto(B + '/');
  ok(p.url().endsWith('/ingresar'), 'redirige a ingresar');
  await p.screenshot({ path: OUT + '/1-ingreso.png' });
  // registro
  await p.click('text=Regístrese');
  await p.fill('#nombre', 'María Fernanda López');
  await p.fill('#documento', '30123456');
  await p.fill('#telefono', '299 555-1234');
  await p.fill('#email', 'maria@ejemplo.com');
  await p.fill('#clave', 'corta');
  await p.fill('#clave2', 'corta');
  await p.check('input[name=acepto]');
  await p.screenshot({ path: OUT + '/2-registro.png', fullPage: true });
  await p.evaluate(() => document.querySelectorAll('[minlength]').forEach(e => e.removeAttribute('minlength')));
  await p.click('button[type=submit]');
  ok((await p.content()).includes('al menos 10'), 'rechaza clave corta');
  await p.fill('#clave', 'Manzanas del Alto Valle 2026');
  await p.fill('#clave2', 'Manzanas del Alto Valle 2026');
  await p.check('input[name=acepto]');
  await p.click('button[type=submit]');
  ok((await p.content()).includes('Revise su email'), 'registro enviado');
  // ingreso antes de verificar
  await p.goto(B + '/ingresar');
  await p.fill('#email', 'maria@ejemplo.com'); await p.fill('#clave', 'mala clave 123');
  await p.click('button[type=submit]');
  ok((await p.content()).includes('incorrectos'), 'clave mala rechazada');
  await p.fill('#clave', 'Manzanas del Alto Valle 2026');
  await p.click('button[type=submit]');
  ok(p.url().endsWith('/pendiente'), 'sin verificar va a pendiente');
  await p.goto(B + '/inicio'); ok(p.url().endsWith('/pendiente'), 'no ve expedientes sin aprobar');
  // verificar
  await p.goto(ultimoLink(/http:\/\/localhost:8787\/verificar\?t=[\w-]+/g).replace('localhost', '127.0.0.1'));
  await p.goto(B + '/pendiente');
  ok((await p.content()).includes('revisando su solicitud'), 'verificado, espera aprobación');
  await p.screenshot({ path: OUT + '/3-pendiente.png' });
  // estudio
  const s = await ctx.newPage();
  await s.goto(B + '/estudio');
  await s.screenshot({ path: OUT + '/4-panel-resumen.png', fullPage: true });
  await s.goto(B + '/estudio/expedientes/nuevo');
  await s.fill('#numero', '12345/2026'); await s.fill('#caratula', 'López, María F. c/ Frutícola del Valle S.A. s/ Despido');
  await s.fill('#juzgado', 'Cámara del Trabajo, Cipolletti'); await s.fill('#abogado', 'Dr. Guillermo Sansano');
  await s.click('button[type=submit]');
  const expUrl = s.url();
  for (const [f, d] of [['2026-10-02', 'Se presentó la demanda.'], ['2026-11-04', 'Se fijó audiencia de conciliación para el 15/12/2026.']]) {
    await s.fill('#fecha', f); await s.fill('#descripcion', d); await s.click('text=Agregar movimiento');
  }
  fs.writeFileSync('/tmp/demanda.pdf', '%PDF-1.4\n% prueba\n');
  await s.setInputFiles('#archivo', '/tmp/demanda.pdf'); await s.click('button:has-text("Subir")');
  ok((await s.content()).includes('Documento subido'), 'documento subido');
  fs.writeFileSync('/tmp/malo.html', '<script>alert(1)</script>');
  await s.setInputFiles('#archivo', '/tmp/malo.html'); await s.click('button:has-text("Subir")');
  ok((await s.content()).includes('no es válido'), 'rechaza .html');
  ok(!(await s.$('#cliente')), 'cliente pendiente no aparece para vincular');
  await s.goto(B + '/estudio/clientes?estado=pendiente');
  await s.click('text=María Fernanda López');
  await s.click('text=Aprobar cuenta');
  ok((await s.content()).includes('Cuenta aprobada'), 'cuenta aprobada');
  await s.selectOption('#expediente', { index: 0 }); await s.click('button:has-text("Vincular")');
  await s.fill('#texto', 'Buen día, María. Le confirmamos la audiencia del 15/12. Cualquier duda, escríbanos por aquí.');
  await s.click('button:has-text("Enviar")');
  await s.screenshot({ path: OUT + '/5-panel-cliente.png', fullPage: true });
  await s.goto(expUrl); await s.screenshot({ path: OUT + '/6-panel-expediente.png', fullPage: true });
  // cliente
  await p.goto(B + '/inicio');
  ok((await p.content()).includes('Frutícola'), 'cliente ve su expediente');
  await p.screenshot({ path: OUT + '/7-cliente-inicio.png', fullPage: true });
  await p.click('.expediente');
  await p.screenshot({ path: OUT + '/8-cliente-expediente.png', fullPage: true });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Descargar')]);
  ok(dl.suggestedFilename() === 'demanda.pdf', 'descarga documento');
  // otro cliente no puede ver
  const expId = expUrl.split('/').pop();
  const ctx2 = await br.newContext(); const q = await ctx2.newPage();
  const r1 = await q.goto(B + '/expedientes/' + expId); ok(q.url().endsWith('/ingresar'), 'anónimo no ve expediente');
  const r2 = await q.request.get(B + '/documentos/1', { maxRedirects: 0 }); ok(r2.status() === 302, 'anónimo no descarga');
  // CSRF: POST sin token
  const r3 = await p.request.post(B + '/mensajes', { form: { texto: 'x' }, headers: { origin: B } }); ok(r3.status() === 403, 'POST sin csrf rechazado');
  const r4 = await p.request.post(B + '/ingresar', { form: { email: 'a', clave: 'b' }, headers: { origin: 'https://malo.com' } }); ok(r4.status() === 403, 'POST de otro origen rechazado');
  await p.goto(B + '/mensajes');
  await p.fill('#texto', 'Muchas gracias. ¿Tengo que llevar algún documento a la audiencia?');
  await p.click('button:has-text("Enviar")');
  await p.screenshot({ path: OUT + '/9-cliente-mensajes.png', fullPage: true });
  // celular
  const m = await br.newContext({ ...require('playwright').devices['iPhone 13'], storageState: await ctx.storageState() });
  const mp = await m.newPage(); await mp.goto(B + '/expedientes/' + expId);
  await mp.screenshot({ path: OUT + '/10-celular-expediente.png', fullPage: true });
  const mp2 = await (await br.newContext({ ...require('playwright').devices['iPhone 13'] })).newPage(); await mp2.goto(B + '/ingresar');
  await mp2.screenshot({ path: OUT + '/11-celular-ingreso.png' });
  // bloqueo por intentos
  const z = await (await br.newContext()).newPage();
  for (let i = 0; i < 6; i++) { await z.goto(B + '/ingresar'); await z.fill('#email', 'maria@ejemplo.com'); await z.fill('#clave', 'incorrecta' + i); await z.click('button[type=submit]'); }
  ok((await z.content()).includes('Demasiados intentos'), 'limita intentos');
  const h = await p.request.get(B + '/ingresar'); ok((h.headers()['content-security-policy'] || '').includes("default-src 'none'"), 'CSP presente');
  await br.close();
  console.log('TODO OK');
})().catch(e => { console.error(e); process.exit(1); });
