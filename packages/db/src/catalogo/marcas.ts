// Spec 033 (D-1, D-6): marcas del catálogo global de los proveedores de una evaluación. Única fuente de `proveedoresIsc` y
// `proveedoresIcbper`; se llama dentro de withTenant() en la misma transacción que `leerReglasMotor`. Lee solo las columnas con grant
// para el backend y el worker (ruc, emisor_isc, emisor_icbper, activa) y solo las filas activas. Solo RUC 20: el RUC 10 no entra al
// catálogo (D-3).
import { consultarCatalogo, type TxCatalogo } from "./errores";

export interface DocProveedorCatalogo {
  tipo: "6";
  numero: string;
}
export interface MarcasProveedores {
  proveedoresIsc: DocProveedorCatalogo[];
  proveedoresIcbper: DocProveedorCatalogo[];
}

const RUC_20 = /^20[0-9]{9}$/;
const SQL_MARCAS = `select ruc, emisor_isc, emisor_icbper from proveedor_global
  where activa and ruc = any($1::text[]) order by ruc`;

export async function leerMarcasProveedores(tx: TxCatalogo, rucs: readonly string[]): Promise<MarcasProveedores> {
  const validos = [...new Set(rucs.filter((r) => typeof r === "string" && RUC_20.test(r)))];
  const marcas: MarcasProveedores = { proveedoresIsc: [], proveedoresIcbper: [] };
  if (validos.length === 0) return marcas;
  for (const f of await consultarCatalogo(tx, SQL_MARCAS, [validos])) {
    const doc = { tipo: "6" as const, numero: String(f.ruc) };
    if (f.emisor_isc === true) marcas.proveedoresIsc.push(doc);
    if (f.emisor_icbper === true) marcas.proveedoresIcbper.push({ ...doc });
  }
  return marcas;
}
