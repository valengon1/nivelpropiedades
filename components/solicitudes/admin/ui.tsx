"use client";

import { useState, useCallback, useEffect } from "react";
import {
  X, Loader2, AlertTriangle, CheckCircle, Clock, XCircle, Link2, Ban, Copy, Check,
  ExternalLink, Share2, RefreshCw, Search,
} from "lucide-react";
import type { Solicitud } from "@/types/solicitud";
import type { EstadoPersona } from "./GestionContext";
import { buildFichaUrl, buildShareText, isExpired, urlsFirmadas } from "@/lib/solicitudes";

// Piezas visuales del panel de solicitudes / propietarios, con el mismo
// estilo que el resto del administrador.

export const btnSm =
  "h-7 px-3 inline-flex items-center gap-1.5 border border-[#e5e5e5] text-[10px] font-semibold uppercase tracking-wide text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a] transition-colors disabled:opacity-40 whitespace-nowrap";
export const btnSmDanger =
  "h-7 px-3 inline-flex items-center gap-1.5 border border-red-100 text-[10px] font-semibold uppercase tracking-wide text-red-600 hover:border-red-500 hover:bg-red-50 transition-colors disabled:opacity-40 whitespace-nowrap";
export const btnSmBlue =
  "h-7 px-3 inline-flex items-center gap-1.5 border border-blue-100 text-[10px] font-semibold uppercase tracking-wide text-blue-600 hover:border-blue-400 hover:bg-blue-50 transition-colors disabled:opacity-40 whitespace-nowrap";
export const btnPrimary =
  "h-10 px-5 bg-[#0a0a0a] text-white text-[11px] font-bold uppercase tracking-wide hover:bg-[#1a1a1a] transition-colors inline-flex items-center justify-center gap-2 flex-shrink-0 disabled:opacity-50";
export const btnSecondary =
  "h-10 px-5 border border-[#e5e5e5] bg-white text-[11px] font-semibold text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a] transition-colors uppercase tracking-wide inline-flex items-center justify-center gap-2 disabled:opacity-50";
export const btnDanger =
  "h-10 px-5 border border-red-200 bg-white text-[11px] font-semibold text-red-600 hover:border-red-500 hover:bg-red-50 transition-colors uppercase tracking-wide inline-flex items-center justify-center gap-2 disabled:opacity-50";
export const labelAdmin = "block text-[10px] font-bold tracking-[0.1em] uppercase text-[#a3a3a3] mb-1.5";
export const inputAdmin =
  "w-full h-10 border border-[#e5e5e5] bg-white px-3 text-[14px] text-[#0a0a0a] focus:border-[#0a0a0a] focus:outline-none transition-colors";

// ── Toast ─────────────────────────────────────────────────────

export function useToast() {
  const [msg, setMsg] = useState("");
  const [visible, setVisible] = useState(false);
  const show = useCallback((m: string) => {
    setMsg(m); setVisible(true);
    setTimeout(() => setVisible(false), 2800);
  }, []);
  return { msg, visible, show };
}

export function Toast({ msg, visible }: { msg: string; visible: boolean }) {
  if (!visible) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[#0a0a0a] text-white text-[13px] px-5 py-3 font-medium z-[300] shadow-lg max-w-[90vw] text-center">
      {msg}
    </div>
  );
}

// ── Modal ─────────────────────────────────────────────────────

