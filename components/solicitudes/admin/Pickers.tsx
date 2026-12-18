"use client";

import { useMemo, useState } from "react";
import { Building2, Check, User } from "lucide-react";
import {
  type Inmueble,
  type Propietario,
  inmuebleUnidad,
  normalizarBusqueda,
  propietarioCoincide,
  propietarioNombre,
} from "@/types/propietario";
import { useGestion } from "./GestionContext";
import { SearchInput, labelAdmin, inputAdmin, EstadoBadge } from "./ui";

// ── Dirección nueva ───────────────────────────────────────────

export interface DireccionNueva {
  direccion: string;
  piso: string;
  depto: string;
}

export const EMPTY_DIRECCION: DireccionNueva = { direccion: "", piso: "", depto: "" };

/** Misma normalización que la base de datos (clave única de la propiedad). */
export function claveInmueble(d: { direccion: string; piso?: string | null; depto?: string | null }): string {
  return `${normalizarBusqueda(d.direccion)}|${normalizarBusqueda(d.piso || "")}|${normalizarBusqueda(d.depto || "")}`;
}

export function validarDireccion(d: DireccionNueva): string {
  if (d.direccion.trim().length < 3) return "Ingresá la dirección (calle y número)";
  if (d.direccion.trim().length > 200) return "La dirección es demasiado larga";
  if (d.piso.trim().length > 10 || d.depto.trim().length > 10) return "Piso y depto admiten hasta 10 caracteres";
  return "";
}

export function DireccionForm({ value, onChange, autoFocus }: { value: DireccionNueva; onChange: (d: DireccionNueva) => void; autoFocus?: boolean }) {
  const { inmuebles } = useGestion();
  const existente = useMemo(() => {
    if (value.direccion.trim().length < 3) return null;
    const k = claveInmueble(value);
    return inmuebles.find((i) => claveInmueble(i) === k) || null;
  }, [value, inmuebles]);

  return (
    <div className="grid gap-4">
      <div>
        <label className={labelAdmin} htmlFor="dir-direccion">Dirección (calle, número y localidad)</label>
        <input
          id="dir-direccion"
          autoFocus={autoFocus}
          value={value.direccion}
          maxLength={200}
          onChange={(e) => onChange({ ...value, direccion: e.target.value })}
          placeholder="Av. Rivadavia 14500, Ramos Mejía"
          className={inputAdmin}
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={labelAdmin} htmlFor="dir-piso">Piso <span className="normal-case tracking-normal font-normal">(opcional)</span></label>
          <input id="dir-piso" value={value.piso} maxLength={10} onChange={(e) => onChange({ ...value, piso: e.target.value })} placeholder="3" className={inputAdmin} />
        </div>
        <div>
          <label className={labelAdmin} htmlFor="dir-depto">Depto <span className="normal-case tracking-normal font-normal">(opcional)</span></label>
          <input id="dir-depto" value={value.depto} maxLength={10} onChange={(e) => onChange({ ...value, depto: e.target.value })} placeholder="B" className={inputAdmin} />
        </div>
      </div>
      {existente && (
        <p className="text-[12px] text-blue-700 bg-blue-50 border border-blue-100 px-3 py-2">
          Esta propiedad ya está registrada. Se usará la existente, sin duplicarla.
        </p>
      )}
    </div>
  );
}

// ── Selector de propiedad ─────────────────────────────────────

