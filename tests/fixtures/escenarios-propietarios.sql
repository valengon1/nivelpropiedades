\set ON_ERROR_STOP 1
\set QUIET 1
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', msg; END IF;
  RAISE NOTICE 'OK  %', msg;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text) TO anon, authenticated;

-- Helper: ejecuta SQL y devuelve el mensaje de error ('' si no falló)
CREATE OR REPLACE FUNCTION pg_temp.err(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE q;
  RETURN '';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.err(text) TO anon, authenticated;

-- ═══ 1. Seguridad: anon no lee tablas ═══════════════════════════════════════
SET ROLE anon;
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM solicitudes') LIKE 'permission denied%', 'anon no puede leer solicitudes');
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM fichas_personas') LIKE 'permission denied%', 'anon no puede leer fichas_personas');
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM propietarios') LIKE 'permission denied%', 'anon no puede leer propietarios');
SELECT pg_temp.ok(pg_temp.err('SELECT * FROM inmuebles') LIKE 'permission denied%', 'anon no puede leer inmuebles');
SELECT pg_temp.ok(pg_temp.err($q$UPDATE solicitudes SET estado='completada'$q$) LIKE 'permission denied%', 'anon no puede modificar solicitudes');
SELECT pg_temp.ok(pg_temp.err($q$SELECT _propietario_desde_ficha(null::solicitudes, null::fichas_personas)$q$) LIKE 'permission denied%', 'anon no puede llamar funciones internas');
SELECT pg_temp.ok(pg_temp.err($q$SELECT solicitudes_crear_lote(1)$q$) LIKE 'permission denied%', 'anon no puede crear solicitudes');
RESET ROLE;

-- Tokens (como superusuario, sólo para el test)
SELECT token AS tok1 FROM solicitudes WHERE id = 1 \gset
SELECT token AS tok3 FROM solicitudes WHERE id = 3 \gset
SELECT token AS tok4 FROM solicitudes WHERE id = 4 \gset

-- ═══ 2. Enlaces existentes siguen funcionando ═══════════════════════════════
SET ROLE anon;
SELECT pg_temp.ok(ficha_obtener(3, gen_random_uuid()) IS NULL, 'token incorrecto → no encontrada');
SELECT pg_temp.ok(ficha_obtener(1, :'tok1') = '{"solicitud":{"id":1,"tipo":"inquilino","estado":"completada"}}'::jsonb,
  'solicitud completada no devuelve datos personales');
SELECT pg_temp.ok((ficha_obtener(4, :'tok4')->'solicitud'->>'estado') = 'vencida' AND ficha_obtener(4, :'tok4') ? 'fichas' = false,
  'solicitud vencida no devuelve datos');
SELECT pg_temp.ok((ficha_obtener(3, :'tok3')->'fichas'->0->>'nombre') = 'Carla', 'solicitud legacy pendiente devuelve su ficha');
SELECT pg_temp.ok((ficha_obtener(3, :'tok3')->'solicitud'->>'direccion') = 'Belgrano 55', 'solicitud legacy muestra su dirección');
SELECT pg_temp.ok((ficha_guardar(3, :'tok3', 1, '{"apellido":"Gómez Ruiz","paso_completado":2}')->>'apellido') = 'Gómez Ruiz',
  'autoguardado en solicitud legacy');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(3, %L, 2, %L)', :'tok3', '{}')) = 'Persona inválida',
  'no se puede escribir una persona fuera de la solicitud');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(4, %L, 1, %L)', :'tok4', '{"nombre":"X"}')) = 'La solicitud ya no admite cambios',
  'solicitud vencida no acepta cambios');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(1, %L, 1, %L)', :'tok1', '{"nombre":"X"}')) = 'La solicitud ya no admite cambios',
  'solicitud completada no acepta cambios');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(3, %L, 1, %L)', :'tok3',
  '{"dni_frente_url":"https://x/storage/v1/object/public/solicitudes-docs/solicitud-1/persona-1/frente.jpg"}')) = 'Archivo de DNI inválido',
  'no se puede referenciar el DNI de otra solicitud');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(3, %L, 1, %L)', :'tok3', '{"completada":true}')) = 'El CUIT/CUIL es obligatorio',
  'validación backend al confirmar una ficha incompleta');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_finalizar(3, %L)', :'tok3')) = 'Faltan fichas por completar',
  'no se puede finalizar con fichas incompletas');
