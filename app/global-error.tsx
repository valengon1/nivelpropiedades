"use client";

import { ErrorRecuperable } from "@/components/layout/ErrorRecuperable";

// Reemplaza al layout cuando el error ocurre en él: necesita su propio <html>.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="es">
      <body style={{ margin: 0, background: "#f7f7f6" }}>
        <ErrorRecuperable error={error} reset={reset} />
      </body>
    </html>
  );
}
