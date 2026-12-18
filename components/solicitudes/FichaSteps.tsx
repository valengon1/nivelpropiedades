"use client";

// Pasos del formulario de datos personales. Los usan el formulario público
// (inquilinos y propietarios) y la edición de datos desde el panel, para que
// los campos, validaciones y estilos sean siempre los mismos.

import { Loader2, AlertTriangle } from "lucide-react";
import {
  type FichaPersona,
  type EstadoCivil,
  type AlquilaMediante,
  type SolicitudTipo,
  ESTADO_CIVIL_LABELS,
} from "@/types/solicitud";
import { DniCapture } from "./DniCapture";

/** Campos de los pasos "Datos personales" y "Domicilio" (comunes a inquilinos y propietarios). */
export type CamposPersonales = Pick<
  FichaPersona,
  | "nombre" | "apellido" | "dni" | "cuit_cuil" | "fecha_nacimiento" | "lugar_nacimiento"
  | "nacionalidad" | "profesion" | "estado_civil" | "nombre_conyuge" | "apellido_conyuge"
  | "dom_calle" | "dom_numero" | "dom_piso" | "dom_depto" | "dom_localidad" | "dom_provincia"
  | "dom_cp" | "telefono_particular" | "celular" | "email"
>;

// ── Sub-componentes de sección ────────────────────────────────

export function Label({ children }: { children: React.ReactNode }) {
  return (
    <label className="block text-[11px] font-bold tracking-[0.07em] uppercase text-[#6b6b6b] mb-1.5">
      {children}
    </label>
  );
}

export function Field({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`grid gap-1 ${className}`}>{children}</div>;
}

// Filtra solo letras y espacios (sin números ni caracteres especiales)
export function onlyLetters(v: string): string {
  return v.replace(/[^a-zA-ZÀ-ÿÑñ\s\-']/g, "");
}

// Filtra solo dígitos y guiones (para DNI, CUIT, teléfonos)
export function onlyNums(v: string, extraChars = ""): string {
  const escaped = extraChars.replace(/[-]/g, "\\-");
  return v.replace(new RegExp(`[^0-9${escaped}]`, "g"), "");
}

export function Input({
  value, onChange, placeholder = "", type = "text", required = false,
  className = "", inputMode, maxLength, filter,
}: {
  value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
  required?: boolean; className?: string;
  inputMode?: "numeric" | "tel" | "email" | "text" | "decimal";
  maxLength?: number;
  filter?: "letters" | "numeric" | "tel";
}) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let v = e.target.value;
    if (filter === "letters") v = onlyLetters(v);
    if (filter === "numeric") v = onlyNums(v);
    if (filter === "tel")     v = onlyNums(v, "-()+ ");
    onChange(v);
  };
  return (
    <input
      type={type}
      required={required}
      value={value}
      onChange={handleChange}
      placeholder={placeholder}
      inputMode={inputMode}
      maxLength={maxLength}
      autoComplete="off"
      className={`w-full h-11 border border-[#e0e0dc] bg-white px-3 text-[14px] text-[#0a0a0a] focus:border-[#0a0a0a] focus:outline-none rounded-sm transition-colors ${className}`}
    />
  );
}

