// Ayudas de prueba de la spec 043 (T2): cabeceras, registros con los formatos oficiales y filas sintéticas
// con los datos nuevos (`datosOficiales`). Solo construyen entradas con la API pública; no es producción.
// Datos sintéticos (R-7): RUC inventados con dígito verificador válido (fixtures/rucs-prueba.json).
import { RegistroFormatos } from "../../src/index";
import type {
  CabeceraTxt,
  DatosOficiales,
  FilaReemplazo,
  FilaReemplazoVenta,
  FormatoTxt,
} from "../../src/index";
import { FORMATO_OFICIAL_RCE } from "../../src/formatos/oficial-rce";
import { FORMATO_OFICIAL_RVIE } from "../../src/formatos/oficial-rve";
import { filaReemplazo } from "./filas-reemplazo";
import type { Columnas } from "./filas-reemplazo";
import { filaVenta } from "./filas-venta";

export const RUC_DECLARANTE = "20700000002";
export const RAZON_DECLARANTE = "PRUEBA CONTRIBUYENTE SAC";

export const CAB_RCE: CabeceraTxt = {
  rucDeclarante: RUC_DECLARANTE,
  razonSocialDeclarante: RAZON_DECLARANTE,
  periodo: "202610",
  libro: "compras",
};

export const CAB_RVIE: CabeceraTxt = {
  rucDeclarante: RUC_DECLARANTE,
  razonSocialDeclarante: RAZON_DECLARANTE,
  periodo: "202610",
  libro: "ventas",
};

/** Registro con solo el formato oficial RCE; `over` cambia parámetros (palotFinal, negativo, car, permiteVacio…). */
export function registroRce(over: Record<string, unknown> = {}): RegistroFormatos {
  return RegistroFormatos.desde([{ ...FORMATO_OFICIAL_RCE, ...over } as FormatoTxt]);
}

/** Registro con solo el formato oficial RVIE. */
export function registroRvie(over: Record<string, unknown> = {}): RegistroFormatos {
  return RegistroFormatos.desde([{ ...FORMATO_OFICIAL_RVIE, ...over } as FormatoTxt]);
}

// ---------------------------------------------------------------- proveedores y clientes sintéticos
export const PROV_UNO = { tipo: "6", numero: "20700000011", razonSocial: "PROVEEDOR UNO SAC" } as const;
export const PROV_DOS = { tipo: "6", numero: "20700000045", razonSocial: "PROVEEDOR DOS SAC" } as const;
export const PROV_TRES = { tipo: "6", numero: "20700000053", razonSocial: "PROVEEDOR TRES SAC" } as const;
export const PROV_CUATRO = { tipo: "6", numero: "20700000061", razonSocial: "PROVEEDOR CUATRO SAC" } as const;
export const PROV_ADUANAS = { tipo: "6", numero: "20700000096", razonSocial: "AGENTE ADUANAS UNO SAC" } as const;

export const CLIENTE_UNO = { tipo: "6", numero: "20700000011" } as const;
export const CLIENTE_TRES = { tipo: "6", numero: "20700000045" } as const;
export const CONSUMIDOR_FINAL = { numero: "-" } as const;

// ---------------------------------------------------------------- filas
export interface SobreCompra {
  readonly id?: string;
  readonly tipo?: string;
  readonly serie?: string;
  readonly numero?: string;
  readonly fecha?: string;
  readonly proveedor?: FilaReemplazo["proveedor"];
  readonly moneda?: "PEN" | "USD";
  readonly tipoCambio?: string | null;
  readonly datosOficiales?: DatosOficiales;
  readonly estado?: FilaReemplazo["estado"];
}

/** Fila de compras con los datos oficiales opcionales. Por defecto: factura F001-123 del proveedor uno, 2026-10-05. */
export function compra(columnas: Columnas, o: SobreCompra = {}): FilaReemplazo {
  const tipo = o.tipo ?? "01";
  const serie = o.serie ?? "F001";
  const numero = o.numero ?? "123";
  const base: Record<string, unknown> = {
    id: o.id ?? `${tipo}-${serie}-${numero}`,
    comprobante: { tipo, serie, numero },
    proveedor: o.proveedor ?? PROV_UNO,
    fechaEmision: o.fecha ?? "2026-10-05",
  };
  if (o.moneda !== undefined) base.moneda = o.moneda;
  if (o.tipoCambio !== undefined) base.tipoCambio = o.tipoCambio;
  if (o.estado !== undefined) base.estado = o.estado;
  if (o.datosOficiales !== undefined) base.datosOficiales = o.datosOficiales;
  return filaReemplazo(columnas, base as Parameters<typeof filaReemplazo>[1]);
}

export interface SobreVenta {
  readonly tipo?: string;
  readonly serie?: string;
  readonly numero?: string;
  readonly fecha?: string;
  readonly contraparte?: FilaReemplazoVenta["contraparte"];
  readonly moneda?: "PEN" | "USD";
  readonly tipoCambio?: string | null;
  readonly datosOficiales?: DatosOficiales;
  readonly estado?: FilaReemplazoVenta["estado"];
}

export interface MontosVentaTxt {
  readonly baseGravada?: string;
  readonly igv?: string;
  readonly exonerada?: string;
  readonly inafecta?: string;
  readonly isc?: string;
  readonly icbper?: string;
  readonly otros?: string;
  readonly total?: string;
  // 060.
  readonly descuentoBase?: string;
  readonly descuentoIgv?: string;
  readonly exportacion?: string;
  readonly baseIvap?: string;
  readonly ivap?: string;
}

/** Fila de ventas con los datos oficiales opcionales. Por defecto: boleta B001-290 al consumidor final, 2026-10-03. */
export function venta(montos: MontosVentaTxt, o: SobreVenta = {}): FilaReemplazoVenta {
  const tipo = o.tipo ?? "03";
  const serie = o.serie ?? "B001";
  const numero = o.numero ?? "290";
  const base: Record<string, unknown> = {
    id: `${tipo}-${serie}-${numero}`,
    comprobante: { tipo, serie, numero },
    contraparte: o.contraparte ?? CONSUMIDOR_FINAL,
    fechaEmision: o.fecha ?? "2026-10-03",
    montos,
  };
  if (o.moneda !== undefined) base.moneda = o.moneda;
  if (o.tipoCambio !== undefined) base.tipoCambio = o.tipoCambio;
  if (o.estado !== undefined) base.estado = o.estado;
  if (o.datosOficiales !== undefined) base.datosOficiales = o.datosOficiales;
  return filaVenta(base as Parameters<typeof filaVenta>[0]);
}

// ---------------------------------------------------------------- líneas esperadas
/** Une los campos con `|` y exige el número exacto de campos del anexo (37 en el RCE, 33 en el RVIE). */
export function lineaEsperada(campos: readonly string[], total: 33 | 37): string {
  if (campos.length !== total) throw new Error(`la línea esperada tiene ${campos.length} campos y el anexo ${total}`);
  return campos.join("|");
}

/** Campos 1 a 3 de las dos líneas: declarante, razón social y periodo de las cabeceras de arriba. */
export const CAMPOS_1_A_3 = [RUC_DECLARANTE, RAZON_DECLARANTE, "202610"] as const;

/** Cantidad de `|` de una línea. */
export const palotes = (linea: string): number => linea.split("|").length - 1;
