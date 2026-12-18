"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import { Check, ChevronLeft, ChevronRight, Loader2, AlertTriangle, Clock } from "lucide-react";
import { buildWhatsappLink } from "@/lib/utils";
import {
  type Solicitud,
  type FichaPersona,
  type FormStep,
  STEP_LABELS,
  EMPTY_FICHA_PERSONA,
  getFormSteps,
} from "@/types/solicitud";
import {
  getFichaPublica,
  guardarFichaPublica,
  finalizarFichaPublica,
  uploadDniImage,
  uploadPdf,
  errorMessage,
} from "@/lib/solicitudes";
import { validateStep } from "@/lib/fichaValidation";
import { generateSolicitudPdf } from "@/lib/pdfGenerator";
import {
  StepPersonal,
  StepDomicilio,
  StepLaboral,
  StepHabitacional,
  StepDocumentacion,
  StepRevision,
} from "./FichaSteps";

// ── Helpers ───────────────────────────────────────────────────

const LS_KEY = (id: number) => `ficha_draft_${id}`;

function saveDraft(solicitudId: number, data: Record<number, FichaPersona>, persona: number, step: FormStep) {
  try {
    localStorage.setItem(LS_KEY(solicitudId), JSON.stringify({ data, persona, step }));
  } catch {}
}

