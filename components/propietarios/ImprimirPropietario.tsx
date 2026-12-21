"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ESTADO_CIVIL_LABELS } from "@/types/solicitud";
import { type Propietario, propietarioNombre } from "@/types/propietario";
import { urlsFirmadas } from "@/lib/solicitudes";

export interface PropiedadImpresa {
  etiqueta: string;
  desde: string;
}

const ROOT_ID = "ficha-imprimible";
const BODY_CLASS = "imprimiendo-ficha";

/** Espera a que una imagen termine de cargar (o falle) para no imprimir huecos. */
function precargar(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    const fin = () => resolve();
    img.onload = fin;
    img.onerror = fin;
    setTimeout(fin, 10_000);
    img.src = src;
  });
}

/**
 * Hoja imprimible (A4) con la ficha del propietario. Se monta fuera de la
 * app (portal en <body>) y solo se ve al imprimir: los estilos @media print
 * de globals.css ocultan todo lo demás. Al estar lista abre el diálogo de
 * impresión del navegador (desde ahí también se puede "Guardar como PDF").
 */
export function ImprimirPropietario({
  p,
  propiedades,
  onListo,
}: {
  p: Propietario;
  propiedades: PropiedadImpresa[];
  onListo: () => void;
}) {
  const [fotos, setFotos] = useState<Record<string, string> | null>(null);

  // Firmar las fotos del DNI (el bucket es privado) y precargarlas.
  useEffect(() => {
    let vivo = true;
    const urls = [p.dni_frente_url, p.dni_dorso_url].filter(Boolean);
    (async () => {
      let firmadas: Record<string, string> = {};
      try {
        if (urls.length) firmadas = await urlsFirmadas(urls);
      } catch {
        firmadas = {};
      }
      await Promise.all([...Object.values(firmadas), "/logo-header.png"].map(precargar));
      if (vivo) setFotos(firmadas);
    })();
    return () => { vivo = false; };
  }, [p.dni_frente_url, p.dni_dorso_url]);

  useEffect(() => {
    document.body.classList.add(BODY_CLASS);
    return () => document.body.classList.remove(BODY_CLASS);
  }, []);

  // Con todo cargado, abrir el diálogo de impresión.
  useEffect(() => {
    if (!fotos) return;
    const t = setTimeout(() => {
      onListo();
      window.print();
    }, 100);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fotos]);

  const ec = ESTADO_CIVIL_LABELS[p.estado_civil as keyof typeof ESTADO_CIVIL_LABELS] || "";
  const domicilio = [p.dom_calle, p.dom_numero, p.dom_piso && `Piso ${p.dom_piso}`, p.dom_depto && `Dto. ${p.dom_depto}`]
    .filter(Boolean).join(" ");
  const nacimiento = p.fecha_nacimiento ? new Date(p.fecha_nacimiento + "T00:00:00").toLocaleDateString("es-AR") : "";
  const conConyuge = p.estado_civil === "casado" || p.estado_civil === "union_convivencial";
  const hoy = new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });

  const fila = (label: string, value: string) => (
    <tr key={label}>
      <th>{label}</th>
      <td>{value || "—"}</td>
    </tr>
  );

  const foto = (label: string, url: string) => (
    <figure>
      <figcaption>{label}</figcaption>
      {url && fotos?.[url] ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fotos[url]} alt={label} />
      ) : (
        <div className="fi-sin-foto">{url ? "No se pudo cargar la foto" : "Sin cargar"}</div>
      )}
    </figure>
  );

  return createPortal(
    <div id={ROOT_ID} aria-hidden="true">
      <header className="fi-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-header.png" alt="Nivel Propiedades" className="fi-logo" />
        <div className="fi-header-der">
          <p className="fi-titulo">Ficha del propietario</p>
          <p className="fi-meta">Impresa el {hoy}</p>
        </div>
      </header>

      <div className="fi-nombre">
        <h1>{propietarioNombre(p)}</h1>
        <p>DNI {p.dni || "—"}{p.cuit_cuil && ` · CUIT/CUIL ${p.cuit_cuil}`}</p>
      </div>

      <div className="fi-columnas">
        <section>
          <h2>Datos personales</h2>
          <table>
            <tbody>
              {fila("Nombre", p.nombre)}
              {fila("Apellido", p.apellido)}
              {fila("DNI", p.dni)}
              {fila("CUIT / CUIL", p.cuit_cuil)}
              {fila("Fecha de nacimiento", nacimiento)}
              {fila("Lugar de nacimiento", p.lugar_nacimiento)}
              {fila("Nacionalidad", p.nacionalidad)}
              {fila("Profesión", p.profesion)}
              {fila("Estado civil", ec)}
              {conConyuge && fila("Cónyuge", `${p.nombre_conyuge} ${p.apellido_conyuge}`.trim())}
            </tbody>
          </table>
        </section>
        <section>
          <h2>Domicilio y contacto</h2>
          <table>
            <tbody>
              {fila("Domicilio", domicilio)}
              {fila("Localidad", p.dom_localidad)}
              {fila("Provincia", p.dom_provincia)}
              {fila("Código postal", p.dom_cp)}
              {fila("Teléfono", p.telefono_particular)}
              {fila("Celular", p.celular)}
              {fila("Email", p.email)}
            </tbody>
          </table>
        </section>
      </div>

      <section>
        <h2>Propiedades</h2>
        {propiedades.length === 0 ? (
          <p className="fi-vacio">No tiene propiedades vinculadas.</p>
        ) : (
          <table>
            <tbody>
              {propiedades.map((pr, i) => (
                <tr key={i}>
                  <td>{pr.etiqueta}</td>
                  <td className="fi-desde">{pr.desde && `desde ${pr.desde}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="fi-doc">
        <h2>Documento de identidad</h2>
        <div className="fi-fotos">
          {foto("Frente", p.dni_frente_url)}
          {foto("Dorso", p.dni_dorso_url)}
        </div>
      </section>

      <footer className="fi-footer">
        Nivel Propiedades · Documento para uso exclusivo de la inmobiliaria · Contiene datos personales
      </footer>
    </div>,
    document.body,
  );
}
