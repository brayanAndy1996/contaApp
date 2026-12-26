"use client";

import { ORDENES_COMPRAS, SENTIDOS_ORDEN, type OrdenCompras, type SentidoOrden } from "@contapp/shared";
import { useId } from "react";
import { COLUMNAS_GRILLA, NOMBRES_COLUMNAS } from "../../lib/columnas-compras";
import type { OrdenListado } from "../../lib/compras";
import { Label, Select } from "../ui";

// Listas «Ordenar por» y «Sentido» (spec 058a, R-3): la misma acción que el encabezado, con listas nativas para
// teclado y celular. El orden lo aplica el servidor.

/** Las columnas que ordena el servidor, en el orden en que se ven en la grilla. */
const ORDENABLES = COLUMNAS_GRILLA.filter((id): id is Extract<typeof id, OrdenCompras> =>
  (ORDENES_COMPRAS as readonly string[]).includes(id),
);

const NOMBRE_SENTIDO: Readonly<Record<SentidoOrden, string>> = { asc: "Ascendente", desc: "Descendente" };

export type PropsOrdenarPor = OrdenListado & { alCambiar: (orden: OrdenListado) => void };

export function OrdenarPor({ orden, sentido, alCambiar }: PropsOrdenarPor) {
  const idColumna = useId();
  const idSentido = useId();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={idColumna}>Ordenar por</Label>
        <Select
          id={idColumna}
          value={orden}
          onChange={(e) => alCambiar({ orden: e.target.value as OrdenCompras, sentido })}
          className="max-lg:h-11"
        >
          {ORDENABLES.map((id) => (
            <option key={id} value={id}>
              {NOMBRES_COLUMNAS[id]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={idSentido}>Sentido</Label>
        <Select
          id={idSentido}
          value={sentido}
          onChange={(e) => alCambiar({ orden, sentido: e.target.value as SentidoOrden })}
          className="max-lg:h-11"
        >
          {SENTIDOS_ORDEN.map((s) => (
            <option key={s} value={s}>
              {NOMBRE_SENTIDO[s]}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
