"use client";

import type { TotalesCompras } from "@contapp/shared";
import type { CSSProperties, ReactNode } from "react";
import { MENSAJES_COMPRAS as M } from "../../lib/compras";
import { conMiles } from "../../lib/montos-compras";
import type { EstadoTotales } from "../../lib/totales-compras";
import { Button, cifra } from "../ui";

// Fila de totales al pie de la grilla (spec 058a, R-2): una celda por columna, fija abajo. Solo pinta lo que sumó
// el servidor, de todo lo filtrado; mientras carga o si falla no muestra cifras y aquí nunca se suma.

export interface PropsPieCompras {
  /** Todas las columnas visibles, en orden, con su ancho y, en las fijas, su posición. */
  columnas: readonly { id: string; ancho: number; estilo?: CSSProperties }[];
  totales: TotalesCompras | null;
  estado: EstadoTotales;
  alReintentar: () => void;
  /** `aria-rowindex` de la fila dentro de la grilla. */
  indiceFila?: number;
}

const CELDA = "flex shrink-0 flex-col justify-center overflow-hidden border-t border-linea-control bg-inherit px-2 text-sm";

export function PieCompras({ columnas, totales, estado, alReintentar, indiceFila }: PropsPieCompras) {
  // Unas cifras de antes, mientras se vuelven a pedir, no corresponden a lo que se está viendo.
  const cifras = estado === "listo" ? totales : null;
  if (estado === "listo" && !cifras) return null;

  const esMonto = (id: string): id is keyof TotalesCompras["casilleros"] =>
    cifras !== null && Object.hasOwn(cifras.casilleros, id);
  const hay = (id: string) => columnas.some((c) => c.id === id);
  // El rótulo va en «Comprobante» y los avisos en «Proveedor», las dos columnas de texto más anchas.
  const idRotulo = hay("comprobante") ? "comprobante" : columnas[0]?.id;
  const idAvisos = hay("proveedor") ? "proveedor" : idRotulo;

  const contenido = (id: string): ReactNode => {
    if (esMonto(id) && cifras) return conMiles(cifras.casilleros[id]);
    return (
      <>
        {id === idRotulo && (
          <>
            <span className="font-semibold">Totales</span>
            {estado === "cargando" && <span className="text-xs text-tinta-suave">Calculando…</span>}
            {estado === "error" && (
              <span role="alert" className="text-xs font-semibold text-error">
                No se pudieron calcular los totales
              </span>
            )}
            {cifras && (
              <span className="text-xs text-tinta-suave">
                {cifras.n} {cifras.n === 1 ? "compra" : "compras"}
              </span>
            )}
          </>
        )}
        {id === idAvisos && (
          <>
            {cifras && cifras.porConfirmar > 0 && (
              <span className="text-xs font-semibold text-aviso">{cifras.porConfirmar} por confirmar</span>
            )}
            {cifras && cifras.sinConvertir > 0 && (
              <span className="text-xs font-semibold text-aviso">{cifras.sinConvertir} sin tipo de cambio</span>
            )}
            {estado === "error" && (
              <Button variant="secundario" size="sm" onClick={alReintentar} className="self-start max-lg:h-11">
                {M.reintentar}
              </Button>
            )}
          </>
        )}
      </>
    );
  };

  return (
    <div
      data-pie=""
      role="row"
      aria-rowindex={indiceFila}
      aria-busy={estado === "cargando"}
      // El borde izquierdo transparente iguala el de las filas de datos: las celdas quedan alineadas.
      className="sticky bottom-0 z-30 flex min-h-[52px] border-l-4 border-l-transparent bg-neutro-fondo text-tinta"
      style={{ width: columnas.reduce((ancho, c) => ancho + c.ancho, 0) }}
    >
      {columnas.map((c, i) => (
        <div
          key={c.id}
          role="gridcell"
          aria-colindex={i + 1}
          data-col={c.id}
          className={esMonto(c.id) ? `${CELDA} items-end font-semibold ${cifra}` : CELDA}
          style={{ width: c.ancho, ...c.estilo }}
        >
          {contenido(c.id)}
        </div>
      ))}
    </div>
  );
}