RESET ROLE;

-- ═══ 3. Admin: nueva propiedad + 2 inquilinos + 1 propietario nuevo ═══════
SET ROLE authenticated;
SELECT (inmueble_obtener_o_crear('Av. Libertador 4500', '3', 'B')).id AS inm_a \gset
SELECT pg_temp.ok((inmueble_obtener_o_crear('av libertador 4500', '3', 'b')).id = :inm_a, 'misma dirección/piso/depto no se duplica');
SELECT pg_temp.ok((inmueble_obtener_o_crear('Av. Libertador 4500', '4', 'B')).id <> :inm_a, 'otro piso = otra propiedad');
SELECT pg_temp.ok(pg_temp.err('SELECT solicitudes_crear_lote(' || :inm_a || ')') = 'Agregá al menos un inquilino o un propietario',
  'lote vacío rechazado');

CREATE TEMP TABLE lote1 AS
SELECT * FROM solicitudes_crear_lote(:inm_a,
  '[{"nombre_ref":"Inquilino 1"},{"nombre_ref":"Inquilino 2"}]',
  '[]', '[{"nombre_ref":"Dueño nuevo"}]', 'admin@test');
SELECT pg_temp.ok((SELECT count(*) FROM lote1) = 3, 'lote crea 3 solicitudes (2 inquilinos + 1 propietario)');
SELECT pg_temp.ok((SELECT count(*) FROM lote1 WHERE tipo = 'inquilino' AND inmueble_id = :inm_a) = 2, 'inquilinos vinculados a la propiedad');
SELECT pg_temp.ok((SELECT count(DISTINCT token) FROM lote1) = 3, 'cada solicitud tiene su enlace individual');
SELECT id AS sol_prop, token AS tok_prop FROM lote1 WHERE tipo = 'propietario' \gset
RESET ROLE;

-- ═══ 4. Propietario completa su formulario (sin datos laborales) ══════════
SET ROLE anon;
SELECT pg_temp.ok((ficha_obtener(:sol_prop, :'tok_prop')->'solicitud'->>'tipo') = 'propietario', 'formulario sabe que es de propietario');
SELECT pg_temp.ok((ficha_obtener(:sol_prop, :'tok_prop')->'solicitud'->>'direccion') = 'Av. Libertador 4500 · Piso 3 · Depto B',
  'formulario muestra dirección con piso y depto');
SELECT ficha_guardar(:sol_prop, :'tok_prop', 1, '{
  "nombre":"Roberto","apellido":"Martínez","dni":"20.123.456","cuit_cuil":"20-20123456-3",
  "fecha_nacimiento":"1970-05-10","nacionalidad":"Argentina","estado_civil":"casado",
  "nombre_conyuge":"Laura","apellido_conyuge":"Sosa",
  "trabaja":true,"empresa":"NO DEBE GUARDARSE",
  "paso_completado":1}') IS NOT NULL;
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(%s, %L, 1, %L)', :sol_prop, :'tok_prop',
  '{"dni_frente_url":"https://evil/x.jpg"}')) = 'Archivo de DNI inválido', 'propietario: DNI fuera de su carpeta rechazado');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(%s, %L, 1, %L)', :sol_prop, :'tok_prop', '{
  "dom_calle":"Cabildo","dom_numero":"100","dom_localidad":"CABA","dom_provincia":"CABA","dom_cp":"1426",
  "telefono_particular":"011 4444-5555","celular":"11 5555-6666","email":"roberto@mail.com",
  "paso_completado":3,"completada":true}')) = 'El DNI Frente es obligatorio', 'propietario: el DNI frente es obligatorio');
