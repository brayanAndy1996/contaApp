"use client";

import { MENSAJES_COMPRAS, exportarCompras } from "../../lib/compras";
import { ExportarExcel } from "../exportar-excel";

// «Exportar a Excel» de compras (spec 015, D-15; CA-15).

export function ExportarCompras({
  clienteId,
  periodo,
  periodoValido,
}: {
  clienteId: string;
  periodo: string;
  periodoValido: boolean;
}) {
  return (
    <ExportarExcel
      pedirExcel={() => exportarCompras(clienteId, periodo)}
      textos={MENSAJES_COMPRAS}
      periodoValido={periodoValido}
    />
  );
}
