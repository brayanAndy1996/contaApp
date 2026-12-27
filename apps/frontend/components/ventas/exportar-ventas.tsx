"use client";

import { MENSAJES_VENTAS, exportarVentas } from "../../lib/ventas";
import { ExportarExcel } from "../exportar-excel";

// «Exportar a Excel» de ventas (spec 059a, R-6): pide `clientes.ver`, así que también sale sin permiso de escritura,
// con el periodo generado y con el cliente archivado.

export function ExportarVentas({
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
      pedirExcel={() => exportarVentas(clienteId, periodo)}
      textos={MENSAJES_VENTAS}
      periodoValido={periodoValido}
      // Sin aviso, el hueco vacío no desalinea el botón con los demás de la fila.
      className="[&>div:empty]:-mt-1"
    />
  );
}
