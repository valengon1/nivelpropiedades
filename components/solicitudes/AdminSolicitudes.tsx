"use client";

import { useMemo, useState } from "react";
import { Building2, CheckCircle, ChevronRight, Clock, Home, Loader2, Plus, Trash2, User, Users, XCircle } from "lucide-react";
import { inmuebleUnidad, normalizarBusqueda, normalizarDni, propietarioNombre } from "@/types/propietario";
import { estadoEfectivo, formatFecha } from "@/lib/solicitudes";
import { useGestion, type ResumenInmueble } from "./admin/GestionContext";
import { InmuebleDetalle } from "./admin/InmuebleDetalle";
import { NuevaSolicitudWizard } from "./admin/NuevaSolicitudWizard";
import { Papelera } from "./admin/Papelera";
import { EmptyState, SearchInput, StatCard, btnPrimary, btnSecondary } from "./admin/ui";

// Pestaña "Solicitudes de datos": las solicitudes se organizan por propiedad.
// Al entrar a una propiedad se ven sus propietarios e inquilinos por separado.

type Filtro = "todas" | "pendiente" | "completada" | "vencida";

function textoBusqueda(r: ResumenInmueble): { texto: string; digitos: string } {
  const partes: string[] = [r.inmueble.direccion, r.inmueble.piso || "", r.inmueble.depto || ""];
  const digitos: string[] = [];
  r.propietarios.forEach((f) => {
    if (f.propietario) { partes.push(propietarioNombre(f.propietario)); digitos.push(normalizarDni(f.propietario.dni)); }
    if (f.solicitudPendiente) { partes.push(f.solicitudPendiente.nombre_ref || ""); digitos.push(String(f.solicitudPendiente.id)); }
  });
  [...r.inquilinos, ...r.inquilinosHistorial].forEach((g) => {
    partes.push(g.solicitud.nombre_ref || "", g.solicitud.direccion);
    digitos.push(String(g.solicitud.id));
    g.personas.forEach((p) => {
      if (p.ficha) { partes.push(`${p.ficha.nombre} ${p.ficha.apellido}`); digitos.push(normalizarDni(p.ficha.dni)); }
    });
  });
  return { texto: normalizarBusqueda(partes.join(" ")), digitos: digitos.join(" ") };
}

export function AdminSolicitudes() {
  const { loading, loadError, resumenes, solicitudes, nav, abrirInmueble, reload, papelera } = useGestion();
  const [verPapelera, setVerPapelera] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filtro>("todas");
  const [showCrear, setShowCrear] = useState(false);

  const stats = useMemo(() => {
    const est = solicitudes.map(estadoEfectivo);
    return {
      propiedades: resumenes.size,
      completadas: est.filter((e) => e === "completada").length,
      pendientes: est.filter((e) => e === "pendiente").length,
      vencidas: est.filter((e) => e === "vencida").length,
    };
  }, [solicitudes, resumenes]);

  const lista = useMemo(() => {
    const q = normalizarBusqueda(search);
    const qDig = normalizarDni(search);
    const all = Array.from(resumenes.values());
    return all
      .filter((r) => {
        if (filter !== "todas") {
          const est = solicitudes.filter((s) => s.inmueble_id === r.inmueble.id).map(estadoEfectivo);
          if (!est.includes(filter)) return false;
        }
        if (!q) return true;
        const { texto, digitos } = textoBusqueda(r);
        if (q.split(" ").every((w) => texto.includes(w))) return true;
        // Búsqueda numérica (DNI o # de solicitud) aunque tenga puntos o guiones.
        return /^[\d.\s#-]+$/.test(search.trim()) && qDig.length >= 1 && digitos.includes(qDig);
      })
      .sort((a, b) => b.ultimaActividad.localeCompare(a.ultimaActividad));
  }, [resumenes, solicitudes, search, filter]);

  if (nav.inmuebleId) return <InmuebleDetalle inmuebleId={nav.inmuebleId} />;
  if (verPapelera) return <Papelera onVolver={() => setVerPapelera(false)} />;

  const enPapelera = papelera.solicitudes.length + papelera.inmuebles.filter((i) => !papelera.solicitudes.some((s) => s.inmueble_id === i.id)).length;

  return (
    <div>
      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatCard label="Propiedades" value={stats.propiedades} accent="border-l-[#0a0a0a]" numColor="text-[#0a0a0a]" icon={<Building2 size={15} className="text-[#0a0a0a]" />} />
        <StatCard label="Completadas" value={stats.completadas} accent="border-l-green-500" numColor="text-green-700" icon={<CheckCircle size={15} className="text-green-600" />} />
        <StatCard label="Pendientes" value={stats.pendientes} accent="border-l-amber-400" numColor="text-amber-700" icon={<Clock size={15} className="text-amber-500" />} />
        <StatCard label="Vencidas" value={stats.vencidas} accent="border-l-red-500" numColor="text-red-700" icon={<XCircle size={15} className="text-red-500" />} />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por dirección, nombre, DNI o #…" />
        <div className="flex gap-1 overflow-x-auto">
          {(["todas", "pendiente", "completada", "vencida"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`h-10 px-4 text-[10px] font-bold uppercase tracking-wide border transition-colors whitespace-nowrap ${
                filter === f ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white text-[#6b6b6b] border-[#e5e5e5] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
              }`}
            >
              {f === "todas" ? "Todas" : f === "pendiente" ? "Con pendientes" : f === "completada" ? "Completadas" : "Vencidas"}
            </button>
          ))}
        </div>
        <button onClick={() => setVerPapelera(true)} className={btnSecondary} title="Lo eliminado se puede consultar y restaurar">
          <Trash2 size={13} /> Papelera{enPapelera > 0 ? ` (${enPapelera})` : ""}
        </button>
        <button onClick={() => setShowCrear(true)} className={btnPrimary}>
          <Plus size={14} /> Generar nueva solicitud
        </button>
      </div>

      {/* Lista */}
      {loading ? (
        <div className="flex items-center justify-center py-16 gap-2 text-[#6b6b6b]">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-[13px]">Cargando propiedades…</span>
        </div>
      ) : loadError ? (
        <EmptyState
          icon={<XCircle size={22} />}
          title="No se pudieron cargar los datos"
          text={loadError}
          action={<button onClick={() => reload()} className={btnPrimary}>Reintentar</button>}
        />
      ) : lista.length === 0 ? (
        <EmptyState
          icon={<Home size={22} />}
          title={search || filter !== "todas" ? "Sin resultados" : "Aún no hay solicitudes"}
          text={search || filter !== "todas" ? "Probá cambiando los filtros o el texto de búsqueda." : "Generá la primera solicitud para empezar."}
          action={!search && filter === "todas" ? (
            <button onClick={() => setShowCrear(true)} className={btnPrimary}><Plus size={13} /> Generar primera solicitud</button>
          ) : undefined}
        />
      ) : (
        <div className="grid gap-3">
          {lista.map((r) => <TarjetaInmueble key={r.inmueble.id} r={r} onOpen={() => abrirInmueble(r.inmueble.id)} />)}
        </div>
      )}

      {showCrear && (
        <NuevaSolicitudWizard
          onClose={() => setShowCrear(false)}
          onDone={(id) => { setShowCrear(false); abrirInmueble(id); }}
        />
      )}
    </div>
  );
}