SELECT ficha_guardar(:sol_prop, :'tok_prop', 1, format('{
  "dom_calle":"Cabildo","dom_numero":"100","dom_localidad":"CABA","dom_provincia":"CABA","dom_cp":"1426",
  "telefono_particular":"011 4444-5555","celular":"11 5555-6666","email":"roberto@mail.com",
  "dni_frente_url":"https://x/storage/v1/object/public/solicitudes-docs/solicitud-%1$s/persona-1/frente-1.jpg",
  "dni_dorso_url":"https://x/storage/v1/object/public/solicitudes-docs/solicitud-%1$s/persona-1/dorso-1.jpg",
  "paso_completado":4,"completada":true}', :sol_prop)::jsonb) IS NOT NULL;
SELECT pg_temp.ok(ficha_finalizar(:sol_prop, :'tok_prop') = '{"ok":true}', 'propietario finaliza el formulario');
SELECT pg_temp.ok((ficha_obtener(:sol_prop, :'tok_prop')->'solicitud'->>'estado') = 'completada', 'enlace queda como completado');
RESET ROLE;

SET ROLE authenticated;
SELECT pg_temp.ok((SELECT trabaja IS NULL AND empresa IS NULL FROM fichas_personas WHERE solicitud_id = :sol_prop),
  'ficha de propietario no guardó campos laborales');
SELECT pg_temp.ok((SELECT dni_frente_url LIKE '%/solicitud-' || :sol_prop || '/persona-1/frente-1.jpg' FROM fichas_personas WHERE solicitud_id = :sol_prop),
  'ficha de propietario guardó el DNI de su propia carpeta');
SELECT id AS prop_rob FROM propietarios WHERE dni_normalizado = '20123456' \gset
SELECT pg_temp.ok((SELECT datos_completos FROM propietarios WHERE id = :prop_rob), 'propietario registrado automáticamente con datos completos');
SELECT pg_temp.ok((SELECT dni_frente_url LIKE '%/solicitud-' || :sol_prop || '/persona-1/frente-1.jpg'
  AND dni_dorso_url LIKE '%/dorso-1.jpg' FROM propietarios WHERE id = :prop_rob), 'fotos del DNI guardadas en la ficha del propietario');
SELECT pg_temp.ok((SELECT propietario_id FROM solicitudes WHERE id = :sol_prop) = :prop_rob, 'solicitud referencia al propietario creado');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM inmueble_propietarios WHERE inmueble_id = :inm_a AND propietario_id = :prop_rob
  AND origen = 'solicitud' AND desvinculado_at IS NULL), 'propietario vinculado a la propiedad');

-- ═══ 5. Vincular el mismo propietario a una segunda propiedad ═════════════
SELECT (inmueble_obtener_o_crear('Gral. Paz 300')).id AS inm_b \gset
CREATE TEMP TABLE lote2 AS SELECT * FROM solicitudes_crear_lote(:inm_b, '[]',
  format('[{"propietario_id":%s,"solicitar_datos":true}]', :prop_rob)::jsonb, '[]');
SELECT pg_temp.ok((SELECT count(*) FROM lote2) = 0, 'propietario con datos completos: NO se genera nueva solicitud');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM inmueble_propietarios WHERE inmueble_id = :inm_b AND propietario_id = :prop_rob AND origen = 'existente'),
  'propietario existente vinculado a la segunda propiedad');
SELECT pg_temp.ok((SELECT count(*) FROM propietarios WHERE dni_normalizado = '20123456') = 1, 'datos personales almacenados una sola vez');
-- Vincular dos veces no duplica
SELECT count(*) FROM solicitudes_crear_lote(:inm_b, '[]', format('[{"propietario_id":%s}]', :prop_rob)::jsonb, '[]');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = :inm_b AND propietario_id = :prop_rob AND desvinculado_at IS NULL) = 1,
  'vínculo activo no se duplica');

