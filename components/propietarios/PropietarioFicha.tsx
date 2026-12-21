"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Building2, ChevronRight, Eye, Link2, Loader2, Pencil, Plus, Printer, Unlink, User } from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import { ESTADO_CIVIL_LABELS } from "@/types/solicitud";
import { type Inmueble, inmuebleEtiqueta, inmuebleUnidad, propietarioNombre } from "@/types/propietario";
import { desvincularPropietario, obtenerOCrearInmueble, vincularPropietario } from "@/lib/propietarios";
import { errorMessage, formatFecha, logAudit, estadoEfectivo } from "@/lib/solicitudes";
import { useGestion } from "@/components/solicitudes/admin/GestionContext";
import {
  DireccionForm, EMPTY_DIRECCION, InmueblePicker, ToggleOpciones, validarDireccion, type DireccionNueva,
} from "@/components/solicitudes/admin/Pickers";
import { SolicitudDatosModal } from "@/components/solicitudes/admin/SolicitudDatosModal";
import {
  ConfirmModal, EmptyState, EstadoBadge, FotosDni, Modal, btnPrimary, btnSecondary, btnSm, btnSmDanger,
} from "@/components/solicitudes/admin/ui";
import { PropietarioForm } from "./PropietarioForm";
import { ImprimirPropietario } from "./ImprimirPropietario";

