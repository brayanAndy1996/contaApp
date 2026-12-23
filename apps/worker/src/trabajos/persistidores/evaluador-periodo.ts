// Reglas con que se vuelve a evaluar un lote de compras ya guardadas de un periodo (spec 027, R-12; spec 053, H-053-2): «Volver a
// evaluar» y la descarga que completa el documento modificado de una nota usan lo mismo.
import { leerProveedoresConocidos, leerReglasMotor, type EvaluarCompra } from "@contapp/db";
import { crearEvaluarCompras } from "./compras-evaluar.js";
import { codigosApagados } from "./compras-historial.js";
import { leerPerfilCliente, leerProveedoresConRegla } from "./compras-std.js";
import { contextoGastos } from "./contexto-gastos.js";
import { marcasDeProveedores } from "./marcas-catalogo.js";
import type { ContextoPersistidor, TxPersistidor } from "./tipos.js";

/** Compras por lote de re-evaluación (plan 027, Worker). */
export const LOTE_REEVALUAR = 200;

/**
 * Lee lo común del periodo en el mismo orden que la descarga y el XML (reglas, perfil, proveedores con regla y conocidos) y devuelve
 * el `evaluarDe` de cada lote: el contexto de gastos (CIIU e historial) y las marcas del catálogo (033) son de sus proveedores.
 */
export async function evaluadorDelPeriodo(
  tx: TxPersistidor,
  { clienteId, periodo }: ContextoPersistidor,
): Promise<(compras: readonly { docTipo: string; docNumero: string }[]) => Promise<EvaluarCompra>> {
  const reglasApagadas = codigosApagados(await leerReglasMotor(tx));
  const perfil = await leerPerfilCliente(tx, clienteId);
  const proveedoresConRegla = await leerProveedoresConRegla(tx, clienteId);
  const conocidos = await leerProveedoresConocidos(tx, clienteId, periodo);
  return async (compras) => {
    const proveedores = compras.map((c) => ({ tipo: c.docTipo, numero: c.docNumero }));
    return crearEvaluarCompras(conocidos, {
      xmlSimuladoEnReglas: process.env.XML_SIMULADO_EN_REGLAS === "1",
      reglasApagadas,
      proveedoresConRegla,
      perfil,
      gastos: await contextoGastos(tx, clienteId, periodo, proveedores),
      ...(await marcasDeProveedores(tx, proveedores)),
    });
  };
}