-- ═══ 6. Varios propietarios en una misma propiedad ════════════════════════
INSERT INTO propietarios (nombre, apellido, dni) VALUES ('Laura', 'Sosa', '22333444') RETURNING id AS prop_lau \gset
SELECT pg_temp.ok(NOT (SELECT datos_completos FROM propietarios WHERE id = :prop_lau), 'alta manual incompleta queda como pendiente');
CREATE TEMP TABLE lote3 AS SELECT * FROM solicitudes_crear_lote(:inm_a, '[]',
  format('[{"propietario_id":%s,"solicitar_datos":true}]', :prop_lau)::jsonb, '[]');
SELECT pg_temp.ok((SELECT count(*) FROM lote3 WHERE tipo = 'propietario' AND propietario_id = :prop_lau) = 1,
  'propietario existente incompleto: se genera solicitud para completar datos');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = :inm_a AND desvinculado_at IS NULL) = 2,
  'la propiedad tiene 2 propietarios');
SELECT id AS sol_lau, token AS tok_lau FROM lote3 \gset
RESET ROLE;

SET ROLE anon;
SELECT ficha_guardar(:sol_lau, :'tok_lau', 1, '{
  "nombre":"Laura","apellido":"Sosa","dni":"22333444","cuit_cuil":"27-22333444-1","fecha_nacimiento":"1975-01-02",
  "estado_civil":"casado","dom_calle":"Cabildo","dom_numero":"100","dom_localidad":"CABA","dom_provincia":"CABA",
  "dom_cp":"1426","telefono_particular":"011 4444-5555","celular":"11 5555-7777","email":"laura@mail.com","completada":true}'::jsonb
  || jsonb_build_object('dni_frente_url', format('https://x/storage/v1/object/public/solicitudes-docs/solicitud-%s/persona-1/frente-2.jpg', :sol_lau),
                        'dni_dorso_url', format('https://x/storage/v1/object/public/solicitudes-docs/solicitud-%s/persona-1/dorso-2.jpg', :sol_lau))) IS NOT NULL;
SELECT ficha_finalizar(:sol_lau, :'tok_lau');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT datos_completos AND celular = '11 5555-7777' FROM propietarios WHERE id = :prop_lau),
  'propietario incompleto quedó completo con su formulario');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_lau AND desvinculado_at IS NULL) = 1,
  'completar datos no duplica el vínculo');

-- ═══ 7. Editar propietario: se refleja en todas sus propiedades ═══════════
UPDATE propietarios SET celular = '11 9999-0000' WHERE id = :prop_rob;
SELECT pg_temp.ok((SELECT count(DISTINCT p.celular) = 1 AND min(p.celular) = '11 9999-0000'
  FROM inmueble_propietarios ip JOIN propietarios p ON p.id = ip.propietario_id
  WHERE ip.propietario_id = :prop_rob AND ip.desvinculado_at IS NULL), 'edición visible desde todas las propiedades vinculadas');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_rob AND desvinculado_at IS NULL) = 2,
  'ficha del propietario lista sus 2 propiedades');

-- ═══ 8. Duplicados por DNI ═════════════════════════════════════════════════
SELECT pg_temp.ok(pg_temp.err($q$INSERT INTO propietarios (nombre, apellido, dni) VALUES ('Otro','Duplicado','20 123 456')$q$)
  LIKE 'duplicate key%', 'DNI normalizado duplicado rechazado');
SELECT pg_temp.ok(pg_temp.err($q$INSERT INTO propietarios (nombre, apellido, dni) VALUES ('X','Y','12')$q$)
  LIKE '%propietarios_dni_valido%', 'DNI inválido rechazado');
SELECT pg_temp.ok(pg_temp.err($q$UPDATE propietarios SET email = 'no-es-email' WHERE id = 1$q$) LIKE '%check constraint%', 'email inválido rechazado');

