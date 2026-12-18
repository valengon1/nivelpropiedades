import type { FichaPersona, FormStep } from "@/types/solicitud";

// Reglas de validación de los pasos del formulario. Las usan el formulario
// público (inquilinos y propietarios) y la edición desde el panel. El backend
// (función _ficha_validar en Supabase) aplica las mismas reglas al confirmar.

export type DatosPersonales = Pick<
  FichaPersona,
  | "nombre" | "apellido" | "dni" | "cuit_cuil" | "fecha_nacimiento" | "estado_civil"
  | "dom_calle" | "dom_numero" | "dom_localidad" | "dom_provincia" | "dom_cp"
  | "telefono_particular" | "celular" | "email"
>;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validatePersonal(f: DatosPersonales): string {
  if (!f.nombre.trim()) return "El nombre es obligatorio";
  if (f.nombre.trim().length < 3) return "El nombre debe tener al menos 3 caracteres";
  if (!f.apellido.trim()) return "El apellido es obligatorio";
  if (f.apellido.trim().length < 3) return "El apellido debe tener al menos 3 caracteres";
  if (!f.dni.trim()) return "El DNI es obligatorio";
  if (f.dni.trim().length < 7) return "El DNI no parece válido";
  if (!f.cuit_cuil.trim()) return "El CUIT/CUIL es obligatorio";
  if (!f.fecha_nacimiento) return "La fecha de nacimiento es obligatoria";
  if (!f.estado_civil) return "El estado civil es obligatorio";
  return "";
}

export function validateDomicilio(f: DatosPersonales): string {
  if (!f.dom_calle.trim()) return "La calle es obligatoria";
  if (!f.dom_numero.trim()) return "El número de calle es obligatorio";
  if (!f.dom_localidad.trim()) return "La localidad es obligatoria";
  if (!f.dom_provincia) return "La provincia es obligatoria";
  if (!f.dom_cp.trim()) return "El código postal es obligatorio";
  if (!f.telefono_particular.trim()) return "El teléfono particular es obligatorio";
  if (!f.celular.trim()) return "El celular es obligatorio";
  if (!f.email.trim()) return "El email es obligatorio";
  if (!EMAIL_RE.test(f.email)) return "El email no es válido";
  return "";
}

/** Valida un paso del formulario público. Devuelve "" si es válido. */
export function validateStep(step: FormStep, f: FichaPersona): string {
  if (step === "personal") return validatePersonal(f);
  if (step === "domicilio") return validateDomicilio(f);
  if (step === "laboral" && f.trabaja === null) return "Indicá si trabajás actualmente";
  if (step === "habitacional" && f.alquila === null) return "Indicá si alquilás actualmente";
  if (step === "documentacion") {
    if (!f.dni_frente_url) return "El DNI Frente es obligatorio";
    if (!f.dni_dorso_url) return "El DNI Dorso es obligatorio";
  }
  return "";
}

/**
 * Validación mínima para guardar un propietario desde el panel: identifica a
 * la persona (nombre, apellido y DNI) y verifica el formato de lo cargado.
 * Los datos faltantes no impiden guardar: el propietario queda "pendiente".
 */
export function validatePropietarioAdmin(f: DatosPersonales): string {
  if (f.nombre.trim().length < 1) return "El nombre es obligatorio";
  if (f.apellido.trim().length < 1) return "El apellido es obligatorio";
  const dni = f.dni.replace(/\D/g, "");
  if (!dni) return "El DNI es obligatorio";
  if (dni.length < 7 || dni.length > 9) return "El DNI no parece válido";
  if (f.email.trim() && !EMAIL_RE.test(f.email.trim())) return "El email no es válido";
  return "";
}
