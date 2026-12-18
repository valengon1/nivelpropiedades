"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Building2, Check, Link2, Loader2, Trash2, UserPlus, Users } from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import { type Inmueble, type Propietario, inmuebleEtiqueta, normalizarBusqueda, propietarioNombre } from "@/types/propietario";
import { crearSolicitudesLote, errorMessage, formatFecha } from "@/lib/solicitudes";
import { obtenerOCrearInmueble } from "@/lib/propietarios";
import { useGestion } from "./GestionContext";
import { DireccionForm, EMPTY_DIRECCION, PropietarioPicker, claveInmueble, validarDireccion, type DireccionNueva } from "./Pickers";
import { Modal, LinkActions, TipoBadge, EstadoBadge, btnPrimary, btnSecondary, btnSmDanger, labelAdmin, inputAdmin } from "./ui";

interface PropExistenteSel {
  propietario: Propietario;
  solicitarDatos: boolean;
}

/**
 * Formulario (una sola pantalla) para pedir datos de una propiedad:
 * dirección, nombre de referencia y cantidad de inquilinos, y debajo la
 * sección «Propietarios» (nuevo por enlace, existente o sin propietario).
 *
 * - `inmueble`: propiedad ya elegida (no se pide la dirección).
 * - `solo`: "propietario" = «Agregar propietario» · "inquilino" = sólo inquilinos.
 */
