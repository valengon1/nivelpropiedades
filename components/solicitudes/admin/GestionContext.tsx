"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Solicitud } from "@/types/solicitud";
import type { Inmueble, Propietario, InmueblePropietario } from "@/types/propietario";
import { getSolicitudes, getFichasResumen, estadoEfectivo, errorMessage, type FichaResumen } from "@/lib/solicitudes";
import { getInmuebles, getPropietarios, getVinculos } from "@/lib/propietarios";

// Estado compartido de las pestañas "Solicitudes de datos" y "Propietarios":
// se carga una vez y se navega entre propiedades y fichas sin recargar.

export type Vista = "solicitudes" | "propietarios";

export interface PanelData {
  /** Propiedades y solicitudes activas (sin las de la papelera). */
  inmuebles: Inmueble[];
  solicitudes: Solicitud[];
  fichas: FichaResumen[];
  propietarios: Propietario[];
  vinculos: InmueblePropietario[];
  /** Papelera: nada se borra, se puede restaurar. */
  papelera: { solicitudes: Solicitud[]; inmuebles: Inmueble[]; todosInmuebles: Inmueble[] };
}

// ── Modelo derivado de una propiedad ──────────────────────────

/** Estado visible de una persona dentro de una propiedad. */
export type EstadoPersona =
  | "pendiente"     // Pendiente de completar
  | "completado"    // Completado
  | "existente"     // Propietario existente vinculado
  | "incompleto"    // Registrado con datos incompletos
  | "vencida"
  | "cancelada";

export interface FilaPropietario {
  key: string;
  propietario: Propietario | null;   // null = propietario nuevo que aún no completó
  vinculo: InmueblePropietario | null;
  /** Solicitud pendiente (nuevo propietario o pedido de completar datos). */
  solicitudPendiente: Solicitud | null;
  /** Solicitud con la que se registró/vinculó (para ver lo enviado). */
  solicitudOrigen: Solicitud | null;
  estado: EstadoPersona;
}

export interface GrupoInquilinos {
  solicitud: Solicitud;
  personas: Array<{ numero: number; ficha: FichaResumen | null }>;
  estado: EstadoPersona;
}

export interface ResumenInmueble {
  inmueble: Inmueble;
  propietarios: FilaPropietario[];
  propietariosHistorial: Array<{ propietario: Propietario; vinculo: InmueblePropietario }>;
  solicitudesPropietarioCanceladas: Solicitud[];
  inquilinos: GrupoInquilinos[];
  inquilinosHistorial: GrupoInquilinos[];
  cantPropietarios: number;
  cantInquilinos: number;
  cantPendientes: number;
  ultimaActividad: string;
}

function estadoSolicitud(s: Solicitud): EstadoPersona {
  const e = estadoEfectivo(s);
  if (e === "completada") return "completado";
  if (e === "vencida") return "vencida";
  if (e === "cancelada") return "cancelada";
  return "pendiente";
}

export function construirResumenes(d: PanelData): Map<number, ResumenInmueble> {
  const propById = new Map(d.propietarios.map((p) => [p.id, p]));
  const fichasBySol = new Map<number, FichaResumen[]>();
  d.fichas.forEach((f) => {
    const arr = fichasBySol.get(f.solicitud_id) || [];
    arr.push(f);
    fichasBySol.set(f.solicitud_id, arr);
  });
  const solById = new Map(d.solicitudes.map((s) => [s.id, s]));

  const out = new Map<number, ResumenInmueble>();
  for (const inm of d.inmuebles) {
    out.set(inm.id, {
      inmueble: inm,
      propietarios: [],
      propietariosHistorial: [],
      solicitudesPropietarioCanceladas: [],
      inquilinos: [],
      inquilinosHistorial: [],
      cantPropietarios: 0,
      cantInquilinos: 0,
      cantPendientes: 0,
      ultimaActividad: inm.updated_at || inm.created_at,
    });
  }
  const bump = (r: ResumenInmueble, iso: string) => {
    if (iso && iso > r.ultimaActividad) r.ultimaActividad = iso;
  };

  // Propietarios vinculados
  for (const v of d.vinculos) {
    const r = out.get(v.inmueble_id);
    const p = propById.get(v.propietario_id);
    if (!r || !p) continue;
    bump(r, v.created_at);
    if (v.desvinculado_at) {
      r.propietariosHistorial.push({ propietario: p, vinculo: v });
      continue;
    }
    r.propietarios.push({
      key: `v-${v.id}`,
      propietario: p,
      vinculo: v,
      solicitudPendiente: null,
      solicitudOrigen: v.solicitud_id ? solById.get(v.solicitud_id) || null : null,
      estado: v.origen === "existente" ? "existente" : p.datos_completos ? "completado" : "incompleto",
    });
  }

  // Solicitudes
  for (const s of d.solicitudes) {
    if (!s.inmueble_id) continue;
    const r = out.get(s.inmueble_id);
    if (!r) continue;
    bump(r, s.updated_at || s.created_at);
    const estado = estadoSolicitud(s);

    if (s.tipo === "propietario") {
      if (estado === "completado") {
        // Ya está vinculado; se usa para mostrar avisos (p. ej. DNI repetido).
        const fila = r.propietarios.find((f) => f.propietario?.id === s.propietario_id);
        if (fila && !fila.solicitudOrigen) fila.solicitudOrigen = s;
        // Propietario ya desvinculado: la solicitud queda en el historial.
        else if (!fila) r.solicitudesPropietarioCanceladas.push(s);
        continue;
      }
      if (estado === "cancelada") { r.solicitudesPropietarioCanceladas.push(s); continue; }
      // Pendiente o vencida
      const fila = s.propietario_id ? r.propietarios.find((f) => f.propietario?.id === s.propietario_id) : null;
      if (fila) {
        fila.solicitudPendiente = s;
        fila.estado = estado;
      } else {
        r.propietarios.push({
          key: `s-${s.id}`,
          propietario: s.propietario_id ? propById.get(s.propietario_id) || null : null,
          vinculo: null,
          solicitudPendiente: s,
          solicitudOrigen: null,
          estado,
        });
      }
      continue;
    }

    // Inquilinos
    const fichas = fichasBySol.get(s.id) || [];
    const grupo: GrupoInquilinos = {
      solicitud: s,
      personas: Array.from({ length: s.cantidad_personas }, (_, i) => ({
        numero: i + 1,
        ficha: fichas.find((f) => f.numero_persona === i + 1) || null,
      })),
      estado,
    };
    if (s.desvinculada_at || estado === "cancelada") r.inquilinosHistorial.push(grupo);
    else r.inquilinos.push(grupo);
  }

  for (const r of out.values()) {
    r.cantPropietarios = r.propietarios.length;
    r.cantInquilinos = r.inquilinos.reduce((n, g) => n + g.solicitud.cantidad_personas, 0);
    r.cantPendientes =
      r.propietarios.filter((f) => f.estado === "pendiente" || f.estado === "vencida").length +
      r.inquilinos.filter((g) => g.estado === "pendiente" || g.estado === "vencida").length;
    const bySolDesc = (a: GrupoInquilinos, b: GrupoInquilinos) => b.solicitud.created_at.localeCompare(a.solicitud.created_at);
    r.inquilinos.sort(bySolDesc);
    r.inquilinosHistorial.sort(bySolDesc);
  }
  return out;
}