/** Ficha individual de un propietario: datos personales y propiedades vinculadas. */
export function PropietarioFicha({ propietarioId }: { propietarioId: number }) {
  const { propietarios, vinculos, inmuebles, solicitudes, abrirPropietario, abrirInmueble, notify, reload, adminEmail } = useGestion();
  const p = propietarios.find((x) => x.id === propietarioId);
  const [editar, setEditar] = useState(false);
  const [vincular, setVincular] = useState(false);
  const [verSol, setVerSol] = useState<Solicitud | null>(null);
  const [aDesvincular, setADesvincular] = useState<{ vinculoId: number; inm: Inmueble } | null>(null);
  // Cada clic en "Imprimir ficha" vuelve a montar la hoja imprimible (key) y abre el diálogo.
  const [impresion, setImpresion] = useState(0);
  const [preparando, setPreparando] = useState(false);

  const inmById = useMemo(() => new Map(inmuebles.map((i) => [i.id, i])), [inmuebles]);
  const activos = vinculos.filter((v) => v.propietario_id === propietarioId && !v.desvinculado_at);
  const historial = vinculos.filter((v) => v.propietario_id === propietarioId && v.desvinculado_at);
  const susSolicitudes = solicitudes.filter((s) => s.tipo === "propietario" && s.propietario_id === propietarioId);

  if (!p) {
    return (
      <EmptyState
        icon={<User size={22} />}
        title="Propietario no encontrado"
        text="Puede que se haya cargado de nuevo la lista."
        action={<button onClick={() => abrirPropietario(null)} className={btnPrimary}><ArrowLeft size={14} /> Volver a propietarios</button>}
      />
    );
  }

  const row = (label: string, value: string) => (
    <div className="flex gap-3 py-2 border-b border-[#f0f0ec] last:border-0">
      <span className="text-[11px] font-bold text-[#a3a3a3] w-32 sm:w-36 flex-shrink-0">{label}</span>
      <span className="text-[13px] text-[#0a0a0a] break-words min-w-0">{value || "—"}</span>
    </div>
  );
  const ec = ESTADO_CIVIL_LABELS[p.estado_civil as keyof typeof ESTADO_CIVIL_LABELS] || "";
  const domicilio = [p.dom_calle, p.dom_numero, p.dom_piso && `Piso ${p.dom_piso}`, p.dom_depto && `Dto. ${p.dom_depto}`].filter(Boolean).join(" ");

  return (
    <div>
      <button onClick={() => abrirPropietario(null)} className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:text-[#0a0a0a] mb-4">
        <ArrowLeft size={13} /> Propietarios
      </button>

      <div className="bg-white border border-[#e5e5e5] p-5 mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-12 h-12 rounded-full bg-[#f7f7f6] flex items-center justify-center text-[14px] font-bold text-[#6b6b6b] uppercase flex-shrink-0">
            {(p.nombre[0] || "") + (p.apellido[0] || "")}
          </div>
          <div className="min-w-0">
            <h2 className="text-[22px] sm:text-[26px] font-bold text-[#0a0a0a] leading-tight break-words" style={{ letterSpacing: "-0.03em" }}>
              {propietarioNombre(p)}
            </h2>
            <p className="text-[12px] text-[#6b6b6b] mt-0.5">DNI {p.dni} · {activos.length} propiedad{activos.length !== 1 ? "es" : ""}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <EstadoBadge estado={p.datos_completos ? "completado" : "incompleto"} label={p.datos_completos ? "Datos completos" : "Datos pendientes"} />
          <button
            onClick={() => { setPreparando(true); setImpresion((n) => n + 1); }}
            disabled={preparando}
            className={btnSecondary}
          >
            {preparando ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Imprimir ficha
          </button>
          <button onClick={() => setEditar(true)} className={btnSecondary}><Pencil size={13} /> Editar datos</button>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_1fr] gap-6 items-start">
        {/* Datos personales */}
        <div className="grid gap-6">
          <section className="bg-white border border-[#e5e5e5]">
            <h3 className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">Datos personales</h3>
            <div className="px-5 py-2">
              {row("Nombre", p.nombre)}
              {row("Apellido", p.apellido)}
              {row("DNI", p.dni)}
              {row("CUIT / CUIL", p.cuit_cuil)}
              {row("F. Nacimiento", p.fecha_nacimiento ? new Date(p.fecha_nacimiento + "T00:00:00").toLocaleDateString("es-AR") : "")}
              {row("Lugar Nac.", p.lugar_nacimiento)}
              {row("Nacionalidad", p.nacionalidad)}
              {row("Profesión", p.profesion)}
              {row("Estado civil", ec)}
              {(p.estado_civil === "casado" || p.estado_civil === "union_convivencial") && row("Cónyuge", `${p.nombre_conyuge} ${p.apellido_conyuge}`.trim())}
            </div>
          </section>
          <section className="bg-white border border-[#e5e5e5]">
            <h3 className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">Domicilio y contacto</h3>
            <div className="px-5 py-2">
              {row("Domicilio", domicilio)}
              {row("Localidad", [p.dom_localidad, p.dom_provincia].filter(Boolean).join(", "))}
              {row("Código postal", p.dom_cp)}
              {row("Teléfono", p.telefono_particular)}
              {row("Celular", p.celular)}
              {row("Email", p.email)}
              {p.notas && row("Notas", p.notas)}
            </div>
          </section>
          <section className="bg-white border border-[#e5e5e5]">
            <h3 className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">Documentación</h3>
            <div className="px-5 py-4">
              <FotosDni frente={p.dni_frente_url} dorso={p.dni_dorso_url} size="lg" />
              {(!p.dni_frente_url || !p.dni_dorso_url) && (
                <p className="text-[11px] text-[#a3a3a3] mt-3">Las fotos del DNI las carga el propietario desde su enlace de solicitud.</p>
              )}
            </div>
          </section>
        </div>

        {/* Propiedades */}
        <div className="grid gap-6">
          <section className="bg-white border border-[#e5e5e5]">
            <header className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] flex items-center justify-between gap-3">
              <h3 className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a] flex items-center gap-2">
                <Building2 size={13} /> Propiedades <span className="text-[#a3a3a3]">({activos.length})</span>
              </h3>
              <button onClick={() => setVincular(true)} className={btnSm}><Link2 size={11} /> Vincular propiedad</button>
            </header>
            {activos.length === 0 ? (
              <p className="px-5 py-8 text-center text-[12px] text-[#a3a3a3]">No tiene propiedades vinculadas.</p>
            ) : (
              <div className="divide-y divide-[#f0f0ec]">
                {activos.map((v) => {
                  const inm = inmById.get(v.inmueble_id);
                  if (!inm) return null;
                  return (
                    <div key={v.id} className="px-5 py-3.5 flex flex-wrap items-center gap-3">
                      <button onClick={() => abrirInmueble(inm.id)} className="flex-1 min-w-[180px] text-left group">
                        <span className="block text-[14px] font-semibold text-[#0a0a0a] group-hover:underline">{inm.direccion}</span>
                        <span className="block text-[11px] text-[#a3a3a3]">
                          {[inmuebleUnidad(inm), `desde ${formatFecha(v.created_at)}`].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                      <div className="flex gap-2">
                        <button onClick={() => abrirInmueble(inm.id)} className={btnSm}>Ver <ChevronRight size={11} /></button>
                        <button onClick={() => setADesvincular({ vinculoId: v.id, inm })} className={btnSmDanger}><Unlink size={11} /> Desvincular</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {historial.length > 0 && (
              <div className="border-t border-[#e5e5e5] bg-[#fafaf8] px-5 py-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#a3a3a3] mb-2">Propiedades anteriores</p>
                <ul className="grid gap-1.5">
                  {historial.map((v) => {
                    const inm = inmById.get(v.inmueble_id);
                    return inm ? (
                      <li key={v.id} className="text-[12px] text-[#6b6b6b]">
                        <button onClick={() => abrirInmueble(inm.id)} className="hover:underline">{inmuebleEtiqueta(inm)}</button>
                        <span className="text-[#a3a3a3]"> · hasta {formatFecha(v.desvinculado_at || "")}</span>
                      </li>
                    ) : null;
                  })}
                </ul>
              </div>
            )}
          </section>

          {susSolicitudes.length > 0 && (
            <section className="bg-white border border-[#e5e5e5]">
              <h3 className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a]">Solicitudes de datos</h3>
              <div className="divide-y divide-[#f0f0ec]">
                {susSolicitudes.map((s) => {
                  const e = estadoEfectivo(s);
                  return (
                    <div key={s.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold text-[#0a0a0a] truncate">#{s.id} · {s.direccion}</p>
                        <p className="text-[11px] text-[#a3a3a3]">Creada {formatFecha(s.created_at)}{s.fecha_completada && ` · completada ${formatFecha(s.fecha_completada)}`}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <EstadoBadge estado={e === "completada" ? "completado" : e === "vencida" ? "vencida" : e === "cancelada" ? "cancelada" : "pendiente"} />
                        <button onClick={() => setVerSol(s)} className={btnSm}><Eye size={11} /> Datos</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {editar && (
        <PropietarioForm
          propietario={p}
          onClose={() => setEditar(false)}
          onSaved={async () => {
            setEditar(false);
            notify("Datos actualizados en todas sus propiedades");
            await logAudit(null, "propietario_editado", adminEmail, { propietario_id: p.id });
            await reload();
          }}
        />
      )}
      {vincular && (
        <VincularPropiedadModal
          propietarioId={p.id}
          excluir={activos.map((v) => v.inmueble_id)}
          onClose={() => setVincular(false)}
        />
      )}
      {impresion > 0 && (
        <ImprimirPropietario
          key={impresion}
          p={p}
          propiedades={activos.flatMap((v) => {
            const inm = inmById.get(v.inmueble_id);
            return inm ? [{ etiqueta: inmuebleEtiqueta(inm), desde: formatFecha(v.created_at) }] : [];
          })}
          onListo={() => setPreparando(false)}
        />
      )}
      {verSol && <SolicitudDatosModal sol={verSol} onClose={() => setVerSol(null)} />}
      {aDesvincular && (
        <ConfirmModal
          title="¿Desvincular propiedad?"
          message={<>Se quitará <strong>{inmuebleEtiqueta(aDesvincular.inm)}</strong> de las propiedades de {propietarioNombre(p)}. El propietario y sus datos no se eliminan.</>}
          confirmLabel="Desvincular"
          onClose={() => setADesvincular(null)}
          onConfirm={async () => {
            try {
              await desvincularPropietario(aDesvincular.vinculoId);
              await logAudit(null, "propietario_desvinculado", adminEmail, { inmueble_id: aDesvincular.inm.id, propietario_id: p.id });
              notify("Propiedad desvinculada");
              await reload();
            } catch (e) {
              notify(errorMessage(e, "No se pudo desvincular"));
            }
            setADesvincular(null);
          }}
        />
      )}
    </div>
  );
}

function VincularPropiedadModal({ propietarioId, excluir, onClose }: { propietarioId: number; excluir: number[]; onClose: () => void }) {
  const { notify, reload, adminEmail } = useGestion();
  const [modo, setModo] = useState<"existente" | "nueva">("existente");
  const [sel, setSel] = useState<Inmueble | null>(null);
  const [dir, setDir] = useState<DireccionNueva>(EMPTY_DIRECCION);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  const guardar = async () => {
    if (modo === "existente" && !sel) { setErr("Elegí una propiedad"); return; }
    if (modo === "nueva") { const e = validarDireccion(dir); if (e) { setErr(e); return; } }
    setSaving(true);
    try {
      const inm = modo === "existente" ? sel! : await obtenerOCrearInmueble(dir.direccion, dir.piso, dir.depto);
      const v = await vincularPropietario(inm.id, propietarioId, "manual");
      await logAudit(null, "propietario_vinculado", adminEmail, { inmueble_id: inm.id, propietario_id: propietarioId });
      notify(v ? "Propiedad vinculada" : "Ya estaba vinculado a esa propiedad");
      await reload();
      onClose();
    } catch (e) {
      setErr(errorMessage(e, "No se pudo vincular"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Vincular propiedad"
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          {err && <p role="alert" className="text-[12px] text-red-600 font-medium">{err}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} className={`${btnSecondary} flex-1`}>Cancelar</button>
            <button onClick={guardar} disabled={saving} className={`${btnPrimary} flex-1`}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <><Link2 size={14} /> Vincular</>}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-4">
        <ToggleOpciones
          value={modo}
          onChange={(v) => { setModo(v); setErr(""); }}
          options={[
            { value: "existente", label: "Propiedad existente", icon: <Building2 size={13} /> },
            { value: "nueva", label: "Nueva dirección", icon: <Plus size={13} /> },
          ]}
        />
        {modo === "existente"
          ? <InmueblePicker selectedId={sel?.id ?? null} onSelect={(i) => { setSel(i); setErr(""); }} excludeIds={excluir} />
          : <DireccionForm value={dir} onChange={(d) => { setDir(d); setErr(""); }} autoFocus />}
      </div>
    </Modal>
  );
}