export function NuevaSolicitudWizard({
  inmueble: inmuebleInicial, solo, onClose, onDone,
}: {
  inmueble?: Inmueble;
  solo?: "inquilino" | "propietario";
  onClose: () => void;
  onDone: (inmuebleId: number) => void;
}) {
  const { notify, reload, adminEmail, resumenes, inmuebles } = useGestion();
  const conInquilinos = solo !== "propietario";
  const conPropietarios = solo !== "inquilino";

  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Propiedad
  const [dir, setDir] = useState<DireccionNueva>(EMPTY_DIRECCION);

  // Inquilinos (mismos campos que el formulario anterior)
  const [nombreRef, setNombreRef] = useState("");
  const [cantidad, setCantidad] = useState(conInquilinos ? 1 : 0);
  const [enlacePorPersona, setEnlacePorPersona] = useState(false);

  // Propietarios
  const [optNuevo, setOptNuevo] = useState(false);
  const [optExistente, setOptExistente] = useState(false);
  const [nuevos, setNuevos] = useState<string[]>([""]);
  const [existentes, setExistentes] = useState<PropExistenteSel[]>([]);

  // Resultado
  const [creadas, setCreadas] = useState<Solicitud[] | null>(null);
  const [inmuebleFinal, setInmuebleFinal] = useState<Inmueble | null>(null);

  // Propiedad que se va a usar (la elegida, o la existente con esa dirección).
  const inmuebleCoincidente = useMemo(() => {
    if (inmuebleInicial) return inmuebleInicial;
    if (dir.direccion.trim().length < 3) return null;
    const k = claveInmueble(dir);
    return inmuebles.find((i) => claveInmueble(i) === k) || null;
  }, [inmuebleInicial, dir, inmuebles]);

  // Sugerencias de propiedades ya cargadas mientras se escribe la dirección.
  const sugerencias = useMemo(() => {
    if (inmuebleInicial || inmuebleCoincidente) return [];
    const q = normalizarBusqueda(dir.direccion);
    if (q.length < 3) return [];
    return inmuebles
      .filter((i) => q.split(" ").every((w) => normalizarBusqueda(`${i.direccion} ${i.piso || ""} ${i.depto || ""}`).includes(w)))
      .slice(0, 4);
  }, [inmuebleInicial, inmuebleCoincidente, dir.direccion, inmuebles]);

  const yaVinculados = useMemo(() => {
    if (!inmuebleCoincidente) return [];
    return (resumenes.get(inmuebleCoincidente.id)?.propietarios || []).map((f) => f.propietario?.id).filter((x): x is number => !!x);
  }, [inmuebleCoincidente, resumenes]);

  const nuevosActivos = optNuevo ? nuevos : [];
  const existentesActivos = optExistente ? existentes : [];
  const sinPropietario = !optNuevo && !optExistente;

  const solicitudesInquilinos = cantidad === 0 ? 0 : enlacePorPersona && cantidad > 1 ? cantidad : 1;
  const totalEnlaces =
    solicitudesInquilinos +
    nuevosActivos.length +
    existentesActivos.filter((e) => e.solicitarDatos && !e.propietario.datos_completos).length;

  const etiquetaPropiedad = inmuebleInicial
    ? inmuebleEtiqueta(inmuebleInicial)
    : inmuebleEtiqueta({ direccion: dir.direccion.trim(), piso: dir.piso.trim(), depto: dir.depto.trim() });

  const validar = (): string => {
    if (!inmuebleInicial) {
      const e = validarDireccion(dir);
      if (e) return e;
    }
    if (optExistente && existentes.length === 0) return "Elegí al menos un propietario registrado, o elegí otra opción";
    if (cantidad === 0 && nuevosActivos.length === 0 && existentesActivos.length === 0) {
      if (solo === "propietario") return "Elegí una opción: solicitar datos a un propietario nuevo o asignar uno existente";
      return "Indicá al menos un inquilino o un propietario";
    }
    return "";
  };

  const generar = async () => {
    const err = validar();
    if (err) { setError(err); return; }
    setError("");
    setSaving(true);
    try {
      const inm = inmuebleInicial || await obtenerOCrearInmueble(dir.direccion, dir.piso, dir.depto);
      const ref = nombreRef.trim();
      const inquilinos =
        cantidad === 0 ? [] :
        enlacePorPersona && cantidad > 1
          ? Array.from({ length: cantidad }, (_, i) => ({ cantidad_personas: 1, nombre_ref: ref ? `${ref} — persona ${i + 1}` : "" }))
          : [{ cantidad_personas: cantidad, nombre_ref: ref }];
      const result = await crearSolicitudesLote({
        inmuebleId: inm.id,
        inquilinos,
        propietariosExistentes: existentesActivos.map((e) => ({ propietario_id: e.propietario.id, solicitar_datos: e.solicitarDatos })),
        propietariosNuevos: nuevosActivos.map((n) => ({ nombre_ref: n })),
        adminEmail,
      });
      setCreadas(result);
      setInmuebleFinal(inm);
      await reload();
    } catch (e) {
      setError(errorMessage(e, "No se pudieron generar las solicitudes. Intentá de nuevo."));
    } finally {
      setSaving(false);
    }
  };

  const toggleExistente = (p: Propietario) => {
    setError("");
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

  const titulo =
    solo === "propietario" ? "Agregar propietario" :
    solo === "inquilino" ? "Solicitar datos a inquilinos" :
    "Nueva solicitud de datos";

  // ── Resultado: enlaces generados ────────────────────────────
  if (creadas) {
    let nInq = 0;
    const vinculadosSinSolicitud = existentesActivos.filter((e) => !(e.solicitarDatos && !e.propietario.datos_completos));
    return (
      <Modal
        title={titulo}
        subtitle={etiquetaPropiedad}
        onClose={cerrarFinal}
        size="md"
        footer={
          <button onClick={cerrarFinal} className={`${btnPrimary} w-full`}>
            <Building2 size={14} /> Ir a la propiedad
          </button>
        }
      >
        <div className="grid gap-3">
          <div className="bg-green-700 text-white px-4 py-3 flex items-center gap-3">
            <Check size={18} />
            <div>
              <p className="text-[14px] font-bold">
                {creadas.length === 0 ? "Propietario vinculado" : creadas.length === 1 ? "Enlace generado" : `${creadas.length} enlaces generados`}
              </p>
              <p className="text-[12px] text-white/80">{etiquetaPropiedad}</p>
            </div>
          </div>
          {creadas.length > 0 && (
            <p className="text-[12px] text-[#6b6b6b]">Copiá o compartí cada enlace con la persona que corresponde. Cada uno es independiente y sólo muestra su propio formulario.</p>
          )}
          {creadas.map((s) => {
            if (s.tipo === "inquilino") nInq++;
            const t = s.nombre_ref || (s.tipo === "inquilino" ? (s.cantidad_personas > 1 ? `${s.cantidad_personas} inquilinos` : `Inquilino ${nInq}`) : "Propietario nuevo");
            return (
              <div key={s.id} className="border border-[#e5e5e5] p-3">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <TipoBadge tipo={s.tipo} />
                  <span className="text-[13px] font-semibold text-[#0a0a0a]">{t}</span>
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
              <EstadoBadge estado="existente" label="Vinculado" />
            </div>
          ))}
        </div>
      </Modal>
    );
  }

  // ── Formulario ──────────────────────────────────────────────
  const opcionCard = (
    activo: boolean,
    onClick: () => void,
    icon: React.ReactNode,
    label: string,
    desc: string,
  ) => (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activo}
      className={`text-left border p-3 transition-colors flex flex-col gap-1 ${
        activo ? "border-[#0a0a0a] bg-[#0a0a0a] text-white" : "border-[#e5e5e5] bg-white hover:border-[#0a0a0a]"
      }`}
    >
      <span className="flex items-center gap-2 text-[12px] font-bold">
        <span className={`w-4 h-4 border flex items-center justify-center flex-shrink-0 ${activo ? "border-white bg-white text-[#0a0a0a]" : "border-[#d4d4d4]"}`}>
          {activo && <Check size={11} />}
        </span>
        {icon} {label}
      </span>
      <span className={`text-[11px] leading-snug ${activo ? "text-white/75" : "text-[#a3a3a3]"}`}>{desc}</span>
    </button>
  );

  const textoBoton =
    totalEnlaces === 0 && existentesActivos.length > 0
      ? (existentesActivos.length > 1 ? "Vincular propietarios" : "Vincular propietario")
      : totalEnlaces <= 1 ? "Generar enlace" : `Generar ${totalEnlaces} enlaces`;

  return (
    <Modal
      title={titulo}
      subtitle={inmuebleInicial ? inmuebleEtiqueta(inmuebleInicial) : undefined}
      onClose={onClose}
      size="md"
      footer={
        <div className="grid gap-3">
          {error && <p role="alert" className="text-[12px] text-red-600 font-medium">{error}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} disabled={saving} className={`${btnSecondary} flex-1`}>Cancelar</button>
            <button onClick={generar} disabled={saving} className={`${btnPrimary} flex-1`}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : <><Link2 size={14} /> {textoBoton}</>}
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-5">
        {/* ── Dirección de la propiedad ── */}
        {!inmuebleInicial && (
          <section>
            <DireccionForm value={dir} onChange={(d) => { setDir(d); setError(""); }} autoFocus />
            {sugerencias.length > 0 && (
              <div className="mt-2 border border-[#e5e5e5] divide-y divide-[#f0f0ec]">
                <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-[#a3a3a3] bg-[#fafaf8]">Propiedades ya registradas</p>
                {sugerencias.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => { setDir({ direccion: i.direccion, piso: i.piso || "", depto: i.depto || "" }); setError(""); }}
                    className="w-full text-left px-3 py-2 flex items-center gap-2 text-[12px] hover:bg-[#fafaf8]"
                  >
                    <Building2 size={13} className="text-[#a3a3a3] flex-shrink-0" />
                    <span className="flex-1 min-w-0 truncate font-semibold text-[#0a0a0a]">{inmuebleEtiqueta(i)}</span>
                    <span className="text-[10px] font-semibold uppercase text-[#6b6b6b]">Usar</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ── Inquilinos ── */}
        {conInquilinos && (
          <>
            <div>
              <label className={labelAdmin} htmlFor="sol-nombre">Nombre de referencia <span className="normal-case tracking-normal font-normal">(opcional)</span></label>
              <input
                id="sol-nombre"
                value={nombreRef}
                maxLength={100}
                onChange={(e) => setNombreRef(e.target.value)}
                placeholder="Ingresá aquí el nombre"
                className={inputAdmin}
              />
            </div>

            <div>
              <span className={labelAdmin}>
                Cantidad de inquilinos o personas
                {conPropietarios && <span className="normal-case tracking-normal font-normal"> (0 = sólo propietarios)</span>}
              </span>
              <div className="flex gap-2">
                {[0, 1, 2, 3, 4, 5].filter((n) => !(solo === "inquilino" && n === 0)).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => { setCantidad(n); setError(""); }}
                    aria-pressed={cantidad === n}
                    className={`flex-1 h-10 border text-[13px] font-bold transition-colors ${
                      cantidad === n ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "border-[#e5e5e5] text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              {cantidad > 1 && (
                <label className="mt-3 flex items-start gap-2 text-[12px] text-[#6b6b6b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enlacePorPersona}
                    onChange={(e) => setEnlacePorPersona(e.target.checked)}
                    className="accent-[#0a0a0a] mt-0.5"
                  />
                  <span>
                    Generar un enlace distinto para cada persona
                    <span className="block text-[11px] text-[#a3a3a3]">
                      {enlacePorPersona ? "Cada inquilino recibe su propio enlace y sólo ve sus datos." : "Un único enlace donde se completan las fichas de todos, una después de otra."}
                    </span>
                  </span>
                </label>
              )}
            </div>
          </>
        )}

        {/* ── Propietarios ── */}
        {conPropietarios && (
          <section className={conInquilinos || !inmuebleInicial ? "border-t border-[#e5e5e5] pt-5" : ""}>
            <p className="text-[11px] font-bold tracking-[0.1em] uppercase text-[#0a0a0a] mb-3">Propietarios</p>
            <div className={`grid gap-2 ${solo === "propietario" ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
              {opcionCard(
                optNuevo,
                () => { setOptNuevo((v) => !v); setError(""); },
                <UserPlus size={13} />,
                "Solicitar datos a un propietario nuevo",
                "Se genera un enlace para que complete sus datos y su DNI desde el celular.",
              )}
              {opcionCard(
                optExistente,
                () => { setOptExistente((v) => !v); setError(""); },
                <Users size={13} />,
                "Asignar propietario existente",
                "Buscalo por nombre, apellido o DNI y vinculalo sin volver a pedir sus datos.",
              )}
              {solo !== "propietario" && opcionCard(
                sinPropietario,
                () => { setOptNuevo(false); setOptExistente(false); setError(""); },
                <ArrowRight size={13} />,
                "Continuar sin propietario",
                "Podés agregarlo después desde la ficha de la propiedad.",
              )}
            </div>

            {optNuevo && (
              <div className="mt-4">
                <span className={labelAdmin}>Propietarios nuevos — nombre de referencia <span className="normal-case tracking-normal font-normal">(opcional)</span></span>
                <div className="grid gap-2">
                  {nuevos.map((n, i) => (
                    <div key={i} className="flex gap-2">
                      <input
                        value={n}
                        maxLength={100}
                        onChange={(e) => setNuevos((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                        placeholder={`Propietario ${i + 1}`}
                        aria-label={`Referencia del propietario nuevo ${i + 1}`}
                        className={inputAdmin}
                      />
                      {nuevos.length > 1 && (
                        <button type="button" onClick={() => setNuevos((prev) => prev.filter((_, j) => j !== i))}
                          className="h-10 w-10 flex-shrink-0 border border-red-100 text-red-600 hover:border-red-500 flex items-center justify-center" aria-label="Quitar">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => setNuevos((n) => [...n, ""])} disabled={nuevos.length >= 10}
                  className="mt-2 text-[11px] font-semibold text-[#0a0a0a] underline underline-offset-2 disabled:opacity-40">
                  + Otro propietario nuevo
                </button>
                <p className="text-[11px] text-[#a3a3a3] mt-2">Cada propietario recibe su propio enlace. Al completarlo queda registrado y vinculado a esta propiedad.</p>
              </div>
            )}

            {optExistente && (
              <div className="mt-4 grid gap-3">
                <PropietarioPicker
                  selected={existentes.map((e) => e.propietario.id)}
                  onToggle={toggleExistente}
                  disabledIds={yaVinculados}
                />
                {existentes.length > 0 && (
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
                            Faltan datos o DNI: pedirle completarlos
                          </label>
                        )}
                        <button type="button" onClick={() => toggleExistente(e.propietario)} className={btnSmDanger} aria-label="Quitar">
                          <Trash2 size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {!inmuebleInicial && inmuebleCoincidente && (
          <p className="text-[11px] text-[#6b6b6b]">
            Todo se agrega a la ficha existente de <strong>{inmuebleEtiqueta(inmuebleCoincidente)}</strong>.
          </p>
        )}
      </div>
    </Modal>
  );
}
