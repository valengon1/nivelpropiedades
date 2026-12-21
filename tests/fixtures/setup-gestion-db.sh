#!/usr/bin/env bash
# Crea una base Postgres LOCAL para probar el módulo de propiedades/propietarios.
# Nunca apunta a Supabase/producción: requiere un servidor Postgres local.
#
# Uso:
#   tests/fixtures/setup-gestion-db.sh "host=localhost port=5432 user=postgres" gestion_e2e
#
# Después:
#   GESTION_DB="host=localhost port=5432 user=postgres dbname=gestion_e2e" npx playwright test tests/gestion.spec.ts
set -euo pipefail

CONN="${1:?cadena de conexión de psql (sin dbname)}"
DBNAME="${2:-gestion_e2e}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P=(psql "$CONN dbname=postgres" -X -q -v ON_ERROR_STOP=1)

case "$CONN" in *supabase.co*|*pooler.supabase*) echo "Esto es sólo para bases locales." >&2; exit 1;; esac

"${P[@]}" -c "DROP DATABASE IF EXISTS $DBNAME" -c "CREATE DATABASE $DBNAME"
# Los roles son globales del servidor: se crean sólo si faltan.
"${P[@]}" -c "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END \$\$"

D=(psql "$CONN dbname=$DBNAME" -X -q -v ON_ERROR_STOP=1)
grep -v '^CREATE ROLE' "$ROOT/tests/fixtures/supabase-stub.sql" | "${D[@]}"
"${D[@]}" -f "$ROOT/supabase/migrations/20260603_solicitudes.sql" 2>/dev/null
"${D[@]}" -f "$ROOT/tests/fixtures/seed-legacy.sql"
"${D[@]}" -f "$ROOT/supabase/migrations/20261218000000_propiedades_propietarios.sql" 2>/dev/null
"${D[@]}" -f "$ROOT/supabase/migrations/20261218000001_seguridad_fichas_publicas.sql" 2>/dev/null
"${D[@]}" -c "INSERT INTO storage.buckets VALUES ('solicitudes-docs','solicitudes-docs',true) ON CONFLICT DO NOTHING"
"${D[@]}" -f "$ROOT/supabase/migrations/20261218000002_propietarios_dni_eliminacion.sql" 2>/dev/null
"${D[@]}" -f "$ROOT/supabase/migrations/20261218000003_bucket_documentos_privado.sql" 2>/dev/null
"${D[@]}" -f "$ROOT/supabase/migrations/20261221000000_papelera_sin_borrados.sql" 2>/dev/null
echo "✔ Base $DBNAME lista"
