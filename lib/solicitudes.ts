import { supabase } from "./supabase";
import {
  type Solicitud,
  type FichaPersona,
  type SolicitudTipo,
  mapDbSolicitud,
  mapDbFicha,
} from "@/types/solicitud";

const BUCKET = "solicitudes-docs";

/** Mensaje legible de un error de Supabase (los RPC devuelven el texto en español). */
export function errorMessage(e: unknown, fallback: string): string {
  const msg = (e as { message?: string })?.message;
  if (!msg) return fallback;
  if (/duplicate key|uq_propietarios_dni/i.test(msg)) return "Ya existe un propietario registrado con ese DNI";
  if (/permission denied|row-level security|JWT/i.test(msg)) return "No tenés permisos para esta acción. Volvé a iniciar sesión.";
  if (/relation .* does not exist|function .* does not exist|Could not find the function/i.test(msg)) {
    return "Falta ejecutar la migración de base de datos (supabase/migrations/20261218000000_propiedades_propietarios.sql).";
  }
  if (/Failed to fetch|NetworkError/i.test(msg)) return "Sin conexión. Revisá tu internet e intentá de nuevo.";
  // Mensajes propios de las funciones (validaciones) se muestran tal cual.
  if (msg.length < 160 && !/violates|syntax|column|constraint/i.test(msg)) return msg;
  return fallback;
}

// ══════════════════════════════════════════════════════════════
// FORMULARIO PÚBLICO (anon) — sólo a través de funciones RPC que
// validan id + token. Nunca se consultan las tablas directamente.
// ══════════════════════════════════════════════════════════════

export interface FichaPublica {
  solicitud: Solicitud;
  fichas: FichaPersona[];
}

export async function getFichaPublica(id: number, token: string): Promise<FichaPublica | null> {
  const { data, error } = await supabase.rpc("ficha_obtener", { p_id: id, p_token: token });
  if (error || !data) return null;
  const d = data as { solicitud: Record<string, unknown>; fichas?: Record<string, unknown>[] };
  return {
    solicitud: mapDbSolicitud(d.solicitud),
    fichas: (d.fichas || []).map(mapDbFicha),
  };
}

// Campos que el formulario envía (el backend descarta los que no
// correspondan al tipo de solicitud).
const FICHA_CAMPOS: (keyof FichaPersona)[] = [
  "nombre", "apellido", "dni", "cuit_cuil", "fecha_nacimiento", "lugar_nacimiento",
  "nacionalidad", "profesion", "estado_civil", "nombre_conyuge", "apellido_conyuge",
  "dom_calle", "dom_numero", "dom_piso", "dom_depto", "dom_localidad", "dom_provincia",
  "dom_cp", "telefono_particular", "celular", "email",
  "trabaja", "empresa", "cargo", "dom_laboral", "tel_laboral",
  "alquila", "alquila_mediante", "nombre_inmobiliaria", "nombre_propietario",
  "dni_frente_url", "dni_dorso_url",
];

// El formulario de propietarios no envía datos laborales ni habitacionales
// (sí las fotos del DNI).
const CAMPOS_LABORALES: (keyof FichaPersona)[] = [
  "trabaja", "empresa", "cargo", "dom_laboral", "tel_laboral",
  "alquila", "alquila_mediante", "nombre_inmobiliaria", "nombre_propietario",
];

function fichaPayload(ficha: Partial<FichaPersona>, tipo: SolicitudTipo): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of FICHA_CAMPOS) {
    if (tipo === "propietario" && CAMPOS_LABORALES.includes(k)) continue;
    if (k in ficha) out[k] = ficha[k];
  }
  if (ficha.paso_completado !== undefined) out.paso_completado = ficha.paso_completado;
  if (ficha.completada) out.completada = true;
  return out;
}

