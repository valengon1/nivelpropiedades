import type { EstadoCivil } from "./solicitud";

// ── Inmueble (propiedad de las solicitudes de datos) ──────────
// Es la unidad física sobre la que se piden datos (dirección + piso + depto).
// No confundir con `Property` (avisos publicados en la web).
export interface Inmueble {
  id: number;
  direccion: string;
  piso: string | null;
  depto: string | null;
  notas: string | null;
  /** En la papelera (o fusionada en otra propiedad). Nunca se borra. */
  eliminado_at: string | null;
  fusionado_en: number | null;
  created_at: string;
  updated_at: string;
}

export function mapDbInmueble(r: Record<string, unknown>): Inmueble {
  return {
    id: r.id as number,
    direccion: (r.direccion as string) || "",
    piso: (r.piso as string) || null,
    depto: (r.depto as string) || null,
    notas: (r.notas as string) || null,
    eliminado_at: (r.eliminado_at as string) || null,
    fusionado_en: (r.fusionado_en as number) || null,
    created_at: (r.created_at as string) || "",
    updated_at: (r.updated_at as string) || "",
  };
}

/** "Av. Libertador 4500 · Piso 3 · Depto B" */
export function inmuebleEtiqueta(i: Pick<Inmueble, "direccion" | "piso" | "depto">): string {
  return [
    i.direccion,
    i.piso ? `Piso ${i.piso}` : "",
    i.depto ? `Depto ${i.depto}` : "",
  ].filter(Boolean).join(" · ");
}

/** "Piso 3 · Depto B" (o "" si no tiene) */
export function inmuebleUnidad(i: Pick<Inmueble, "piso" | "depto">): string {
  return [i.piso ? `Piso ${i.piso}` : "", i.depto ? `Depto ${i.depto}` : ""].filter(Boolean).join(" · ");
}

// ── Propietario (registro general) ────────────────────────────
// Mismos nombres de campo que FichaPersona para reutilizar los pasos
// "Datos personales" y "Domicilio" del formulario.
export interface Propietario {
  id: number;
  nombre: string;
  apellido: string;
  dni: string;
  cuit_cuil: string;
  fecha_nacimiento: string;
  lugar_nacimiento: string;
  nacionalidad: string;
  profesion: string;
  estado_civil: EstadoCivil | "";
  nombre_conyuge: string;
  apellido_conyuge: string;
  dom_calle: string;
  dom_numero: string;
  dom_piso: string;
  dom_depto: string;
  dom_localidad: string;
  dom_provincia: string;
  dom_cp: string;
  telefono_particular: string;
  celular: string;
  email: string;
  notas: string;
  /** Fotos del DNI (las carga el propietario desde su formulario). */
  dni_frente_url: string;
  dni_dorso_url: string;
  datos_completos: boolean;
  created_at: string;
  updated_at: string;
}

export type PropietarioInput = Omit<Propietario, "id" | "datos_completos" | "created_at" | "updated_at" | "dni_frente_url" | "dni_dorso_url">;

export const EMPTY_PROPIETARIO: PropietarioInput = {
  nombre: "", apellido: "", dni: "", cuit_cuil: "",
  fecha_nacimiento: "", lugar_nacimiento: "", nacionalidad: "Argentina",
  profesion: "", estado_civil: "", nombre_conyuge: "", apellido_conyuge: "",
  dom_calle: "", dom_numero: "", dom_piso: "", dom_depto: "",
  dom_localidad: "", dom_provincia: "Buenos Aires", dom_cp: "",
  telefono_particular: "", celular: "", email: "", notas: "",
};

const str = (v: unknown) => (v as string) || "";

export function mapDbPropietario(r: Record<string, unknown>): Propietario {
  return {
    id: r.id as number,
    nombre: str(r.nombre),
    apellido: str(r.apellido),
    dni: str(r.dni),
    cuit_cuil: str(r.cuit_cuil),
    fecha_nacimiento: str(r.fecha_nacimiento),
    lugar_nacimiento: str(r.lugar_nacimiento),
    nacionalidad: str(r.nacionalidad),
    profesion: str(r.profesion),
    estado_civil: (r.estado_civil as EstadoCivil) || "",
    nombre_conyuge: str(r.nombre_conyuge),
    apellido_conyuge: str(r.apellido_conyuge),
    dom_calle: str(r.dom_calle),
    dom_numero: str(r.dom_numero),
    dom_piso: str(r.dom_piso),
    dom_depto: str(r.dom_depto),
    dom_localidad: str(r.dom_localidad),
    dom_provincia: str(r.dom_provincia),
    dom_cp: str(r.dom_cp),
    telefono_particular: str(r.telefono_particular),
    celular: str(r.celular),
    email: str(r.email),
    notas: str(r.notas),
    dni_frente_url: str(r.dni_frente_url),
    dni_dorso_url: str(r.dni_dorso_url),
    datos_completos: Boolean(r.datos_completos),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  };
}

export function propietarioNombre(p: Pick<Propietario, "nombre" | "apellido">): string {
  return `${p.nombre} ${p.apellido}`.trim();
}

// ── Vínculo propiedad ↔ propietario ───────────────────────────
export type VinculoOrigen = "solicitud" | "existente" | "manual";

export interface InmueblePropietario {
  id: number;
  inmueble_id: number;
  propietario_id: number;
  origen: VinculoOrigen;
  solicitud_id: number | null;
  created_at: string;
  desvinculado_at: string | null;
}

export function mapDbVinculo(r: Record<string, unknown>): InmueblePropietario {
  return {
    id: r.id as number,
    inmueble_id: r.inmueble_id as number,
    propietario_id: r.propietario_id as number,
    origen: (r.origen as VinculoOrigen) || "manual",
    solicitud_id: (r.solicitud_id as number) ?? null,
    created_at: str(r.created_at),
    desvinculado_at: (r.desvinculado_at as string) || null,
  };
}

// ── Búsqueda ──────────────────────────────────────────────────

/** Minúsculas, sin acentos ni signos: para comparar búsquedas. */
export function normalizarBusqueda(t: string): string {
  return (t || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Sólo dígitos: "28.123.456" → "28123456" */
export function normalizarDni(t: string): string {
  return (t || "").replace(/\D/g, "");
}

/** ¿El propietario coincide con la búsqueda (nombre, apellido, DNI o teléfono)? */
export function propietarioCoincide(p: Propietario, query: string): boolean {
  const q = normalizarBusqueda(query);
  if (!q) return true;
  const digits = normalizarDni(query);
  const texto = normalizarBusqueda(`${p.nombre} ${p.apellido} ${p.apellido} ${p.nombre} ${p.email}`);
  if (q.split(" ").every((w) => texto.includes(w))) return true;
  if (digits.length >= 3) {
    if (normalizarDni(p.dni).includes(digits)) return true;
    if (normalizarDni(p.celular).includes(digits)) return true;
    if (normalizarDni(p.telefono_particular).includes(digits)) return true;
  }
  return false;
}
