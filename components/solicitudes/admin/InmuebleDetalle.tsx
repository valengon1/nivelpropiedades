"use client";

import { useState } from "react";
import {
  ArrowLeft, Archive, ChevronDown, ChevronUp, Eye, GitMerge, Home, Pencil, Plus, Trash2, Undo2,
  Unlink, User, UserPlus, Users, Loader2, FileText,
} from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import { type Inmueble, inmuebleEtiqueta, inmuebleUnidad, propietarioNombre } from "@/types/propietario";
import {
  cancelarSolicitud, deleteSolicitud, eliminarInmuebleCompleto, regenerarTokenSolicitud, setSolicitudDesvinculada,
  errorMessage, formatFecha, logAudit,
} from "@/lib/solicitudes";
import { desvincularPropietario, fusionarInmuebles, updateInmueble } from "@/lib/propietarios";
import { useGestion, type FilaPropietario, type GrupoInquilinos } from "./GestionContext";
import { DireccionForm, InmueblePicker, validarDireccion, type DireccionNueva } from "./Pickers";
import { NuevaSolicitudWizard } from "./NuevaSolicitudWizard";
import { SolicitudDatosModal } from "./SolicitudDatosModal";
import {
  ConfirmModal, EstadoBadge, LinkActions, Modal, btnPrimary, btnSecondary, btnSm, btnSmDanger, btnDanger,
  diasRestantes, labelAdmin, EmptyState,
} from "./ui";
import { PropietarioForm } from "@/components/propietarios/PropietarioForm";

type Confirmacion = { title: string; message: React.ReactNode; confirmLabel: string; danger?: boolean; run: () => Promise<void> };

