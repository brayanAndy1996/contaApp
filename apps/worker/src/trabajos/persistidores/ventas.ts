// Persistidor de ventas (spec 013, D2, D3, D16, D17). Valida con `validarFilaVenta` (dominio) y delega la normalización de
// lo recibido en `prepararFilaVenta` de `packages/db`, la misma que usa la importación del backend. Una venta descuadrada
// pero legible se guarda tal cual llegó (D3).
//
// Comparación (D16): fecha, moneda, tipo de cambio, tipo y número de documento y los 13 montos (060a); nunca la razón social, FOB ni
// gratuitas.
// Lo recibido se normaliza como `leerExistentes` devuelve lo guardado (ver `packages/db/src/ventas/preparacion.ts`).
// Spec 012b y 059b: con el periodo de ventas `generado` o `enviado`, la descarga termina en `ErrorDatos` sin crear nada.
import {
  existenteComplementable,
  completarDatosVentas,
  insertarVentas,
  leerEstadoPeriodoVentas,
  leerExistentes,
  periodoCerrado,
  prepararFilaVenta,
  serieEnMayusculas,
  TIPO_DOC_AUSENTE,
  tipoCambioConEscala,
  type VentaNueva,
} from "@contapp/db";
import { claveNormalizada, Money, notaEquivalente, validarFilaVenta, type Moneda } from "@contapp/domain";
import { validarDatosOficiales } from "@contapp/sire-archivo";
import { ErrorDatos } from "@contapp/sunat";
import { ErrorPropuesta } from "./errores.js";
import type {
  ContextoPersistidor,
  FilaPreparada,
  PersistidorLibro,
  TxPersistidor,
} from "./tipos.js";

export { TIPO_DOC_AUSENTE, tipoCambioConEscala };

/** Un valor propio de la fila cruda; lo heredado no cuenta. */
const propio = (cruda: unknown, campo: string): unknown =>
  typeof cruda === "object" && cruda !== null && Object.hasOwn(cruda, campo) ? (cruda as Record<string, unknown>)[campo] : undefined;

/**
 * Spec 060a: FOB o gratuitas, que `validarFilaVenta` no devuelve porque no suman. Ausente o vacío es sin dato (`null`), nunca 0.00; un
 * monto ilegible vuelve ilegible la fila, como cualquier otro.
 */
function informativo(cruda: unknown, campo: "valorFob" | "opGratuitas", moneda: Moneda): string | null {
  const v = propio(cruda, campo);
  if (v === undefined || v === null || v === "") return null;
  try {
    return Money.desde(v as string, moneda).toString();
  } catch {
    throw new ErrorPropuesta("fila_invalida");
  }
}

function preparar(filas: readonly unknown[]): FilaPreparada<VentaNueva>[] {
  return filas.map((cruda) => {
    const r = validarFilaVenta(cruda);
    // Ni el campo ni el valor: solo que una fila no se pudo leer.
    if (!r.ok) throw new ErrorPropuesta("fila_invalida");
    const f = r.fila;
    // Spec 043: los datos para SUNAT de la fila (nombre del cliente, vencimiento, documento modificado) se validan como en el mapeo del
    // TXT; uno ilegible vuelve ilegible la fila, y un nombre de más de 200 se recorta (como la razón social de compras).
    const datosOficiales = validarDatosOficiales("ventas", propio(cruda, "datosOficiales"));
    if (datosOficiales === null) throw new ErrorPropuesta("fila_invalida");
    return {
      ...prepararFilaVenta(
        {
          ...f,
          valorFob: informativo(cruda, "valorFob", f.moneda),
          opGratuitas: informativo(cruda, "opGratuitas", f.moneda),
          ...(datosOficiales === undefined ? {} : { datosOficiales }),
        },
        claveNormalizada(f.tipo, f.serie, f.numero),
      ),
      tipo: f.tipo,
      serie: serieEnMayusculas(f.serie),
      numero: f.numero,
    };
  });
}

export const persistidorVentas: PersistidorLibro<VentaNueva> = {
  preparar,
  async leerExistentes(tx: TxPersistidor, ctx: ContextoPersistidor) {
    // Spec 012b (D5, P-1): `FOR SHARE` sobre el estado del periodo de ventas (y lo crea `abierto` si falta), como compras en
    // 014: una marca de `generado` concurrente espera a esta transacción. `generado` y `enviado` (H-059b-1: SUNAT ya tiene esa
    // versión) rechazan la descarga antes de crear la propuesta; `revisado` se acepta (P-9: el permiso se mira al encolar).
    const estado = await leerEstadoPeriodoVentas(tx, ctx.clienteId, ctx.periodo, {
      compartido: true,
    });
    if (periodoCerrado(estado.estado)) throw new ErrorDatos();
    const existentes = await leerExistentes(tx, ctx.clienteId, ctx.periodo);
    return existentes.map(existenteComplementable);
  },
  equivalencia: notaEquivalente,
  async completar(tx, ctx, iguales) {
    await completarDatosVentas(
      tx,
      ctx,
      iguales.map((f) => ({ clave: f.clave, ...(f.datos.datosOficiales === undefined ? {} : { datosOficiales: f.datos.datosOficiales }) })),
    );
  },
  async insertar(tx, ctx, propuestaId, nuevas) {
    await insertarVentas(
      tx,
      { clienteId: ctx.clienteId, periodo: ctx.periodo, propuestaId },
      nuevas.map((n) => n.datos),
    );
  },
};