function loadDraft(solicitudId: number): { data: Record<number, FichaPersona>; persona: number; step: FormStep } | null {
  try {
    const raw = localStorage.getItem(LS_KEY(solicitudId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function clearDraft(solicitudId: number) {
  try { localStorage.removeItem(LS_KEY(solicitudId)); } catch {}
}

// ── Componente principal ──────────────────────────────────────

type Screen = "loading" | "not_found" | "expired" | "completed" | "welcome" | "form" | "declaration" | "generating" | "done";

export function FichaFormWrapper() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [solicitud, setSolicitud] = useState<Solicitud | null>(null);
  const [token, setToken] = useState("");
  const [fichas, setFichas] = useState<Record<number, FichaPersona>>({});
  const [currentPersona, setCurrentPersona] = useState(1);
  const [currentStep, setCurrentStep] = useState<FormStep>("personal");
  const [dniUploading, setDniUploading] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [declaration, setDeclaration] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const savedRef = useRef(false);
  // Fotos del DNI recién procesadas (URL guardada → imagen local), para
  // armar el PDF sin volver a descargarlas: el bucket es privado.
  const fotosLocales = useRef<Record<string, string>>({});

  // ── Carga inicial ─────────────────────────────────────────
  useEffect(() => {
    const init = async () => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      const pathParts = window.location.pathname.split("/").filter(Boolean);
      const lastSegment = pathParts[pathParts.length - 1];
      // En localhost el link tiene formato /ficha/index?id=152&t=TOKEN
      // En producción tiene formato /ficha/152?t=TOKEN
      const rawId = lastSegment === "index" ? (params.get("id") || "") : lastSegment;
      const id = parseInt(rawId, 10);
      const token = params.get("t") || "";

      if (!id || isNaN(id) || !token) { setScreen("not_found"); return; }

      // El backend valida id + token y sólo devuelve los datos de esta solicitud.
      const result = await getFichaPublica(id, token);
      if (!result) { setScreen("not_found"); return; }
      const sol = result.solicitud;

      if (sol.estado === "completada") { setSolicitud(sol); setScreen("completed"); return; }
      if (sol.estado === "cancelada") { setScreen("not_found"); return; }
      if (sol.estado !== "pendiente") { setSolicitud(sol); setScreen("expired"); return; }

      setSolicitud(sol);
      setToken(token);
      const steps = getFormSteps(sol.tipo);

      // Fichas ya guardadas
      const existingFichas: Record<number, FichaPersona> = {};
      result.fichas.forEach((f) => { existingFichas[f.numero_persona] = f; });

      // Cargar draft local (descartar pasos que no existen en este formulario)
      const rawDraft = loadDraft(id);
      const draft = rawDraft && steps.includes(rawDraft.step) ? rawDraft : null;

      // Merge: DB toma precedencia para completadas, draft para en-progreso
      const merged: Record<number, FichaPersona> = {};
      for (let i = 1; i <= sol.cantidad_personas; i++) {
        const dbF = existingFichas[i];
        const draftF = draft?.data?.[i];
        if (dbF?.completada) {
          merged[i] = dbF;
        } else if (draftF) {
          merged[i] = { ...(dbF || EMPTY_FICHA_PERSONA(id, i)), ...draftF };
        } else {
          merged[i] = dbF || EMPTY_FICHA_PERSONA(id, i);
        }
      }
      setFichas(merged);

      // Determinar persona y paso a continuar
      if (draft && !existingFichas[draft.persona]?.completada) {
        setCurrentPersona(draft.persona);
        setCurrentStep(draft.step);
      } else {
        // Encontrar primera persona no completada
        let nextPersona = 1;
        for (let i = 1; i <= sol.cantidad_personas; i++) {
          if (!merged[i]?.completada) { nextPersona = i; break; }
        }
        setCurrentPersona(nextPersona);
        setCurrentStep("personal");
      }

      const allDone = Object.values(merged).every((f) => f.completada);
      if (allDone) {
        setScreen("declaration");
      } else {
        setScreen("welcome");
      }
    };
    init();
  }, []);

  const currentFicha = fichas[currentPersona] || EMPTY_FICHA_PERSONA(solicitud?.id || 0, currentPersona);
  const tipo = solicitud?.tipo || "inquilino";
  const steps = getFormSteps(tipo);
  const esPropietario = tipo === "propietario";

  const guardar = useCallback(
    (persona: number, ficha: Partial<FichaPersona>) =>
      guardarFichaPublica(solicitud!.id, token, solicitud!.tipo, persona, ficha),
    [solicitud, token]
  );

  const updateFicha = useCallback((changes: Partial<FichaPersona>) => {
    setFichas((prev) => {
      const updated = { ...prev, [currentPersona]: { ...currentFicha, ...changes } };
      if (solicitud) saveDraft(solicitud.id, updated, currentPersona, currentStep);
      return updated;
    });
  }, [currentPersona, currentFicha, currentStep, solicitud]);

  // ── DNI upload ────────────────────────────────────────────
  const handleDniUpload = async (tipo: "frente" | "dorso", blob: Blob, preview: string) => {
    if (!solicitud) return;
    setDniUploading((p) => ({ ...p, [tipo]: true }));
    try {
      const url = await uploadDniImage(solicitud.id, currentPersona, tipo, blob);
      fotosLocales.current[url] = preview;
      const key = tipo === "frente" ? "dni_frente_url" : "dni_dorso_url";
      updateFicha({ [key]: url });
      setSubmitError("");
      // Guardar en Supabase inmediatamente (si falla, se guarda al avanzar)
      await guardar(currentPersona, { ...currentFicha, [key]: url }).catch(() => {});
    } catch {
      setSubmitError("No se pudo subir la foto. Revisá tu conexión y volvé a cargarla.");
    } finally {
      setDniUploading((p) => ({ ...p, [tipo]: false }));
    }
  };

  // ── Navegación ────────────────────────────────────────────
  const stepIndex = Math.max(0, steps.indexOf(currentStep));

  const validateCurrentStep = (): string => validateStep(currentStep, currentFicha);


  const goNext = async () => {
    const error = validateCurrentStep();
    if (error) { setSubmitError(error); return; }
    setSubmitError("");

    if (currentStep === "revision") {
      // Guardar persona como completada
      setSaving(true);
      try {
        await guardar(currentPersona, {
          ...currentFicha,
          completada: true,
          paso_completado: steps.length,
        });
        setFichas((prev) => ({
          ...prev,
          [currentPersona]: { ...prev[currentPersona], completada: true },
        }));

        if (currentPersona < (solicitud?.cantidad_personas || 1)) {
          const next = currentPersona + 1;
          setCurrentPersona(next);
          setCurrentStep("personal");
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
          clearDraft(solicitud!.id);
          setScreen("declaration");
        }
      } catch (e) {
        setSubmitError(errorMessage(e, "Error al guardar. Intentá de nuevo."));
      } finally {
        setSaving(false);
      }
      return;
    }

    // Autoguardar paso actual en Supabase
    setSaving(true);
    try {
      await guardar(currentPersona, { ...currentFicha, paso_completado: stepIndex + 1 });
    } catch {}
    setSaving(false);

    const nextStep = steps[stepIndex + 1];
    setCurrentStep(nextStep);
    if (solicitud) saveDraft(solicitud.id, fichas, currentPersona, nextStep);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const goBack = () => {
    setSubmitError("");
    if (currentStep === "personal" && currentPersona > 1) {
      setCurrentPersona((p) => p - 1);
      setCurrentStep("revision");
    } else if (stepIndex > 0) {
      const prev = steps[stepIndex - 1];
      setCurrentStep(prev);
      if (solicitud) saveDraft(solicitud.id, fichas, currentPersona, prev);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ── Finalizar ─────────────────────────────────────────────
  const handleFinalizar = async () => {
    if (!declaration) { setSubmitError("Debe aceptar la declaración para continuar."); return; }
    if (!solicitud || savedRef.current) return;
    savedRef.current = true;
    setGeneratingPdf(true);
    setScreen("generating");
    try {
      const fichasArray = Object.values(fichas).sort((a, b) => a.numero_persona - b.numero_persona);
      // El PDF es un respaldo: si no se puede generar o subir, la solicitud se
      // completa igual (el panel puede generarlo después con los datos guardados).
      let pdfUrl: string | null = null;
      try {
        const pdfBlob = await generateSolicitudPdf(
          { ...solicitud, fecha_completada: new Date().toISOString() },
          fichasArray,
          fotosLocales.current
        );
        pdfUrl = await uploadPdf(solicitud.id, pdfBlob);
      } catch {}
      await finalizarFichaPublica(solicitud.id, token, pdfUrl);
      clearDraft(solicitud.id);
      setScreen("done");
    } catch (e) {
      savedRef.current = false;
      setSubmitError(errorMessage(e, "Error al enviar la solicitud. Intentá de nuevo."));
      setScreen("declaration");
    } finally {
      setGeneratingPdf(false);
    }
  };

  // ── Renders de pantalla ───────────────────────────────────

  if (screen === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f7f6]">
        <Loader2 size={32} className="animate-spin text-[#0a0a0a]" />
      </div>
    );
  }

  if (screen === "not_found") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f7f7f6] px-5 text-center">
        <AlertTriangle size={40} className="text-[#a3a3a3] mb-4" />
        <h1 className="text-xl font-bold text-[#0a0a0a] mb-2">Solicitud no encontrada</h1>
        <p className="text-[14px] text-[#6b6b6b] max-w-sm">
          El enlace utilizado no es válido. Por favor solicitá un nuevo enlace a la inmobiliaria.
        </p>
      </div>
    );
  }

  if (screen === "expired") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f7f7f6] px-5 text-center">
        <Clock size={40} className="text-amber-500 mb-4" />
        <h1 className="text-xl font-bold text-[#0a0a0a] mb-2">Esta solicitud ha vencido</h1>
        <p className="text-[14px] text-[#6b6b6b] max-w-sm">
          Por favor solicitá un nuevo enlace a la inmobiliaria para continuar.
        </p>
      </div>
    );
  }

  if (screen === "completed") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f7f7f6] px-5 text-center">
        <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mb-5">
          <Check size={28} className="text-green-700" />
        </div>
        <h1 className="text-xl font-bold text-[#0a0a0a] mb-2">Solicitud completada con éxito</h1>
        <p className="text-[14px] text-[#6b6b6b] max-w-sm">
          La información ya fue enviada a Nivel Propiedades.
          <br />No es necesario realizar ninguna acción adicional.
        </p>
        <a
          href={buildWhatsappLink("Hola, acabo de completar mi ficha de datos. Quedo a disposición.")}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 flex items-center gap-2 px-5 h-11 bg-[#25d366] text-white text-[13px] font-semibold rounded-full hover:bg-[#1ebe5d] transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
            <path d="M12 0C5.373 0 0 5.373 0 12c0 2.136.559 4.14 1.535 5.875L.057 23.25a.75.75 0 0 0 .923.923l5.375-1.478A11.944 11.944 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.75a9.694 9.694 0 0 1-4.94-1.352l-.354-.21-3.668 1.008 1.008-3.668-.21-.354A9.694 9.694 0 0 1 2.25 12C2.25 6.615 6.615 2.25 12 2.25S21.75 6.615 21.75 12 17.385 21.75 12 21.75z"/>
          </svg>
          Avisar por WhatsApp
        </a>
      </div>
    );
  }

  if (screen === "done") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f7f7f6] px-5 text-center">
        <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mb-5">
          <Check size={28} className="text-green-700" />
        </div>
        <h1 className="text-2xl font-bold text-[#0a0a0a] mb-3" style={{ letterSpacing: "-0.03em" }}>
          ¡Solicitud enviada con éxito!
        </h1>
        <p className="text-[14px] text-[#6b6b6b] max-w-sm">
          La información ya fue enviada a Nivel Propiedades.
          <br />No es necesario realizar ninguna acción adicional.
        </p>
        <a
          href={buildWhatsappLink("Hola, acabo de completar mi ficha de datos. Quedo a disposición.")}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 flex items-center gap-2 px-5 h-11 bg-[#25d366] text-white text-[13px] font-semibold rounded-full hover:bg-[#1ebe5d] transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
            <path d="M12 0C5.373 0 0 5.373 0 12c0 2.136.559 4.14 1.535 5.875L.057 23.25a.75.75 0 0 0 .923.923l5.375-1.478A11.944 11.944 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.75a9.694 9.694 0 0 1-4.94-1.352l-.354-.21-3.668 1.008 1.008-3.668-.21-.354A9.694 9.694 0 0 1 2.25 12C2.25 6.615 6.615 2.25 12 2.25S21.75 6.615 21.75 12 17.385 21.75 12 21.75z"/>
          </svg>
          Avisar por WhatsApp
        </a>
      </div>
    );
  }

  if (screen === "generating") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#f7f7f6] px-5 text-center">
        <Loader2 size={36} className="animate-spin text-[#0a0a0a] mb-5" />
        <h2 className="text-lg font-bold text-[#0a0a0a] mb-2">Generando ficha…</h2>
        <p className="text-[13px] text-[#6b6b6b]">
          Estamos preparando el PDF con toda la información.
        </p>
      </div>
    );
  }

  if (!solicitud) return null;

  // ─ Barra de progreso ─────────────────────────────────────
  const progressPct = Math.round(((currentPersona - 1) / solicitud.cantidad_personas) * 100);
  const stepPct = Math.round((stepIndex / (steps.length - 1)) * 100);

  const Header = () => (
    <div className="bg-white border-b border-[#e8e8e4] sticky top-0 z-10">
      <div className="max-w-lg mx-auto px-4 py-3">
        <div className="flex items-center justify-between mb-2">
          <div className="relative h-8 w-24">
            <Image src="/logo-header.png" alt="Nivel Propiedades" fill className="object-contain object-left" />
          </div>
          {screen === "form" && (
            <span className="text-[11px] font-bold text-[#6b6b6b] tracking-[0.07em] uppercase">
              {esPropietario ? "Propietario" : `Persona ${currentPersona} de ${solicitud.cantidad_personas}`}
            </span>
          )}
        </div>
        {screen === "form" && (
          <>
            <div className="w-full h-1 bg-[#e8e8e4] rounded-full">
              <div
                className="h-1 bg-[#0a0a0a] rounded-full transition-all duration-500"
                style={{ width: `${progressPct + (stepPct / solicitud.cantidad_personas)}%` }}
              />
            </div>
            <div className="flex items-center justify-between mt-1.5">
              <span className="text-[10px] text-[#a3a3a3]">{STEP_LABELS[currentStep]}</span>
              <span className="text-[10px] text-[#a3a3a3]">
                Paso {stepIndex + 1} de {steps.length}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );

  // ─ Pantalla bienvenida ────────────────────────────────────
  if (screen === "welcome") {
    return (
      <div className="min-h-screen bg-[#f7f7f6] flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-lg">
          <div className="bg-white border border-[#e8e8e4] p-8 text-center">
            <div className="mb-6">
              <div className="relative h-12 w-40 mx-auto mb-4">
                <Image src="/logo-header.png" alt="Nivel Propiedades" fill className="object-contain" />
              </div>
              <h1 className="text-2xl font-bold text-[#0a0a0a] mb-2" style={{ letterSpacing: "-0.03em" }}>
                {esPropietario ? "Ficha de Datos del Propietario" : "Ficha de Datos Personales"}
              </h1>
              <p className="text-[13px] text-[#6b6b6b] font-medium">
                {solicitud.direccion}
              </p>
            </div>

            <div className="mb-8 p-4 bg-amber-50 border border-amber-200 text-left rounded-sm">
              <p className="text-[13px] text-amber-900 font-semibold mb-2">Importante:</p>
              {esPropietario ? (
                <ul className="text-[12px] text-amber-800 space-y-1 list-disc list-inside">
                  <li>Tenga a mano su DNI (frente y dorso) y su CUIT/CUIL.</li>
                  <li>Puede sacar las fotos del DNI con el celular o elegirlas de la galería.</li>
                  <li>La carga demora aproximadamente 3 minutos.</li>
                  <li>Los datos son exclusivos para gestión inmobiliaria.</li>
                </ul>
              ) : (
                <ul className="text-[12px] text-amber-800 space-y-1 list-disc list-inside">
                  <li>Tenga a mano el DNI (frente y dorso) de todas las personas.</li>
                  <li>La carga demora aproximadamente entre 3 y 5 minutos por persona.</li>
                  <li>Los datos son exclusivos para gestión inmobiliaria.</li>
                </ul>
              )}
            </div>

            {solicitud.cantidad_personas > 1 && (
              <div className="mb-6 text-[12px] text-[#6b6b6b]">
                Esta solicitud incluye{" "}
                <strong className="text-[#0a0a0a]">{solicitud.cantidad_personas} personas</strong>.
                Completará una ficha por cada una.
              </div>
            )}

            <button
              onClick={() => setScreen("form")}
              className="w-full h-12 bg-[#0a0a0a] text-white font-bold text-[13px] tracking-[0.05em] uppercase hover:bg-[#1a1a1a] transition-colors"
            >
              Comenzar
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─ Pantalla declaración final ─────────────────────────────
  if (screen === "declaration") {
    return (
      <div className="min-h-screen bg-[#f7f7f6]">
        <Header />
        <div className="max-w-lg mx-auto px-5 py-8">
          <h2 className="text-xl font-bold text-[#0a0a0a] mb-1" style={{ letterSpacing: "-0.03em" }}>
            Declaración final
          </h2>
          <p className="text-[13px] text-[#6b6b6b] mb-6">
            Revisá el resumen antes de enviar.
          </p>

          {Object.values(fichas)
            .sort((a, b) => a.numero_persona - b.numero_persona)
            .map((f) => (
              <div key={f.numero_persona} className="bg-white border border-[#e8e8e4] p-4 mb-3 flex items-center gap-3">
                <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0">
                  <Check size={15} className="text-green-700" />
                </div>
                <div>
                  <p className="text-[13px] font-semibold text-[#0a0a0a]">
                    {`${f.nombre} ${f.apellido}`.trim() || `Persona ${f.numero_persona}`}
                  </p>
                  <p className="text-[11px] text-[#6b6b6b]">DNI {f.dni}</p>
                </div>
              </div>
            ))}

          <div className="mt-6 mb-6">
            <label className="flex gap-4 cursor-pointer">
              <input
                type="checkbox"
                checked={declaration}
                onChange={(e) => setDeclaration(e.target.checked)}
                className="w-5 h-5 flex-shrink-0 mt-0.5 accent-[#0a0a0a]"
              />
              <span className="text-[13px] text-[#0a0a0a]">
                Declaro que los datos ingresados son correctos y los presento a efectos de la operación inmobiliaria.
              </span>
            </label>
          </div>

          {submitError && (
            <p className="mb-4 text-[12px] text-red-600 font-medium">{submitError}</p>
          )}

          <button
            onClick={handleFinalizar}
            disabled={!declaration || generatingPdf}
            className="w-full h-12 bg-[#0a0a0a] text-white font-bold text-[13px] tracking-[0.05em] uppercase hover:bg-[#1a1a1a] transition-colors disabled:opacity-40"
          >
            {generatingPdf ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin" /> Procesando…
              </span>
            ) : (
              "Finalizar solicitud"
            )}
          </button>
        </div>
      </div>
    );
  }

  // ─ Formulario por paso ────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#f7f7f6]">
      <Header />
      <div className="max-w-lg mx-auto px-4 py-6 pb-28">
        {/* Título del paso */}
        <div className="mb-5">
          <h2 className="text-xl font-bold text-[#0a0a0a]" style={{ letterSpacing: "-0.03em" }}>
            {STEP_LABELS[currentStep]}
          </h2>
          {solicitud.cantidad_personas > 1 && (
            <p className="text-[12px] text-[#6b6b6b] mt-1">
              Persona {currentPersona} · {currentFicha.nombre || `Sin nombre aún`}
            </p>
          )}
        </div>

        {/* Contenido del paso */}
        {currentStep === "personal" && <StepPersonal ficha={currentFicha} onChange={updateFicha} />}
        {currentStep === "domicilio" && <StepDomicilio ficha={currentFicha} onChange={updateFicha} />}
        {currentStep === "laboral" && <StepLaboral ficha={currentFicha} onChange={updateFicha} />}
        {currentStep === "habitacional" && <StepHabitacional ficha={currentFicha} onChange={updateFicha} />}
        {currentStep === "documentacion" && (
          <StepDocumentacion ficha={currentFicha} onUpload={handleDniUpload} uploading={dniUploading} previews={fotosLocales.current} />
        )}
        {currentStep === "revision" && <StepRevision ficha={currentFicha} tipo={tipo} previews={fotosLocales.current} />}

        {/* Error */}
        {submitError && (
          <div className="mt-4 px-4 py-3 bg-red-50 border border-red-200 text-[12px] text-red-700 font-medium">
            {submitError}
          </div>
        )}
      </div>

      {/* Barra inferior fija */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-[#e8e8e4] z-10">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center gap-3">
          <button
            type="button"
            onClick={goBack}
            disabled={currentStep === "personal" && currentPersona === 1}
            className="flex items-center gap-1.5 h-11 px-4 border border-[#e8e8e4] text-[12px] font-semibold text-[#6b6b6b] hover:border-[#0a0a0a] hover:text-[#0a0a0a] transition-colors disabled:opacity-30"
          >
            <ChevronLeft size={15} />
            Anterior
          </button>
          <button
            type="button"
            onClick={goNext}
            disabled={saving}
            className="flex-1 flex items-center justify-center gap-2 h-11 bg-[#0a0a0a] text-white text-[12px] font-bold tracking-[0.05em] uppercase hover:bg-[#1a1a1a] transition-colors disabled:opacity-60"
          >
            {saving ? (
              <><Loader2 size={14} className="animate-spin" /> Guardando…</>
            ) : currentStep === "revision" ? (
              <><Check size={14} /> {currentPersona < solicitud.cantidad_personas ? "Confirmar y continuar" : "Confirmar y enviar"}</>
            ) : (
              <>Siguiente <ChevronRight size={15} /></>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