-- ═══ 9. Formulario de nuevo propietario con DNI ya registrado ═════════════
CREATE TEMP TABLE lote4 AS SELECT * FROM solicitudes_crear_lote(:inm_b, '[]', '[]', '[{}]');
SELECT id AS sol_dup, token AS tok_dup FROM lote4 \gset
RESET ROLE;
SET ROLE anon;
SELECT ficha_guardar(:sol_dup, :'tok_dup', 1, '{
  "nombre":"Roberto","apellido":"Impostor","dni":"20123456","cuit_cuil":"x","fecha_nacimiento":"1970-05-10",
  "estado_civil":"soltero","dom_calle":"Falsa","dom_numero":"1","dom_localidad":"X","dom_provincia":"CABA",
  "dom_cp":"1","telefono_particular":"1","celular":"1","email":"a@b.co","completada":true}'::jsonb
  || jsonb_build_object('dni_frente_url', format('https://x/storage/v1/object/public/solicitudes-docs/solicitud-%s/persona-1/f.jpg', :sol_dup),
                        'dni_dorso_url', format('https://x/storage/v1/object/public/solicitudes-docs/solicitud-%s/persona-1/d.jpg', :sol_dup))) IS NOT NULL;
SELECT ficha_finalizar(:sol_dup, :'tok_dup');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT apellido = 'Martínez' AND celular = '11 9999-0000' FROM propietarios WHERE id = :prop_rob),
  'DNI existente: NO se sobrescriben los datos del propietario registrado');
SELECT pg_temp.ok((SELECT dni_frente_url NOT LIKE '%/solicitud-' || :sol_dup || '/%' FROM propietarios WHERE id = :prop_rob),
  'DNI existente: NO se reemplazan sus fotos del DNI');
SELECT pg_temp.ok((SELECT propietario_id = :prop_rob AND nota_sistema LIKE 'El DNI ya estaba registrado%' FROM solicitudes WHERE id = :sol_dup),
  'DNI existente: se vincula al existente y queda la nota para revisar');

-- ═══ 10. Desvincular sin eliminar ══════════════════════════════════════════
UPDATE inmueble_propietarios SET desvinculado_at = now()
WHERE inmueble_id = :inm_b AND propietario_id = :prop_rob AND desvinculado_at IS NULL;
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM propietarios WHERE id = :prop_rob), 'propietario desvinculado sigue registrado');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_rob AND desvinculado_at IS NULL) = 1,
  'propietario ahora con 1 propiedad activa');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_rob) = 2, 'el vínculo anterior queda en el historial');
-- Re-vincular después de desvincular está permitido
INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen) VALUES (:inm_b, :prop_rob, 'manual');
SELECT pg_temp.ok(true, 're-vincular tras desvincular');

-- ═══ 11. Historial de inquilinos: nueva operación no pisa la anterior ═════
CREATE TEMP TABLE lote5 AS SELECT * FROM solicitudes_crear_lote(:inm_a, '[{"nombre_ref":"Nueva operación","cantidad_personas":2}]');
SELECT pg_temp.ok((SELECT count(*) FROM solicitudes WHERE inmueble_id = :inm_a AND tipo = 'inquilino') = 3,
  'nueva solicitud de inquilinos se agrega sin reemplazar las anteriores');
SELECT pg_temp.ok((SELECT cantidad_personas FROM lote5) = 2, 'enlace compartido para varios inquilinos');
SELECT pg_temp.ok(pg_temp.err(format('INSERT INTO solicitudes (direccion, cantidad_personas, tipo, inmueble_id) VALUES (%L, 2, %L, %s)',
  'x', 'propietario', :inm_a)) LIKE '%solicitudes_propietario_una_persona%', 'solicitud de propietario es siempre individual');

