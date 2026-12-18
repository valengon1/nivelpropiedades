-- ============================================================
-- PROPIEDADES, PROPIETARIOS E INQUILINOS — NIVEL PROPIEDADES
-- Parte 1 de 2 (aditiva, no destructiva)
--
-- Qué hace:
--   · Crea `inmuebles` (la propiedad de una solicitud: dirección + piso + depto),
--     `propietarios` (registro único de personas, sin duplicar por DNI) y
--     `inmueble_propietarios` (relación muchos a muchos, con historial).
--   · Agrega a `solicitudes` el tipo (inquilino / propietario), la propiedad,
--     el propietario resultante, estado 'cancelada' y desvinculación (historial).
--   · Asigna una propiedad a TODAS las solicitudes existentes, agrupándolas por
--     dirección normalizada. No borra ni modifica datos personales.
--   · Crea las funciones RPC que usa el formulario público (validan el token y
--     sólo devuelven datos de esa solicitud).
--
-- Es compatible con el frontend anterior: se puede ejecutar antes de publicar
-- la nueva versión del sitio. La parte 2 (20261218000001) cierra el acceso
-- directo de `anon` a las tablas y debe ejecutarse DESPUÉS del deploy.
--
-- Se puede ejecutar más de una vez (idempotente).
-- ============================================================

BEGIN;

