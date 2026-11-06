-- Espacio usado, para que el admin avise antes de pasar los límites del plan
-- (si se pasan, Supabase bloquea todo el proyecto y la web deja de cargar).
CREATE OR REPLACE FUNCTION public.storage_usage()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT json_build_object(
    'files_bytes', (SELECT coalesce(sum((metadata->>'size')::bigint), 0) FROM storage.objects),
    'db_bytes', pg_database_size(current_database())
  );
$$;

REVOKE ALL ON FUNCTION public.storage_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_usage() TO authenticated;