-- ═══ 12. Fusionar propiedades duplicadas ══════════════════════════════════
SELECT (inmueble_obtener_o_crear('Gral Paz 300 (dup)')).id AS inm_dup \gset
INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen) VALUES (:inm_dup, :prop_rob, 'manual'), (:inm_dup, :prop_lau, 'manual');
SELECT count(*) FROM solicitudes_crear_lote(:inm_dup, '[{}]');
SELECT inmueble_fusionar(:inm_dup, :inm_b);
SELECT pg_temp.ok((SELECT fusionado_en = :inm_b AND eliminado_at IS NOT NULL FROM inmuebles WHERE id = :inm_dup), 'propiedad duplicada queda marcada como fusionada (no se borra)');
SELECT pg_temp.ok((inmueble_obtener_o_crear('Gral Paz 300 (dup)')).id = :inm_b, 'la dirección fusionada lleva a la propiedad destino');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = :inm_b AND desvinculado_at IS NULL) = 2,
  'fusión conserva propietarios sin duplicar vínculos');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM solicitudes WHERE inmueble_id = :inm_dup), 'fusión mueve las solicitudes');

-- ═══ 13. Panel anterior (inserta sin inmueble_id) ═════════════════════════
INSERT INTO solicitudes (direccion, cantidad_personas) VALUES ('Belgrano  55', 1) RETURNING inmueble_id AS inm_legacy \gset
SELECT pg_temp.ok(:inm_legacy = 2, 'solicitud creada sin propiedad se agrupa por dirección automáticamente');
RESET ROLE;

-- ═══ 14. Storage ═══════════════════════════════════════════════════════════
INSERT INTO storage.buckets VALUES ('solicitudes-docs', 'solicitudes-docs', true) ON CONFLICT DO NOTHING;
SET ROLE anon;
SELECT pg_temp.ok(pg_temp.err(format($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('solicitudes-docs', 'solicitud-%s/persona-1/frente-1.jpg')$q$, 3)) = '',
  'anon sube DNI a una solicitud pendiente');
SELECT pg_temp.ok(pg_temp.err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('solicitudes-docs', 'solicitud-1/persona-1/x.jpg')$q$) LIKE '%row-level security%',
  'anon no sube archivos a una solicitud completada');
SELECT pg_temp.ok(pg_temp.err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('solicitudes-docs', 'otra-carpeta/x.jpg')$q$) LIKE '%row-level security%',
  'anon no sube archivos fuera de las carpetas de solicitudes');
SELECT pg_temp.ok((SELECT count(*) FROM storage.objects) = 0, 'anon no puede listar archivos del bucket');
RESET ROLE;

-- ═══ 15. Propietario existente sin DNI → datos pendientes ═════════════════
SET ROLE authenticated;
INSERT INTO propietarios (nombre, apellido, dni, cuit_cuil, fecha_nacimiento, estado_civil, dom_calle, dom_numero,
  dom_localidad, dom_provincia, dom_cp, telefono_particular, celular, email)
VALUES ('Mario', 'Sinfoto', '30111222', '20-30111222-1', '1980-01-01', 'soltero', 'A', '1', 'B', 'C', '1', '1', '1', 'm@m.co')
RETURNING id AS prop_mar \gset
SELECT pg_temp.ok(NOT (SELECT datos_completos FROM propietarios WHERE id = :prop_mar), 'sin fotos del DNI los datos quedan pendientes');

-- ═══ 16. Eliminar solicitudes ══════════════════════════════════════════════
-- 16a. Pendiente de inquilinos: el enlace deja de funcionar.
CREATE TEMP TABLE lote6 AS SELECT * FROM solicitudes_crear_lote(:inm_a, '[{"nombre_ref":"A borrar"}]');
SELECT id AS sol_del, token AS tok_del FROM lote6 \gset
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.ok(ficha_obtener(:sol_del, :'tok_del') IS NOT NULL, 'enlace funciona antes de eliminar');
SELECT pg_temp.ok(pg_temp.err(format('SELECT solicitud_eliminar(%s)', :sol_del)) LIKE 'permission denied%', 'anon no puede eliminar solicitudes');
SELECT pg_temp.ok(pg_temp.err(format('SELECT inmueble_eliminar(%s)', :inm_a)) LIKE 'permission denied%', 'anon no puede eliminar propiedades');
RESET ROLE;
SET ROLE authenticated;
SELECT solicitud_eliminar(:sol_del, 'admin@test');
SELECT pg_temp.ok((SELECT eliminada_at IS NOT NULL AND eliminada_por = 'admin@test' FROM solicitudes WHERE id = :sol_del), 'solicitud pendiente a la papelera (se conserva)');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM solicitudes_audit WHERE accion = 'solicitud_a_papelera' AND solicitud_id = :sol_del),
  'queda registro de auditoría de la eliminación');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.ok(ficha_obtener(:sol_del, :'tok_del') IS NULL, 'enlace eliminado deja de funcionar');
