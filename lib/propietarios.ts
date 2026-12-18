import { supabase } from "./supabase";
import {
  type Inmueble,
  type Propietario,
  type PropietarioInput,
  type InmueblePropietario,
  mapDbInmueble,
  mapDbPropietario,
  mapDbVinculo,
  inmuebleEtiqueta,
} from "@/types/propietario";

// Capa de datos del panel para propiedades (inmuebles), propietarios y sus
// vínculos. Sólo para usuarios autenticados (RLS).

// ── Inmuebles ─────────────────────────────────────────────────

export async function getInmuebles(): Promise<Inmueble[]> {
  const { data, error } = await supabase.from("inmuebles").select("*").order("direccion");
  if (error) throw error;
  return (data || []).map((r) => mapDbInmueble(r as Record<string, unknown>));
}

/** Devuelve la propiedad con esa dirección + piso + depto, o la crea. */
export async function obtenerOCrearInmueble(direccion: string, piso?: string, depto?: string): Promise<Inmueble> {
  const { data, error } = await supabase.rpc("inmueble_obtener_o_crear", {
    p_direccion: direccion.trim(),
    p_piso: piso?.trim() || null,
    p_depto: depto?.trim() || null,
  });
  if (error || !data) throw error || new Error("No se pudo guardar la propiedad");
  return mapDbInmueble(data as Record<string, unknown>);
}

export async function updateInmueble(id: number, changes: { direccion: string; piso: string; depto: string; notas: string }): Promise<Inmueble> {
  const { data, error } = await supabase
    .from("inmuebles")
    .update({
      direccion: changes.direccion.trim(),
      piso: changes.piso.trim() || null,
      depto: changes.depto.trim() || null,
      notas: changes.notas.trim() || null,
    })
    .eq("id", id)
    .select()
    .single();
  if (error || !data) {
    if (/duplicate key|uq_inmuebles_clave/i.test(error?.message || "")) {
      throw new Error("Ya existe otra propiedad con esa dirección, piso y depto. Usá «Fusionar» para unificarlas.");
    }
    throw error || new Error("No se pudo guardar la propiedad");
  }
  const inm = mapDbInmueble(data as Record<string, unknown>);
  // Las solicitudes pendientes muestran la dirección corregida; las completadas
  // conservan la dirección con la que se enviaron (historial).
  await supabase
    .from("solicitudes")
    .update({ direccion: inmuebleEtiqueta(inm) })
    .eq("inmueble_id", id)
    .eq("estado", "pendiente");
  return inm;
}

/** Mueve todo lo de `origen` a `destino` y elimina `origen`. */
export async function fusionarInmuebles(origen: number, destino: number): Promise<void> {
  const { error } = await supabase.rpc("inmueble_fusionar", { p_origen: origen, p_destino: destino });
  if (error) throw error;
}

// ── Propietarios ──────────────────────────────────────────────

export async function getPropietarios(): Promise<Propietario[]> {
  const { data, error } = await supabase.from("propietarios").select("*").order("apellido").order("nombre");
  if (error) throw error;
  return (data || []).map((r) => mapDbPropietario(r as Record<string, unknown>));
}

function propietarioPayload(p: PropietarioInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    out[k] = typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v;
  }
  return out;
}

export async function createPropietario(p: PropietarioInput): Promise<Propietario> {
  const { data, error } = await supabase.from("propietarios").insert(propietarioPayload(p)).select().single();
  if (error || !data) throw error || new Error("No se pudo crear el propietario");
  return mapDbPropietario(data as Record<string, unknown>);
}

/** Los datos se guardan una sola vez: el cambio se ve en todas sus propiedades. */
export async function updatePropietario(id: number, p: PropietarioInput): Promise<Propietario> {
  const { data, error } = await supabase
    .from("propietarios")
    .update(propietarioPayload(p))
    .eq("id", id)
    .select()
    .single();
  if (error || !data) throw error || new Error("No se pudo guardar el propietario");
  return mapDbPropietario(data as Record<string, unknown>);
}

// ── Vínculos propiedad ↔ propietario ──────────────────────────

/** Todos los vínculos (activos e historial). */
export async function getVinculos(): Promise<InmueblePropietario[]> {
  const { data, error } = await supabase.from("inmueble_propietarios").select("*").order("created_at");
  if (error) throw error;
  return (data || []).map((r) => mapDbVinculo(r as Record<string, unknown>));
}

export async function vincularPropietario(
  inmuebleId: number,
  propietarioId: number,
  origen: "existente" | "manual" = "existente"
): Promise<InmueblePropietario | null> {
  const { data, error } = await supabase
    .from("inmueble_propietarios")
    .insert({ inmueble_id: inmuebleId, propietario_id: propietarioId, origen })
    .select()
    .single();
  if (error) {
    // Ya estaba vinculado: no es un error para el usuario.
    if (/duplicate key|uq_inmueble_propietario_activo/i.test(error.message)) return null;
    throw error;
  }
  return mapDbVinculo(data as Record<string, unknown>);
}

/** Desvincula sin eliminar al propietario (queda en el historial). */
export async function desvincularPropietario(vinculoId: number): Promise<void> {
  const { error } = await supabase
    .from("inmueble_propietarios")
    .update({ desvinculado_at: new Date().toISOString() })
    .eq("id", vinculoId);
  if (error) throw error;
}
