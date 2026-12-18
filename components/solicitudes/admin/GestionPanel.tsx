"use client";

import { GestionProvider, type Vista } from "./GestionContext";
import { Toast, useToast } from "./ui";
import { AdminSolicitudes } from "../AdminSolicitudes";
import { AdminPropietarios } from "@/components/propietarios/AdminPropietarios";

/**
 * Contenedor de las pestañas "Solicitudes de datos" y "Propietarios".
 * Mantiene los datos cargados al pasar de una a otra (p. ej. de una propiedad
 * a la ficha de su propietario y de vuelta).
 */
export function GestionPanel({
  vista, onVistaChange, adminEmail,
}: {
  vista: Vista;
  onVistaChange: (v: Vista) => void;
  adminEmail?: string;
}) {
  const { msg, visible, show } = useToast();
  return (
    <GestionProvider vista={vista} onVistaChange={onVistaChange} adminEmail={adminEmail} notify={show}>
      {vista === "solicitudes" ? <AdminSolicitudes /> : <AdminPropietarios />}
      <Toast msg={msg} visible={visible} />
    </GestionProvider>
  );
}
