"use client";

import { Columns3 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { COLUMNAS_OCULTABLES, NOMBRES_COLUMNAS } from "../../lib/columnas-compras";
import { Button, Label } from "../ui";

// Botón «Columnas» (spec 058a, R-3, P-6): una casilla por columna no fija. Es un desplegable simple (botón más
// grupo de casillas): se cierra con Esc, al salir con el foco o al pulsar fuera. No guarda nada: avisa a la página.

export interface PropsSelectorColumnas {
  ocultas: readonly string[];
  alCambiar: (ocultas: string[]) => void;
}

export function SelectorColumnas({ ocultas, alCambiar }: PropsSelectorColumnas) {
  const [abierto, setAbierto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const idPanel = useId();

  useEffect(() => {
    if (!abierto) return;
    const alPulsar = (e: PointerEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener("pointerdown", alPulsar);
    return () => document.removeEventListener("pointerdown", alPulsar);
  }, [abierto]);

  return (
    <div
      ref={raiz}
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !abierto) return;
        e.stopPropagation();
        setAbierto(false);
        boton.current?.focus();
      }}
      onBlur={(e) => {
        // Sin destino (algunos navegadores no enfocan al pulsar) no se cierra: de eso se ocupa el puntero.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setAbierto(false);
      }}
    >
      <Button
        ref={boton}
        variant="secundario"
        aria-expanded={abierto}
        aria-controls={abierto ? idPanel : undefined}
        onClick={() => setAbierto((a) => !a)}
        className="max-lg:h-11"
      >
        <Columns3 aria-hidden="true" />
        Columnas
      </Button>
      {abierto && (
        // Bajo 1024 px va en el flujo de la página: así no la ensancha esté donde esté el botón.
        <div
          id={idPanel}
          role="group"
          aria-label="Columnas visibles"
          className="mt-1 flex max-h-[50vh] w-64 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-control border border-linea bg-hoja p-2 lg:absolute lg:left-0 lg:top-full lg:z-50 lg:shadow-flotante"
        >
          {COLUMNAS_OCULTABLES.map((id) => (
            <Label
              key={id}
              className="flex min-h-11 shrink-0 cursor-pointer flex-row items-center gap-2 text-sm font-normal text-tinta lg:min-h-8"
            >
              <input
                type="checkbox"
                className="size-4 cursor-pointer accent-primario"
                checked={!ocultas.includes(id)}
                onChange={(e) =>
                  alCambiar(e.target.checked ? ocultas.filter((o) => o !== id) : [...ocultas, id])
                }
              />
              {NOMBRES_COLUMNAS[id]}
            </Label>
          ))}
        </div>
      )}
    </div>
  );
}
