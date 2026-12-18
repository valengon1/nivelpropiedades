# Pruebas del módulo de propiedades, propietarios e inquilinos

Estas pruebas usan una base **Postgres local** con las migraciones reales del
proyecto. Nunca se conectan a Supabase ni a producción.

## 1. Crear la base local

Hace falta un servidor Postgres 14+ local (por ejemplo `brew install postgresql@16`).

```bash
tests/fixtures/setup-gestion-db.sh "host=localhost port=5432 user=postgres" gestion_e2e
```

El script crea roles `anon` / `authenticated`, un stub de los esquemas `auth` y
`storage` de Supabase, aplica la migración original de solicitudes, carga
solicitudes "viejas" de ejemplo (`seed-legacy.sql`) y después las migraciones
nuevas (partes 1 a 4), igual que en producción.

## 2. Escenarios de base de datos (SQL)

Sobre una base recién creada:

```bash
psql "host=localhost port=5432 user=postgres dbname=gestion_e2e" -f tests/fixtures/escenarios-propietarios.sql
```

Verifica permisos de `anon`, enlaces anteriores, alta automática de
propietarios (con fotos del DNI), reutilización por DNI, vínculos, historial,
fusión, eliminación de solicitudes y propiedades, Storage y bucket privado.
Termina con `✔ TODOS LOS ESCENARIOS PASARON`.

## 3. Pruebas E2E (navegador)

```bash
GESTION_DB="host=localhost port=5432 user=postgres dbname=gestion_e2e" \
  npx playwright test tests/gestion.spec.ts
```

`tests/helpers/supabaseLocal.ts` intercepta las llamadas del navegador a
Supabase y las ejecuta como SQL en la base local con el rol correspondiente.
Sin `GESTION_DB`, `tests/gestion.spec.ts` se saltea (por eso `npm test` no se
ve afectado).
