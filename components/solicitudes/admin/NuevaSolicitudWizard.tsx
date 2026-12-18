"use client";

import { useMemo, useState } from "react";
import { Building2, Check, ChevronLeft, ChevronRight, Link2, Loader2, Plus, Trash2, UserPlus, Users } from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import { type Inmueble, type Propietario, inmuebleEtiqueta, propietarioNombre } from "@/types/propietario";
import { crearSolicitudesLote, errorMessage, formatFecha } from "@/lib/solicitudes";
import { obtenerOCrearInmueble } from "@/lib/propietarios";
import { useGestion } from "./GestionContext";
import {
  DireccionForm, EMPTY_DIRECCION, InmueblePicker, PropietarioPicker, ToggleOpciones,
  validarDireccion, type DireccionNueva,
} from "./Pickers";
import { Modal, LinkActions, TipoBadge, EstadoBadge, btnPrimary, btnSecondary, btnSmDanger, labelAdmin, inputAdmin } from "./ui";

type Paso = "propiedad" | "inquilinos" | "propietarios" | "revision" | "enlaces";

const PASO_LABEL: Record<Paso, string> = {
  propiedad: "Propiedad",
  inquilinos: "Inquilinos",
  propietarios: "Propietarios",
  revision: "Revisión",
  enlaces: "Enlaces",
};

interface PropExistenteSel {
  propietario: Propietario;
  solicitarDatos: boolean;
}

/**
 * Asistente para crear solicitudes de datos.
 * - `inmueble`: propiedad ya elegida (se saltea el primer paso).
 * - `solo`: limita a inquilinos o a propietarios.
 */