SELECT pg_temp.ok(pg_temp.err(format('SELECT ficha_guardar(%s, %L, 1, %L)', :sol_del, :'tok_del', '{"nombre":"X"}')) = 'Solicitud no encontrada',
  'enlace eliminado no acepta datos');
RESET ROLE;

-- 16b. Completada de propietario: el propietario sigue registrado, con sus
--      fotos y sus vínculos (incluida su otra propiedad).
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_rob AND desvinculado_at IS NULL) = 2,
  'antes: Roberto tiene 2 propiedades');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('solicitudes-docs', 'solicitud-' || :sol_prop || '/persona-1/frente-1.jpg'),
  ('solicitudes-docs', 'solicitud-' || :sol_prop || '/persona-1/dorso-1.jpg'),
  ('solicitudes-docs', 'solicitud-' || :sol_prop || '/solicitud.pdf');
SELECT pg_temp.ok(array_length(solicitud_archivos_protegidos(:sol_prop), 1) = 2,
  'las fotos del DNI del propietario quedan protegidas al borrar la solicitud');
SELECT pg_temp.ok(array_length(solicitud_archivos_protegidos(:sol_lau), 1) = 2, 'protegidas también las de otro propietario');
SELECT solicitud_eliminar(:sol_prop, 'admin@test');
SELECT pg_temp.ok((SELECT eliminada_at IS NOT NULL FROM solicitudes WHERE id = :sol_prop), 'solicitud completada de propietario a la papelera');
SELECT pg_temp.ok((SELECT count(*) FROM fichas_personas WHERE solicitud_id = :sol_prop) = 1, 'su ficha se conserva');
SELECT pg_temp.ok((SELECT datos_completos AND dni_frente_url IS NOT NULL FROM propietarios WHERE id = :prop_rob),
  'el propietario sigue en el registro con sus datos y fotos');
SELECT pg_temp.ok((SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = :prop_rob AND desvinculado_at IS NULL) = 2,
  'eliminar la solicitud no afecta sus propiedades vinculadas');
SELECT pg_temp.ok((SELECT solicitud_id = :sol_prop FROM inmueble_propietarios WHERE inmueble_id = :inm_a AND propietario_id = :prop_rob AND desvinculado_at IS NULL),
  'el vínculo conserva la referencia a la solicitud');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.ok(ficha_obtener(:sol_prop, :'tok_prop') IS NULL, 'enlace del propietario eliminado deja de funcionar');
RESET ROLE;

-- 16c. Eliminar la propiedad completa: borra sus solicitudes, desvincula a
--      los propietarios y no los elimina ni toca sus otras propiedades.
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM solicitudes WHERE inmueble_id = :inm_a) > 0, 'antes: la propiedad tiene solicitudes');
SELECT inmueble_eliminar(:inm_a, 'admin@test');
SELECT pg_temp.ok((SELECT eliminado_at IS NOT NULL FROM inmuebles WHERE id = :inm_a), 'propiedad a la papelera (se conserva)');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM solicitudes WHERE inmueble_id = :inm_a AND eliminada_at IS NULL), 'sus solicitudes pasaron a la papelera');
SELECT pg_temp.ok((SELECT count(*) FROM propietarios WHERE id IN (:prop_rob, :prop_lau)) = 2, 'los propietarios siguen en el registro');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM inmueble_propietarios WHERE inmueble_id = :inm_b AND propietario_id = :prop_rob AND desvinculado_at IS NULL),
  'Roberto conserva su otra propiedad');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM solicitudes_audit WHERE accion = 'inmueble_a_papelera' AND (detalles->>'inmueble_id')::bigint = :inm_a),
  'auditoría de la propiedad eliminada');