export function Modal({
  title, subtitle, onClose, children, size = "md", footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const width = size === "sm" ? "sm:max-w-sm" : size === "lg" ? "sm:max-w-3xl" : "sm:max-w-xl";
  return (
    <div className="fixed inset-0 z-[200] bg-black/60 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`bg-white w-full ${width} max-h-[92vh] flex flex-col shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-[#e5e5e5] flex-shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-[#0a0a0a] text-[15px] tracking-[-0.01em]">{title}</h3>
            {subtitle && <p className="text-[12px] text-[#6b6b6b] mt-0.5 truncate">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="w-7 h-7 flex items-center justify-center text-[#6b6b6b] hover:text-[#0a0a0a] transition-colors flex-shrink-0">
            <X size={16} />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 px-5 sm:px-6 py-5">{children}</div>
        {footer && <div className="px-5 sm:px-6 py-4 border-t border-[#e5e5e5] flex-shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

// ── Confirmación de acciones destructivas ─────────────────────

export function ConfirmModal({
  title, message, confirmLabel, onConfirm, onClose, danger = true,
}: {
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
  danger?: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const run = async () => {
    setLoading(true);
    try { await onConfirm(); } finally { setLoading(false); }
  };
  return (
    <div className="fixed inset-0 z-[250] bg-black/60 flex items-center justify-center p-4" onClick={() => !loading && onClose()}>
      <div role="alertdialog" aria-modal="true" aria-label={title} className="bg-white w-full max-w-sm p-6 text-center" onClick={(e) => e.stopPropagation()}>
        <div className={`w-12 h-12 ${danger ? "bg-red-100" : "bg-amber-100"} rounded-full flex items-center justify-center mx-auto mb-4`}>
          <AlertTriangle size={22} className={danger ? "text-red-600" : "text-amber-600"} />
        </div>
        <h3 className="font-bold text-[#0a0a0a] text-[15px] mb-2">{title}</h3>
        <div className="text-[12px] text-[#6b6b6b] mb-6">{message}</div>
        <div className="flex gap-3">
          <button onClick={onClose} disabled={loading} className="flex-1 h-10 border border-[#e5e5e5] text-[11px] font-semibold text-[#6b6b6b] hover:border-[#0a0a0a] transition-colors uppercase tracking-wide">
            Volver
          </button>
          <button
            onClick={run}
            disabled={loading}
            className={`flex-1 h-10 text-white text-[11px] font-bold uppercase tracking-wide transition-colors disabled:opacity-60 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-[#0a0a0a] hover:bg-[#1a1a1a]"}`}
          >
            {loading ? <Loader2 size={14} className="animate-spin mx-auto" /> : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Estados ───────────────────────────────────────────────────

const ESTADOS: Record<EstadoPersona, { label: string; cls: string; icon: React.ReactNode }> = {
  pendiente: { label: "Pendiente de completar", cls: "bg-amber-50 text-amber-700 border-amber-300", icon: <Clock size={11} /> },
  completado: { label: "Completado", cls: "bg-green-100 text-green-800 border-green-300", icon: <CheckCircle size={11} /> },
  existente: { label: "Propietario existente vinculado", cls: "bg-blue-50 text-blue-700 border-blue-200", icon: <Link2 size={11} /> },
  incompleto: { label: "Datos incompletos", cls: "bg-amber-50 text-amber-700 border-amber-300", icon: <AlertTriangle size={11} /> },
  vencida: { label: "Enlace vencido", cls: "bg-red-50 text-red-700 border-red-300", icon: <XCircle size={11} /> },
  cancelada: { label: "Cancelada", cls: "bg-[#f7f7f6] text-[#6b6b6b] border-[#e5e5e5]", icon: <Ban size={11} /> },
};

export function EstadoBadge({ estado, label }: { estado: EstadoPersona; label?: string }) {
  const e = ESTADOS[estado];
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-bold tracking-wide px-2 py-0.5 border whitespace-nowrap ${e.cls}`}>
      {e.icon} {label || e.label}
    </span>
  );
}

export function TipoBadge({ tipo }: { tipo: "propietario" | "inquilino" }) {
  return (
    <span className={`text-[9px] font-bold tracking-wide uppercase px-2 py-0.5 border ${
      tipo === "propietario" ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "border-[#e5e5e5] text-[#6b6b6b]"
    }`}>
      {tipo === "propietario" ? "Propietario" : "Inquilino"}
    </span>
  );
}

export function diasRestantes(iso: string): string {
  const d = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  if (d < 0) return "Vencida";
  if (d === 0) return "Vence hoy";
  return `Vence en ${d} día${d !== 1 ? "s" : ""}`;
}

// ── Buscador ──────────────────────────────────────────────────

export function SearchInput({
  value, onChange, placeholder, autoFocus,
}: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  return (
    <div className="relative flex-1 min-w-[200px]">
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#a3a3a3]" />
      <input
        type="search"
        placeholder={placeholder}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-10 pl-9 pr-3 border border-[#e5e5e5] bg-white text-[13px] focus:border-[#0a0a0a] focus:outline-none"
      />
    </div>
  );
}

// ── Acciones del enlace de una solicitud ──────────────────────

export function LinkActions({
  sol, notify, onRegenerar, onCancelar, compact = false,
}: {
  sol: Solicitud;
  notify: (m: string) => void;
  onRegenerar?: () => void;
  onCancelar?: () => void;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const url = buildFichaUrl(sol.id, sol.token);
  const expired = isExpired(sol);
  const activa = sol.estado === "pendiente" && !expired;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      notify("Link copiado al portapapeles");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("No se pudo copiar el link");
    }
  };

  const share = async () => {
    const text = buildShareText(sol);
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "Ficha de datos · Nivel Propiedades", text, url });
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="flex flex-wrap gap-2">
      {activa && (
        <>
          <button onClick={copy} className={copied ? `${btnSm} !border-green-700 !text-green-700` : btnSm}>
            {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? "Copiado" : "Copiar link"}
          </button>
          <a href={`https://wa.me/?text=${encodeURIComponent(buildShareText(sol))}`} target="_blank" rel="noopener noreferrer" className={btnSm}>
            WhatsApp
          </a>
          {!compact && (
            <button onClick={share} className={btnSm}>
              <Share2 size={11} /> Compartir
            </button>
          )}
          {!compact && (
            <a href={url} target="_blank" rel="noopener noreferrer" className={btnSm}>
              <ExternalLink size={11} /> Ver link
            </a>
          )}
        </>
      )}
      {(expired || sol.estado === "cancelada") && onRegenerar && (
        <button onClick={onRegenerar} className={btnSmBlue}>
          <RefreshCw size={11} /> {sol.estado === "cancelada" ? "Reactivar link" : "Regenerar link"}
        </button>
      )}
      {sol.estado === "pendiente" && onCancelar && (
        <button onClick={onCancelar} className={btnSmDanger}>
          <Ban size={11} /> Cancelar
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon: React.ReactNode; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="py-14 px-4 text-center border border-dashed border-[#e5e5e5] bg-white">
      <div className="w-12 h-12 bg-[#f7f7f6] rounded-full flex items-center justify-center mx-auto mb-3 text-[#c0c0c0]">{icon}</div>
      <p className="font-semibold text-[#0a0a0a] text-[14px] mb-1">{title}</p>
      <p className="text-[#a3a3a3] text-[12px]">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function StatCard({ label, value, accent, numColor, icon }: { label: string; value: number; accent: string; numColor: string; icon: React.ReactNode }) {
  return (
    <div className={`bg-white border border-[#e5e5e5] border-l-4 ${accent} px-4 sm:px-5 py-4 flex items-center justify-between gap-3`}>
      <div>
        <p className="text-[10px] font-bold tracking-[0.1em] uppercase text-[#a3a3a3] mb-1">{label}</p>
        <p className={`text-[28px] sm:text-[32px] font-bold leading-none ${numColor}`} style={{ letterSpacing: "-0.04em" }}>{value}</p>
      </div>
      <div className="w-9 h-9 rounded-full bg-[#f7f7f6] flex items-center justify-center flex-shrink-0">{icon}</div>
    </div>
  );
}

// ── Documentos privados ───────────────────────────────────────

/**
 * Enlaces firmados (temporales) para ver documentos del bucket privado.
 * Devuelve un mapa URL guardada → enlace para mostrar.
 */
export function useUrlsFirmadas(urls: (string | null | undefined)[]): Record<string, string> {
  const key = urls.filter(Boolean).join("|");
  const [map, setMap] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    const list = key ? key.split("|") : [];
    if (!list.length) { setMap({}); return; }
    urlsFirmadas(list).then((m) => { if (alive) setMap(m); }).catch(() => {});
    return () => { alive = false; };
  }, [key]);
  return map;
}

/** Fotos del DNI (frente y dorso) con enlace para verlas en tamaño completo. */
export function FotosDni({ frente, dorso, size = "md" }: { frente: string; dorso: string; size?: "md" | "lg" }) {
  const firmadas = useUrlsFirmadas([frente, dorso]);
  const alto = size === "lg" ? "h-32" : "h-20";
  return (
    <div className="flex gap-4 flex-wrap">
      {([["DNI Frente", frente], ["DNI Dorso", dorso]] as const).map(([label, u]) => (
        <div key={label}>
          <p className="text-[9px] font-bold uppercase tracking-wide text-[#a3a3a3] mb-1">{label}</p>
          {!u ? (
            <div className={`${alto} w-32 border border-dashed border-[#e5e5e5] flex items-center justify-center text-[10px] text-[#a3a3a3]`}>Sin cargar</div>
          ) : firmadas[u] ? (
            <a href={firmadas[u]} target="_blank" rel="noopener noreferrer" title={`Ver ${label}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={firmadas[u]} alt={label} className={`${alto} object-contain border border-[#e5e5e5] bg-[#f7f7f6]`} />
            </a>
          ) : (
            <div className={`${alto} w-32 border border-[#e5e5e5] flex items-center justify-center`}><Loader2 size={14} className="animate-spin text-[#a3a3a3]" /></div>
          )}
        </div>
      ))}
    </div>
  );
}
