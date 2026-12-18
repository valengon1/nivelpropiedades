import { execFileSync } from "node:child_process";
import type { Page, Route } from "@playwright/test";

// ─────────────────────────────────────────────────────────────────────────────
// Backend local para pruebas E2E del módulo de solicitudes/propietarios.
//
// Intercepta las llamadas del navegador a Supabase (REST/RPC/Storage/Auth) y
// las ejecuta como SQL real en una base Postgres LOCAL (nunca en producción),
// con el rol `anon` o `authenticated` según quién llama. Así se prueban las
// funciones RPC, las políticas RLS y las restricciones reales de la migración.
//
// Implementa sólo el subconjunto de la API de PostgREST que usa el panel.
// Requiere la variable GESTION_DB (cadena de conexión de psql). Ver
// tests/fixtures/README.md.
// ─────────────────────────────────────────────────────────────────────────────

export const DB = process.env.GESTION_DB || "";
const SUPABASE_HOST = "mclnbxiwmoilpjczuwpy.supabase.co";
export const ADMIN_TOKEN = "token-admin-e2e-local";

export class SqlError extends Error {}

/** Ejecuta SQL en la base local y devuelve la salida (texto). */
export function sql(query: string, role?: "anon" | "authenticated"): string {
  const full = (role ? `SET ROLE ${role};\n` : "") + query;
  try {
    return execFileSync("psql", [DB, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", full], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (e) {
    const stderr = String((e as { stderr?: string }).stderr || e);
    const m = stderr.match(/ERROR:\s+([^\n]+)/);
    throw new SqlError(m ? m[1] : stderr);
  }
}

export function sqlJson<T = unknown>(query: string, role?: "anon" | "authenticated"): T {
  const out = sql(query, role);
  return (out ? JSON.parse(out) : null) as T;
}

const lit = (v: unknown): string => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const ident = (n: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(n)) throw new SqlError(`identificador inválido: ${n}`);
  return `"${n}"`;
};

const OPS: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };

function whereFrom(params: URLSearchParams): string {
  const conds: string[] = [];
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k)) continue;
    const dot = v.indexOf(".");
    const op = v.slice(0, dot);
    const val = v.slice(dot + 1);
    if (op === "is") conds.push(`${ident(k)} IS ${val === "null" ? "NULL" : val === "true" ? "TRUE" : "FALSE"}`);
    else if (OPS[op]) conds.push(`${ident(k)} ${OPS[op]} ${lit(val)}`);
    else throw new SqlError(`operador no soportado: ${op}`);
  }
  return conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
}

function orderFrom(params: URLSearchParams): string {
  const o = params.get("order");
  if (!o) return "";
  return " ORDER BY " + o.split(",").map((p) => {
    const [col, dir] = p.split(".");
    return `${ident(col)} ${dir === "desc" ? "DESC" : "ASC"}`;
  }).join(", ");
}

function selectFrom(params: URLSearchParams): string {
  const s = params.get("select") || "*";
  if (s === "*") return "*";
  return s.split(",").map((c) => ident(c.trim())).join(", ");
}

function handleTable(method: string, table: string, params: URLSearchParams, body: unknown, role: "anon" | "authenticated"): unknown {
  const t = ident(table);
  const where = whereFrom(params);
  if (method === "GET") {
    return sqlJson(`SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT ${selectFrom(params)} FROM ${t}${where}${orderFrom(params)}) t`, role);
  }
  if (method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r as object))));
    const colList = cols.map(ident).join(", ");
    return sqlJson(
      `WITH r AS (INSERT INTO ${t} (${colList}) SELECT ${colList} FROM json_populate_recordset(NULL::${t}, ${lit(JSON.stringify(rows))}) RETURNING *)
       SELECT coalesce(json_agg(r), '[]'::json) FROM r`, role);
  }
  if (method === "PATCH") {
    const cols = Object.keys(body as object);
    const sets = cols.map((c) => `${ident(c)} = src.${ident(c)}`).join(", ");
    const whereSrc = where ? where.replace(" WHERE ", " AND ").replace(/"([a-z_]+)" /g, `${t}."$1" `) : "";
    return sqlJson(
      `WITH r AS (UPDATE ${t} SET ${sets} FROM json_populate_record(NULL::${t}, ${lit(JSON.stringify(body))}) src WHERE TRUE${whereSrc} RETURNING ${t}.*)
       SELECT coalesce(json_agg(r), '[]'::json) FROM r`, role);
  }
  if (method === "DELETE") {
    return sqlJson(`WITH r AS (DELETE FROM ${t}${where} RETURNING *) SELECT coalesce(json_agg(r), '[]'::json) FROM r`, role);
  }
  throw new SqlError(`método no soportado ${method}`);
}

