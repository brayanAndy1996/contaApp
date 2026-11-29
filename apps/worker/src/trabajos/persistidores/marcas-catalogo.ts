// Spec 033 (D-1, D-6, D-8): marcas del catálogo global (`proveedor_global`: emisor de ISC o de ICBPER) de los proveedores que evalúa
// el worker. Se llama dentro del `withTenant()` de cada evaluación (descarga, re-evaluación, XML y previo del archivo), en la misma
// transacción que `leerReglasMotor`: la tabla no tiene tenant y se lee con el grant por columna del rol del worker. Solo los
// documentos tipo 6 (RUC) entran a la consulta; `leerMarcasProveedores` descarta lo que no sea RUC 20 y lo inactivo. Sin RUC 20 no
// hay consulta. Nada de lo leído (RUC, razón social, montos) llega a logs ni a `resultado`.
import { leerMarcasProveedores, type MarcasProveedores } from "@contapp/db";

type TxMarcas = Parameters<typeof leerMarcasProveedores>[0];

export type { MarcasProveedores };

/** Marcas ISC/ICBPER de los proveedores dados (`{ tipo, numero }`); solo se consultan los RUC. */
export async function marcasDeProveedores(
  tx: TxMarcas,
  proveedores: readonly { tipo: string; numero: string }[],
): Promise<MarcasProveedores> {
  const rucs: string[] = [];
  for (const p of proveedores) if (p.tipo === "6") rucs.push(p.numero.replace(/\s/g, ""));
  return leerMarcasProveedores(tx, rucs);
}
