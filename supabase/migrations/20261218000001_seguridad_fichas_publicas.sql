-- ============================================================
-- SEGURIDAD DEL FORMULARIO PÚBLICO — Parte 2 de 2
--
-- EJECUTAR DESPUÉS de publicar la versión del sitio que usa las funciones
-- ficha_obtener / ficha_guardar / ficha_finalizar (parte 1). Si se ejecuta
-- antes, el formulario publicado anteriormente deja de poder leer/guardar.
--
-- Antes de esta migración, cualquiera con la clave pública del sitio podía
-- leer TODAS las solicitudes y fichas (políticas USING (true) para anon),
-- modificar solicitudes pendientes y listar todas las fotos de DNI del bucket.
-- A partir de acá, anon sólo accede a través de las funciones, que exigen
-- id + token y devuelven únicamente los datos de esa solicitud.
--
-- No borra datos. Los enlaces existentes (/ficha/{id}?t={token}) siguen
-- funcionando igual. Se puede ejecutar más de una vez.
-- ============================================================

BEGIN;

-- ── Tablas: sin acceso directo para anon ────────────────────────────────────
DROP POLICY IF EXISTS "solicitudes_anon_select" ON public.solicitudes;
DROP POLICY IF EXISTS "solicitudes_anon_update_completar" ON public.solicitudes;
DROP POLICY IF EXISTS "fichas_anon_select" ON public.fichas_personas;
DROP POLICY IF EXISTS "fichas_anon_insert" ON public.fichas_personas;
DROP POLICY IF EXISTS "fichas_anon_update" ON public.fichas_personas;

REVOKE ALL ON public.solicitudes, public.fichas_personas, public.solicitudes_audit FROM anon;

-- ── Storage (bucket solicitudes-docs) ───────────────────────────────────────
-- Sin listado público: el bucket sigue siendo público para que las URLs ya
-- guardadas (DNI y PDF) sigan abriendo, pero ya no se puede enumerar su
-- contenido. Las rutas incluyen marca de tiempo, por lo que no son adivinables.
DROP POLICY IF EXISTS "allow_public_read" ON storage.objects;

-- Subidas anónimas sólo dentro de la carpeta de una solicitud pendiente y vigente
-- (fotos del DNI y PDF final). Sin sobrescritura (upsert) ni borrado.
DROP POLICY IF EXISTS "allow_anon_upload" ON storage.objects;
DROP POLICY IF EXISTS "solicitudes_docs_anon_insert" ON storage.objects;
CREATE POLICY "solicitudes_docs_anon_insert" ON storage.objects
  FOR INSERT TO anon
  WITH CHECK (
    bucket_id = 'solicitudes-docs'
    AND public.solicitud_acepta_archivos((storage.foldername(name))[1])
  );

COMMIT;

-- ✅ Verificar (como anon no debe devolver filas ni errores de permisos en RPC):
-- SET ROLE anon; SELECT count(*) FROM solicitudes;  -- → permission denied
-- SELECT ficha_obtener(<id>, '<token>');           -- → datos de esa solicitud
-- RESET ROLE;
