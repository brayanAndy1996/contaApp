// Spec 033 (D-7): confirmación de una corrección R-ISC/R-ICB aceptada, en la transacción del backend que la acepta (withTenant). El
// RUC y el cliente salen de la compra en `correccion_confirmar` (0090); devuelve false si no aporta (RUC no 20 o aporte apagado).
import { consultarCatalogo, type TxCatalogo } from "./errores";

export type SenalCorreccion = "R-ISC" | "R-ICB";

const SQL_CONFIRMAR = "select public.correccion_confirmar($1::uuid, $2::text) as confirmada";

export async function confirmarCorreccion(
  tx: TxCatalogo,
  e: { compraId: string; senal: SenalCorreccion },
): Promise<boolean> {
  const filas = await consultarCatalogo(tx, SQL_CONFIRMAR, [e.compraId, e.senal]);
  return filas[0]?.confirmada === true;
}
