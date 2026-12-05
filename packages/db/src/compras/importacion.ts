// Spec 044 (A7, 0098): auditoría de «Importar propuesta» de compras. El backend no escribe en `auditoria`: llama a la función acotada
// `compras_importacion_auditar`, que comprueba que el trabajo `sire.propuesta.importar` exista para ese cliente y periodo.
import { consultar, type TxConsulta } from "./errores";

const SQL_AUDITAR_IMPORTACION = "select public.compras_importacion_auditar($1::uuid, $2::bpchar, $3::uuid)";

/** Registra `compras.propuesta_importada` con `datos = {periodo, trabajoId}` en la transacción del encolado (backend). */
export async function auditarImportacionCompras(
  tx: TxConsulta,
  entrada: { clienteId: string; periodo: string; trabajoId: string },
): Promise<void> {
  await consultar(tx, SQL_AUDITAR_IMPORTACION, [entrada.clienteId, entrada.periodo, entrada.trabajoId]);
}
