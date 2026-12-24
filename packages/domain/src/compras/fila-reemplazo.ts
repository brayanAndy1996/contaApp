// Mapeo de una compra a la FilaReemplazo de 012 (spec 014, D-10, nota [012b]).
import type { MontosComprobante } from "../comprobante/index";
import type { DatosOficiales, FilaReemplazo } from "../prevalidacion/index";
import type { EstadoFila } from "../prevalidacion/index";
import type { IdComprobante } from "../reglas/index";
import type { Entero } from "../texto/entero";

export interface CompraParaReemplazo {
  /** Id de la compra; pasa tal cual a FilaReemplazo.id. */
  readonly id: string;
  readonly origen: "sire" | "agregada";
  readonly comprobante: IdComprobante;
  readonly proveedor: { readonly tipo: string; readonly numero: string; readonly razonSocial: string | null };
  /** AAAA-MM-DD. */
  readonly fechaEmision: string;
  /** Moneda del documento (072, R-1). */
  readonly moneda: "PEN" | "USD";
  /** Lo guardado en la compra. */
  readonly tipoCambio: string | null;
  /** n de la versión que se mapea (1 = tal como vino). */
  readonly version: Entero;
  readonly excluida: boolean;
  /** Marca de esa versión (072). Aquí no se lee: `montos` ya lleva la moneda en que está. */
  readonly monedaMontos: "PEN" | null;
  /** Los montos de esa versión, en la moneda de `monedaDeMontos` (072). */
  readonly montos: MontosComprobante;
  /** Datos del formato oficial de esa versión (043): CAR, vencimiento, DAM y documento modificado. */
  readonly datosOficiales?: DatosOficiales;
}

/**
 * `excluida` si está excluida; si no `agregada` si nació a mano (aunque tenga más versiones); si no
 * `modificada` si su versión es mayor que 1; si no `original`. Excluir una agregada equivale a descartarla
 * (DU-16): una agregada excluida no llega aquí. El tipo de cambio es `null` si el documento es PEN y el guardado si es USD;
 * `origenUsd` siempre `null` y nunca hay `xml`.
 */
export function aFilaReemplazo(compra: CompraParaReemplazo): FilaReemplazo {
  const { proveedor } = compra;
  return {
    id: compra.id,
    estado: estadoDe(compra),
    comprobante: { tipo: compra.comprobante.tipo, serie: compra.comprobante.serie, numero: compra.comprobante.numero },
    proveedor:
      typeof proveedor.razonSocial === "string"
        ? { tipo: proveedor.tipo, numero: proveedor.numero, razonSocial: proveedor.razonSocial }
        : { tipo: proveedor.tipo, numero: proveedor.numero },
    fechaEmision: compra.fechaEmision,
    montos: compra.montos,
    moneda: compra.moneda,
    tipoCambio: compra.moneda === "PEN" ? null : compra.tipoCambio,
    origenUsd: null,
    ...(compra.datosOficiales === undefined ? {} : { datosOficiales: compra.datosOficiales }),
  };
}

function estadoDe(c: CompraParaReemplazo): EstadoFila {
  if (c.excluida) return "excluida";
  if (c.origen === "agregada") return "agregada";
  return c.version > 1 ? "modificada" : "original";
}
