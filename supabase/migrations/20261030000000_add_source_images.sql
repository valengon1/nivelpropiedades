-- Fotos de KiteProp de las que salen las imágenes actuales. Las fotos con marca
-- de agua no conservan esa referencia, y sin ella el sync no puede saber si
-- las fotos cambiaron en KiteProp.
ALTER TABLE properties ADD COLUMN IF NOT EXISTS source_images TEXT[];