function handleRpc(fn: string, body: Record<string, unknown>, role: "anon" | "authenticated"): unknown {
  const f = ident(fn);
  const meta = sql(
    `SELECT p.proretset::text || ',' || t.typtype::text || ',' || t.typname::text FROM pg_proc p JOIN pg_type t ON t.oid = p.prorettype
     WHERE p.proname = ${lit(fn)} AND p.pronamespace = 'public'::regnamespace LIMIT 1`
  );
  if (!meta) throw new SqlError(`Could not find the function public.${fn}`);
  const [retset, typtype, typname] = meta.split(",");
  const args = Object.entries(body || {})
    .map(([k, v]) => `${ident(k)} => ${v === null ? "NULL" : lit(typeof v === "object" ? JSON.stringify(v) : v)}`)
    .join(", ");
  if (retset === "true") return sqlJson(`SELECT coalesce(json_agg(t), '[]'::json) FROM ${f}(${args}) t`, role);
  if (typtype === "c") return sqlJson(`SELECT to_json(t) FROM ${f}(${args}) t`, role);
  if (typname === "void") { sql(`SELECT ${f}(${args})`, role); return null; }
  return sqlJson(`SELECT to_json(${f}(${args}))`, role);
}

/** Registra las rutas que redirigen Supabase a la base local. */
export async function useLocalSupabase(page: Page, opts: { admin?: boolean } = {}) {
  if (opts.admin) {
    // Sesión de administrador simulada (sólo válida contra este backend local).
    await page.addInitScript(([token]) => {
      const exp = Math.floor(Date.now() / 1000) + 86400;
      localStorage.setItem("sb-mclnbxiwmoilpjczuwpy-auth-token", JSON.stringify({
        access_token: token, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp,
        user: { id: "00000000-0000-0000-0000-000000000001", email: "admin@e2e.local", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
      }));
      localStorage.setItem("nivel_supabase_admin_last_activity", String(Date.now()));
    }, [ADMIN_TOKEN]);
  }

  await page.route(`https://${SUPABASE_HOST}/**`, async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const auth = req.headers()["authorization"] || "";
    const role: "anon" | "authenticated" = auth.includes(ADMIN_TOKEN) ? "authenticated" : "anon";
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) =>
      route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(data) });

    if (req.method() === "OPTIONS") {
      return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    }

    try {
      if (url.pathname.startsWith("/auth/v1/")) return json(200, {});
      if (url.pathname.startsWith("/storage/v1/object/")) {
        // Subida de archivos: se valida con la política real de storage.objects.
        const path = decodeURIComponent(url.pathname.replace(/^\/storage\/v1\/object\/(public\/)?/, ""));
        const [bucket, ...rest] = path.split("/");
        if (req.method() === "POST") {
          sql(`INSERT INTO storage.objects (bucket_id, name) VALUES (${lit(bucket)}, ${lit(rest.join("/"))})`, role);
          return json(200, { Key: path, Id: "00000000-0000-0000-0000-000000000000" });
        }
        return json(200, []);
      }
      if (!url.pathname.startsWith("/rest/v1/")) return json(404, { message: "not found" });

      const rel = url.pathname.replace("/rest/v1/", "");
      const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
      let data: unknown;
      if (rel.startsWith("rpc/")) data = handleRpc(rel.slice(4), body || {}, role);
      else data = handleTable(req.method(), rel, url.searchParams, body, role);

      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) {
        const arr = Array.isArray(data) ? data : [data];
        if (arr.length !== 1) return json(406, { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" });
        return json(200, arr[0]);
      }
      return json(200, data);
    } catch (e) {
      const msg = (e as Error).message;
      const status = /permission denied|row-level security/.test(msg) ? 403 : /Could not find/.test(msg) ? 404 : 400;
      return json(status, { message: msg, code: status === 403 ? "42501" : "P0001", details: null, hint: null });
    }
  });
}