export function InmuebleDetalle({ inmuebleId }: { inmuebleId: number }) {
  const g = useGestion();
  const { resumenes, notify, reload, adminEmail, abrirInmueble, abrirPropietario } = g;
  const r = resumenes.get(inmuebleId);

  const [wizard, setWizard] = useState<null | "todo" | "inquilino" | "propietario">(null);
  const [verDatos, setVerDatos] = useState<Solicitud | null>(null);
  const [editarProp, setEditarProp] = useState<number | null>(null);
  const [editarDir, setEditarDir] = useState(false);
  const [fusionar, setFusionar] = useState(false);
  const [confirm, setConfirm] = useState<Confirmacion | null>(null);
  const [verHistInq, setVerHistInq] = useState(false);
  const [verHistProp, setVerHistProp] = useState(false);

  if (!r) {
    return (
      <EmptyState
        icon={<Home size={22} />}
        title="Propiedad no encontrada"
        text="Puede haberse fusionado con otra propiedad."
        action={<button onClick={() => abrirInmueble(null)} className={btnPrimary}><ArrowLeft size={14} /> Volver a propiedades</button>}
      />
    );
  }
  const inm = r.inmueble;

  const run = async (fn: () => Promise<void>, ok: string, fail: string) => {
    try {
      await fn();
      notify(ok);
      await reload();
    } catch (e) {
      notify(errorMessage(e, fail));
    }
  };

  const regenerar = (s: Solicitud) =>
    run(async () => {
      await regenerarTokenSolicitud(s.id);
      await logAudit(s.id, "link_regenerado", adminEmail);
    }, "Link regenerado: vence en 7 días", "Error al regenerar el link");

  const pedirCancelar = (s: Solicitud) =>
    setConfirm({
      title: "¿Cancelar esta solicitud?",
      message: "El enlace dejará de funcionar. Los datos que ya se hayan cargado se conservan en el historial.",
      confirmLabel: "Cancelar solicitud",
      run: () => run(async () => {
        await cancelarSolicitud(s.id);
        await logAudit(s.id, "cancelada", adminEmail);
      }, "Solicitud cancelada", "No se pudo cancelar"),
    });

  const pedirEliminar = (s: Solicitud) => {
    const completada = s.estado === "completada";
    const esProp = s.tipo === "propietario";
    setConfirm({
      title: `¿Eliminar esta solicitud de ${esProp ? "propietario" : "inquilinos"}?`,
      message: (
        <>
          <span className="block mb-2">Esta acción no puede deshacerse. El enlace dejará de funcionar de inmediato.</span>
          {esProp ? (
            completada
              ? <span className="block">Se eliminan el formulario enviado y su PDF. <strong>El propietario sigue en el registro general</strong>, con sus datos y fotos del DNI, y vinculado a sus propiedades. Para quitarlo de esta propiedad usá «Desvincular».</span>
              : <span className="block">Se eliminan los datos que haya cargado hasta ahora. Ningún propietario del registro se ve afectado.</span>
          ) : (
            <span className="block">Se eliminan {completada ? "las fichas, fotos del DNI y PDF" : "los datos cargados hasta ahora"} de esta solicitud. Si sólo querés que el enlace deje de funcionar conservando los datos, usá «Cancelar».</span>
          )}
        </>
      ),
      confirmLabel: "Eliminar solicitud",
      run: () => run(() => deleteSolicitud(s.id, adminEmail), "Solicitud eliminada", "Error al eliminar"),
    });
  };

  const solicitudesDeLaPropiedad = g.solicitudes.filter((s) => s.inmueble_id === inm.id);
  const pedirEliminarPropiedad = () =>
    setConfirm({
      title: "¿Eliminar la propiedad y todas sus solicitudes?",
      message: (
        <>
          <span className="block mb-2">
            Se eliminan <strong>{inmuebleEtiqueta(inm)}</strong> y sus {solicitudesDeLaPropiedad.length} solicitud{solicitudesDeLaPropiedad.length !== 1 ? "es" : ""} (inquilinos y propietarios, pendientes y completadas), con sus fichas, fotos y PDF. Los enlaces dejan de funcionar.
          </span>
          <span className="block">Los propietarios vinculados <strong>no se eliminan</strong>: siguen en el registro general y en sus otras propiedades. Esta acción no puede deshacerse.</span>
        </>
      ),
      confirmLabel: "Eliminar propiedad",
      run: async () => {
        try {
          await eliminarInmuebleCompleto(inm.id, solicitudesDeLaPropiedad.map((s) => s.id), adminEmail);
          notify("Propiedad eliminada");
          abrirInmueble(null);
          await reload();
        } catch (e) {
          notify(errorMessage(e, "No se pudo eliminar la propiedad"));
        }
      },
    });

  const pedirDesvincularProp = (f: FilaPropietario) =>
    f.vinculo && f.propietario && setConfirm({
      title: "¿Desvincular propietario?",
      message: <>Se quitará a <strong>{propietarioNombre(f.propietario)}</strong> de esta propiedad. Su ficha y sus otras propiedades no se modifican.</>,
      confirmLabel: "Desvincular",
      run: () => run(async () => {
        await desvincularPropietario(f.vinculo!.id);
        if (f.solicitudPendiente) await cancelarSolicitud(f.solicitudPendiente.id);
        await logAudit(null, "propietario_desvinculado", adminEmail, { inmueble_id: inm.id, propietario_id: f.propietario!.id });
      }, "Propietario desvinculado", "No se pudo desvincular"),
    });

  const pedirHistorial = (gr: GrupoInquilinos, pasar: boolean) =>
    setConfirm({
      title: pasar ? "¿Pasar al historial?" : "¿Volver a inquilinos actuales?",
      message: pasar
        ? "Los inquilinos de esta solicitud pasan al historial de la propiedad (por ejemplo, al terminar el contrato). No se borra ningún dato."
        : "La solicitud vuelve a la lista de inquilinos actuales.",
      confirmLabel: pasar ? "Pasar al historial" : "Reactivar",
      danger: false,
      run: () => run(async () => {
        await setSolicitudDesvinculada(gr.solicitud.id, pasar);
        await logAudit(gr.solicitud.id, pasar ? "inquilinos_historial" : "inquilinos_reactivados", adminEmail);
      }, pasar ? "Movido al historial" : "Reactivado", "No se pudo actualizar"),
    });

  const propEditando = editarProp ? g.propietarios.find((p) => p.id === editarProp) : undefined;

  return (
    <div>
      {/* Encabezado */}
      <button onClick={() => abrirInmueble(null)} className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:text-[#0a0a0a] mb-4">
        <ArrowLeft size={13} /> Propiedades
      </button>

      <div className="bg-white border border-[#e5e5e5] p-5 mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[22px] sm:text-[26px] font-bold text-[#0a0a0a] leading-tight break-words" style={{ letterSpacing: "-0.03em" }}>
            {inm.direccion}
          </h2>
          {inmuebleUnidad(inm) && <p className="text-[14px] font-semibold text-[#6b6b6b] mt-1">{inmuebleUnidad(inm)}</p>}
          <div className="flex flex-wrap gap-3 mt-3 text-[11px] text-[#6b6b6b]">
            <span className="inline-flex items-center gap-1"><User size={12} /> {r.cantPropietarios} propietario{r.cantPropietarios !== 1 ? "s" : ""}</span>
            <span className="inline-flex items-center gap-1"><Users size={12} /> {r.cantInquilinos} inquilino{r.cantInquilinos !== 1 ? "s" : ""}</span>
            {r.cantPendientes > 0 && <span className="text-amber-700 font-semibold">{r.cantPendientes} pendiente{r.cantPendientes !== 1 ? "s" : ""}</span>}
          </div>
          {inm.notas && <p className="text-[12px] text-[#6b6b6b] mt-3 whitespace-pre-line">{inm.notas}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setWizard("todo")} className={btnPrimary}><Plus size={14} /> Solicitar datos</button>
          <button onClick={() => setEditarDir(true)} className={btnSecondary}><Pencil size={13} /> Editar</button>
          <button onClick={() => setFusionar(true)} className={btnSecondary} title="Unificar con otra propiedad duplicada"><GitMerge size={13} /> Fusionar</button>
          <button onClick={pedirEliminarPropiedad} className={btnDanger} title="Eliminar la propiedad con todas sus solicitudes"><Trash2 size={13} /> Eliminar</button>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        {/* ── PROPIETARIOS ───────────────────────────────────── */}
        <section aria-labelledby="sec-propietarios" className="bg-white border border-[#e5e5e5]">
          <header className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] flex items-center justify-between gap-3">
            <h3 id="sec-propietarios" className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a] flex items-center gap-2">
              <User size={13} /> Propietarios <span className="text-[#a3a3a3]">({r.cantPropietarios})</span>
            </h3>
            <button onClick={() => setWizard("propietario")} className={btnSm}><UserPlus size={11} /> Agregar propietario</button>
          </header>
          <div className="divide-y divide-[#f0f0ec]">
            {r.propietarios.length === 0 && (
              <div className="px-5 py-8 text-center">
                <p className="text-[12px] text-[#a3a3a3] mb-3">Sin propietarios vinculados.</p>
                <button onClick={() => setWizard("propietario")} className={btnSecondary}><UserPlus size={13} /> Agregar propietario</button>
              </div>
            )}
            {r.propietarios.map((f) => (
              <FilaPropietarioView
                key={f.key}
                f={f}
                onVerFicha={() => f.propietario && abrirPropietario(f.propietario.id)}
                onEditar={() => f.propietario && setEditarProp(f.propietario.id)}
                onVerDatos={(s) => setVerDatos(s)}
                onDesvincular={() => pedirDesvincularProp(f)}
                onRegenerar={regenerar}
                onCancelar={pedirCancelar}
                onEliminar={pedirEliminar}
              />
            ))}
          </div>
          {(r.propietariosHistorial.length > 0 || r.solicitudesPropietarioCanceladas.length > 0) && (
            <div className="border-t border-[#e5e5e5]">
              <button onClick={() => setVerHistProp((v) => !v)} className="w-full px-5 py-3 flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-[#a3a3a3] hover:text-[#0a0a0a]">
                Historial ({r.propietariosHistorial.length + r.solicitudesPropietarioCanceladas.length})
                {verHistProp ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              {verHistProp && (
                <div className="divide-y divide-[#f0f0ec] bg-[#fafaf8]">
                  {r.propietariosHistorial.map(({ propietario: p, vinculo: v }) => (
                    <div key={`h${v.id}`} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <button onClick={() => abrirPropietario(p.id)} className="text-[13px] font-semibold text-[#0a0a0a] hover:underline">{propietarioNombre(p)}</button>
                        <p className="text-[11px] text-[#a3a3a3]">Vinculado {formatFecha(v.created_at)} · desvinculado {formatFecha(v.desvinculado_at || "")}</p>
                      </div>
                    </div>
                  ))}
                  {r.solicitudesPropietarioCanceladas.map((s) => (
                    <div key={`c${s.id}`} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-[#6b6b6b]">{s.nombre_ref || `Solicitud #${s.id}`}</p>
                        <p className="text-[11px] text-[#a3a3a3]">
                          {s.estado === "completada"
                            ? `Completada ${formatFecha(s.fecha_completada || s.updated_at)}`
                            : `Cancelada ${formatFecha(s.cancelada_at || s.updated_at)}`}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        {s.estado === "completada"
                          ? <button onClick={() => setVerDatos(s)} className={btnSm}><Eye size={11} /> Datos</button>
                          : <LinkActions sol={s} notify={notify} onRegenerar={() => regenerar(s)} compact />}
                        <button onClick={() => pedirEliminar(s)} className={btnSmDanger}><Trash2 size={11} /> Eliminar</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── INQUILINOS ─────────────────────────────────────── */}
        <section aria-labelledby="sec-inquilinos" className="bg-white border border-[#e5e5e5]">
          <header className="px-5 py-3.5 border-b border-[#e5e5e5] bg-[#fafaf8] flex items-center justify-between gap-3">
            <h3 id="sec-inquilinos" className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a] flex items-center gap-2">
              <Users size={13} /> Inquilinos <span className="text-[#a3a3a3]">({r.cantInquilinos})</span>
            </h3>
            <button onClick={() => setWizard("inquilino")} className={btnSm}><Plus size={11} /> Solicitar datos</button>
          </header>
          <div className="divide-y divide-[#f0f0ec]">
            {r.inquilinos.length === 0 && (
              <p className="px-5 py-8 text-center text-[12px] text-[#a3a3a3]">Sin inquilinos actuales.</p>
            )}
            {r.inquilinos.map((gr) => (
              <GrupoInquilinosView
                key={gr.solicitud.id}
                gr={gr}
                onVerDatos={() => setVerDatos(gr.solicitud)}
                onRegenerar={() => regenerar(gr.solicitud)}
                onCancelar={() => pedirCancelar(gr.solicitud)}
                onEliminar={() => pedirEliminar(gr.solicitud)}
                onHistorial={() => pedirHistorial(gr, true)}
              />
            ))}
          </div>
          {r.inquilinosHistorial.length > 0 && (
            <div className="border-t border-[#e5e5e5]">
              <button onClick={() => setVerHistInq((v) => !v)} className="w-full px-5 py-3 flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-[#a3a3a3] hover:text-[#0a0a0a]">
                Historial de inquilinos ({r.inquilinosHistorial.length})
                {verHistInq ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              {verHistInq && (
                <div className="divide-y divide-[#f0f0ec] bg-[#fafaf8]">
                  {r.inquilinosHistorial.map((gr) => (
                    <GrupoInquilinosView
                      key={gr.solicitud.id}
                      gr={gr}
                      historial
                      onVerDatos={() => setVerDatos(gr.solicitud)}
                      onRegenerar={() => regenerar(gr.solicitud)}
                      onEliminar={() => pedirEliminar(gr.solicitud)}
                      onHistorial={gr.solicitud.desvinculada_at ? () => pedirHistorial(gr, false) : undefined}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Modales */}
      {wizard && (
        <NuevaSolicitudWizard
          inmueble={inm}
          solo={wizard === "todo" ? undefined : wizard}
          onClose={() => setWizard(null)}
          onDone={() => setWizard(null)}
        />
      )}
      {verDatos && <SolicitudDatosModal sol={verDatos} onClose={() => setVerDatos(null)} />}
      {propEditando && (
        <PropietarioForm
          propietario={propEditando}
          onClose={() => setEditarProp(null)}
          onSaved={async () => { setEditarProp(null); notify("Propietario actualizado"); await reload(); }}
        />
      )}
      {editarDir && <EditarInmuebleModal inm={inm} onClose={() => setEditarDir(false)} />}
      {fusionar && <FusionarModal inm={inm} onClose={() => setFusionar(false)} onConfirm={setConfirm} />}
      {confirm && (
        <ConfirmModal
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          danger={confirm.danger !== false}
          onClose={() => setConfirm(null)}
          onConfirm={async () => { await confirm.run(); setConfirm(null); }}
        />
      )}
    </div>
  );
}

// ── Fila de propietario ───────────────────────────────────────

function FilaPropietarioView({
  f, onVerFicha, onEditar, onVerDatos, onDesvincular, onRegenerar, onCancelar, onEliminar,
}: {
  f: FilaPropietario;
  onVerFicha: () => void;
  onEditar: () => void;
  onVerDatos: (s: Solicitud) => void;
  onDesvincular: () => void;
  onRegenerar: (s: Solicitud) => void;
  onCancelar: (s: Solicitud) => void;
  onEliminar: (s: Solicitud) => void;
}) {
  const { notify } = useGestion();
  const p = f.propietario;
  const pend = f.solicitudPendiente;
  const nombre = p ? propietarioNombre(p) : pend?.nombre_ref || "Propietario nuevo";

  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          {p ? (
            <button onClick={onVerFicha} className="text-[14px] font-semibold text-[#0a0a0a] hover:underline text-left">{nombre}</button>
          ) : (
            <p className="text-[14px] font-semibold text-[#0a0a0a]">{nombre}</p>
          )}
          <p className="text-[11px] text-[#a3a3a3]">
            {p ? [`DNI ${p.dni}`, p.celular, p.email].filter(Boolean).join(" · ") : `Solicitud #${pend?.id} · creada ${formatFecha(pend?.created_at || "")}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 justify-end">
          <EstadoBadge estado={f.estado} label={f.estado === "pendiente" && p ? "Pendiente de completar datos" : undefined} />
          {f.estado === "existente" && p && !p.datos_completos && <EstadoBadge estado="incompleto" />}
        </div>
      </div>

      {pend && pend.estado === "pendiente" && f.estado === "pendiente" && (
        <p className="text-[11px] text-amber-600 font-medium mb-2">{diasRestantes(pend.fecha_vencimiento)}</p>
      )}
      {f.solicitudOrigen?.nota_sistema && (
        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 px-2.5 py-1.5 mb-2">{f.solicitudOrigen.nota_sistema}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {pend && <LinkActions sol={pend} notify={notify} onRegenerar={() => onRegenerar(pend)} onCancelar={() => onCancelar(pend)} />}
        {p && <button onClick={onVerFicha} className={btnSm}><Eye size={11} /> Ver ficha</button>}
        {p && <button onClick={onEditar} className={btnSm}><Pencil size={11} /> Editar</button>}
        {f.solicitudOrigen && <button onClick={() => onVerDatos(f.solicitudOrigen!)} className={btnSm}><FileText size={11} /> Datos enviados</button>}
        {pend && !p && <button onClick={() => onVerDatos(pend)} className={btnSm}><Eye size={11} /> Ver avance</button>}
        {f.vinculo && <button onClick={onDesvincular} className={btnSmDanger}><Unlink size={11} /> Desvincular</button>}
        {(pend || f.solicitudOrigen) && (
          <button onClick={() => onEliminar((pend || f.solicitudOrigen)!)} className={btnSmDanger}><Trash2 size={11} /> Eliminar solicitud</button>
        )}
      </div>
    </div>
  );
}

// ── Grupo de inquilinos (una solicitud) ───────────────────────

function GrupoInquilinosView({
  gr, historial = false, onVerDatos, onRegenerar, onCancelar, onEliminar, onHistorial,
}: {
  gr: GrupoInquilinos;
  historial?: boolean;
  onVerDatos: () => void;
  onRegenerar: () => void;
  onCancelar?: () => void;
  onEliminar: () => void;
  onHistorial?: () => void;
}) {
  const { notify } = useGestion();
  const s = gr.solicitud;
  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-[#0a0a0a]">{s.nombre_ref || `Solicitud #${s.id}`}</p>
          <p className="text-[11px] text-[#a3a3a3]">
            #{s.id} · creada {formatFecha(s.created_at)}
            {s.fecha_completada && ` · completada ${formatFecha(s.fecha_completada)}`}
            {historial && s.desvinculada_at && ` · historial desde ${formatFecha(s.desvinculada_at)}`}
          </p>
        </div>
        <EstadoBadge estado={gr.estado} />
      </div>

      <ul className="grid gap-1 mb-3">
        {gr.personas.map(({ numero, ficha }) => (
          <li key={numero} className="flex items-center gap-2 text-[12px]">
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${ficha?.completada ? "bg-green-600" : "bg-amber-400"}`} />
            <span className="text-[#0a0a0a] font-medium">
              {ficha && `${ficha.nombre} ${ficha.apellido}`.trim() ? `${ficha.nombre} ${ficha.apellido}`.trim() : `Persona ${numero}`}
            </span>
            {ficha?.dni && <span className="text-[#a3a3a3]">DNI {ficha.dni}</span>}
            {!ficha?.completada && <span className="text-[#a3a3a3]">· sin completar</span>}
          </li>
        ))}
      </ul>

      {gr.estado === "pendiente" && <p className="text-[11px] text-amber-600 font-medium mb-2">{diasRestantes(s.fecha_vencimiento)}</p>}

      <div className="flex flex-wrap gap-2">
        {!historial && <LinkActions sol={s} notify={notify} onRegenerar={onRegenerar} onCancelar={onCancelar} />}
        {historial && s.estado === "cancelada" && <LinkActions sol={s} notify={notify} onRegenerar={onRegenerar} compact />}
        <button onClick={onVerDatos} className={btnSm}><Eye size={11} /> Ver / editar datos</button>
        {onHistorial && (
          <button onClick={onHistorial} className={btnSm}>
            {historial ? <><Undo2 size={11} /> Reactivar</> : <><Archive size={11} /> Pasar a historial</>}
          </button>
        )}
        <button onClick={onEliminar} className={btnSmDanger}><Trash2 size={11} /> Eliminar</button>
      </div>
    </div>
  );
}

// ── Editar dirección ──────────────────────────────────────────

function EditarInmuebleModal({ inm, onClose }: { inm: Inmueble; onClose: () => void }) {
  const { notify, reload } = useGestion();
  const [d, setD] = useState<DireccionNueva>({ direccion: inm.direccion, piso: inm.piso || "", depto: inm.depto || "" });
  const [notas, setNotas] = useState(inm.notas || "");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  const guardar = async () => {
    const e = validarDireccion(d);
    if (e) { setErr(e); return; }
    setSaving(true);
    try {
      await updateInmueble(inm.id, { ...d, notas });
      notify("Propiedad actualizada");
      await reload();
      onClose();
    } catch (ex) {
      setErr(errorMessage(ex, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Editar propiedad"
      subtitle={inmuebleEtiqueta(inm)}
      onClose={onClose}
      footer={
        <div className="grid gap-2">
          {err && <p role="alert" className="text-[12px] text-red-600 font-medium">{err}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} className={`${btnSecondary} flex-1`}>Cancelar</button>
            <button onClick={guardar} disabled={saving} className={`${btnPrimary} flex-1`}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : "Guardar"}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-4">
        <DireccionForm value={d} onChange={(v) => { setD(v); setErr(""); }} />
        <div>
          <label className={labelAdmin} htmlFor="inm-notas">Notas internas</label>
          <textarea id="inm-notas" rows={3} maxLength={2000} value={notas} onChange={(e) => setNotas(e.target.value)}
            className="w-full border border-[#e5e5e5] bg-white px-3 py-2 text-[14px] focus:border-[#0a0a0a] focus:outline-none" />
        </div>
      </div>
    </Modal>
  );
}

// ── Fusionar con otra propiedad ───────────────────────────────

function FusionarModal({ inm, onClose, onConfirm }: { inm: Inmueble; onClose: () => void; onConfirm: (c: Confirmacion) => void }) {
  const { notify, reload, abrirInmueble, adminEmail } = useGestion();
  const [destino, setDestino] = useState<Inmueble | null>(null);
  return (
    <Modal
      title="Fusionar propiedades duplicadas"
      subtitle={`Mover todo lo de «${inmuebleEtiqueta(inm)}» a otra propiedad`}
      onClose={onClose}
      footer={
        <div className="flex gap-3">
          <button onClick={onClose} className={`${btnSecondary} flex-1`}>Cancelar</button>
          <button
            disabled={!destino}
            onClick={() => destino && onConfirm({
              title: "¿Fusionar propiedades?",
              message: <>Las solicitudes, inquilinos y propietarios de <strong>{inmuebleEtiqueta(inm)}</strong> pasan a <strong>{inmuebleEtiqueta(destino)}</strong> y la primera se elimina. No se borran datos personales.</>,
              confirmLabel: "Fusionar",
              run: async () => {
                try {
                  await fusionarInmuebles(inm.id, destino.id);
                  await logAudit(null, "inmuebles_fusionados", adminEmail, { origen: inm.id, destino: destino.id });
                  notify("Propiedades fusionadas");
                  await reload();
                  onClose();
                  abrirInmueble(destino.id);
                } catch (e) {
                  notify(errorMessage(e, "No se pudo fusionar"));
                }
              },
            })}
            className={`${btnPrimary} flex-1`}
          >
            <GitMerge size={14} /> Fusionar
          </button>
        </div>
      }
    >
      <p className="text-[12px] text-[#6b6b6b] mb-3">Elegí la propiedad que se conserva:</p>
      <InmueblePicker selectedId={destino?.id ?? null} onSelect={setDestino} excludeIds={[inm.id]} />
    </Modal>
  );
}
