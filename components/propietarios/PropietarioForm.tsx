"use client";

import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { type Propietario, type PropietarioInput, EMPTY_PROPIETARIO, normalizarDni, propietarioNombre } from "@/types/propietario";
import { createPropietario, updatePropietario } from "@/lib/propietarios";
import { errorMessage } from "@/lib/solicitudes";
import { validatePropietarioAdmin, validatePersonal, validateDomicilio } from "@/lib/fichaValidation";
import { StepPersonal, StepDomicilio, type CamposPersonales } from "@/components/solicitudes/FichaSteps";
import { useGestion } from "@/components/solicitudes/admin/GestionContext";
import { Modal, btnPrimary, btnSecondary, labelAdmin } from "@/components/solicitudes/admin/ui";

function toInput(p: Propietario): PropietarioInput {
  // Las fotos del DNI no se editan acá: las carga el propietario desde su enlace.
  const { id, datos_completos, created_at, updated_at, dni_frente_url, dni_dorso_url, ...rest } = p;
  void id; void datos_completos; void created_at; void updated_at; void dni_frente_url; void dni_dorso_url;
  return rest;
}

/** Alta o edición de un propietario del registro general. */
export function PropietarioForm({
  propietario, onClose, onSaved,
}: {
  propietario?: Propietario;
  onClose: () => void;
  onSaved: (p: Propietario) => void;
}) {
  const { propietarios } = useGestion();
  const [form, setForm] = useState<PropietarioInput>(propietario ? toInput(propietario) : EMPTY_PROPIETARIO);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const change = (c: Partial<CamposPersonales>) => { setForm((prev) => ({ ...prev, ...c })); setErr(""); };

  // Aviso inmediato de DNI repetido (la base de datos también lo impide).
  const duplicado = useMemo(() => {
    const dni = normalizarDni(form.dni);
    if (dni.length < 7) return null;
    return propietarios.find((p) => p.id !== propietario?.id && normalizarDni(p.dni) === dni) || null;
  }, [form.dni, propietarios, propietario?.id]);

  const faltantes = validatePersonal(form) || validateDomicilio(form);

  const guardar = async () => {
    const e = validatePropietarioAdmin(form);
    if (e) { setErr(e); return; }
    if (duplicado) { setErr(`Ya existe un propietario con ese DNI: ${propietarioNombre(duplicado)}`); return; }
    setSaving(true);
    try {
      const saved = propietario ? await updatePropietario(propietario.id, form) : await createPropietario(form);
      onSaved(saved);
    } catch (ex) {
      setErr(errorMessage(ex, "No se pudo guardar el propietario"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={propietario ? `Editar — ${propietarioNombre(propietario)}` : "Nuevo propietario"}
      subtitle={propietario ? "Los cambios se reflejan en todas sus propiedades vinculadas" : "Alta manual en el registro de propietarios"}
      onClose={onClose}
      size="lg"
      footer={
        <div className="grid gap-2">
          {err && <p role="alert" className="text-[12px] text-red-600 font-medium">{err}</p>}
          {!err && faltantes && (
            <p className="text-[11px] text-amber-700">Se puede guardar, pero quedará con datos pendientes: {faltantes.toLowerCase()}.</p>
          )}
          <div className="flex gap-3">
            <button onClick={onClose} disabled={saving} className={`${btnSecondary} flex-1`}>Cancelar</button>
            <button onClick={guardar} disabled={saving} className={`${btnPrimary} flex-1`}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : propietario ? "Guardar cambios" : "Registrar propietario"}
            </button>
          </div>
        </div>
      }
    >
      {duplicado && (
        <p className="mb-4 text-[12px] text-red-700 bg-red-50 border border-red-200 px-3 py-2">
          Ya existe un propietario registrado con ese DNI: <strong>{propietarioNombre(duplicado)}</strong>.
        </p>
      )}
      <StepPersonal ficha={form} onChange={change} />
      <StepDomicilio ficha={form} onChange={change} />
      <div>
        <label className={labelAdmin} htmlFor="prop-notas">Notas internas</label>
        <textarea
          id="prop-notas"
          value={form.notas}
          maxLength={2000}
          onChange={(e) => setForm((prev) => ({ ...prev, notas: e.target.value }))}
          rows={3}
          className="w-full border border-[#e5e5e5] bg-white px-3 py-2 text-[14px] text-[#0a0a0a] focus:border-[#0a0a0a] focus:outline-none"
        />
      </div>
    </Modal>
  );
}