// ── Contexto ──────────────────────────────────────────────────

interface Navegacion {
  vista: Vista;
  inmuebleId: number | null;
  propietarioId: number | null;
}

interface GestionCtx extends PanelData {
  loading: boolean;
  loadError: string;
  resumenes: Map<number, ResumenInmueble>;
  reload: () => Promise<void>;
  notify: (msg: string) => void;
  adminEmail?: string;
  nav: Navegacion;
  abrirInmueble: (id: number | null) => void;
  abrirPropietario: (id: number | null) => void;
  setVista: (v: Vista) => void;
}

const Ctx = createContext<GestionCtx | null>(null);

export function useGestion(): GestionCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useGestion fuera de GestionProvider");
  return c;
}

export function GestionProvider({
  vista, onVistaChange, adminEmail, notify, children,
}: {
  vista: Vista;
  onVistaChange: (v: Vista) => void;
  adminEmail?: string;
  notify: (msg: string) => void;
  children: React.ReactNode;
}) {
  const [data, setData] = useState<PanelData>({
    inmuebles: [], solicitudes: [], fichas: [], propietarios: [], vinculos: [],
    papelera: { solicitudes: [], inmuebles: [], todosInmuebles: [] },
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [inmuebleId, setInmuebleId] = useState<number | null>(null);
  const [propietarioId, setPropietarioId] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const [todosInmuebles, todas, fichas, propietarios, vinculos] = await Promise.all([
        getInmuebles(), getSolicitudes(), getFichasResumen(), getPropietarios(), getVinculos(),
      ]);
      setData({
        inmuebles: todosInmuebles.filter((i) => !i.eliminado_at),
        solicitudes: todas.filter((s) => !s.eliminada_at),
        fichas,
        propietarios,
        vinculos,
        papelera: {
          solicitudes: todas.filter((s) => s.eliminada_at).sort((a, b) => (b.eliminada_at || "").localeCompare(a.eliminada_at || "")),
          // Las fusionadas no van a la papelera: sus datos ya están en la otra propiedad.
          inmuebles: todosInmuebles.filter((i) => i.eliminado_at && !i.fusionado_en),
          todosInmuebles,
        },
      });
      setLoadError("");
    } catch (e) {
      setLoadError(errorMessage(e, "Error al cargar los datos"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const resumenes = useMemo(() => construirResumenes(data), [data]);

  const abrirInmueble = useCallback((id: number | null) => {
    setInmuebleId(id);
    onVistaChange("solicitudes");
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  }, [onVistaChange]);

  const abrirPropietario = useCallback((id: number | null) => {
    setPropietarioId(id);
    onVistaChange("propietarios");
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  }, [onVistaChange]);

  const value: GestionCtx = {
    ...data,
    loading,
    loadError,
    resumenes,
    reload,
    notify,
    adminEmail,
    nav: { vista, inmuebleId, propietarioId },
    abrirInmueble,
    abrirPropietario,
    setVista: onVistaChange,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