export function Select({
  value, onChange, options, placeholder = "Seleccionar...",
}: {
  value: string; onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>; placeholder?: string;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full h-11 border border-[#e0e0dc] bg-white px-3 text-[14px] text-[#0a0a0a] focus:border-[#0a0a0a] focus:outline-none rounded-sm appearance-none transition-colors"
    >
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

export function SiNo({ value, onChange, label }: { value: boolean | null; onChange: (v: boolean) => void; label: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="flex gap-3">
        {([true, false] as const).map((v) => (
          <button
            key={String(v)}
            type="button"
            onClick={() => onChange(v)}
            className={`flex-1 h-11 border text-[13px] font-semibold transition-colors rounded-sm ${
              value === v
                ? "bg-[#0a0a0a] text-white border-[#0a0a0a]"
                : "bg-white text-[#6b6b6b] border-[#e0e0dc] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
            }`}
          >
            {v ? "Sí" : "No"}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#e8e8e4] rounded-sm overflow-hidden mb-5">
      <div className="px-5 py-3 border-b border-[#e8e8e4] bg-[#fafaf8]">
        <h3 className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">{title}</h3>
      </div>
      <div className="p-5 grid gap-4">{children}</div>
    </div>
  );
}

// ── Secciones del formulario ──────────────────────────────────

export function StepPersonal({
  ficha, onChange,
}: { ficha: CamposPersonales; onChange: (f: Partial<CamposPersonales>) => void }) {
  const needsConyuge = ficha.estado_civil === "casado" || ficha.estado_civil === "union_convivencial";
  return (
    <div>
      <SectionCard title="Datos personales">
        <div className="grid grid-cols-2 gap-4">
          <Field><Label>Nombre *</Label><Input required filter="letters" value={ficha.nombre} onChange={(v) => onChange({ nombre: v })} placeholder="María" /></Field>
          <Field><Label>Apellido *</Label><Input required filter="letters" value={ficha.apellido} onChange={(v) => onChange({ apellido: v })} placeholder="González" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field><Label>DNI *</Label><Input required inputMode="numeric" filter="numeric" maxLength={9} value={ficha.dni} onChange={(v) => onChange({ dni: v })} placeholder="28123456" /></Field>
          <Field><Label>CUIT / CUIL *</Label><Input required inputMode="numeric" filter="tel" maxLength={13} value={ficha.cuit_cuil} onChange={(v) => onChange({ cuit_cuil: v })} placeholder="27-28123456-4" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field>
            <Label>Fecha de nacimiento *</Label>
            <Input required type="date" value={ficha.fecha_nacimiento} onChange={(v) => onChange({ fecha_nacimiento: v })} />
          </Field>
          <Field><Label>Lugar de nacimiento</Label><Input filter="letters" value={ficha.lugar_nacimiento} onChange={(v) => onChange({ lugar_nacimiento: v })} placeholder="Buenos Aires" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field><Label>Nacionalidad</Label><Input filter="letters" value={ficha.nacionalidad} onChange={(v) => onChange({ nacionalidad: v })} placeholder="Argentina" /></Field>
          <Field><Label>Profesión</Label><Input filter="letters" value={ficha.profesion} onChange={(v) => onChange({ profesion: v })} placeholder="Contador/a" /></Field>
        </div>
        <Field>
          <Label>Estado civil *</Label>
          <Select
            value={ficha.estado_civil}
            onChange={(v) => onChange({ estado_civil: v as EstadoCivil })}
            options={Object.entries(ESTADO_CIVIL_LABELS).map(([value, label]) => ({ value, label }))}
          />
        </Field>
      </SectionCard>

      {needsConyuge && (
        <SectionCard title="Datos del cónyuge">
          <div className="grid grid-cols-2 gap-4">
            <Field><Label>Nombre del cónyuge</Label><Input filter="letters" value={ficha.nombre_conyuge} onChange={(v) => onChange({ nombre_conyuge: v })} placeholder="Juan" /></Field>
            <Field><Label>Apellido del cónyuge</Label><Input filter="letters" value={ficha.apellido_conyuge} onChange={(v) => onChange({ apellido_conyuge: v })} placeholder="García" /></Field>
          </div>
        </SectionCard>
      )}
    </div>
  );
}

export function StepDomicilio({ ficha, onChange }: { ficha: CamposPersonales; onChange: (f: Partial<CamposPersonales>) => void }) {
  const PROVINCIAS = ["Buenos Aires", "CABA", "Catamarca", "Chaco", "Chubut", "Córdoba", "Corrientes", "Entre Ríos", "Formosa", "Jujuy", "La Pampa", "La Rioja", "Mendoza", "Misiones", "Neuquén", "Río Negro", "Salta", "San Juan", "San Luis", "Santa Cruz", "Santa Fe", "Santiago del Estero", "Tierra del Fuego", "Tucumán"];
  return (
    <SectionCard title="Domicilio particular">
      <div className="grid grid-cols-3 gap-4">
        <Field className="col-span-2">
          <Label>Calle *</Label>
          <Input required value={ficha.dom_calle} onChange={(v) => onChange({ dom_calle: v })} placeholder="Av. Álvarez Thomas" />
        </Field>
        <Field>
          <Label>Número *</Label>
          <Input required inputMode="numeric" filter="numeric" maxLength={6} value={ficha.dom_numero} onChange={(v) => onChange({ dom_numero: v })} placeholder="1234" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <Label>Piso <span className="text-[#c0c0c0] font-normal normal-case tracking-normal">(opcional)</span></Label>
          <Input inputMode="numeric" filter="numeric" maxLength={3} value={ficha.dom_piso} onChange={(v) => onChange({ dom_piso: v })} placeholder="3" />
        </Field>
        <Field>
          <Label>Departamento <span className="text-[#c0c0c0] font-normal normal-case tracking-normal">(opcional)</span></Label>
          <Input maxLength={4} value={ficha.dom_depto} onChange={(v) => onChange({ dom_depto: v })} placeholder="B" />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <Label>Localidad *</Label>
          <Input required value={ficha.dom_localidad} onChange={(v) => onChange({ dom_localidad: v })} placeholder="Ramos Mejía" />
        </Field>
        <Field>
          <Label>Provincia *</Label>
          <Select value={ficha.dom_provincia} onChange={(v) => onChange({ dom_provincia: v })} options={PROVINCIAS.map((p) => ({ value: p, label: p }))} />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-4">
        <Field>
          <Label>Código postal *</Label>
          <Input required inputMode="numeric" filter="numeric" maxLength={8} value={ficha.dom_cp} onChange={(v) => onChange({ dom_cp: v })} placeholder="1704" />
        </Field>
        <Field>
          <Label>Tel. particular *</Label>
          <Input required type="tel" filter="tel" inputMode="tel" value={ficha.telefono_particular} onChange={(v) => onChange({ telefono_particular: v })} placeholder="011 4xxx-xxxx" />
        </Field>
        <Field>
          <Label>Celular *</Label>
          <Input required type="tel" filter="tel" inputMode="tel" value={ficha.celular} onChange={(v) => onChange({ celular: v })} placeholder="11 xxxx-xxxx" />
        </Field>
      </div>
      <Field>
        <Label>Email *</Label>
        <Input required type="email" inputMode="email" value={ficha.email} onChange={(v) => onChange({ email: v })} placeholder="nombre@email.com" />
      </Field>
    </SectionCard>
  );
}

export function StepLaboral({ ficha, onChange }: { ficha: FichaPersona; onChange: (f: Partial<FichaPersona>) => void }) {
  return (
    <SectionCard title="Datos laborales">
      <SiNo value={ficha.trabaja} onChange={(v) => onChange({ trabaja: v })} label="¿Trabaja actualmente?" />
      {ficha.trabaja === true && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Field><Label>Empresa / Empleador</Label><Input value={ficha.empresa} onChange={(v) => onChange({ empresa: v })} placeholder="ACME S.A." /></Field>
            <Field><Label>Cargo / Puesto</Label><Input value={ficha.cargo} onChange={(v) => onChange({ cargo: v })} placeholder="Analista" /></Field>
          </div>
          <Field><Label>Domicilio laboral</Label><Input value={ficha.dom_laboral} onChange={(v) => onChange({ dom_laboral: v })} placeholder="Av. Corrientes 1234, CABA" /></Field>
          <Field><Label>Teléfono laboral</Label><Input type="tel" value={ficha.tel_laboral} onChange={(v) => onChange({ tel_laboral: v })} placeholder="011 4xxx-xxxx" /></Field>
        </>
      )}
      {ficha.trabaja === false && (
        <div className="py-2 px-4 bg-[#f7f7f6] border border-[#e8e8e4] text-[13px] text-[#6b6b6b]">
          No se requieren datos laborales.
        </div>
      )}
    </SectionCard>
  );
}

export function StepHabitacional({ ficha, onChange }: { ficha: FichaPersona; onChange: (f: Partial<FichaPersona>) => void }) {
  return (
    <SectionCard title="Situación habitacional">
      <SiNo value={ficha.alquila} onChange={(v) => onChange({ alquila: v })} label="¿Alquila actualmente?" />
      {ficha.alquila === true && (
        <>
          <Field>
            <Label>¿Alquila mediante?</Label>
            <Select
              value={ficha.alquila_mediante}
              onChange={(v) => onChange({ alquila_mediante: v as AlquilaMediante })}
              options={[
                { value: "inmobiliaria", label: "Inmobiliaria" },
                { value: "particular", label: "Propietario particular" },
              ]}
            />
          </Field>
          {ficha.alquila_mediante === "inmobiliaria" && (
            <Field><Label>Nombre de la inmobiliaria</Label><Input value={ficha.nombre_inmobiliaria} onChange={(v) => onChange({ nombre_inmobiliaria: v })} placeholder="García Propiedades" /></Field>
          )}
          {ficha.alquila_mediante === "particular" && (
            <Field><Label>Nombre y apellido del propietario</Label><Input value={ficha.nombre_propietario} onChange={(v) => onChange({ nombre_propietario: v })} placeholder="Roberto Martínez" /></Field>
          )}
        </>
      )}
      {ficha.alquila === false && (
        <div className="py-2 px-4 bg-[#f7f7f6] border border-[#e8e8e4] text-[13px] text-[#6b6b6b]">
          No se requieren datos de situación habitacional.
        </div>
      )}
    </SectionCard>
  );
}

export function StepDocumentacion({
  ficha, onUpload, uploading, previews,
}: {
  ficha: FichaPersona;
  onUpload: (tipo: "frente" | "dorso", blob: Blob, preview: string) => void;
  uploading: Record<string, boolean>;
  previews?: Record<string, string>;
}) {
  return (
    <div>
      <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-sm flex gap-3 items-start">
        <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
        <p className="text-[12px] text-amber-800">
          Las fotos del DNI deben ser legibles. Asegurate de que el documento esté bien iluminado y sin reflejos.
        </p>
      </div>
      <div className="grid gap-4">
        <div>
          <DniCapture
            tipo="frente"
            currentUrl={ficha.dni_frente_url}
            localPreview={previews?.[ficha.dni_frente_url]}
            onConfirm={(blob, preview) => onUpload("frente", blob, preview)}
            disabled={uploading["frente"]}
          />
          {uploading["frente"] && (
            <p className="text-[11px] text-[#6b6b6b] mt-1 flex items-center gap-1.5">
              <Loader2 size={12} className="animate-spin" /> Subiendo…
            </p>
          )}
        </div>
        <div>
          <DniCapture
            tipo="dorso"
            currentUrl={ficha.dni_dorso_url}
            localPreview={previews?.[ficha.dni_dorso_url]}
            onConfirm={(blob, preview) => onUpload("dorso", blob, preview)}
            disabled={uploading["dorso"]}
          />
          {uploading["dorso"] && (
            <p className="text-[11px] text-[#6b6b6b] mt-1 flex items-center gap-1.5">
              <Loader2 size={12} className="animate-spin" /> Subiendo…
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function StepRevision({
  ficha, tipo = "inquilino", previews,
}: {
  ficha: FichaPersona;
  tipo?: SolicitudTipo;
  /** URL guardada → imagen local (las fotos guardadas no son públicas). */
  previews?: Record<string, string>;
}) {
  const row = (label: string, value: string) => (
    <div className="flex gap-3 py-2 border-b border-[#f0f0ec] last:border-0">
      <span className="text-[11px] font-bold text-[#a3a3a3] w-36 flex-shrink-0">{label}</span>
      <span className="text-[13px] text-[#0a0a0a]">{value || "-"}</span>
    </div>
  );
  const ecLabel = ESTADO_CIVIL_LABELS[ficha.estado_civil as keyof typeof ESTADO_CIVIL_LABELS] || "-";
  return (
    <div>
      <SectionCard title="Datos personales">
        {row("Nombre", ficha.nombre)}
        {row("Apellido", ficha.apellido)}
        {row("DNI", ficha.dni)}
        {row("CUIT / CUIL", ficha.cuit_cuil)}
        {row("F. Nacimiento", ficha.fecha_nacimiento ? new Date(ficha.fecha_nacimiento + "T00:00:00").toLocaleDateString("es-AR") : "-")}
        {row("Lugar Nac.", ficha.lugar_nacimiento)}
        {row("Nacionalidad", ficha.nacionalidad)}
        {row("Profesión", ficha.profesion)}
        {row("Estado civil", ecLabel)}
        {(ficha.estado_civil === "casado" || ficha.estado_civil === "union_convivencial") &&
          row("Cónyuge", `${ficha.nombre_conyuge} ${ficha.apellido_conyuge}`.trim())}
      </SectionCard>
      <SectionCard title="Domicilio">
        {row("Calle y número", `${ficha.dom_calle} ${ficha.dom_numero}`)}
        {(ficha.dom_piso || ficha.dom_depto) && row("Piso / Depto", `${ficha.dom_piso} ${ficha.dom_depto}`.trim())}
        {row("Localidad", ficha.dom_localidad)}
        {row("Provincia", ficha.dom_provincia)}
        {row("Código postal", ficha.dom_cp)}
        {row("Teléfono", ficha.telefono_particular)}
        {row("Celular", ficha.celular)}
        {row("Email", ficha.email)}
      </SectionCard>
      {tipo === "inquilino" && <>
      <SectionCard title="Laboral">
        {row("Trabaja", ficha.trabaja === null ? "-" : ficha.trabaja ? "Sí" : "No")}
        {ficha.trabaja && row("Empresa", ficha.empresa)}
        {ficha.trabaja && row("Cargo", ficha.cargo)}
        {ficha.trabaja && row("Dom. laboral", ficha.dom_laboral)}
      </SectionCard>
      <SectionCard title="Habitacional">
        {row("¿Alquila?", ficha.alquila === null ? "-" : ficha.alquila ? "Sí" : "No")}
        {ficha.alquila && row("Mediante", ficha.alquila_mediante === "inmobiliaria" ? `Inmobiliaria: ${ficha.nombre_inmobiliaria}` : `Propietario: ${ficha.nombre_propietario}`)}
      </SectionCard>
      </>}
      <SectionCard title="Documentación">
        <div className="grid grid-cols-2 gap-4">
          {["frente", "dorso"].map((lado) => {
            const url = lado === "frente" ? ficha.dni_frente_url : ficha.dni_dorso_url;
            return (
              <div key={lado}>
                <p className="text-[10px] font-bold tracking-[0.08em] uppercase text-[#a3a3a3] mb-2">
                  DNI {lado === "frente" ? "Frente" : "Dorso"}
                </p>
                {url ? (
                  <div className="flex items-center gap-2">
                    {previews?.[url] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={previews[url]} alt={`DNI ${lado}`} className="h-16 object-contain border border-[#e8e8e4]" />
                    )}
                    <span className="text-green-700 font-semibold text-[11px]">✓ Cargado</span>
                  </div>
                ) : (
                  <span className="text-red-600 text-[12px] font-medium">✗ Falta cargar</span>
                )}
              </div>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}

