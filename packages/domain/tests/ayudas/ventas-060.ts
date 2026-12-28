// Ayudas de la spec 060 (T1): las cinco ventas de CA-1 (202610) como las entrega `packages/db`, y el acceso a lo que el
// dominio todavía no exporta. Datos inventados; RUC de fixtures/rucs-prueba.json. No es producción.
import * as Publico from "../../src/index";
import type { Money, VentaLeidaPlana } from "../../src/index";
import { COLUMNAS_NUEVAS, ventaLeida } from "./filas-venta";
import type { MontosNuevos } from "./filas-venta";

/** Los doce componentes, en el orden del cuadre de R-1. */
export const DOCE = [
  "baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap",
  "icbper", "otros",
] as const;
export type Componente = (typeof DOCE)[number];

/** Doce valores distintos, uno por campo; su suma es 294.50. */
export const DOCE_DISTINTOS: Readonly<Record<Componente, string>> = Object.freeze({
  baseGravada: "100.00", descuentoBase: "-50.00", igv: "18.00", descuentoIgv: "-9.00", exportacion: "7.00", exonerada: "5.00",
  inafecta: "3.00", isc: "11.00", baseIvap: "200.00", ivap: "8.00", icbper: "0.50", otros: "1.00",
});
export const TOTAL_DOCE = "294.50";

export const CEROS_DOCE: Readonly<Record<Componente, string>> = Object.freeze(
  Object.fromEntries(DOCE.map((c) => [c, "0.00"])) as Record<Componente, string>,
);

type Sobre = Partial<VentaLeidaPlana> & Partial<MontosNuevos>;

const CLIENTE = { tipoDocContraparte: "6", docContraparte: "20700000011" } as const;
const NOMBRE = { nombreContraparte: "CLIENTE UNO SAC" } as const;
/** Documento modificado de una nota: factura F001-99 con la fecha dada. */
export const modifica = (fecha: string) => ({ ...NOMBRE, modificado: { fecha, tipo: "01", serie: "F001", numero: "99" } });

/** Venta de CA-1 con todos los componentes en 0.00 salvo los dados. */
export const leida = (over: Sobre = {}): VentaLeidaPlana => ventaLeida({ baseGravada: "0.00", igv: "0.00", ...over });

const conCliente = (over: Sobre): VentaLeidaPlana =>
  leida({ tipo: "01", serie: "F001", ...CLIENTE, datosOficiales: NOMBRE, ...over });

export const F1 = conCliente({ id: "f1", numero: "1", fecha: "2026-10-01", baseGravada: "1000.00", igv: "180.00", total: "1180.00" });
/** Exportación sin cliente. */
export const F2 = leida({ id: "f2", tipo: "01", serie: "F001", numero: "2", fecha: "2026-10-02", exportacion: "2000.00", total: "2000.00" });
export const F3 = conCliente({ id: "f3", numero: "3", fecha: "2026-10-03", baseIvap: "500.00", ivap: "20.00", total: "520.00" });
export const B1 = leida({ id: "b1", tipo: "03", serie: "B001", numero: "1", fecha: "2026-10-04", exonerada: "300.00", total: "300.00" });
/** Nota de una factura de 202609, con descuentos (como la propone el SIRE). */
export const NC = conCliente({
  id: "nc", tipo: "07", serie: "FC01", numero: "1", fecha: "2026-10-05", datosOficiales: modifica("2026-09-15"),
  descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00",
});
/** La misma nota escrita a mano en base e IGV. */
export const NC_A_MANO = conCliente({
  id: "nc", tipo: "07", serie: "FC01", numero: "1", fecha: "2026-10-05", datosOficiales: modifica("2026-09-15"),
  baseGravada: "-100.00", igv: "-18.00", total: "-118.00",
});
export const CA1: readonly VentaLeidaPlana[] = Object.freeze([F1, F2, F3, B1, NC]);

export const conClave = (v: VentaLeidaPlana) => ({ ...v, clave: `${v.tipo}|${v.serie}|${v.numero}` });

/** Columna nueva o antigua de un objeto de montos (cadenas o Money), aunque el tipo todavía no la tenga. */
export const col = (o: object, c: string): string => String((o as Record<string, Money | string>)[c]);

/** Las cinco columnas nuevas de un objeto de montos, como cadenas. */
export const nuevas = (o: object): Record<string, string> => Object.fromEntries(COLUMNAS_NUEVAS.map((c) => [c, col(o, c)]));

/** Función pública del dominio que la 060 agrega (plan): falla con su nombre mientras no exista. */
export function exportada<T>(nombre: string): T {
  const f = (Publico as Record<string, unknown>)[nombre];
  if (typeof f !== "function") throw new Error(`@contapp/domain aun no exporta ${nombre} (060a, T3)`);
  return f as T;
}
