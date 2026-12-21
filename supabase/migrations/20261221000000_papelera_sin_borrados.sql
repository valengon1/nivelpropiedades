-- ============================================================
-- PAPELERA: A PARTIR DE HOY NO SE BORRA NADA
-- Parte 5 (aditiva). Requiere las partes 1 a 4.
--
-- Pedido de Nivel Propiedades (21/12/2026): ninguna solicitud, ficha,
-- propietario, propiedad ni documento puede volver a borrarse.
--
--   · "Eliminar" en el panel pasa a ser MOVER A LA PAPELERA: el enlace deja
--     de funcionar y la solicitud sale de las listas, pero los datos, fotos y
--     PDF se conservan y se pueden restaurar.
--   · La base de datos RECHAZA cualquier DELETE o TRUNCATE sobre solicitudes,
--     fichas, propietarios, propiedades, vínculos y auditoría (también desde
--     el panel de Supabase o con SQL).
--   · Storage: los usuarios del panel ya no pueden borrar ni reemplazar
--     archivos del bucket de documentos (sólo verlos y subir nuevos).
--
-- Se puede ejecutar más de una vez.
-- ============================================================

BEGIN;

-- ── Columnas de papelera ────────────────────────────────────────────────────
ALTER TABLE public.solicitudes ADD COLUMN IF NOT EXISTS eliminada_at TIMESTAMPTZ;
ALTER TABLE public.solicitudes ADD COLUMN IF NOT EXISTS eliminada_por TEXT;
ALTER TABLE public.inmuebles   ADD COLUMN IF NOT EXISTS eliminado_at TIMESTAMPTZ;
ALTER TABLE public.inmuebles   ADD COLUMN IF NOT EXISTS eliminado_por TEXT;
-- Propiedad fusionada en otra (antes se borraba; ahora queda registrada).
ALTER TABLE public.inmuebles   ADD COLUMN IF NOT EXISTS fusionado_en BIGINT REFERENCES public.inmuebles(id);

CREATE INDEX IF NOT EXISTS idx_solicitudes_eliminada ON public.solicitudes (eliminada_at) WHERE eliminada_at IS NOT NULL;

-- ── Bloqueo de borrados ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.impedir_borrado()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'No se permite borrar datos de %: usá la papelera del panel', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['solicitudes','fichas_personas','propietarios','inmuebles','inmueble_propietarios','solicitudes_audit'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.impedir_borrado()', t || '_no_delete', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.impedir_borrado()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- ── Storage: ver y subir sí; borrar o reemplazar no ─────────────────────────
DROP POLICY IF EXISTS "allow_auth_all" ON storage.objects;
DROP POLICY IF EXISTS "solicitudes_docs_auth_select" ON storage.objects;
CREATE POLICY "solicitudes_docs_auth_select" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'solicitudes-docs');
DROP POLICY IF EXISTS "solicitudes_docs_auth_insert" ON storage.objects;
CREATE POLICY "solicitudes_docs_auth_insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'solicitudes-docs');

-- ── Formulario público: una solicitud en la papelera no existe ─────────────
CREATE OR REPLACE FUNCTION public._ficha_solicitud(p_id bigint, p_token uuid)
RETURNS public.solicitudes
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.* FROM solicitudes s WHERE s.id = p_id AND s.token = p_token AND s.eliminada_at IS NULL
$$;
REVOKE ALL ON FUNCTION public._ficha_solicitud(bigint, uuid) FROM PUBLIC, anon, authenticated;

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
      AND s.eliminada_at IS NULL
  )
$$;

-- ficha_finalizar busca la solicitud por su cuenta: se agrega el filtro.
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
  SELECT * INTO s FROM solicitudes WHERE id = p_id AND token = p_token AND eliminada_at IS NULL FOR UPDATE;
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

