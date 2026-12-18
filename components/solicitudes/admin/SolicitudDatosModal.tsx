"use client";

import { useEffect, useState } from "react";
import { Download, FileText, Loader2, Pencil, User } from "lucide-react";
import type { Solicitud, FichaPersona } from "@/types/solicitud";
import { ESTADO_CIVIL_LABELS } from "@/types/solicitud";
import { getFichasPersonas, updateFichaPersonaAdmin, errorMessage, formatFecha, logAudit } from "@/lib/solicitudes";
import { validatePersonal, validateDomicilio } from "@/lib/fichaValidation";
import { generateSolicitudPdf } from "@/lib/pdfGenerator";
import { StepPersonal, StepDomicilio, StepLaboral, StepHabitacional } from "../FichaSteps";
import { useGestion } from "./GestionContext";
import { Modal, TipoBadge, btnPrimary, btnSecondary, btnSm } from "./ui";

/**
 * Consulta (y edición) de los datos enviados en una solicitud: fichas de cada
 * persona, fotos del DNI, PDF y ZIP. Para propietarios, los datos vigentes se
 * editan en su ficha del registro (acá se ve lo que envió en el formulario).
 */
export function SolicitudDatosModal({ sol, onClose }: { sol: Solicitud; onClose: () => void }) {
  const { notify, reload, adminEmail, abrirPropietario } = useGestion();
  const [fichas, setFichas] = useState<FichaPersona[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [editando, setEditando] = useState<FichaPersona | null>(null);

  useEffect(() => {
    let alive = true;
    getFichasPersonas(sol.id)
      .then((d) => { if (alive) setFichas(d.sort((a, b) => a.numero_persona - b.numero_persona)); })
      .catch(() => { if (alive) setFichas([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [sol.id]);

  // Siempre con los datos actuales (incluye correcciones hechas desde el panel).
  const downloadPdf = async () => {
    if (!fichas || fichas.length === 0) return;
    setGeneratingPdf(true);
    try {
      const blob = await generateSolicitudPdf(sol, fichas);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Solicitud-${sol.id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify("No se pudo generar el PDF");
    }
    setGeneratingPdf(false);
  };

  const downloadZip = async () => {
    if (!fichas || fichas.length === 0) return;
    setZipping(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const f of fichas) {
        const nombre = `${f.nombre}-${f.apellido}`.replace(/\s+/g, "_");
        for (const [lado, u] of [["frente", f.dni_frente_url], ["dorso", f.dni_dorso_url]] as const) {
          if (!u) continue;
          const res = await fetch(u);
          if (res.ok) zip.file(`${nombre}-DNI-${lado}.jpg`, await res.arrayBuffer());
        }
      }
      if (sol.pdf_url) {
        const res = await fetch(sol.pdf_url);
        if (res.ok) zip.file(`Solicitud-${sol.id}-original.pdf`, await res.arrayBuffer());
      }
      zip.file(`Solicitud-${sol.id}.pdf`, await generateSolicitudPdf(sol, fichas));
      const content = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(content);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Solicitud-${sol.id}-completa.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify("No se pudo generar el ZIP");
    }
    setZipping(false);
  };

  if (editando) {
    return (
      <EditarFichaModal
        ficha={editando}
        sol={sol}
        onClose={() => setEditando(null)}
        onSaved={async (f) => {
          setFichas((prev) => (prev || []).map((x) => (x.id === f.id ? f : x)));
          setEditando(null);
          notify("Datos actualizados");
          await logAudit(sol.id, "ficha_editada", adminEmail, { ficha_id: f.id });
          await reload();
        }}
      />
    );
  }

  const esPropietario = sol.tipo === "propietario";

  return (
    <Modal
      title={`Solicitud #${sol.id}`}
      subtitle={sol.direccion}
      onClose={onClose}
      size="lg"
    >
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <TipoBadge tipo={sol.tipo} />
        <span className="text-[11px] text-[#a3a3a3]">
          Creada {formatFecha(sol.created_at)}
          {sol.fecha_completada && ` · Completada ${formatFecha(sol.fecha_completada)}`}
        </span>
      </div>

      {sol.nota_sistema && (
        <p className="mb-4 text-[12px] text-amber-900 bg-amber-50 border border-amber-200 px-3 py-2">{sol.nota_sistema}</p>
      )}

      {esPropietario && sol.propietario_id && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-[#f7f7f6] border border-[#e5e5e5] px-3 py-2.5">
          <p className="text-[12px] text-[#6b6b6b]">Estos son los datos que envió en el formulario. Los datos vigentes se editan en la ficha del propietario.</p>
          <button onClick={() => { onClose(); abrirPropietario(sol.propietario_id); }} className={btnSm}>
            <User size={11} /> Ver ficha del propietario
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-5">
        {sol.pdf_url && (
          <a href={sol.pdf_url} target="_blank" rel="noopener noreferrer"
            className="h-8 px-4 flex items-center gap-2 bg-[#0a0a0a] text-white text-[10px] font-bold uppercase tracking-wide hover:bg-[#1a1a1a] transition-colors">
            <FileText size={12} /> Ver PDF original
          </a>
        )}
        <button onClick={downloadPdf} disabled={generatingPdf || !fichas?.length}
          className="h-8 px-4 flex items-center gap-2 border border-[#e5e5e5] text-[10px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a] transition-colors disabled:opacity-40">
          {generatingPdf ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
          Descargar PDF
        </button>
        {!esPropietario && !!fichas?.length && (
          <button onClick={downloadZip} disabled={zipping}
            className="h-8 px-4 flex items-center gap-2 border border-[#e5e5e5] text-[10px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a] transition-colors disabled:opacity-40">
            {zipping ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
            Descargar ZIP
          </button>
        )}
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-[12px] text-[#6b6b6b]"><Loader2 size={14} className="animate-spin" /> Cargando fichas…</p>
      )}
      {!loading && fichas?.length === 0 && <p className="text-[12px] text-[#a3a3a3]">Todavía no cargó ningún dato.</p>}

      {fichas?.map((f) => (
        <div key={f.id} className="bg-white border border-[#e5e5e5] mb-4 overflow-hidden">
          <div className="px-4 py-3 border-b border-[#e5e5e5] bg-[#f7f7f6] flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold text-[#0a0a0a] tracking-[0.05em] uppercase">
                {esPropietario ? "Propietario" : `Persona ${f.numero_persona}`} — {`${f.nombre} ${f.apellido}`.trim() || "Sin nombre"}
              </span>
              <span className={`ml-2 text-[10px] font-semibold ${f.completada ? "text-green-700" : "text-amber-700"}`}>
                {f.completada ? "✓ Completa" : "En curso"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {f.dni && <span className="text-[11px] text-[#a3a3a3]">DNI {f.dni}</span>}
              {!esPropietario && (
                <button onClick={() => setEditando(f)} className={btnSm}><Pencil size={11} /> Editar datos</button>
              )}
            </div>
          </div>
          <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-[11px]">
            {([
              ["CUIT/CUIL", f.cuit_cuil],
              ["Nacimiento", f.fecha_nacimiento ? new Date(f.fecha_nacimiento + "T00:00:00").toLocaleDateString("es-AR") : ""],
              ["Estado civil", f.estado_civil ? ESTADO_CIVIL_LABELS[f.estado_civil as keyof typeof ESTADO_CIVIL_LABELS] || f.estado_civil : ""],
              ["Cónyuge", `${f.nombre_conyuge} ${f.apellido_conyuge}`.trim()],
              ["Profesión", f.profesion],
              ["Domicilio", [f.dom_calle, f.dom_numero, f.dom_piso && `Piso ${f.dom_piso}`, f.dom_depto && `Dto. ${f.dom_depto}`].filter(Boolean).join(" ")],
              ["Localidad", [f.dom_localidad, f.dom_provincia, f.dom_cp].filter(Boolean).join(", ")],
              ["Teléfono", f.telefono_particular],
              ["Celular", f.celular],
              ["Email", f.email],
              ...(!esPropietario ? [
                ["Trabaja", f.trabaja === null ? "" : f.trabaja ? "Sí" : "No"],
                ["Empresa", f.empresa],
                ["Cargo", f.cargo],
                ["Alquila", f.alquila === null ? "" : f.alquila ? "Sí" : "No"],
              ] : []),
            ] as Array<[string, string]>).filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="min-w-0"><span className="text-[#a3a3a3] block">{k}</span><span className="break-words">{v}</span></div>
            ))}
          </div>
          {(f.dni_frente_url || f.dni_dorso_url) && (
            <div className="px-4 pb-4 flex gap-4 flex-wrap">
              {([["DNI Frente", f.dni_frente_url], ["DNI Dorso", f.dni_dorso_url]] as const).map(([label, u]) => u && (
                <a key={label} href={u} target="_blank" rel="noopener noreferrer">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-[#a3a3a3] mb-1">{label}</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={label} className="h-20 object-contain border border-[#e5e5e5]" />
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </Modal>
  );
}

// ── Edición de la ficha de un inquilino ───────────────────────

function EditarFichaModal({
  ficha: inicial, sol, onClose, onSaved,
}: {
  ficha: FichaPersona;
  sol: Solicitud;
  onClose: () => void;
  onSaved: (f: FichaPersona) => void;
}) {
  const [f, setF] = useState<FichaPersona>(inicial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const change = (c: Partial<FichaPersona>) => setF((prev) => ({ ...prev, ...c }));

  const guardar = async () => {
    // Una ficha completada no puede quedar con datos obligatorios vacíos.
    if (f.completada) {
      const e = validatePersonal(f) || validateDomicilio(f);
      if (e) { setErr(e); return; }
    }
    setSaving(true);
    setErr("");
    try {
      onSaved(await updateFichaPersonaAdmin(f));
    } catch (e) {
      setErr(errorMessage(e, "No se pudieron guardar los cambios"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Editar datos — ${`${inicial.nombre} ${inicial.apellido}`.trim() || `Persona ${inicial.numero_persona}`}`}
      subtitle={`Solicitud #${sol.id} · ${sol.direccion}`}
      onClose={onClose}
      size="lg"
      footer={
        <div className="grid gap-2">
          {err && <p role="alert" className="text-[12px] text-red-600 font-medium">{err}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} disabled={saving} className={`${btnSecondary} flex-1`}>Cancelar</button>
            <button onClick={guardar} disabled={saving} className={`${btnPrimary} flex-1`}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : "Guardar cambios"}
            </button>
          </div>
        </div>
      }
    >
      <StepPersonal ficha={f} onChange={change} />
      <StepDomicilio ficha={f} onChange={change} />
      {sol.tipo === "inquilino" && (
        <>
          <StepLaboral ficha={f} onChange={change} />
          <StepHabitacional ficha={f} onChange={change} />
        </>
      )}
      <p className="text-[11px] text-[#a3a3a3]">El PDF original enviado se conserva. «Descargar PDF» genera uno nuevo con los datos actualizados.</p>
    </Modal>
  );
}
