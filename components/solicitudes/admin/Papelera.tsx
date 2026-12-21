"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Building2, Eye, RotateCcw, Trash2 } from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import { inmuebleEtiqueta } from "@/types/propietario";
import { errorMessage, formatFecha, restaurarInmueble, restaurarSolicitud } from "@/lib/solicitudes";
import { useGestion } from "./GestionContext";
import { SolicitudDatosModal } from "./SolicitudDatosModal";
import { EmptyState, TipoBadge, btnSm } from "./ui";

/**
 * Papelera: lo que se "eliminó" desde el panel. Nada se borra de verdad:
 * acá se puede consultar y restaurar.
 */
export function Papelera({ onVolver }: { onVolver: () => void }) {
  const { papelera, fichas, notify, reload, adminEmail, abrirInmueble } = useGestion();
  const [verDatos, setVerDatos] = useState<Solicitud | null>(null);
  const [trabajando, setTrabajando] = useState<string | null>(null);

  const inmById = useMemo(() => new Map(papelera.todosInmuebles.map((i) => [i.id, i])), [papelera.todosInmuebles]);
  const inmEliminados = new Set(papelera.inmuebles.map((i) => i.id));
  // Solicitudes sueltas (las de una propiedad eliminada se muestran con ella).
  const sueltas = papelera.solicitudes.filter((s) => !(s.inmueble_id && inmEliminados.has(s.inmueble_id)));

  const nombres = (s: Solicitud) => {
    const n = fichas
      .filter((f) => f.solicitud_id === s.id)
      .map((f) => `${f.nombre} ${f.apellido}`.trim())
      .filter(Boolean);
    return n.length ? n.join(" · ") : s.nombre_ref || `Solicitud #${s.id}`;
  };

  const restaurar = async (key: string, fn: () => Promise<void>, ok: string, inmuebleId?: number | null) => {
    setTrabajando(key);
    try {
      await fn();
      notify(ok);
      await reload();
      if (inmuebleId) { onVolver(); abrirInmueble(inmuebleId); }
    } catch (e) {
      notify(errorMessage(e, "No se pudo restaurar"));
    } finally {
      setTrabajando(null);
    }
  };

  const filaSolicitud = (s: Solicitud, dentroDePropiedad = false) => (
    <div key={s.id} className="px-5 py-3.5 flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[200px]">
        <div className="flex flex-wrap items-center gap-2">
          <TipoBadge tipo={s.tipo} />
          <span className="text-[13px] font-semibold text-[#0a0a0a]">{nombres(s)}</span>
        </div>
        <p className="text-[11px] text-[#a3a3a3] mt-0.5">
          #{s.id}
          {!dentroDePropiedad && ` · ${s.inmueble_id && inmById.get(s.inmueble_id) ? inmuebleEtiqueta(inmById.get(s.inmueble_id)!) : s.direccion}`}
          {` · ${s.estado === "completada" ? "completada" : s.estado}`}
          {` · eliminada ${formatFecha(s.eliminada_at || "")}`}
          {s.eliminada_por && ` por ${s.eliminada_por}`}
        </p>
      </div>
      <div className="flex gap-2">
        <button onClick={() => setVerDatos(s)} className={btnSm}><Eye size={11} /> Ver datos</button>
        {!dentroDePropiedad && (
          <button
            onClick={() => restaurar(`s${s.id}`, () => restaurarSolicitud(s.id, adminEmail), "Solicitud restaurada", s.inmueble_id)}
            disabled={trabajando !== null}
            className={btnSm}
          >
            <RotateCcw size={11} /> Restaurar
          </button>
        )}
      </div>
    </div>
  );

  const vacia = papelera.inmuebles.length === 0 && sueltas.length === 0;

  return (
    <div>
      <button onClick={onVolver} className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:text-[#0a0a0a] mb-4">
        <ArrowLeft size={13} /> Propiedades
      </button>
      <div className="bg-white border border-[#e5e5e5] p-5 mb-6">
        <h2 className="text-[22px] font-bold text-[#0a0a0a] flex items-center gap-2" style={{ letterSpacing: "-0.03em" }}>
          <Trash2 size={20} /> Papelera
        </h2>
        <p className="text-[12px] text-[#6b6b6b] mt-1">
          Lo que se elimina desde el panel no se borra: queda acá con todos sus datos, fotos y PDF, y se puede restaurar. Mientras está en la papelera, su enlace no funciona.
        </p>
      </div>

      {vacia ? (
        <EmptyState icon={<Trash2 size={22} />} title="La papelera está vacía" text="No hay solicitudes ni propiedades eliminadas." />
      ) : (
        <div className="grid gap-6">
          {papelera.inmuebles.map((i) => {
            const sols = papelera.solicitudes.filter((s) => s.inmueble_id === i.id);
            return (
              <section key={`i${i.id}`} className="bg-white border border-[#e5e5e5]">
                <header className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-bold text-[#0a0a0a] flex items-center gap-2"><Building2 size={14} /> {inmuebleEtiqueta(i)}</h3>
                    <p className="text-[11px] text-[#a3a3a3]">
                      Propiedad eliminada {formatFecha(i.eliminado_at || "")} · {sols.length} solicitud{sols.length !== 1 ? "es" : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => restaurar(`i${i.id}`, () => restaurarInmueble(i.id, adminEmail), "Propiedad restaurada", i.id)}
                    disabled={trabajando !== null}
                    className={btnSm}
                  >
                    <RotateCcw size={11} /> Restaurar propiedad
                  </button>
                </header>
                <div className="divide-y divide-[#f0f0ec]">
                  {sols.length === 0
                    ? <p className="px-5 py-4 text-[12px] text-[#a3a3a3]">Sin solicitudes.</p>
                    : sols.map((s) => filaSolicitud(s, true))}
                </div>
              </section>
            );
          })}
          {sueltas.length > 0 && (
            <section className="bg-white border border-[#e5e5e5]">
              <h3 className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">
                Solicitudes eliminadas ({sueltas.length})
              </h3>
              <div className="divide-y divide-[#f0f0ec]">{sueltas.map((s) => filaSolicitud(s))}</div>
            </section>
          )}
        </div>
      )}

      {verDatos && <SolicitudDatosModal sol={verDatos} onClose={() => setVerDatos(null)} />}
    </div>
  );
}
