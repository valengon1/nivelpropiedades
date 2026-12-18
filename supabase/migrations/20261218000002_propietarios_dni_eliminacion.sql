-- ============================================================
-- PROPIETARIOS: DNI (frente y dorso) + ELIMINACIÓN DE SOLICITUDES
-- Parte 3 (aditiva, no destructiva). Requiere las partes 1 y 2.
--
-- Qué hace:
--   · Agrega a `propietarios` las fotos del DNI (frente y dorso).
--   · El formulario público de propietarios pasa a pedir (obligatorio) las
--     fotos del DNI, igual que el de inquilinos. Sigue sin aceptar datos
--     laborales ni habitacionales.
--   · Al completar el formulario, las fotos quedan en la ficha del propietario.
--   · `datos_completos` exige también las fotos del DNI.
--   · Funciones del panel para eliminar una solicitud o una propiedad completa
--     sin borrar propietarios del registro general.
--
-- No modifica ni borra datos existentes. Se puede ejecutar más de una vez.
-- ============================================================

BEGIN;

-- ── Fotos del DNI en el registro de propietarios ────────────────────────────
ALTER TABLE public.propietarios ADD COLUMN IF NOT EXISTS dni_frente_url TEXT
  CHECK (dni_frente_url IS NULL OR length(dni_frente_url) <= 500);
ALTER TABLE public.propietarios ADD COLUMN IF NOT EXISTS dni_dorso_url TEXT
  CHECK (dni_dorso_url IS NULL OR length(dni_dorso_url) <= 500);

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
    AND btrim(coalesce(NEW.email, '')) <> ''
    AND btrim(coalesce(NEW.dni_frente_url, '')) <> ''
    AND btrim(coalesce(NEW.dni_dorso_url, '')) <> '';
  RETURN NEW;
END;
$$;

-- Recalcular los existentes (el trigger corre en cada UPDATE).
UPDATE public.propietarios SET updated_at = updated_at;

