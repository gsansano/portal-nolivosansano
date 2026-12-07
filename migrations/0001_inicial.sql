-- Esquema inicial del portal de clientes.

-- Clientes que se registran en el portal.
CREATE TABLE clientes (
  id              INTEGER PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre          TEXT NOT NULL,
  documento       TEXT,                 -- DNI o CUIT, para identificarlo al aprobar
  telefono        TEXT,
  clave_hash      TEXT NOT NULL,        -- pbkdf2$iteraciones$sal$hash
  email_verificado_en TEXT,
  -- pendiente: registrado, espera aprobación del estudio
  -- activo: aprobado; bloqueado: sin acceso
  estado          TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','activo','bloqueado')),
  aprobado_por    TEXT,
  aprobado_en     TEXT,
  creado_en       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ultimo_ingreso  TEXT
);

-- Sesiones: se guarda solo el SHA-256 del token de la cookie.
CREATE TABLE sesiones (
  token_hash  TEXT PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  csrf        TEXT NOT NULL,
  creada_en   TEXT NOT NULL,
  vence_en    TEXT NOT NULL,           -- vencimiento por inactividad (se renueva)
  vence_max   TEXT NOT NULL,           -- vencimiento absoluto
  ip          TEXT,
  agente      TEXT
);
CREATE INDEX sesiones_cliente ON sesiones(cliente_id);

-- Tokens de un solo uso enviados por email (verificación y recuperación).
CREATE TABLE tokens_email (
  token_hash  TEXT PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL CHECK (tipo IN ('verificacion','recuperacion')),
  vence_en    TEXT NOT NULL,
  usado_en    TEXT
);

-- Intentos de ingreso, para limitar fuerza bruta por email y por IP.
CREATE TABLE intentos (
  id     INTEGER PRIMARY KEY,
  clave  TEXT NOT NULL,                -- 'email:...' o 'ip:...'
  fecha  TEXT NOT NULL
);
CREATE INDEX intentos_clave ON intentos(clave, fecha);

CREATE TABLE expedientes (
  id            INTEGER PRIMARY KEY,
  numero        TEXT NOT NULL,
  caratula      TEXT NOT NULL,
  juzgado       TEXT,
  estado        TEXT NOT NULL DEFAULT 'En trámite',
  abogado       TEXT,
  origen        TEXT NOT NULL DEFAULT 'manual',   -- manual | lexdoctor
  origen_id     TEXT,                             -- id en Lex Doctor, para la sincronización futura
  creado_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX expedientes_origen ON expedientes(origen, origen_id) WHERE origen_id IS NOT NULL;

-- Qué cliente ve qué expediente.
CREATE TABLE cliente_expediente (
  cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  expediente_id INTEGER NOT NULL REFERENCES expedientes(id) ON DELETE CASCADE,
  PRIMARY KEY (cliente_id, expediente_id)
);

CREATE TABLE movimientos (
  id            INTEGER PRIMARY KEY,
  expediente_id INTEGER NOT NULL REFERENCES expedientes(id) ON DELETE CASCADE,
  fecha         TEXT NOT NULL,
  descripcion   TEXT NOT NULL,
  origen_id     TEXT,
  cargado_por   TEXT,
  creado_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX movimientos_exp ON movimientos(expediente_id, fecha DESC);

-- Documentos guardados en R2. Pertenecen a un expediente.
CREATE TABLE documentos (
  id            INTEGER PRIMARY KEY,
  expediente_id INTEGER NOT NULL REFERENCES expedientes(id) ON DELETE CASCADE,
  nombre        TEXT NOT NULL,
  r2_clave      TEXT NOT NULL UNIQUE,
  tipo_mime     TEXT NOT NULL,
  tamano        INTEGER NOT NULL,
  subido_por    TEXT NOT NULL,
  subido_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX documentos_exp ON documentos(expediente_id);

-- Mensajes entre el cliente y el estudio.
CREATE TABLE mensajes (
  id            INTEGER PRIMARY KEY,
  cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  autor         TEXT NOT NULL CHECK (autor IN ('cliente','estudio')),
  autor_nombre  TEXT NOT NULL,
  texto         TEXT NOT NULL,
  creado_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  leido_en      TEXT
);
CREATE INDEX mensajes_cliente ON mensajes(cliente_id, creado_en);

-- Registro de auditoría: quién hizo qué y cuándo.
CREATE TABLE auditoria (
  id       INTEGER PRIMARY KEY,
  fecha    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor    TEXT NOT NULL,       -- 'cliente:12', 'estudio:email', 'sistema'
  accion   TEXT NOT NULL,
  detalle  TEXT,
  ip       TEXT
);
CREATE INDEX auditoria_fecha ON auditoria(fecha DESC);
