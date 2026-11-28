"use client";

import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button, panelDialogo, velo } from "../ui";

// Armazón del modal de la lupa, compartido por compras y ventas (spec 034, D-6; sale de `lupa-compra.tsx` de 016 sin
// cambiar su comportamiento). Modal accesible (`aria-modal`, foco atrapado con Tab, Esc cierra, ← → recorren `orden`,
// clic en el velo cierra). Al montar el foco entra en el modal y al desmontar vuelve a quien lo abrió; cambiar de
// comprobante no lo mueve. Las teclas que nacen fuera del modal (portales de las acciones) no se atienden. Enter no es
// del armazón: lo atiende quien lo usa con `alEnter` (compras acepta la sugerencia; ventas no pasa nada).

const FOCALIZABLES =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface TextosArmazonLupa {
  titulo: string;
  cerrar: string;
  anterior: string;
  siguiente: string;
  posicion: (indice: number, cantidad: number) => string;
  ayudaTeclado: string;
}

export function ArmazonLupa({
  idTitulo,
  textos,
  actualId,
  orden,
  alCambiar,
  alCerrar,
  alEnter,
  raizRef,
  fuera,
  children,
}: {
  /** `id` del `<h2>` que nombra el diálogo (`aria-labelledby`). */
  idTitulo: string;
  textos: TextosArmazonLupa;
  actualId: string;
  /** Ids en el orden en que la grilla los mostraba al abrir la lupa. */
  orden: readonly string[];
  alCambiar: (id: string) => void;
  alCerrar: () => void;
  /** Enter fuera de botones, enlaces y campos. Sin esta función Enter no hace nada. */
  alEnter?: () => void;
  /** Raíz del diálogo, por si quien lo usa debe moverle el foco. */
  raizRef?: RefObject<HTMLDivElement | null>;
  /** Contenido hermano del diálogo dentro del velo (ventanas de acciones). */
  fuera?: ReactNode;
  children: ReactNode;
}) {
  const propia = useRef<HTMLDivElement>(null);
  const raiz = raizRef ?? propia;

  // Foco: entra en el modal y vuelve a quien lo abrió (RF-096). Cambiar de comprobante no lo mueve.
  useEffect(() => {
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    raiz.current?.focus();
    return () => previo?.focus();
  }, [raiz]);

  const indice = orden.indexOf(actualId);
  const anterior = indice > 0 ? orden[indice - 1] : undefined;
  const siguiente = indice >= 0 ? orden[indice + 1] : undefined;

  function alTeclear(e: KeyboardEvent<HTMLDivElement>): void {
    const objetivo = e.target instanceof HTMLElement ? e.target : null;
    // Las acciones salen por portales: sus teclas son suyas, aunque React las suba hasta aquí.
    if (!objetivo || !raiz.current?.contains(objetivo)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      alCerrar();
      return;
    }
    if (e.key === "Tab") {
      const lista = Array.from(raiz.current.querySelectorAll<HTMLElement>(FOCALIZABLES));
      const primero = lista[0];
      const ultimo = lista[lista.length - 1];
      if (!primero || !ultimo) return;
      if (e.shiftKey && (objetivo === raiz.current || objetivo === primero)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && objetivo === ultimo) {
        e.preventDefault();
        primero.focus();
      }
      return;
    }
    // En un campo, las flechas y Enter son del campo.
    if (objetivo.closest("input, select, textarea") !== null) return;
    if (e.key === "ArrowLeft" && anterior !== undefined) {
      e.preventDefault();
      alCambiar(anterior);
    } else if (e.key === "ArrowRight" && siguiente !== undefined) {
      e.preventDefault();
      alCambiar(siguiente);
    } else if (e.key === "Enter" && objetivo.closest("button, a, summary") === null) {
      e.preventDefault();
      alEnter?.();
    }
  }

  return (
    <div
      className={velo}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) alCerrar();
      }}
    >
      <div
        ref={raiz}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        tabIndex={-1}
        onKeyDown={alTeclear}
        className={cn(panelDialogo, "max-w-5xl gap-5 p-4 outline-none sm:p-6")}
      >
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={idTitulo} className="font-titulo text-xl font-semibold text-tinta">
            {textos.titulo}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {indice >= 0 && (
              <>
                <Button
                  variant="secundario"
                  size="sm"
                  onClick={() => anterior !== undefined && alCambiar(anterior)}
                  disabled={anterior === undefined}
                  className="max-lg:h-11"
                >
                  <ChevronLeft aria-hidden />
                  {textos.anterior}
                </Button>
                <span className="cifras text-sm text-tinta-media">
                  {textos.posicion(indice + 1, orden.length)}
                </span>
                <Button
                  variant="secundario"
                  size="sm"
                  onClick={() => siguiente !== undefined && alCambiar(siguiente)}
                  disabled={siguiente === undefined}
                  className="max-lg:h-11"
                >
                  {textos.siguiente}
                  <ChevronRight aria-hidden />
                </Button>
              </>
            )}
            <Button variant="secundario" size="sm" onClick={alCerrar} className="max-lg:h-11">
              {textos.cerrar}
            </Button>
          </div>
        </header>
        <p className="text-xs text-tinta-suave">{textos.ayudaTeclado}</p>
        {children}
      </div>
      {fuera}
    </div>
  );
}
