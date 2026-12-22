"use client";

import { useEffect } from "react";

const CLAVE_RECARGA = "recarga-por-version-nueva";

/** Errores típicos de una pestaña abierta con una versión anterior del sitio. */
function esVersionVieja(error: Error) {
  return /ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Importing a module script failed/i
    .test(`${error?.name ?? ""} ${error?.message ?? ""}`);
}

/**
 * Pantalla de error en lugar del mensaje genérico de Next.
 * Si el error es porque se publicó una versión nueva mientras la página estaba
 * abierta, recarga sola (una vez cada 30 s como máximo, para no entrar en bucle).
 * Usa estilos en línea porque puede mostrarse sin la hoja de estilos del sitio.
 */
export function ErrorRecuperable({ error, reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  const versionVieja = esVersionVieja(error);

  useEffect(() => {
    console.error(error);
    if (!versionVieja) return;
    try {
      const ultima = Number(sessionStorage.getItem(CLAVE_RECARGA) || 0);
      if (Date.now() - ultima > 30_000) {
        sessionStorage.setItem(CLAVE_RECARGA, String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  }, [error, versionVieja]);

  const detalle = [error?.name, error?.message, error?.digest && `digest ${error.digest}`].filter(Boolean).join(" · ");

  return (
    <div style={{ minHeight: "70vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "Inter, Arial, sans-serif", color: "#0a0a0a" }}>
      <div style={{ maxWidth: 440, width: "100%", border: "1px solid #e5e5e5", background: "#fff", padding: 28, textAlign: "center" }}>
        <p style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
          {versionVieja ? "Hay una versión nueva del sitio" : "Algo no cargó bien"}
        </p>
        <p style={{ fontSize: 14, color: "#6b6b6b", marginBottom: 20 }}>
          {versionVieja ? "Estamos recargando la página…" : "Recargá la página para seguir. Tus datos no se pierden."}
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{ background: "#0a0a0a", color: "#fff", border: 0, padding: "11px 22px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
        >
          Recargar
        </button>
        {reset && !versionVieja && (
          <button
            onClick={() => reset()}
            style={{ marginLeft: 8, background: "#fff", color: "#0a0a0a", border: "1px solid #e5e5e5", padding: "10px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
          >
            Reintentar
          </button>
        )}
        {detalle && (
          <p style={{ marginTop: 20, fontSize: 11, color: "#a3a3a3", wordBreak: "break-word" }}>
            Detalle técnico: {detalle}
          </p>
        )}
      </div>
    </div>
  );
}