-- ── Normalización de texto (direcciones / búsquedas) ────────────────────────
-- minúsculas, sin acentos, sin signos de puntuación y con espacios simples.
CREATE OR REPLACE FUNCTION public.normalizar_texto(t text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT btrim(regexp_replace(
    translate(lower(coalesce(t, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
    '[^a-z0-9]+', ' ', 'g'
  ))
$$;

-- DNI normalizado: sólo dígitos ("28.123.456" → "28123456"). NULL si queda vacío.
CREATE OR REPLACE FUNCTION public.normalizar_dni(t text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT NULLIF(regexp_replace(coalesce(t, ''), '[^0-9]', '', 'g'), '')
$$;

-- ── Inmuebles (propiedades de las solicitudes) ──────────────────────────────
-- Tabla distinta de `properties` (avisos publicados en la web / KiteProp):
-- acá vive la unidad física sobre la que se piden datos.
CREATE TABLE IF NOT EXISTS public.inmuebles (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  direccion          TEXT NOT NULL CHECK (length(btrim(direccion)) BETWEEN 3 AND 200),
  piso               TEXT CHECK (piso IS NULL OR length(piso) <= 10),
  depto              TEXT CHECK (depto IS NULL OR length(depto) <= 10),
  notas              TEXT CHECK (notas IS NULL OR length(notas) <= 2000),
  clave_normalizada  TEXT GENERATED ALWAYS AS (
                       public.normalizar_texto(direccion) || '|' ||
                       public.normalizar_texto(piso) || '|' ||
                       public.normalizar_texto(depto)
                     ) STORED,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Evita cargar dos veces la misma dirección + piso + depto.
CREATE UNIQUE INDEX IF NOT EXISTS uq_inmuebles_clave ON public.inmuebles (clave_normalizada);

DROP TRIGGER IF EXISTS inmuebles_updated_at ON public.inmuebles;
CREATE TRIGGER inmuebles_updated_at
  BEFORE UPDATE ON public.inmuebles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ── Propietarios (registro general, un registro por persona) ────────────────
CREATE TABLE IF NOT EXISTS public.propietarios (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

  -- Datos personales (mismos campos que el formulario de inquilinos)
  nombre               TEXT NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 100),
  apellido             TEXT NOT NULL CHECK (length(btrim(apellido)) BETWEEN 1 AND 100),
  dni                  TEXT NOT NULL,
  dni_normalizado      TEXT GENERATED ALWAYS AS (public.normalizar_dni(dni)) STORED,
  cuit_cuil            TEXT CHECK (cuit_cuil IS NULL OR length(cuit_cuil) <= 20),
  fecha_nacimiento     DATE,
  lugar_nacimiento     TEXT CHECK (lugar_nacimiento IS NULL OR length(lugar_nacimiento) <= 100),
  nacionalidad         TEXT CHECK (nacionalidad IS NULL OR length(nacionalidad) <= 60),
  profesion            TEXT CHECK (profesion IS NULL OR length(profesion) <= 100),
  estado_civil         TEXT CHECK (estado_civil IN (
                         'soltero','casado','divorciado','viudo','union_convivencial')),
  nombre_conyuge       TEXT CHECK (nombre_conyuge IS NULL OR length(nombre_conyuge) <= 100),
  apellido_conyuge     TEXT CHECK (apellido_conyuge IS NULL OR length(apellido_conyuge) <= 100),

  -- Domicilio y contacto
  dom_calle            TEXT CHECK (dom_calle IS NULL OR length(dom_calle) <= 150),
  dom_numero           TEXT CHECK (dom_numero IS NULL OR length(dom_numero) <= 10),
  dom_piso             TEXT CHECK (dom_piso IS NULL OR length(dom_piso) <= 10),
  dom_depto            TEXT CHECK (dom_depto IS NULL OR length(dom_depto) <= 10),
  dom_localidad        TEXT CHECK (dom_localidad IS NULL OR length(dom_localidad) <= 100),
  dom_provincia        TEXT CHECK (dom_provincia IS NULL OR length(dom_provincia) <= 60),
  dom_cp               TEXT CHECK (dom_cp IS NULL OR length(dom_cp) <= 10),
  telefono_particular  TEXT CHECK (telefono_particular IS NULL OR length(telefono_particular) <= 30),
  celular              TEXT CHECK (celular IS NULL OR length(celular) <= 30),
  email                TEXT CHECK (email IS NULL OR (length(email) <= 150 AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),

  notas                TEXT CHECK (notas IS NULL OR length(notas) <= 2000),
  datos_completos      BOOLEAN NOT NULL DEFAULT FALSE,  -- calculado por trigger
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT propietarios_dni_valido CHECK (dni_normalizado ~ '^[0-9]{7,9}$')
);

-- Un propietario por DNI (normalizado): evita duplicados.
CREATE UNIQUE INDEX IF NOT EXISTS uq_propietarios_dni ON public.propietarios (dni_normalizado);
CREATE INDEX IF NOT EXISTS idx_propietarios_apellido ON public.propietarios (lower(apellido), lower(nombre));

-- datos_completos = están todos los campos obligatorios del formulario de
-- propietarios (pasos "Datos personales" y "Domicilio").
CREATE OR REPLACE FUNCTION public.propietarios_calcular_completos()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.datos_completos :=
        length(btrim(coalesce(NEW.nombre, ''))) >= 3
    AND length(btrim(coalesce(NEW.apellido, ''))) >= 3
    AND length(coalesce(public.normalizar_dni(NEW.dni), '')) >= 7
    AND btrim(coalesce(NEW.cuit_cuil, '')) <> ''
    AND NEW.fecha_nacimiento IS NOT NULL
    AND NEW.estado_civil IS NOT NULL
    AND btrim(coalesce(NEW.dom_calle, '')) <> ''
    AND btrim(coalesce(NEW.dom_numero, '')) <> ''
    AND btrim(coalesce(NEW.dom_localidad, '')) <> ''
    AND btrim(coalesce(NEW.dom_provincia, '')) <> ''
    AND btrim(coalesce(NEW.dom_cp, '')) <> ''
    AND btrim(coalesce(NEW.telefono_particular, '')) <> ''
    AND btrim(coalesce(NEW.celular, '')) <> ''
    AND btrim(coalesce(NEW.email, '')) <> '';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS propietarios_completos ON public.propietarios;
CREATE TRIGGER propietarios_completos
  BEFORE INSERT OR UPDATE ON public.propietarios
  FOR EACH ROW EXECUTE FUNCTION public.propietarios_calcular_completos();

DROP TRIGGER IF EXISTS propietarios_updated_at ON public.propietarios;
CREATE TRIGGER propietarios_updated_at
  BEFORE UPDATE ON public.propietarios
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ── Solicitudes: tipo, propiedad y estados nuevos ───────────────────────────
ALTER TABLE public.solicitudes
  ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'inquilino',
  ADD COLUMN IF NOT EXISTS inmueble_id BIGINT REFERENCES public.inmuebles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS propietario_id BIGINT REFERENCES public.propietarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS desvinculada_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelada_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS nota_sistema TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solicitudes_tipo_check') THEN
    ALTER TABLE public.solicitudes
      ADD CONSTRAINT solicitudes_tipo_check CHECK (tipo IN ('inquilino', 'propietario'));
  END IF;
  -- Una solicitud de propietario es siempre para una sola persona.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solicitudes_propietario_una_persona') THEN
    ALTER TABLE public.solicitudes
      ADD CONSTRAINT solicitudes_propietario_una_persona
      CHECK (tipo <> 'propietario' OR cantidad_personas = 1);
  END IF;
END $$;

-- Estado 'cancelada' (cancelar una solicitud pendiente sin borrar su historial).
ALTER TABLE public.solicitudes DROP CONSTRAINT IF EXISTS solicitudes_estado_check;
ALTER TABLE public.solicitudes
  ADD CONSTRAINT solicitudes_estado_check
  CHECK (estado IN ('pendiente', 'completada', 'vencida', 'cancelada'));

CREATE INDEX IF NOT EXISTS idx_solicitudes_inmueble    ON public.solicitudes (inmueble_id);
CREATE INDEX IF NOT EXISTS idx_solicitudes_propietario ON public.solicitudes (propietario_id);

-- ── Relación propiedad ↔ propietario (muchos a muchos, con historial) ──────
CREATE TABLE IF NOT EXISTS public.inmueble_propietarios (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inmueble_id      BIGINT NOT NULL REFERENCES public.inmuebles(id) ON DELETE CASCADE,
  propietario_id   BIGINT NOT NULL REFERENCES public.propietarios(id) ON DELETE CASCADE,
  -- solicitud: se registró completando el formulario · existente: se vinculó
  -- un propietario ya registrado · manual: alta/vínculo desde el panel
  origen           TEXT NOT NULL DEFAULT 'manual'
                     CHECK (origen IN ('solicitud', 'existente', 'manual')),
  solicitud_id     BIGINT REFERENCES public.solicitudes(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  desvinculado_at  TIMESTAMPTZ
);

-- Un mismo propietario no puede estar vinculado dos veces (activo) a la misma propiedad.
CREATE UNIQUE INDEX IF NOT EXISTS uq_inmueble_propietario_activo
  ON public.inmueble_propietarios (inmueble_id, propietario_id)
  WHERE desvinculado_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inmueble_propietarios_prop ON public.inmueble_propietarios (propietario_id);

-- ── Backfill: una propiedad por cada dirección existente ────────────────────
INSERT INTO public.inmuebles (direccion)
SELECT DISTINCT ON (public.normalizar_texto(s.direccion)) btrim(s.direccion)
FROM public.solicitudes s
WHERE s.inmueble_id IS NULL
  AND length(btrim(s.direccion)) >= 3
ORDER BY public.normalizar_texto(s.direccion), s.created_at
ON CONFLICT (clave_normalizada) DO NOTHING;

UPDATE public.solicitudes s
SET inmueble_id = i.id
FROM public.inmuebles i
WHERE s.inmueble_id IS NULL
  AND i.clave_normalizada = public.normalizar_texto(s.direccion) || '||';

-- Solicitudes nuevas sin propiedad (p. ej. creadas por el panel anterior
-- mientras se publica la nueva versión): se les asigna una por su dirección.
CREATE OR REPLACE FUNCTION public.solicitudes_asignar_inmueble()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id BIGINT;
BEGIN
  IF NEW.inmueble_id IS NULL AND length(btrim(coalesce(NEW.direccion, ''))) >= 3 THEN
    SELECT id INTO v_id FROM inmuebles
    WHERE clave_normalizada = normalizar_texto(NEW.direccion) || '||';
    IF v_id IS NULL THEN
      INSERT INTO inmuebles (direccion) VALUES (btrim(NEW.direccion))
      ON CONFLICT (clave_normalizada) DO UPDATE SET direccion = inmuebles.direccion
      RETURNING id INTO v_id;
    END IF;
    NEW.inmueble_id := v_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.solicitudes_asignar_inmueble() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS solicitudes_inmueble ON public.solicitudes;
CREATE TRIGGER solicitudes_inmueble
  BEFORE INSERT ON public.solicitudes
  FOR EACH ROW EXECUTE FUNCTION public.solicitudes_asignar_inmueble();

-- ── RLS de las tablas nuevas: sólo el panel (usuarios autenticados) ─────────
ALTER TABLE public.inmuebles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.propietarios          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inmueble_propietarios ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.inmuebles, public.propietarios, public.inmueble_propietarios FROM anon;

DROP POLICY IF EXISTS "inmuebles_auth_all" ON public.inmuebles;
CREATE POLICY "inmuebles_auth_all" ON public.inmuebles
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "propietarios_auth_all" ON public.propietarios;
CREATE POLICY "propietarios_auth_all" ON public.propietarios
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "inmueble_propietarios_auth_all" ON public.inmueble_propietarios;
CREATE POLICY "inmueble_propietarios_auth_all" ON public.inmueble_propietarios
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ============================================================
-- FUNCIONES DEL FORMULARIO PÚBLICO (/ficha/{id}?t={token})
-- SECURITY DEFINER: validan id + token y nunca devuelven datos de otra solicitud.
-- ============================================================

-- Campos que puede escribir cada tipo de formulario.
CREATE OR REPLACE FUNCTION public._ficha_campos_permitidos(p_tipo text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_tipo = 'propietario' THEN ARRAY[
    'nombre','apellido','dni','cuit_cuil','fecha_nacimiento','lugar_nacimiento','nacionalidad',
    'profesion','estado_civil','nombre_conyuge','apellido_conyuge',
    'dom_calle','dom_numero','dom_piso','dom_depto','dom_localidad','dom_provincia','dom_cp',
    'telefono_particular','celular','email'
  ] ELSE ARRAY[
    'nombre','apellido','dni','cuit_cuil','fecha_nacimiento','lugar_nacimiento','nacionalidad',
    'profesion','estado_civil','nombre_conyuge','apellido_conyuge',
    'dom_calle','dom_numero','dom_piso','dom_depto','dom_localidad','dom_provincia','dom_cp',
    'telefono_particular','celular','email',
    'trabaja','empresa','cargo','dom_laboral','tel_laboral',
    'alquila','alquila_mediante','nombre_inmobiliaria','nombre_propietario',
    'dni_frente_url','dni_dorso_url'
  ] END
$$;

-- Validación de una ficha completa (mismas reglas que el frontend).
-- Devuelve '' si es válida o el mensaje de error.
CREATE OR REPLACE FUNCTION public._ficha_validar(f public.fichas_personas, p_tipo text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF length(btrim(coalesce(f.nombre, ''))) < 3 THEN RETURN 'El nombre debe tener al menos 3 caracteres'; END IF;
  IF length(btrim(coalesce(f.apellido, ''))) < 3 THEN RETURN 'El apellido debe tener al menos 3 caracteres'; END IF;
  IF coalesce(public.normalizar_dni(f.dni), '') !~ '^[0-9]{7,9}$' THEN RETURN 'El DNI no parece válido'; END IF;
  IF btrim(coalesce(f.cuit_cuil, '')) = '' THEN RETURN 'El CUIT/CUIL es obligatorio'; END IF;
  IF f.fecha_nacimiento IS NULL THEN RETURN 'La fecha de nacimiento es obligatoria'; END IF;
  IF f.estado_civil IS NULL THEN RETURN 'El estado civil es obligatorio'; END IF;
  IF btrim(coalesce(f.dom_calle, '')) = '' THEN RETURN 'La calle es obligatoria'; END IF;
  IF btrim(coalesce(f.dom_numero, '')) = '' THEN RETURN 'El número de calle es obligatorio'; END IF;
  IF btrim(coalesce(f.dom_localidad, '')) = '' THEN RETURN 'La localidad es obligatoria'; END IF;
  IF btrim(coalesce(f.dom_provincia, '')) = '' THEN RETURN 'La provincia es obligatoria'; END IF;
  IF btrim(coalesce(f.dom_cp, '')) = '' THEN RETURN 'El código postal es obligatorio'; END IF;
  IF btrim(coalesce(f.telefono_particular, '')) = '' THEN RETURN 'El teléfono particular es obligatorio'; END IF;
  IF btrim(coalesce(f.celular, '')) = '' THEN RETURN 'El celular es obligatorio'; END IF;
  IF coalesce(f.email, '') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN RETURN 'El email no es válido'; END IF;
  IF p_tipo = 'inquilino' THEN
    IF f.trabaja IS NULL THEN RETURN 'Indicá si trabajás actualmente'; END IF;
    IF f.alquila IS NULL THEN RETURN 'Indicá si alquilás actualmente'; END IF;
    IF coalesce(f.dni_frente_url, '') = '' THEN RETURN 'El DNI Frente es obligatorio'; END IF;
    IF coalesce(f.dni_dorso_url, '') = '' THEN RETURN 'El DNI Dorso es obligatorio'; END IF;
  END IF;
  RETURN '';
END;
$$;

-- Busca la solicitud por id + token. NULL si no coincide.
CREATE OR REPLACE FUNCTION public._ficha_solicitud(p_id bigint, p_token uuid)
RETURNS public.solicitudes
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.* FROM solicitudes s WHERE s.id = p_id AND s.token = p_token
$$;

-- Estado visible para el formulario: 'vencida' si pasó la fecha.
CREATE OR REPLACE FUNCTION public._ficha_estado(s public.solicitudes)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN s.estado = 'pendiente' AND s.fecha_vencimiento < NOW() THEN 'vencida'
    ELSE s.estado
  END
$$;

-- Etiqueta de la dirección (dirección · piso · depto).
CREATE OR REPLACE FUNCTION public.inmueble_etiqueta(i public.inmuebles)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT i.direccion
    || CASE WHEN coalesce(i.piso, '') <> '' THEN ' · Piso ' || i.piso ELSE '' END
    || CASE WHEN coalesce(i.depto, '') <> '' THEN ' · Depto ' || i.depto ELSE '' END
$$;

-- 1) Obtener la solicitud y sus fichas (sólo si está pendiente y vigente).
CREATE OR REPLACE FUNCTION public.ficha_obtener(p_id bigint, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s solicitudes;
  v_estado text;
BEGIN
  s := _ficha_solicitud(p_id, p_token);
  IF s.id IS NULL THEN RETURN NULL; END IF;
  v_estado := _ficha_estado(s);

  -- Fuera del período de carga no se devuelve ningún dato personal.
  IF v_estado <> 'pendiente' THEN
    RETURN jsonb_build_object('solicitud', jsonb_build_object(
      'id', s.id, 'tipo', s.tipo, 'estado', v_estado
    ));
  END IF;

  RETURN jsonb_build_object(
    'solicitud', jsonb_build_object(
      'id', s.id,
      'token', s.token,
      'tipo', s.tipo,
      'direccion', coalesce((SELECT inmueble_etiqueta(i) FROM inmuebles i WHERE i.id = s.inmueble_id), s.direccion),
      'cantidad_personas', s.cantidad_personas,
      'estado', v_estado,
      'fecha_vencimiento', s.fecha_vencimiento,
      'fecha_completada', s.fecha_completada,
      'created_at', s.created_at
    ),
    'fichas', coalesce((
      SELECT jsonb_agg(to_jsonb(f) - 'created_at' - 'updated_at' ORDER BY f.numero_persona)
      FROM fichas_personas f WHERE f.solicitud_id = s.id
    ), '[]'::jsonb)
  );
END;
$$;

-- 2) Guardar (autoguardado o confirmación) la ficha de una persona.
CREATE OR REPLACE FUNCTION public.ficha_guardar(
  p_id bigint, p_token uuid, p_numero_persona int, p_datos jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s solicitudes;
  v_permitidos text[];
  v_datos jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
  v_prefijo text;
  v_ficha fichas_personas;
  v_err text;
BEGIN
  s := _ficha_solicitud(p_id, p_token);
  IF s.id IS NULL THEN RAISE EXCEPTION 'Solicitud no encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _ficha_estado(s) <> 'pendiente' THEN
    RAISE EXCEPTION 'La solicitud ya no admite cambios' USING ERRCODE = 'P0001';
  END IF;
  IF p_numero_persona IS NULL OR p_numero_persona < 1 OR p_numero_persona > s.cantidad_personas THEN
    RAISE EXCEPTION 'Persona inválida' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Datos inválidos' USING ERRCODE = '22023';
  END IF;

  -- Sólo se aceptan los campos del formulario correspondiente (un formulario
  -- de propietario no puede cargar datos laborales ni documentación).
  v_permitidos := _ficha_campos_permitidos(s.tipo);
  v_prefijo := '/storage/v1/object/public/solicitudes-docs/solicitud-' || s.id || '/';
  FOR v_key, v_val IN SELECT key, value FROM jsonb_each(p_datos) LOOP
    CONTINUE WHEN NOT (v_key = ANY (v_permitidos));
    IF jsonb_typeof(v_val) = 'string' THEN
      IF length(v_val #>> '{}') > 300 THEN
        RAISE EXCEPTION 'El campo % es demasiado largo', v_key USING ERRCODE = '22001';
      END IF;
      -- Cadenas vacías → NULL (los campos con CHECK no aceptan '').
      IF btrim(v_val #>> '{}') = '' THEN v_val := 'null'::jsonb; END IF;
    END IF;
    -- Las fotos del DNI sólo pueden apuntar a la carpeta de esta solicitud.
    IF v_key IN ('dni_frente_url', 'dni_dorso_url') AND jsonb_typeof(v_val) = 'string'
       AND position(v_prefijo IN (v_val #>> '{}')) = 0 THEN
      RAISE EXCEPTION 'Archivo de DNI inválido' USING ERRCODE = '22023';
    END IF;
    v_datos := v_datos || jsonb_build_object(v_key, v_val);
  END LOOP;

  INSERT INTO fichas_personas (solicitud_id, numero_persona)
  VALUES (s.id, p_numero_persona)
  ON CONFLICT (solicitud_id, numero_persona) DO NOTHING;

  SELECT * INTO v_ficha FROM fichas_personas
  WHERE solicitud_id = s.id AND numero_persona = p_numero_persona
  FOR UPDATE;

  v_ficha := jsonb_populate_record(v_ficha, v_datos);
  v_ficha.paso_completado := greatest(0, least(10, coalesce((p_datos->>'paso_completado')::int, v_ficha.paso_completado)));
  -- Una ficha confirmada no vuelve a quedar incompleta por un autoguardado.
  v_ficha.completada := v_ficha.completada OR coalesce((p_datos->>'completada')::boolean, false);

  IF v_ficha.completada THEN
    v_err := _ficha_validar(v_ficha, s.tipo);
    IF v_err <> '' THEN RAISE EXCEPTION '%', v_err USING ERRCODE = '22023'; END IF;
  END IF;

  UPDATE fichas_personas f SET
    paso_completado = v_ficha.paso_completado,
    nombre = v_ficha.nombre, apellido = v_ficha.apellido, dni = v_ficha.dni,
    cuit_cuil = v_ficha.cuit_cuil, fecha_nacimiento = v_ficha.fecha_nacimiento,
    lugar_nacimiento = v_ficha.lugar_nacimiento, nacionalidad = v_ficha.nacionalidad,
    profesion = v_ficha.profesion, estado_civil = v_ficha.estado_civil,
    nombre_conyuge = v_ficha.nombre_conyuge, apellido_conyuge = v_ficha.apellido_conyuge,
    dom_calle = v_ficha.dom_calle, dom_numero = v_ficha.dom_numero, dom_piso = v_ficha.dom_piso,
    dom_depto = v_ficha.dom_depto, dom_localidad = v_ficha.dom_localidad,
    dom_provincia = v_ficha.dom_provincia, dom_cp = v_ficha.dom_cp,
    telefono_particular = v_ficha.telefono_particular, celular = v_ficha.celular, email = v_ficha.email,
    trabaja = v_ficha.trabaja, empresa = v_ficha.empresa, cargo = v_ficha.cargo,
    dom_laboral = v_ficha.dom_laboral, tel_laboral = v_ficha.tel_laboral,
    alquila = v_ficha.alquila, alquila_mediante = v_ficha.alquila_mediante,
    nombre_inmobiliaria = v_ficha.nombre_inmobiliaria, nombre_propietario = v_ficha.nombre_propietario,
    dni_frente_url = v_ficha.dni_frente_url, dni_dorso_url = v_ficha.dni_dorso_url,
    completada = v_ficha.completada
  WHERE f.id = v_ficha.id
  RETURNING * INTO v_ficha;

  RETURN to_jsonb(v_ficha) - 'created_at' - 'updated_at';
END;
$$;

-- Registra (o reutiliza) al propietario a partir de su ficha y lo vincula
-- con la propiedad de la solicitud. Uso interno de ficha_finalizar.
CREATE OR REPLACE FUNCTION public._propietario_desde_ficha(s public.solicitudes, f public.fichas_personas)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existente bigint;
  v_destino bigint;
  v_nota text;
BEGIN
  SELECT id INTO v_existente FROM propietarios WHERE dni_normalizado = normalizar_dni(f.dni);

  IF s.propietario_id IS NOT NULL AND (v_existente IS NULL OR v_existente = s.propietario_id) THEN
    -- Solicitud dirigida a un propietario ya registrado: se actualizan sus datos.
    v_destino := s.propietario_id;
    UPDATE propietarios SET
      nombre = btrim(f.nombre), apellido = btrim(f.apellido), dni = f.dni, cuit_cuil = f.cuit_cuil,
      fecha_nacimiento = f.fecha_nacimiento, lugar_nacimiento = f.lugar_nacimiento,
      nacionalidad = f.nacionalidad, profesion = f.profesion, estado_civil = f.estado_civil,
      nombre_conyuge = f.nombre_conyuge, apellido_conyuge = f.apellido_conyuge,
      dom_calle = f.dom_calle, dom_numero = f.dom_numero, dom_piso = f.dom_piso, dom_depto = f.dom_depto,
      dom_localidad = f.dom_localidad, dom_provincia = f.dom_provincia, dom_cp = f.dom_cp,
      telefono_particular = f.telefono_particular, celular = f.celular, email = f.email
    WHERE id = v_destino;
    v_nota := 'Datos del propietario actualizados desde el formulario.';
  ELSIF v_existente IS NOT NULL THEN
    -- El DNI ya está registrado: se vincula a ese propietario SIN sobrescribir
    -- sus datos (sólo se completan los campos vacíos). El admin puede revisar
    -- lo enviado en la ficha de la solicitud.
    v_destino := v_existente;
    UPDATE propietarios p SET
      cuit_cuil = coalesce(p.cuit_cuil, f.cuit_cuil),
      fecha_nacimiento = coalesce(p.fecha_nacimiento, f.fecha_nacimiento),
      lugar_nacimiento = coalesce(p.lugar_nacimiento, f.lugar_nacimiento),
      nacionalidad = coalesce(p.nacionalidad, f.nacionalidad),
      profesion = coalesce(p.profesion, f.profesion),
      estado_civil = coalesce(p.estado_civil, f.estado_civil),
      nombre_conyuge = coalesce(p.nombre_conyuge, f.nombre_conyuge),
      apellido_conyuge = coalesce(p.apellido_conyuge, f.apellido_conyuge),
      dom_calle = coalesce(p.dom_calle, f.dom_calle), dom_numero = coalesce(p.dom_numero, f.dom_numero),
      dom_piso = coalesce(p.dom_piso, f.dom_piso), dom_depto = coalesce(p.dom_depto, f.dom_depto),
      dom_localidad = coalesce(p.dom_localidad, f.dom_localidad),
      dom_provincia = coalesce(p.dom_provincia, f.dom_provincia), dom_cp = coalesce(p.dom_cp, f.dom_cp),
      telefono_particular = coalesce(p.telefono_particular, f.telefono_particular),
      celular = coalesce(p.celular, f.celular), email = coalesce(p.email, f.email)
    WHERE p.id = v_destino;
    v_nota := 'El DNI ya estaba registrado: se vinculó al propietario existente sin modificar sus datos. Revisá los datos enviados.';
  ELSE
    INSERT INTO propietarios (
      nombre, apellido, dni, cuit_cuil, fecha_nacimiento, lugar_nacimiento, nacionalidad, profesion,
      estado_civil, nombre_conyuge, apellido_conyuge, dom_calle, dom_numero, dom_piso, dom_depto,
      dom_localidad, dom_provincia, dom_cp, telefono_particular, celular, email
    ) VALUES (
      btrim(f.nombre), btrim(f.apellido), f.dni, f.cuit_cuil, f.fecha_nacimiento, f.lugar_nacimiento,
      f.nacionalidad, f.profesion, f.estado_civil, f.nombre_conyuge, f.apellido_conyuge,
      f.dom_calle, f.dom_numero, f.dom_piso, f.dom_depto, f.dom_localidad, f.dom_provincia, f.dom_cp,
      f.telefono_particular, f.celular, f.email
    ) RETURNING id INTO v_destino;
    v_nota := NULL;
  END IF;

  IF s.inmueble_id IS NOT NULL THEN
    INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen, solicitud_id)
    VALUES (s.inmueble_id, v_destino, 'solicitud', s.id)
    ON CONFLICT (inmueble_id, propietario_id) WHERE desvinculado_at IS NULL DO NOTHING;
  END IF;

  UPDATE solicitudes SET propietario_id = v_destino, nota_sistema = v_nota WHERE id = s.id;
  RETURN v_destino;
END;
$$;
REVOKE ALL ON FUNCTION public._propietario_desde_ficha(public.solicitudes, public.fichas_personas) FROM PUBLIC, anon, authenticated;

-- 3) Finalizar: verifica que todas las fichas estén completas, marca la
--    solicitud como completada y, si es de propietario, lo registra.
CREATE OR REPLACE FUNCTION public.ficha_finalizar(p_id bigint, p_token uuid, p_pdf_url text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s solicitudes;
  f fichas_personas;
  v_err text;
  v_completas int;
BEGIN
  SELECT * INTO s FROM solicitudes WHERE id = p_id AND token = p_token FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Solicitud no encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _ficha_estado(s) <> 'pendiente' THEN
    RAISE EXCEPTION 'La solicitud ya no admite cambios' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_completas FROM fichas_personas
  WHERE solicitud_id = s.id AND completada AND numero_persona BETWEEN 1 AND s.cantidad_personas;
  IF v_completas < s.cantidad_personas THEN
    RAISE EXCEPTION 'Faltan fichas por completar' USING ERRCODE = '22023';
  END IF;

  FOR f IN SELECT * FROM fichas_personas WHERE solicitud_id = s.id ORDER BY numero_persona LOOP
    v_err := _ficha_validar(f, s.tipo);
    IF v_err <> '' THEN RAISE EXCEPTION 'Persona %: %', f.numero_persona, v_err USING ERRCODE = '22023'; END IF;
  END LOOP;

  IF p_pdf_url IS NOT NULL
     AND position('/storage/v1/object/public/solicitudes-docs/solicitud-' || s.id || '/' IN p_pdf_url) = 0 THEN
    p_pdf_url := NULL;
  END IF;

  UPDATE solicitudes
  SET estado = 'completada', fecha_completada = NOW(), pdf_url = coalesce(p_pdf_url, pdf_url)
  WHERE id = s.id
  RETURNING * INTO s;

  IF s.tipo = 'propietario' THEN
    SELECT * INTO f FROM fichas_personas WHERE solicitud_id = s.id AND numero_persona = 1;
    PERFORM _propietario_desde_ficha(s, f);
  END IF;

  INSERT INTO solicitudes_audit (solicitud_id, accion, detalles)
  VALUES (s.id, 'completada_por_cliente', jsonb_build_object('tipo', s.tipo));

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Usado por las políticas de Storage: ¿la solicitud acepta archivos?
CREATE OR REPLACE FUNCTION public.solicitud_acepta_archivos(p_carpeta text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM solicitudes s
    WHERE p_carpeta ~ '^solicitud-[0-9]+$'
      AND s.id = substring(p_carpeta FROM 11)::bigint
      AND s.estado = 'pendiente'
      AND s.fecha_vencimiento > NOW()
  )
$$;

REVOKE ALL ON FUNCTION public.ficha_obtener(bigint, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ficha_guardar(bigint, uuid, int, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ficha_finalizar(bigint, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._ficha_solicitud(bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ficha_obtener(bigint, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ficha_guardar(bigint, uuid, int, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ficha_finalizar(bigint, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solicitud_acepta_archivos(text) TO anon, authenticated;

-- ============================================================
-- FUNCIONES DEL PANEL (SECURITY INVOKER: respetan RLS de authenticated)
-- ============================================================

-- Busca o crea una propiedad por dirección + piso + depto (sin duplicar).
CREATE OR REPLACE FUNCTION public.inmueble_obtener_o_crear(p_direccion text, p_piso text DEFAULT NULL, p_depto text DEFAULT NULL)
RETURNS public.inmuebles
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v inmuebles;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  INSERT INTO inmuebles (direccion, piso, depto)
  VALUES (btrim(p_direccion), NULLIF(btrim(coalesce(p_piso, '')), ''), NULLIF(btrim(coalesce(p_depto, '')), ''))
  ON CONFLICT (clave_normalizada) DO UPDATE SET direccion = inmuebles.direccion
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- Crea en una sola transacción todas las solicitudes y vínculos del asistente.
--   p_inquilinos:  [{ "nombre_ref": "...", "cantidad_personas": 1 }, ...]
--   p_propietarios_existentes: [{ "propietario_id": 1, "solicitar_datos": false }, ...]
--   p_propietarios_nuevos: [{ "nombre_ref": "..." }, ...]
CREATE OR REPLACE FUNCTION public.solicitudes_crear_lote(
  p_inmueble_id bigint,
  p_inquilinos jsonb DEFAULT '[]'::jsonb,
  p_propietarios_existentes jsonb DEFAULT '[]'::jsonb,
  p_propietarios_nuevos jsonb DEFAULT '[]'::jsonb,
  p_admin_email text DEFAULT NULL
)
RETURNS SETOF public.solicitudes
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  i inmuebles;
  v_dir text;
  e jsonb;
  v_prop bigint;
  v_cant int;
  s solicitudes;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM inmuebles WHERE id = p_inmueble_id;
  IF i.id IS NULL THEN RAISE EXCEPTION 'Propiedad no encontrada' USING ERRCODE = 'P0002'; END IF;
  v_dir := inmueble_etiqueta(i);

  IF jsonb_array_length(coalesce(p_inquilinos, '[]')) + jsonb_array_length(coalesce(p_propietarios_existentes, '[]'))
     + jsonb_array_length(coalesce(p_propietarios_nuevos, '[]')) = 0 THEN
    RAISE EXCEPTION 'Agregá al menos un inquilino o un propietario' USING ERRCODE = '22023';
  END IF;

  -- Inquilinos
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_inquilinos, '[]')) LOOP
    v_cant := coalesce((e->>'cantidad_personas')::int, 1);
    INSERT INTO solicitudes (direccion, nombre_ref, cantidad_personas, tipo, inmueble_id)
    VALUES (v_dir, NULLIF(btrim(coalesce(e->>'nombre_ref', '')), ''), v_cant, 'inquilino', i.id)
    RETURNING * INTO s;
    INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
    VALUES (s.id, 'creada', p_admin_email, jsonb_build_object('tipo', 'inquilino', 'inmueble_id', i.id));
    RETURN NEXT s;
  END LOOP;

  -- Propietarios ya registrados: se vinculan directamente.
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_propietarios_existentes, '[]')) LOOP
    v_prop := (e->>'propietario_id')::bigint;
    IF NOT EXISTS (SELECT 1 FROM propietarios WHERE id = v_prop) THEN
      RAISE EXCEPTION 'Propietario % no encontrado', v_prop USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen)
    VALUES (i.id, v_prop, 'existente')
    ON CONFLICT (inmueble_id, propietario_id) WHERE desvinculado_at IS NULL DO NOTHING;
    -- Sólo se pide completar datos si el admin lo eligió y los datos están incompletos.
    IF coalesce((e->>'solicitar_datos')::boolean, false)
       AND NOT (SELECT datos_completos FROM propietarios WHERE id = v_prop) THEN
      INSERT INTO solicitudes (direccion, nombre_ref, cantidad_personas, tipo, inmueble_id, propietario_id)
      SELECT v_dir, p.nombre || ' ' || p.apellido, 1, 'propietario', i.id, p.id FROM propietarios p WHERE p.id = v_prop
      RETURNING * INTO s;
      INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
      VALUES (s.id, 'creada', p_admin_email, jsonb_build_object('tipo', 'propietario', 'propietario_id', v_prop));
      RETURN NEXT s;
    END IF;
  END LOOP;

  -- Propietarios nuevos: una solicitud individual por cada uno.
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_propietarios_nuevos, '[]')) LOOP
    INSERT INTO solicitudes (direccion, nombre_ref, cantidad_personas, tipo, inmueble_id)
    VALUES (v_dir, NULLIF(btrim(coalesce(e->>'nombre_ref', '')), ''), 1, 'propietario', i.id)
    RETURNING * INTO s;
    INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
    VALUES (s.id, 'creada', p_admin_email, jsonb_build_object('tipo', 'propietario', 'inmueble_id', i.id));
    RETURN NEXT s;
  END LOOP;
END;
$$;

-- Fusiona dos propiedades duplicadas: mueve solicitudes y propietarios del
-- origen al destino y elimina el origen (que queda vacío).
CREATE OR REPLACE FUNCTION public.inmueble_fusionar(p_origen bigint, p_destino bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  IF p_origen = p_destino THEN RAISE EXCEPTION 'Elegí una propiedad distinta' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM inmuebles WHERE id = p_destino) THEN
    RAISE EXCEPTION 'Propiedad destino no encontrada' USING ERRCODE = 'P0002';
  END IF;
  UPDATE solicitudes SET inmueble_id = p_destino WHERE inmueble_id = p_origen;
  -- Vínculos activos que ya existen en el destino: se cierran en el origen.
  UPDATE inmueble_propietarios o SET desvinculado_at = NOW()
  WHERE o.inmueble_id = p_origen AND o.desvinculado_at IS NULL
    AND EXISTS (SELECT 1 FROM inmueble_propietarios d
                WHERE d.inmueble_id = p_destino AND d.propietario_id = o.propietario_id AND d.desvinculado_at IS NULL);
  UPDATE inmueble_propietarios SET inmueble_id = p_destino WHERE inmueble_id = p_origen;
  DELETE FROM inmuebles WHERE id = p_origen;
END;
$$;

REVOKE ALL ON FUNCTION public.inmueble_obtener_o_crear(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.solicitudes_crear_lote(bigint, jsonb, jsonb, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.inmueble_fusionar(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inmueble_obtener_o_crear(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.solicitudes_crear_lote(bigint, jsonb, jsonb, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inmueble_fusionar(bigint, bigint) TO authenticated;

COMMIT;

-- ✅ Verificar con:
-- SELECT count(*) FILTER (WHERE inmueble_id IS NULL) AS sin_propiedad, count(*) FROM solicitudes;
-- SELECT * FROM inmuebles ORDER BY id;
