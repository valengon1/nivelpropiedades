"use client";

import { ErrorRecuperable } from "@/components/layout/ErrorRecuperable";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorRecuperable error={error} reset={reset} />;
}