RESET ROLE;

-- ═══ 17. Bucket privado ════════════════════════════════════════════════════
SELECT pg_temp.ok(NOT (SELECT public FROM storage.buckets WHERE id = 'solicitudes-docs'), 'el bucket de documentos es privado');

-- ═══ 18. No se borra nada ═════════════════════════════════════════════════
SET ROLE authenticated;
SELECT pg_temp.ok(pg_temp.err(format('DELETE FROM solicitudes WHERE id = %s', :sol_del)) LIKE 'No se permite borrar%', 'el panel no puede borrar solicitudes');
SELECT pg_temp.ok(pg_temp.err('DELETE FROM fichas_personas') LIKE 'No se permite borrar%', 'no se pueden borrar fichas');
SELECT pg_temp.ok(pg_temp.err('DELETE FROM propietarios') LIKE 'No se permite borrar%', 'no se pueden borrar propietarios');
SELECT pg_temp.ok(pg_temp.err('DELETE FROM inmuebles') LIKE 'No se permite borrar%', 'no se pueden borrar propiedades');
SELECT pg_temp.ok(pg_temp.err('DELETE FROM inmueble_propietarios') LIKE 'No se permite borrar%', 'no se pueden borrar vínculos');
SELECT pg_temp.ok(pg_temp.err('DELETE FROM solicitudes_audit') LIKE 'No se permite borrar%', 'no se puede borrar la auditoría');
SELECT pg_temp.ok(pg_temp.err($q$DELETE FROM storage.objects WHERE bucket_id = 'solicitudes-docs'$q$) = ''
  AND (SELECT count(*) FROM storage.objects WHERE bucket_id = 'solicitudes-docs') > 0, 'el panel no puede borrar fotos ni PDF');
SELECT pg_temp.ok(pg_temp.err($q$UPDATE storage.objects SET name = 'x' WHERE bucket_id = 'solicitudes-docs'$q$) = ''
  AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE name = 'x'), 'el panel no puede reemplazar archivos');
RESET ROLE;
SELECT pg_temp.ok(pg_temp.err('DELETE FROM solicitudes') LIKE 'No se permite borrar%', 'ni siquiera el superusuario borra solicitudes');
SELECT pg_temp.ok(pg_temp.err('TRUNCATE solicitudes CASCADE') LIKE 'No se permite borrar%', 'TRUNCATE bloqueado');

-- ═══ 19. Restaurar desde la papelera ══════════════════════════════════════
SET ROLE authenticated;
SELECT solicitud_restaurar(:sol_del, 'admin@test');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.ok(ficha_obtener(:sol_del, :'tok_del') IS NOT NULL, 'solicitud restaurada: su enlace vuelve a funcionar');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.ok((SELECT eliminado_at IS NULL FROM inmuebles WHERE id = :inm_a), 'restaurar una solicitud restaura su propiedad');
SELECT solicitud_eliminar(:sol_del);
SELECT inmueble_restaurar(:inm_a, 'admin@test');
SELECT pg_temp.ok((SELECT eliminado_at IS NULL FROM inmuebles WHERE id = :inm_a), 'propiedad restaurada');
SELECT pg_temp.ok((SELECT count(*) FROM solicitudes WHERE id = :sol_del AND eliminada_at IS NOT NULL) = 1,
  'restaurar la propiedad no trae lo que se eliminó por separado');
SELECT inmueble_eliminar(:inm_a);
SELECT pg_temp.ok((inmueble_obtener_o_crear('Av. Libertador 4500', '3', 'B')).id = :inm_a, 'volver a cargar una dirección de la papelera la reutiliza');
SELECT pg_temp.ok((SELECT eliminado_at IS NULL FROM inmuebles WHERE id = :inm_a), '…y la saca de la papelera');
RESET ROLE;

\echo '✔ TODOS LOS ESCENARIOS PASARON'
