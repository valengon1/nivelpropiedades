"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle, ChevronRight, Link2, Loader2, Pencil, User, Users, XCircle } from "lucide-react";
import { propietarioCoincide, propietarioNombre } from "@/types/propietario";
import { useGestion } from "@/components/solicitudes/admin/GestionContext";
import { EmptyState, EstadoBadge, SearchInput, StatCard, btnPrimary, btnSecondary } from "@/components/solicitudes/admin/ui";
import { NuevaSolicitudWizard } from "@/components/solicitudes/admin/NuevaSolicitudWizard";
import { PropietarioFicha } from "./PropietarioFicha";
import { PropietarioForm } from "./PropietarioForm";

// Pestaña "Propietarios": registro general de todos los propietarios de
// Nivel Propiedades. Cada uno tiene una ficha con sus datos y propiedades.

type Filtro = "todos" | "completos" | "pendientes";

export function AdminPropietarios() {
  const { propietarios, vinculos, loading, loadError, reload, nav, abrirPropietario, abrirInmueble, notify } = useGestion();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filtro>("todos");
  const [nuevo, setNuevo] = useState(false);
  const [solicitar, setSolicitar] = useState(false);

  const cantProps = useMemo(() => {
    const m = new Map<number, number>();
    vinculos.filter((v) => !v.desvinculado_at).forEach((v) => m.set(v.propietario_id, (m.get(v.propietario_id) || 0) + 1));
    return m;
  }, [vinculos]);

  const lista = useMemo(
    () =>
      propietarios
        .filter((p) => (filter === "todos" ? true : filter === "completos" ? p.datos_completos : !p.datos_completos))
        .filter((p) => propietarioCoincide(p, search)),
    [propietarios, filter, search]
  );

  if (nav.propietarioId) return <PropietarioFicha propietarioId={nav.propietarioId} />;

  const completos = propietarios.filter((p) => p.datos_completos).length;

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
        <StatCard label="Propietarios" value={propietarios.length} accent="border-l-[#0a0a0a]" numColor="text-[#0a0a0a]" icon={<Users size={15} className="text-[#0a0a0a]" />} />
        <StatCard label="Datos completos" value={completos} accent="border-l-green-500" numColor="text-green-700" icon={<CheckCircle size={15} className="text-green-600" />} />
        <StatCard label="Datos pendientes" value={propietarios.length - completos} accent="border-l-amber-400" numColor="text-amber-700" icon={<AlertTriangle size={15} className="text-amber-500" />} />
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <SearchInput value={search} onChange={setSearch} placeholder="Buscar por nombre, apellido, DNI o teléfono…" />
        <div className="flex gap-1">
          {(["todos", "completos", "pendientes"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`h-10 px-4 text-[10px] font-bold uppercase tracking-wide border transition-colors ${
                filter === f ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white text-[#6b6b6b] border-[#e5e5e5] hover:border-[#0a0a0a] hover:text-[#0a0a0a]"
              }`}
            >
              {f === "todos" ? "Todos" : f === "completos" ? "Completos" : "Pendientes"}
            </button>
          ))}
        </div>
        <button onClick={() => setSolicitar(true)} className={btnPrimary}><Link2 size={14} /> Solicitar datos a un propietario</button>
        <button onClick={() => setNuevo(true)} className={btnSecondary} title="Cargar los datos vos mismo, sin enviar un enlace"><Pencil size={13} /> Cargar manualmente</button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 gap-2 text-[#6b6b6b]">
          <Loader2 size={18} className="animate-spin" /> <span className="text-[13px]">Cargando propietarios…</span>
        </div>
      ) : loadError ? (
        <EmptyState icon={<XCircle size={22} />} title="No se pudieron cargar los datos" text={loadError}
          action={<button onClick={() => reload()} className={btnPrimary}>Reintentar</button>} />
      ) : lista.length === 0 ? (
        <EmptyState
          icon={<User size={22} />}
          title={search || filter !== "todos" ? "Sin resultados" : "Aún no hay propietarios registrados"}
          text={search || filter !== "todos"
            ? "Probá con otro nombre, DNI o teléfono."
            : "Se registran automáticamente cuando completan su solicitud de datos, o podés darlos de alta manualmente."}
        />
      ) : (
        <div className="bg-white border border-[#e5e5e5] divide-y divide-[#f0f0ec]">
          {lista.map((p) => {
            const n = cantProps.get(p.id) || 0;
            return (
              <button key={p.id} onClick={() => abrirPropietario(p.id)} className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center gap-4 hover:bg-[#fafaf8] transition-colors group">
                <div className="w-9 h-9 rounded-full bg-[#f7f7f6] flex items-center justify-center flex-shrink-0 text-[12px] font-bold text-[#6b6b6b] uppercase">
                  {(p.nombre[0] || "") + (p.apellido[0] || "")}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[14px] font-semibold text-[#0a0a0a] truncate">{propietarioNombre(p)}</p>
                  <p className="text-[11px] text-[#a3a3a3] truncate">
                    {[`DNI ${p.dni}`, p.celular, p.email].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="hidden sm:inline text-[11px] text-[#6b6b6b] whitespace-nowrap">{n} propiedad{n !== 1 ? "es" : ""}</span>
                <span className="hidden md:inline">
                  <EstadoBadge estado={p.datos_completos ? "completado" : "incompleto"} label={p.datos_completos ? "Datos completos" : "Datos pendientes"} />
                </span>
                <span className={`md:hidden w-2 h-2 rounded-full flex-shrink-0 ${p.datos_completos ? "bg-green-600" : "bg-amber-400"}`} aria-label={p.datos_completos ? "Datos completos" : "Datos pendientes"} />
                <ChevronRight size={15} className="text-[#c0c0c0] group-hover:text-[#0a0a0a] flex-shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {solicitar && (
        <NuevaSolicitudWizard
          solo="propietario"
          onClose={() => setSolicitar(false)}
          onDone={(id) => { setSolicitar(false); abrirInmueble(id); }}
        />
      )}
      {nuevo && (
        <PropietarioForm
          onClose={() => setNuevo(false)}
          onSaved={async (p) => { setNuevo(false); notify("Propietario registrado"); await reload(); abrirPropietario(p.id); }}
        />
      )}
    </div>
  );
}