export function NuevaSolicitudWizard({
  inmueble: inmuebleInicial, solo, onClose, onDone,
}: {
  inmueble?: Inmueble;
  solo?: "inquilino" | "propietario";
  onClose: () => void;
  onDone: (inmuebleId: number) => void;
}) {
  const { notify, reload, adminEmail, resumenes } = useGestion();

  const pasos = useMemo<Paso[]>(() => {
    const p: Paso[] = [];
    if (!inmuebleInicial) p.push("propiedad");
    if (solo !== "propietario") p.push("inquilinos");
    if (solo !== "inquilino") p.push("propietarios");
    p.push("revision", "enlaces");
    return p;
  }, [inmuebleInicial, solo]);

  const [paso, setPaso] = useState<Paso>(pasos[0]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Paso 1 — propiedad
  const [modoProp, setModoProp] = useState<"existente" | "nueva">("existente");
  const [inmueble, setInmueble] = useState<Inmueble | null>(inmuebleInicial || null);
  const [dirNueva, setDirNueva] = useState<DireccionNueva>(EMPTY_DIRECCION);

  // Paso 2 — inquilinos
  const [cantInquilinos, setCantInquilinos] = useState(solo === "inquilino" ? 1 : 0);
  const [modoEnlace, setModoEnlace] = useState<"individual" | "compartido">("individual");
  const [refsInquilinos, setRefsInquilinos] = useState<string[]>(["", "", "", "", ""]);

  // Paso 3 — propietarios
  const [existentes, setExistentes] = useState<PropExistenteSel[]>([]);
  const [nuevos, setNuevos] = useState<string[]>(solo === "propietario" ? [""] : []);
  const [showPicker, setShowPicker] = useState(false);

  // Resultado
  const [creadas, setCreadas] = useState<Solicitud[]>([]);
  const [inmuebleFinal, setInmuebleFinal] = useState<Inmueble | null>(null);

  const idx = pasos.indexOf(paso);
  const yaVinculados = useMemo(() => {
    if (!inmueble) return [];
    return (resumenes.get(inmueble.id)?.propietarios || []).map((f) => f.propietario?.id).filter((x): x is number => !!x);
  }, [inmueble, resumenes]);

  const etiquetaPropiedad = modoProp === "nueva" && !inmuebleInicial
    ? inmuebleEtiqueta({ direccion: dirNueva.direccion.trim(), piso: dirNueva.piso.trim(), depto: dirNueva.depto.trim() })
    : inmueble ? inmuebleEtiqueta(inmueble) : "";

  const totalSolicitudes =
    (cantInquilinos === 0 ? 0 : modoEnlace === "compartido" ? 1 : cantInquilinos) +
    nuevos.length +
    existentes.filter((e) => e.solicitarDatos && !e.propietario.datos_completos).length;

  const validar = (p: Paso): string => {
    if (p === "propiedad") {
      if (modoProp === "existente" && !inmueble) return "Elegí una propiedad o registrá una dirección nueva";
      if (modoProp === "nueva") return validarDireccion(dirNueva);
    }
    if (p === "propietarios" || (p === "inquilinos" && !pasos.includes("propietarios"))) {
      if (cantInquilinos === 0 && existentes.length === 0 && nuevos.length === 0) {
        return solo === "propietario" ? "Agregá al menos un propietario" : solo === "inquilino" ? "Indicá al menos un inquilino" : "Agregá al menos un inquilino o un propietario";
      }
    }
    return "";
  };

  const siguiente = async () => {
    const err = validar(paso);
    if (err) { setError(err); return; }
    setError("");
    if (paso === "revision") { await generar(); return; }
    setPaso(pasos[idx + 1]);
  };

  const anterior = () => {
    setError("");
    if (idx > 0) setPaso(pasos[idx - 1]);
  };

  const generar = async () => {
    setSaving(true);
    try {
      let inm = inmueble;
      if (!inmuebleInicial && modoProp === "nueva") {
        inm = await obtenerOCrearInmueble(dirNueva.direccion, dirNueva.piso, dirNueva.depto);
      }
      if (!inm) throw new Error("Elegí una propiedad");
      const inquilinos =
        cantInquilinos === 0 ? [] :
        modoEnlace === "compartido"
          ? [{ cantidad_personas: cantInquilinos, nombre_ref: refsInquilinos.slice(0, cantInquilinos).filter((r) => r.trim()).join(", ") }]
          : refsInquilinos.slice(0, cantInquilinos).map((r) => ({ cantidad_personas: 1, nombre_ref: r }));
      const result = await crearSolicitudesLote({
        inmuebleId: inm.id,
        inquilinos,
        propietariosExistentes: existentes.map((e) => ({ propietario_id: e.propietario.id, solicitar_datos: e.solicitarDatos })),
        propietariosNuevos: nuevos.map((n) => ({ nombre_ref: n })),
        adminEmail,
      });
      setCreadas(result);
      setInmuebleFinal(inm);
      setPaso("enlaces");
      await reload();
    } catch (e) {
      setError(errorMessage(e, "No se pudieron generar las solicitudes. Intentá de nuevo."));
    } finally {
      setSaving(false);
    }
  };

  const toggleExistente = (p: Propietario) => {
    setExistentes((prev) =>
      prev.some((e) => e.propietario.id === p.id)
        ? prev.filter((e) => e.propietario.id !== p.id)
        : [...prev, { propietario: p, solicitarDatos: !p.datos_completos }]
    );
  };

  const cerrarFinal = () => {
    if (inmuebleFinal) onDone(inmuebleFinal.id);
    else onClose();
  };

  // ── Render de pasos ─────────────────────────────────────────

  const stepper = (
    <ol className="flex items-center gap-1.5 mb-5 overflow-x-auto" aria-label="Pasos">
      {pasos.map((p, i) => (
        <li key={p} className="flex items-center gap-1.5 flex-shrink-0">
          <span className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center ${
            i < idx ? "bg-green-700 text-white" : i === idx ? "bg-[#0a0a0a] text-white" : "bg-[#f0f0ec] text-[#a3a3a3]"
          }`}>
            {i < idx ? <Check size={11} /> : i + 1}
          </span>
          <span className={`text-[10px] font-bold uppercase tracking-wide ${i === idx ? "text-[#0a0a0a]" : "text-[#a3a3a3]"}`}>{PASO_LABEL[p]}</span>
          {i < pasos.length - 1 && <span className="w-4 h-px bg-[#e5e5e5]" />}
        </li>
      ))}
    </ol>
  );

  let body: React.ReactNode = null;

  if (paso === "propiedad") {
    body = (
      <div className="grid gap-4">
        <ToggleOpciones
          value={modoProp}
          onChange={(v) => { setModoProp(v); setError(""); }}
          options={[
            { value: "existente", label: "Propiedad existente", icon: <Building2 size={13} /> },
            { value: "nueva", label: "Nueva dirección", icon: <Plus size={13} /> },
          ]}
        />
        {modoProp === "existente" ? (
          <InmueblePicker selectedId={inmueble?.id ?? null} onSelect={(i) => { setInmueble(i); setError(""); }} />
        ) : (
          <DireccionForm value={dirNueva} onChange={(d) => { setDirNueva(d); setError(""); }} autoFocus />
        )}
      </div>
    );
  }

  if (paso === "inquilinos") {
    body = (
      <div className="grid gap-5">
        <div>
          <span className={labelAdmin}>¿A cuántos inquilinos les pedís datos?{solo !== "inquilino" && <span className="normal-case tracking-normal font-normal"> (0 = sólo propietarios)</span>}</span>
          <div className="flex gap-2">
            {[0, 1, 2, 3, 4, 5].filter((n) => !(solo === "inquilino" && n === 0)).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCantInquilinos(n)}
                aria-pressed={cantInquilinos === n}
                className={`flex-1 h-10 border text-[13px] font-bold transition-colors ${
                  cantInquilinos === n ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "border-[#e5e5e5] text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {cantInquilinos > 1 && (
          <div>
            <span className={labelAdmin}>Enlaces</span>
            <ToggleOpciones
              value={modoEnlace}
              onChange={setModoEnlace}
              options={[
                { value: "individual", label: "Uno por inquilino" },
                { value: "compartido", label: "Uno compartido" },
              ]}
            />
            <p className="text-[11px] text-[#a3a3a3] mt-2">
              {modoEnlace === "individual"
                ? "Cada inquilino recibe su propio enlace y sólo ve sus datos (recomendado)."
                : "Un único enlace donde se completan las fichas de todos, una después de otra."}
            </p>
          </div>
        )}

        {cantInquilinos > 0 && (
          <div className="grid gap-3">
            <span className={labelAdmin + " !mb-0"}>Nombre de referencia <span className="normal-case tracking-normal font-normal">(opcional)</span></span>
            {Array.from({ length: cantInquilinos }, (_, i) => (
              <input
                key={i}
                value={refsInquilinos[i]}
                maxLength={100}
                onChange={(e) => setRefsInquilinos((prev) => prev.map((r, j) => (j === i ? e.target.value : r)))}
                placeholder={`Inquilino ${i + 1}`}
                aria-label={`Referencia del inquilino ${i + 1}`}
                className={inputAdmin}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (paso === "propietarios") {
    body = (
      <div className="grid gap-5">
        {/* Existentes */}
        <section>
          <div className="flex items-center justify-between gap-3 mb-2">
            <span className={labelAdmin + " !mb-0"}>Propietarios ya registrados</span>
            <button type="button" onClick={() => setShowPicker((v) => !v)} className="text-[11px] font-semibold text-[#0a0a0a] underline underline-offset-2">
              {showPicker ? "Listo" : "+ Agregar propietario existente"}
            </button>
          </div>
          {showPicker && (
            <div className="mb-3">
              <PropietarioPicker
                selected={existentes.map((e) => e.propietario.id)}
                onToggle={toggleExistente}
                disabledIds={yaVinculados}
              />
            </div>
          )}
          {existentes.length === 0 && !showPicker && (
            <p className="text-[12px] text-[#a3a3a3]">Buscalos por nombre, apellido o DNI para vincularlos sin volver a pedir sus datos.</p>
          )}
          <div className="grid gap-2">
            {existentes.map((e) => (
              <div key={e.propietario.id} className="border border-[#e5e5e5] px-3 py-2.5 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[160px]">
                  <p className="text-[13px] font-semibold text-[#0a0a0a]">{propietarioNombre(e.propietario)}</p>
                  <p className="text-[11px] text-[#a3a3a3]">DNI {e.propietario.dni}</p>
                </div>
                {e.propietario.datos_completos ? (
                  <EstadoBadge estado="completado" label="Datos completos" />
                ) : (
                  <label className="flex items-center gap-2 text-[11px] text-[#6b6b6b] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={e.solicitarDatos}
                      onChange={(ev) => setExistentes((prev) => prev.map((x) => x.propietario.id === e.propietario.id ? { ...x, solicitarDatos: ev.target.checked } : x))}
                      className="accent-[#0a0a0a]"
                    />
                    Pedirle completar sus datos
                  </label>
                )}
                <button type="button" onClick={() => toggleExistente(e.propietario)} className={btnSmDanger} aria-label="Quitar">
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Nuevos */}
        <section>
          <div className="flex items-center justify-between gap-3 mb-2">
            <span className={labelAdmin + " !mb-0"}>Propietarios nuevos</span>
            <button type="button" onClick={() => setNuevos((n) => [...n, ""])} disabled={nuevos.length >= 10}
              className="text-[11px] font-semibold text-[#0a0a0a] underline underline-offset-2 disabled:opacity-40">
              + Agregar nuevo propietario
            </button>
          </div>
          {nuevos.length === 0 ? (
            <p className="text-[12px] text-[#a3a3a3]">Se genera un enlace individual para que complete sus datos. Al terminar queda registrado y vinculado automáticamente.</p>
          ) : (
            <div className="grid gap-2">
              {nuevos.map((n, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    value={n}
                    maxLength={100}
                    onChange={(e) => setNuevos((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                    placeholder={`Propietario nuevo ${i + 1} — nombre de referencia (opcional)`}
                    aria-label={`Referencia del propietario nuevo ${i + 1}`}
                    className={inputAdmin}
                  />
                  <button type="button" onClick={() => setNuevos((prev) => prev.filter((_, j) => j !== i))} className="h-10 w-10 flex-shrink-0 border border-red-100 text-red-600 hover:border-red-500 flex items-center justify-center" aria-label="Quitar">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (paso === "revision") {
    const inq = cantInquilinos === 0 ? [] : modoEnlace === "compartido"
      ? [`${cantInquilinos} inquilinos — un enlace compartido`]
      : Array.from({ length: cantInquilinos }, (_, i) => refsInquilinos[i].trim() || `Inquilino ${i + 1}`);
    body = (
      <div className="grid gap-4">
        <div className="bg-[#f7f7f6] border border-[#e5e5e5] px-4 py-3">
          <p className={labelAdmin}>Propiedad</p>
          <p className="text-[15px] font-bold text-[#0a0a0a]">{etiquetaPropiedad}</p>
          {!inmuebleInicial && modoProp === "nueva" && <p className="text-[11px] text-[#a3a3a3] mt-0.5">Se registrará como propiedad nueva</p>}
        </div>
        {pasos.includes("inquilinos") && (
          <div>
            <p className={labelAdmin}>Inquilinos ({cantInquilinos})</p>
            {inq.length === 0 ? <p className="text-[12px] text-[#a3a3a3]">Sin solicitudes para inquilinos.</p> : (
              <ul className="grid gap-1.5">{inq.map((t, i) => (
                <li key={i} className="text-[13px] text-[#0a0a0a] flex items-center gap-2"><TipoBadge tipo="inquilino" /> {t}</li>
              ))}</ul>
            )}
          </div>
        )}
        {pasos.includes("propietarios") && (
          <div>
            <p className={labelAdmin}>Propietarios ({existentes.length + nuevos.length})</p>
            {existentes.length + nuevos.length === 0 ? <p className="text-[12px] text-[#a3a3a3]">Sin propietarios.</p> : (
              <ul className="grid gap-1.5">
                {existentes.map((e) => (
                  <li key={e.propietario.id} className="text-[13px] text-[#0a0a0a] flex flex-wrap items-center gap-2">
                    <TipoBadge tipo="propietario" /> {propietarioNombre(e.propietario)}
                    <span className="text-[11px] text-[#a3a3a3]">
                      {e.solicitarDatos && !e.propietario.datos_completos ? "— se vincula y se le pide completar datos" : "— se vincula sin pedir datos"}
                    </span>
                  </li>
                ))}
                {nuevos.map((n, i) => (
                  <li key={`n${i}`} className="text-[13px] text-[#0a0a0a] flex items-center gap-2">
                    <TipoBadge tipo="propietario" /> {n.trim() || `Propietario nuevo ${i + 1}`}
                    <span className="text-[11px] text-[#a3a3a3]">— enlace de solicitud</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <p className="text-[12px] text-[#6b6b6b] border-t border-[#f0f0ec] pt-3">
          Se {totalSolicitudes === 1 ? "generará 1 enlace" : `generarán ${totalSolicitudes} enlaces`} individuales. Vencen a los 7 días y se pueden regenerar desde la propiedad.
        </p>
      </div>
    );
  }

  if (paso === "enlaces") {
    let nInq = 0;
    const vinculadosSinSolicitud = existentes.filter((e) => !(e.solicitarDatos && !e.propietario.datos_completos));
    body = (
      <div className="grid gap-3">
        <div className="bg-green-700 text-white px-4 py-3 flex items-center gap-3">
          <Check size={18} />
          <div>
            <p className="text-[14px] font-bold">Solicitudes generadas</p>
            <p className="text-[12px] text-white/80">{etiquetaPropiedad}</p>
          </div>
        </div>
        {creadas.map((s) => {
          if (s.tipo === "inquilino") nInq++;
          const titulo = s.nombre_ref || (s.tipo === "inquilino" ? (s.cantidad_personas > 1 ? `${s.cantidad_personas} inquilinos` : `Inquilino ${nInq}`) : "Propietario nuevo");
          return (
            <div key={s.id} className="border border-[#e5e5e5] p-3">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <TipoBadge tipo={s.tipo} />
                <span className="text-[13px] font-semibold text-[#0a0a0a]">{titulo}</span>
                <span className="text-[11px] text-[#a3a3a3]">#{s.id} · vence {formatFecha(s.fecha_vencimiento)}</span>
              </div>
              <LinkActions sol={s} notify={notify} />
            </div>
          );
        })}
        {vinculadosSinSolicitud.map((e) => (
          <div key={e.propietario.id} className="border border-[#e5e5e5] p-3 flex flex-wrap items-center gap-2">
            <TipoBadge tipo="propietario" />
            <span className="text-[13px] font-semibold text-[#0a0a0a]">{propietarioNombre(e.propietario)}</span>
            <EstadoBadge estado="existente" />
          </div>
        ))}
      </div>
    );
  }

  const footer = paso === "enlaces" ? (
    <button onClick={cerrarFinal} className={`${btnPrimary} w-full`}>
      <Building2 size={14} /> Ir a la propiedad
    </button>
  ) : (
    <div className="grid gap-3">
      {error && <p role="alert" className="text-[12px] text-red-600 font-medium">{error}</p>}
      <div className="flex gap-3">
        {idx > 0 ? (
          <button onClick={anterior} disabled={saving} className={`${btnSecondary} flex-1`}>
            <ChevronLeft size={14} /> Anterior
          </button>
        ) : (
          <button onClick={onClose} className={`${btnSecondary} flex-1`}>Cancelar</button>
        )}
        <button onClick={siguiente} disabled={saving} className={`${btnPrimary} flex-1`}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : paso === "revision" ? <><Link2 size={14} /> Generar enlaces</> : <>Siguiente <ChevronRight size={14} /></>}
        </button>
      </div>
    </div>
  );

  const titulo =
    solo === "propietario" ? "Agregar propietarios" :
    solo === "inquilino" ? "Solicitar datos a inquilinos" :
    "Nueva solicitud de datos";

  return (
    <Modal
      title={titulo}
      subtitle={inmuebleInicial ? inmuebleEtiqueta(inmuebleInicial) : undefined}
      onClose={paso === "enlaces" ? cerrarFinal : onClose}
      footer={footer}
      size="md"
    >
      {stepper}
      {body}
      {paso === "propietarios" && existentes.length + nuevos.length === 0 && !showPicker && (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setShowPicker(true)} className={btnSecondary}><Users size={13} /> Existente</button>
          <button type="button" onClick={() => setNuevos([""])} className={btnSecondary}><UserPlus size={13} /> Nuevo</button>
        </div>
      )}
    </Modal>
  );
}