export function InmueblePicker({
  selectedId, onSelect, excludeIds = [], maxHeight = "max-h-72",
}: {
  selectedId: number | null;
  onSelect: (i: Inmueble) => void;
  excludeIds?: number[];
  maxHeight?: string;
}) {
  const { inmuebles, resumenes } = useGestion();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const nq = normalizarBusqueda(q);
    return inmuebles
      .filter((i) => !excludeIds.includes(i.id))
      .filter((i) => !nq || nq.split(" ").every((w) => normalizarBusqueda(`${i.direccion} ${i.piso || ""} ${i.depto || ""}`).includes(w)))
      .slice(0, 100);
  }, [inmuebles, q, excludeIds]);

  return (
    <div className="grid gap-3">
      <SearchInput value={q} onChange={setQ} placeholder="Buscar por dirección…" autoFocus />
      <div className={`border border-[#e5e5e5] divide-y divide-[#f0f0ec] overflow-y-auto ${maxHeight}`}>
        {list.length === 0 && (
          <p className="px-4 py-6 text-center text-[12px] text-[#a3a3a3]">
            {inmuebles.length === 0 ? "Todavía no hay propiedades registradas." : "No hay propiedades que coincidan."}
          </p>
        )}
        {list.map((i) => {
          const r = resumenes.get(i.id);
          const sel = selectedId === i.id;
          return (
            <button
              key={i.id}
              type="button"
              onClick={() => onSelect(i)}
              className={`w-full text-left px-4 py-3 flex items-center gap-3 transition-colors ${sel ? "bg-[#0a0a0a] text-white" : "bg-white hover:bg-[#fafaf8]"}`}
            >
              <Building2 size={15} className={sel ? "text-white" : "text-[#a3a3a3]"} />
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold truncate">{i.direccion}</span>
                <span className={`block text-[11px] ${sel ? "text-white/70" : "text-[#a3a3a3]"}`}>
                  {[inmuebleUnidad(i), r ? `${r.cantPropietarios} prop. · ${r.cantInquilinos} inq.` : ""].filter(Boolean).join(" · ")}
                </span>
              </span>
              {sel && <Check size={15} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Selector de propietarios (múltiple) ───────────────────────

export function PropietarioPicker({
  selected, onToggle, disabledIds = [], disabledLabel = "Ya vinculado",
}: {
  selected: number[];
  onToggle: (p: Propietario) => void;
  disabledIds?: number[];
  disabledLabel?: string;
}) {
  const { propietarios, vinculos } = useGestion();
  const [q, setQ] = useState("");
  const cantProps = useMemo(() => {
    const m = new Map<number, number>();
    vinculos.filter((v) => !v.desvinculado_at).forEach((v) => m.set(v.propietario_id, (m.get(v.propietario_id) || 0) + 1));
    return m;
  }, [vinculos]);
  const list = useMemo(() => propietarios.filter((p) => propietarioCoincide(p, q)).slice(0, 100), [propietarios, q]);

  return (
    <div className="grid gap-3">
      <SearchInput value={q} onChange={setQ} placeholder="Buscar por nombre, apellido o DNI…" autoFocus />
      <div className="border border-[#e5e5e5] divide-y divide-[#f0f0ec] max-h-72 overflow-y-auto">
        {list.length === 0 && (
          <p className="px-4 py-6 text-center text-[12px] text-[#a3a3a3]">
            {propietarios.length === 0 ? "Todavía no hay propietarios registrados." : "No hay propietarios que coincidan."}
          </p>
        )}
        {list.map((p) => {
          const disabled = disabledIds.includes(p.id);
          const sel = selected.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => onToggle(p)}
              aria-pressed={sel}
              className={`w-full text-left px-4 py-3 flex items-center gap-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${sel ? "bg-[#fafaf8]" : "bg-white hover:bg-[#fafaf8]"}`}
            >
              <span className={`w-5 h-5 border flex items-center justify-center flex-shrink-0 ${sel ? "bg-[#0a0a0a] border-[#0a0a0a] text-white" : "border-[#d4d4d4]"}`}>
                {sel && <Check size={12} />}
              </span>
              <User size={14} className="text-[#a3a3a3] flex-shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold text-[#0a0a0a] truncate">{propietarioNombre(p)}</span>
                <span className="block text-[11px] text-[#a3a3a3]">
                  DNI {p.dni} · {cantProps.get(p.id) || 0} propiedad{(cantProps.get(p.id) || 0) !== 1 ? "es" : ""}
                </span>
              </span>
              {disabled ? (
                <span className="text-[10px] text-[#a3a3a3] font-semibold">{disabledLabel}</span>
              ) : !p.datos_completos ? (
                <EstadoBadge estado="incompleto" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Botón de alternancia "existente / nueva" usado en el asistente. */
export function ToggleOpciones<T extends string>({
  value, options, onChange,
}: { value: T; options: Array<{ value: T; label: string; icon?: React.ReactNode }>; onChange: (v: T) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`h-10 border text-[11px] font-bold uppercase tracking-wide inline-flex items-center justify-center gap-2 transition-colors ${
            value === o.value ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white border-[#e5e5e5] text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
          }`}
        >
          {o.icon} {o.label}
        </button>
      ))}
    </div>
  );
}
