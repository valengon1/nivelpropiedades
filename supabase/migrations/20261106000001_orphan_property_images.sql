-- Fotos de property-images que ya no usa ninguna propiedad (reemplazadas,
-- remarcadas o de propiedades borradas). El sync las borra una vez por día
-- para que no se acumulen y vuelvan a pasar el límite del plan.
CREATE OR REPLACE FUNCTION public.orphan_property_images(max_files int DEFAULT 500)
RETURNS SETOF text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, storage
AS $$
  SELECT o.name
  FROM storage.objects o
  WHERE o.bucket_id = 'property-images'
    -- Margen de un día: fotos recién subidas desde el admin o el bot de
    -- WhatsApp que todavía no quedaron guardadas en una propiedad.
    AND o.created_at < now() - interval '1 day'
    -- Si la tabla viniera vacía todas parecerían huérfanas: no borrar nada.
    AND EXISTS (SELECT 1 FROM properties)
    AND NOT EXISTS (
      SELECT 1 FROM properties p
      WHERE p.images::text LIKE '%' || o.name || '%'
         OR coalesce(p.image, '') LIKE '%' || o.name || '%'
    )
    AND NOT EXISTS (SELECT 1 FROM whatsapp_sessions s WHERE s::text LIKE '%' || o.name || '%')
  ORDER BY o.created_at
  LIMIT max_files;
$$;

REVOKE ALL ON FUNCTION public.orphan_property_images(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.orphan_property_images(int) TO service_role;