-- ── Panel: eliminar = mover a la papelera ───────────────────────────────────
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
  UPDATE solicitudes SET eliminada_at = NOW(), eliminada_por = p_admin_email
  WHERE id = p_id AND eliminada_at IS NULL
  RETURNING * INTO s;
  IF s.id IS NULL THEN RETURN; END IF;
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (s.id, 'solicitud_a_papelera', p_admin_email, jsonb_build_object(
    'tipo', s.tipo, 'estado', s.estado, 'inmueble_id', s.inmueble_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.solicitud_restaurar(p_id bigint, p_admin_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  s solicitudes;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  UPDATE solicitudes SET eliminada_at = NULL, eliminada_por = NULL
  WHERE id = p_id AND eliminada_at IS NOT NULL
  RETURNING * INTO s;
  IF s.id IS NULL THEN RETURN; END IF;
  -- Si su propiedad estaba en la papelera, vuelve también.
  UPDATE inmuebles SET eliminado_at = NULL, eliminado_por = NULL
  WHERE id = s.inmueble_id AND eliminado_at IS NOT NULL AND fusionado_en IS NULL;
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (s.id, 'solicitud_restaurada', p_admin_email, jsonb_build_object('inmueble_id', s.inmueble_id));
END;
$$;

-- Propiedad completa a la papelera: sus solicitudes también; los vínculos con
-- propietarios se cierran (quedan en el historial). Nada se borra.
CREATE OR REPLACE FUNCTION public.inmueble_eliminar(p_id bigint, p_admin_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_etq text;
  v_ahora timestamptz := NOW();
  v_sols bigint[];
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT inmueble_etiqueta(i) INTO v_etq FROM inmuebles i WHERE i.id = p_id AND i.eliminado_at IS NULL;
  IF v_etq IS NULL THEN RETURN; END IF;
  WITH u AS (
    UPDATE solicitudes SET eliminada_at = v_ahora, eliminada_por = p_admin_email
    WHERE inmueble_id = p_id AND eliminada_at IS NULL RETURNING id
  ) SELECT coalesce(array_agg(id), '{}') INTO v_sols FROM u;
  UPDATE inmueble_propietarios SET desvinculado_at = v_ahora
  WHERE inmueble_id = p_id AND desvinculado_at IS NULL;
  UPDATE inmuebles SET eliminado_at = v_ahora, eliminado_por = p_admin_email WHERE id = p_id;
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (NULL, 'inmueble_a_papelera', p_admin_email, jsonb_build_object(
    'inmueble_id', p_id, 'direccion', v_etq, 'solicitudes', to_jsonb(v_sols)));
END;
$$;

-- Restaura la propiedad con lo que se fue a la papelera junto con ella.
CREATE OR REPLACE FUNCTION public.inmueble_restaurar(p_id bigint, p_admin_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  i inmuebles;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM inmuebles WHERE id = p_id AND eliminado_at IS NOT NULL AND fusionado_en IS NULL FOR UPDATE;
  IF i.id IS NULL THEN RETURN; END IF;
  UPDATE solicitudes SET eliminada_at = NULL, eliminada_por = NULL
  WHERE inmueble_id = p_id AND eliminada_at = i.eliminado_at;
  -- Vínculos cerrados al mandarla a la papelera (si no hay otro activo).
  UPDATE inmueble_propietarios v SET desvinculado_at = NULL
  WHERE v.inmueble_id = p_id AND v.desvinculado_at = i.eliminado_at
    AND NOT EXISTS (SELECT 1 FROM inmueble_propietarios w
                    WHERE w.inmueble_id = p_id AND w.propietario_id = v.propietario_id AND w.desvinculado_at IS NULL);
  UPDATE inmuebles SET eliminado_at = NULL, eliminado_por = NULL WHERE id = p_id;
  INSERT INTO solicitudes_audit (solicitud_id, accion, admin_email, detalles)
  VALUES (NULL, 'inmueble_restaurado', p_admin_email, jsonb_build_object('inmueble_id', p_id));
END;
$$;

-- Buscar o crear: si la dirección estaba en la papelera vuelve a usarse; si se
-- fusionó, se usa la propiedad en la que quedó.
CREATE OR REPLACE FUNCTION public.inmueble_obtener_o_crear(p_direccion text, p_piso text DEFAULT NULL, p_depto text DEFAULT NULL)
RETURNS public.inmuebles
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
  v inmuebles;
  n int := 0;
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  INSERT INTO inmuebles (direccion, piso, depto)
  VALUES (btrim(p_direccion), NULLIF(btrim(coalesce(p_piso, '')), ''), NULLIF(btrim(coalesce(p_depto, '')), ''))
  ON CONFLICT (clave_normalizada) DO UPDATE SET direccion = inmuebles.direccion
  RETURNING * INTO v;
  WHILE v.fusionado_en IS NOT NULL AND n < 10 LOOP
    SELECT * INTO v FROM inmuebles WHERE id = v.fusionado_en;
    n := n + 1;
  END LOOP;
  IF v.eliminado_at IS NOT NULL THEN
    UPDATE inmuebles SET eliminado_at = NULL, eliminado_por = NULL WHERE id = v.id RETURNING * INTO v;
  END IF;
  RETURN v;
END;
$$;

-- Fusionar: la propiedad duplicada ya no se borra; queda marcada como
-- fusionada en la otra (y fuera de las listas).
CREATE OR REPLACE FUNCTION public.inmueble_fusionar(p_origen bigint, p_destino bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
BEGIN
  IF auth.role() <> 'authenticated' THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
  IF p_origen = p_destino THEN RAISE EXCEPTION 'Elegí una propiedad distinta' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM inmuebles WHERE id = p_destino AND eliminado_at IS NULL) THEN
    RAISE EXCEPTION 'Propiedad destino no encontrada' USING ERRCODE = 'P0002';
  END IF;
  UPDATE solicitudes SET inmueble_id = p_destino WHERE inmueble_id = p_origen;
  UPDATE inmueble_propietarios o SET desvinculado_at = NOW()
  WHERE o.inmueble_id = p_origen AND o.desvinculado_at IS NULL
    AND EXISTS (SELECT 1 FROM inmueble_propietarios d
                WHERE d.inmueble_id = p_destino AND d.propietario_id = o.propietario_id AND d.desvinculado_at IS NULL);
  UPDATE inmueble_propietarios SET inmueble_id = p_destino WHERE inmueble_id = p_origen;
  UPDATE inmuebles SET fusionado_en = p_destino, eliminado_at = NOW() WHERE id = p_origen;
END;
$$;

REVOKE ALL ON FUNCTION public.solicitud_restaurar(bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.inmueble_restaurar(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.solicitud_restaurar(bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inmueble_restaurar(bigint, text) TO authenticated;

COMMIT;
