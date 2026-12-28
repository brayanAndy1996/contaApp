"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, type ReactNode } from "react";
import { MENSAJES_VENTAS as M } from "../../lib/ventas";
import { Button } from "../ui";

// Grupo plegable «Exportación, IVAP y descuentos» del alta y de «Corregir montos» (spec 060a, R-6). Plegado, los campos
// siguen en la página con `hidden`: lo que tienen se envía igual. Quien lo usa decide si empieza abierto.

export function GrupoOpcionales({
  abierto,
  alAlternar,
  children,
}: {
  abierto: boolean;
  alAlternar: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const Icono = abierto ? ChevronDown : ChevronRight;
  return (
    <div className="flex flex-col gap-3">
      <Button
        variant="secundario"
        size="sm"
        aria-expanded={abierto}
        aria-controls={id}
        onClick={alAlternar}
        className="self-start max-lg:h-11"
      >
        <Icono aria-hidden />
        {M.grupoOpcionales}
      </Button>
      <div id={id} hidden={!abierto}>
        {children}
      </div>
    </div>
  );
}
