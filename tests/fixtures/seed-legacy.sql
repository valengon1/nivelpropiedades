INSERT INTO solicitudes (direccion, nombre_ref, cantidad_personas, estado, fecha_completada, pdf_url)
VALUES ('Av. Rivadavia 1234, Ramos Mejía', 'Familia Pérez', 2, 'completada', now(), 'https://x/storage/v1/object/public/solicitudes-docs/solicitud-1/solicitud-1.pdf'),
       ('av rivadavia 1234 ramos mejia', 'Renovación', 1, 'pendiente', null, null),
       ('Belgrano 55', null, 1, 'pendiente', null, null);
INSERT INTO solicitudes (direccion, cantidad_personas, fecha_vencimiento) VALUES ('Mitre 900', 1, now() - interval '1 day');
INSERT INTO fichas_personas (solicitud_id, numero_persona, nombre, apellido, dni, completada, trabaja, empresa)
VALUES (1,1,'Ana','Pérez','30111222',true,true,'ACME'),(1,2,'Luis','Pérez','30111333',true,false,null),
       (3,1,'Carla','Gómez','29888777',false,null,null);
