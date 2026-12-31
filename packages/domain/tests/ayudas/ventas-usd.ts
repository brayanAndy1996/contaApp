// Ayudas de la spec 072, corte 2 (B1): ventas en dólares como las entrega `packages/db` y el acceso a lo que el dominio todavía no
// exporta. Datos inventados; RUC de fixtures/rucs-prueba.json. No es producción.
import * as Publico from "../../src/index";
import type { Moneda, MontosVenta, VentaLeidaPlana } from "../../src/index";
import { ventaLeida } from "./filas-venta";
import { aCentimos, aTexto } from "./prorrata";
import type { VentaLeidaPrueba } from "./filas-venta";

export const COLUMNAS_13 = [
  "baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap",
  "icbper", "otros", "total",
] as const;

/** Contrato de B3 (plan 072, corte 2, «Entrega B · Dominio»). */
export interface MontosVentaGuardados {
  readonly moneda: Moneda;
  readonly tipoCambio: string | null;
  readonly origen: "sire" | "manual";
  readonly monedaMontos: "PEN" | null;
}

/** Función pública del dominio que el corte 2 agrega: falla con su nombre mientras no exista. */
export function exportada<T>(nombre: string): T {
  const f = (Publico as Record<string, unknown>)[nombre];
  if (typeof f !== "function") throw new Error(`@contapp/domain aun no exporta ${nombre} (072 corte 2, B3)`);
  return f as T;
}

export const monedaDeMontosVenta = (v: MontosVentaGuardados): Moneda =>
  exportada<(v: MontosVentaGuardados) => Moneda>("monedaDeMontosVenta")(v);
export const ventaPorConfirmar = (v: MontosVentaGuardados & MontosVenta): boolean =>
  exportada<(v: MontosVentaGuardados & MontosVenta) => boolean>("ventaPorConfirmar")(v);
export const ventaEnSoles = (m: MontosVenta, d: { readonly moneda: Moneda; readonly tipoCambio: string | null }): MontosVenta =>
  exportada<(m: MontosVenta, d: { readonly moneda: Moneda; readonly tipoCambio: string | null }) => MontosVenta>("ventaEnSoles")(m, d);

type Sobre = Parameters<typeof ventaLeida>[0];

const CLIENTE = { tipoDocContraparte: "6", docContraparte: "20700000011" } as const;
const NOMBRE = { nombreContraparte: "CLIENTE UNO SAC" } as const;

/** Total = suma de los doce componentes dados (así no se escribe a mano donde no es lo que se prueba). */
function conTotal(over: NonNullable<Sobre>): string {
  const dados = over as Partial<Record<string, string>>;
  return aTexto(COLUMNAS_13.filter((c) => c !== "total").reduce((s, c) => s + aCentimos(dados[c] ?? "0.00"), 0n));
}

/** Factura F001-1 en USD (TC 3.750) con cliente y los componentes dados; lo demás, 0.00. */
function factura(over: NonNullable<Sobre>): VentaLeidaPrueba {
  const conCeros = { baseGravada: "0.00", igv: "0.00", ...over };
  return ventaLeida({
    tipo: "01",
    serie: "F001",
    numero: "1",
    fecha: "2026-10-05",
    ...CLIENTE,
    datosOficiales: NOMBRE,
    moneda: "USD",
    tipoCambio: "3.750",
    ...conCeros,
    total: over.total ?? conTotal(conCeros),
  });
}

/** Venta del SIRE en dólares, sin marca: sus montos son los que entrega SUNAT. */
export const usdSire = (over: NonNullable<Sobre> = {}): VentaLeidaPrueba =>
  factura({ id: "sire", origen: "sire", monedaMontos: null, ...over });

/** Agregada en dólares antes de la 072 (sin marca): los montos están en dólares. */
export const usdAntigua = (over: NonNullable<Sobre> = {}): VentaLeidaPrueba =>
  factura({ id: "antigua", numero: "2", origen: "manual", monedaMontos: null, ...over });

/** Agregada en dólares con marca `PEN`: los montos ya están en soles (no depende de P-1). */
export const usdEnSoles = (over: NonNullable<Sobre> = {}): VentaLeidaPrueba =>
  factura({ id: "soles", numero: "3", origen: "manual", monedaMontos: "PEN", ...over });

export const conClave = <T extends VentaLeidaPlana>(v: T) => ({ ...v, clave: `${v.tipo}|${v.serie}|${v.numero}` });

/** Los trece montos de una venta leída. */
export const montosDeVenta = (v: VentaLeidaPlana): MontosVenta =>
  Object.fromEntries(COLUMNAS_13.map((c) => [c, v[c]])) as unknown as MontosVenta;

/** Los doce componentes (lo que recibe `corregirVenta`). */
export const componentesDe = (v: VentaLeidaPlana): Record<string, string> =>
  Object.fromEntries(COLUMNAS_13.filter((c) => c !== "total").map((c) => [c, v[c]]));