export async function guardarFichaPublica(
  id: number,
  token: string,
  tipo: SolicitudTipo,
  numeroPersona: number,
  ficha: Partial<FichaPersona>
): Promise<FichaPersona> {
  const { data, error } = await supabase.rpc("ficha_guardar", {
    p_id: id,
    p_token: token,
    p_numero_persona: numeroPersona,
    p_datos: fichaPayload(ficha, tipo),
  });
  if (error || !data) throw error || new Error("Error al guardar ficha");
  return mapDbFicha(data as Record<string, unknown>);
}

export async function finalizarFichaPublica(id: number, token: string, pdfUrl: string | null): Promise<void> {
  const { error } = await supabase.rpc("ficha_finalizar", { p_id: id, p_token: token, p_pdf_url: pdfUrl });
  if (error) throw error;
}

// ── Storage de documentos ─────────────────────────────────────
// Las subidas nunca sobrescriben (upsert: false): cada archivo tiene una ruta
// única con marca de tiempo, así el formulario sólo necesita permiso de alta.

export async function uploadDniImage(
  solicitudId: number,
  numeroPersona: number,
  tipo: "frente" | "dorso",
  blob: Blob
): Promise<string> {
  const ext = blob.type === "image/png" ? "png" : "jpg";
  const path = `solicitud-${solicitudId}/persona-${numeroPersona}/${tipo}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { cacheControl: "3600", upsert: false, contentType: blob.type || "image/jpeg" });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadPdf(solicitudId: number, pdfBlob: Blob): Promise<string> {
  const path = `solicitud-${solicitudId}/solicitud-${solicitudId}-${Date.now()}.pdf`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, pdfBlob, { contentType: "application/pdf", cacheControl: "3600", upsert: false });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

// ══════════════════════════════════════════════════════════════
// PANEL DE ADMINISTRACIÓN (authenticated)
// ══════════════════════════════════════════════════════════════

export async function getSolicitudes(): Promise<Solicitud[]> {
  const { data, error } = await supabase
    .from("solicitudes")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapDbSolicitud(r as Record<string, unknown>));
}

export interface LoteInquilino {
  nombre_ref?: string;
  cantidad_personas?: number;
}
export interface LotePropietarioExistente {
  propietario_id: number;
  solicitar_datos?: boolean;
}
export interface LotePropietarioNuevo {
  nombre_ref?: string;
}

/** Crea en una sola transacción las solicitudes y vínculos de una propiedad. */
export async function crearSolicitudesLote(params: {
  inmuebleId: number;
  inquilinos: LoteInquilino[];
  propietariosExistentes: LotePropietarioExistente[];
  propietariosNuevos: LotePropietarioNuevo[];
  adminEmail?: string;
}): Promise<Solicitud[]> {
  const { data, error } = await supabase.rpc("solicitudes_crear_lote", {
    p_inmueble_id: params.inmuebleId,
    p_inquilinos: params.inquilinos,
    p_propietarios_existentes: params.propietariosExistentes,
    p_propietarios_nuevos: params.propietariosNuevos,
    p_admin_email: params.adminEmail || null,
  });
  if (error) throw error;
  return ((data as Record<string, unknown>[]) || []).map(mapDbSolicitud);
}

export async function regenerarTokenSolicitud(id: number): Promise<{ token: string; fecha_vencimiento: string }> {
  const newToken = crypto.randomUUID();
  const fecha_vencimiento = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from("solicitudes")
    .update({ token: newToken, estado: "pendiente", fecha_vencimiento, cancelada_at: null })
    .eq("id", id);
  if (error) throw error;
  return { token: newToken, fecha_vencimiento };
}

/** Cancela una solicitud pendiente (el enlace deja de funcionar, se conserva el historial). */
export async function cancelarSolicitud(id: number): Promise<void> {
  const { error } = await supabase
    .from("solicitudes")
    .update({ estado: "cancelada", cancelada_at: new Date().toISOString() })
    .eq("id", id)
    .neq("estado", "completada");
  if (error) throw error;
}

/** Pasa una solicitud de inquilinos al historial de la propiedad (o la vuelve a activar). */
export async function setSolicitudDesvinculada(id: number, desvinculada: boolean): Promise<void> {
  const { error } = await supabase
    .from("solicitudes")
    .update({ desvinculada_at: desvinculada ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Elimina una solicitud (inquilino o propietario, en cualquier estado): el
 * enlace deja de funcionar y se borran sus fichas, fotos y PDF. Los
 * propietarios del registro general no se tocan, y tampoco las fotos del DNI
 * que forman parte de su ficha.
 */
export async function deleteSolicitud(id: number, adminEmail?: string): Promise<void> {
  await borrarArchivosSolicitud(id);
  const { error } = await supabase.rpc("solicitud_eliminar", { p_id: id, p_admin_email: adminEmail || null });
  if (error) throw error;
}

/**
 * Elimina una propiedad con todas sus solicitudes (inquilinos y propietarios).
 * Los propietarios se desvinculan pero siguen en el registro general.
 */
export async function eliminarInmuebleCompleto(inmuebleId: number, solicitudIds: number[], adminEmail?: string): Promise<void> {
  for (const id of solicitudIds) await borrarArchivosSolicitud(id);
  const { error } = await supabase.rpc("inmueble_eliminar", { p_id: inmuebleId, p_admin_email: adminEmail || null });
  if (error) throw error;
}

async function borrarArchivosSolicitud(id: number): Promise<void> {
  try {
    const { data } = await supabase.rpc("solicitud_archivos_protegidos", { p_id: id });
    const protegidos = new Set(((data as string[] | null) || []).map(rutaDeUrl).filter(Boolean));
    await deleteStorageFolder(`solicitud-${id}`, protegidos as Set<string>);
  } catch {
    // Si falla el borrado de storage, continuar con el borrado de la DB
  }
}

export async function getFichasPersonas(solicitudId: number): Promise<FichaPersona[]> {
  const { data, error } = await supabase
    .from("fichas_personas")
    .select("*")
    .eq("solicitud_id", solicitudId)
    .order("numero_persona", { ascending: true });
  if (error) throw error;
  return (data || []).map((r) => mapDbFicha(r as Record<string, unknown>));
}

/** Resumen de todas las fichas (para listados y búsquedas del panel). */
export interface FichaResumen {
  id: number;
  solicitud_id: number;
  numero_persona: number;
  nombre: string;
  apellido: string;
  dni: string;
  celular: string;
  email: string;
  completada: boolean;
}

export async function getFichasResumen(): Promise<FichaResumen[]> {
  const { data, error } = await supabase
    .from("fichas_personas")
    .select("id, solicitud_id, numero_persona, nombre, apellido, dni, celular, email, completada");
  if (error) throw error;
  return (data || []).map((r) => ({
    id: r.id as number,
    solicitud_id: r.solicitud_id as number,
    numero_persona: r.numero_persona as number,
    nombre: (r.nombre as string) || "",
    apellido: (r.apellido as string) || "",
    dni: (r.dni as string) || "",
    celular: (r.celular as string) || "",
    email: (r.email as string) || "",
    completada: Boolean(r.completada),
  }));
}

/** Edición de una ficha desde el panel. */
export async function updateFichaPersonaAdmin(ficha: FichaPersona): Promise<FichaPersona> {
  if (!ficha.id) throw new Error("Ficha sin id");
  const payload: Record<string, unknown> = {};
  for (const k of FICHA_CAMPOS) {
    const v = ficha[k];
    payload[k] = typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v;
  }
  const { data, error } = await supabase
    .from("fichas_personas")
    .update(payload)
    .eq("id", ficha.id)
    .select()
    .single();
  if (error || !data) throw error || new Error("Error al guardar ficha");
  return mapDbFicha(data as Record<string, unknown>);
}

async function deleteStorageFolder(folder: string, conservar: Set<string> = new Set()): Promise<void> {
  const { data } = await supabase.storage.from(BUCKET).list(folder);
  if (!data || data.length === 0) return;
  const paths: string[] = [];
  for (const f of data) {
    if (f.id) {
      paths.push(`${folder}/${f.name}`);
    } else {
      // Subcarpeta (persona-N): listar su contenido
      const { data: sub } = await supabase.storage.from(BUCKET).list(`${folder}/${f.name}`);
      (sub || []).forEach((s) => paths.push(`${folder}/${f.name}/${s.name}`));
    }
  }
  const borrar = paths.filter((p) => !conservar.has(p));
  if (borrar.length) await supabase.storage.from(BUCKET).remove(borrar);
}

// ── Acceso a documentos (bucket privado) ──────────────────────
// En la base se guarda la URL "pública" del archivo como identificador, pero
// el bucket es privado: para verlo, el panel pide un enlace firmado temporal.

const MARCA_BUCKET = `/storage/v1/object/public/${BUCKET}/`;

/** Ruta dentro del bucket a partir de la URL guardada ("" si no es del bucket). */
export function rutaDeUrl(url: string): string {
  const i = url ? url.indexOf(MARCA_BUCKET) : -1;
  if (i < 0) return "";
  return decodeURIComponent(url.slice(i + MARCA_BUCKET.length).split("?")[0]);
}

/**
 * Enlace temporal (1 hora) para ver un documento desde el panel. Si la URL no
 * es del bucket de solicitudes (o no hay sesión) se devuelve tal cual.
 */
export async function urlFirmada(url: string): Promise<string> {
  const ruta = rutaDeUrl(url);
  if (!ruta) return url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(ruta, 3600);
  if (error || !data?.signedUrl) return url;
  return data.signedUrl;
}

/** Varias URLs de una vez (devuelve un mapa URL guardada → enlace firmado). */
export async function urlsFirmadas(urls: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const rutas = Array.from(new Set(urls.filter(Boolean)));
  const conRuta = rutas.filter((u) => rutaDeUrl(u));
  rutas.filter((u) => !rutaDeUrl(u)).forEach((u) => { out[u] = u; });
  if (!conRuta.length) return out;
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(conRuta.map(rutaDeUrl), 3600);
  conRuta.forEach((u, i) => { out[u] = data?.[i]?.signedUrl || u; });
  return out;
}

// ── Audit log ─────────────────────────────────────────────────

export async function logAudit(
  solicitudId: number | null,
  accion: string,
  adminEmail?: string,
  detalles?: Record<string, unknown>
): Promise<void> {
  await supabase.from("solicitudes_audit").insert({
    solicitud_id: solicitudId,
    accion,
    admin_email: adminEmail || null,
    detalles: detalles || null,
  });
}

// ── Helpers ───────────────────────────────────────────────────

export function buildFichaUrl(id: number, token: string): string {
  const base =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://nivelpropiedades.com";
  const isLocal =
    typeof window !== "undefined" && window.location.hostname === "localhost";
  // En localhost el redirect de Netlify no existe, usamos query param para el ID
  if (isLocal) return `${base}/ficha/index?id=${id}&t=${token}`;
  return `${base}/ficha/${id}?t=${token}`;
}

/** Texto para compartir el enlace por WhatsApp u otras apps (sin datos personales). */
export function buildShareText(sol: Pick<Solicitud, "id" | "token" | "tipo">): string {
  const quien = sol.tipo === "propietario" ? "propietario" : "inquilino";
  return `Hola, te comparto el enlace de Nivel Propiedades para completar tu ficha de datos como ${quien}: ${buildFichaUrl(sol.id, sol.token)}`;
}

export function isExpired(solicitud: Solicitud): boolean {
  return (
    solicitud.estado === "vencida" ||
    (solicitud.estado === "pendiente" &&
      new Date(solicitud.fecha_vencimiento) < new Date())
  );
}

/** Estado efectivo: considera vencida una pendiente cuya fecha ya pasó. */
export function estadoEfectivo(s: Solicitud): Solicitud["estado"] {
  return isExpired(s) ? "vencida" : s.estado;
}

export function formatFecha(isoString: string): string {
  if (!isoString) return "-";
  return new Date(isoString).toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