-- ── Formulario público ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._ficha_campos_permitidos(p_tipo text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_tipo = 'propietario' THEN ARRAY[
    'nombre','apellido','dni','cuit_cuil','fecha_nacimiento','lugar_nacimiento','nacionalidad',
    'profesion','estado_civil','nombre_conyuge','apellido_conyuge',
    'dom_calle','dom_numero','dom_piso','dom_depto','dom_localidad','dom_provincia','dom_cp',
    'telefono_particular','celular','email',
    'dni_frente_url','dni_dorso_url'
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
  END IF;
  -- Fotos del DNI: obligatorias para inquilinos y propietarios.
  IF coalesce(f.dni_frente_url, '') = '' THEN RETURN 'El DNI Frente es obligatorio'; END IF;
  IF coalesce(f.dni_dorso_url, '') = '' THEN RETURN 'El DNI Dorso es obligatorio'; END IF;
  RETURN '';
END;
$$;

-- Registra (o reutiliza) al propietario a partir de su ficha, con sus fotos
-- del DNI, y lo vincula con la propiedad de la solicitud.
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
      telefono_particular = f.telefono_particular, celular = f.celular, email = f.email,
      dni_frente_url = coalesce(f.dni_frente_url, dni_frente_url),
      dni_dorso_url = coalesce(f.dni_dorso_url, dni_dorso_url)
    WHERE id = v_destino;
    v_nota := 'Datos del propietario actualizados desde el formulario.';
  ELSIF v_existente IS NOT NULL THEN
    -- El DNI ya está registrado: se vincula a ese propietario SIN sobrescribir
    -- sus datos (sólo se completan los campos vacíos).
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
      celular = coalesce(p.celular, f.celular), email = coalesce(p.email, f.email),
      dni_frente_url = coalesce(p.dni_frente_url, f.dni_frente_url),
      dni_dorso_url = coalesce(p.dni_dorso_url, f.dni_dorso_url)
    WHERE p.id = v_destino;
    v_nota := 'El DNI ya estaba registrado: se vinculó al propietario existente sin modificar sus datos. Revisá los datos enviados.';
  ELSE
    INSERT INTO propietarios (
      nombre, apellido, dni, cuit_cuil, fecha_nacimiento, lugar_nacimiento, nacionalidad, profesion,
      estado_civil, nombre_conyuge, apellido_conyuge, dom_calle, dom_numero, dom_piso, dom_depto,
      dom_localidad, dom_provincia, dom_cp, telefono_particular, celular, email,
      dni_frente_url, dni_dorso_url
    ) VALUES (
      btrim(f.nombre), btrim(f.apellido), f.dni, f.cuit_cuil, f.fecha_nacimiento, f.lugar_nacimiento,
      f.nacionalidad, f.profesion, f.estado_civil, f.nombre_conyuge, f.apellido_conyuge,
      f.dom_calle, f.dom_numero, f.dom_piso, f.dom_depto, f.dom_localidad, f.dom_provincia, f.dom_cp,
      f.telefono_particular, f.celular, f.email,
      f.dni_frente_url, f.dni_dorso_url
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

-- ── Eliminación (panel) ─────────────────────────────────────────────────────
-- Archivos de una solicitud que NO deben borrarse del storage porque forman
-- parte de la ficha de un propietario (sus fotos del DNI).
CREATE OR REPLACE FUNCTION public.solicitud_archivos_protegidos(p_id bigint)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(array_agg(u), '{}') FROM (
    SELECT dni_frente_url u FROM propietarios
      WHERE dni_frente_url LIKE '%/solicitudes-docs/solicitud-' || p_id || '/%'
    UNION
    SELECT dni_dorso_url FROM propietarios
      WHERE dni_dorso_url LIKE '%/solicitudes-docs/solicitud-' || p_id || '/%'
  ) x
$$;

-- Elimina una solicitud (cualquier tipo o estado). El enlace deja de existir.
-- Las fichas se borran en cascada; los propietarios NO se tocan: si la
-- solicitud registró a un propietario, éste sigue en el registro general y
-- vinculado a sus propiedades (el vínculo sólo pierde la referencia).
CREATE OR REPLACE FUNCTION public.solicitud_eliminar(p_id bigint, p_admin_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  s solicitudes;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM solicitudes WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL THEN RETURN; END IF;
  DELETE FROM solicitudes WHERE id = p_id;
  -- Registro de auditoría sin datos personales.
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (NULL, 'solicitud_eliminada', p_admin_email, jsonb_build_object(
    'solicitud_id', s.id, 'tipo', s.tipo, 'estado', s.estado, 'inmueble_id', s.inmueble_id));
END;
$$;

-- Elimina una propiedad con todas sus solicitudes. Los propietarios vinculados
-- se desvinculan pero siguen en el registro general (y en sus otras propiedades).
CREATE OR REPLACE FUNCTION public.inmueble_eliminar(p_id bigint, p_admin_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_sols bigint[];
  v_etq text;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT inmueble_etiqueta(i) INTO v_etq FROM inmuebles i WHERE i.id = p_id;
  IF v_etq IS NULL THEN RETURN; END IF;
  SELECT coalesce(array_agg(id), '{}') INTO v_sols FROM solicitudes WHERE inmueble_id = p_id;
  DELETE FROM solicitudes WHERE inmueble_id = p_id;
  DELETE FROM inmueble_propietarios WHERE inmueble_id = p_id;
  DELETE FROM inmuebles WHERE id = p_id;
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (NULL, 'inmueble_eliminado', p_admin_email, jsonb_build_object(
    'inmueble_id', p_id, 'direccion', v_etq, 'solicitudes', to_jsonb(v_sols)));
END;
$$;

REVOKE ALL ON FUNCTION public.solicitud_archivos_protegidos(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.solicitud_eliminar(bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.inmueble_eliminar(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.solicitud_archivos_protegidos(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.solicitud_eliminar(bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inmueble_eliminar(bigint, text) TO authenticated;

COMMIT;