function TarjetaInmueble({ r, onOpen }: { r: ResumenInmueble; onOpen: () => void }) {
  const unidad = inmuebleUnidad(r.inmueble);
  const nombresProp = r.propietarios.map((f) => (f.propietario ? propietarioNombre(f.propietario) : f.solicitudPendiente?.nombre_ref || "Propietario nuevo"));
  const nombresInq = r.inquilinos.flatMap((g) =>
    g.personas.map((p) => (p.ficha && `${p.ficha.nombre} ${p.ficha.apellido}`.trim()) || g.solicitud.nombre_ref || "").filter(Boolean)
  );
  return (
    <button
      onClick={onOpen}
      className="w-full text-left bg-white border border-[#e5e5e5] hover:border-[#0a0a0a] transition-colors p-4 flex items-center gap-4 group"
    >
      <div className="w-10 h-10 bg-[#f7f7f6] flex items-center justify-center flex-shrink-0">
        <Building2 size={17} className="text-[#6b6b6b]" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="font-semibold text-[#0a0a0a] text-[15px] leading-tight truncate max-w-full">{r.inmueble.direccion}</h3>
          {unidad && <span className="text-[12px] font-semibold text-[#6b6b6b]">{unidad}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] text-[#6b6b6b]">
          <span className="inline-flex items-center gap-1" title={nombresProp.join(", ")}>
            <User size={11} /> {r.cantPropietarios} propietario{r.cantPropietarios !== 1 ? "s" : ""}
          </span>
          <span className="inline-flex items-center gap-1" title={nombresInq.join(", ")}>
            <Users size={11} /> {r.cantInquilinos} inquilino{r.cantInquilinos !== 1 ? "s" : ""}
          </span>
          {r.cantPendientes > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
              <Clock size={11} /> {r.cantPendientes} pendiente{r.cantPendientes !== 1 ? "s" : ""}
            </span>
          )}
          <span className="text-[#a3a3a3] hidden sm:inline">Actividad {formatFecha(r.ultimaActividad)}</span>
        </div>
        {(nombresProp.length > 0 || nombresInq.length > 0) && (
          <p className="text-[11px] text-[#a3a3a3] mt-1 truncate">
            {[...nombresProp.slice(0, 2), ...nombresInq.slice(0, 2)].join(" · ")}
          </p>
        )}
      </div>
      <ChevronRight size={16} className="text-[#c0c0c0] group-hover:text-[#0a0a0a] flex-shrink-0" />
    </button>
  );
}
