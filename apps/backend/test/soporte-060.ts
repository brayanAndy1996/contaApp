// Soporte de las pruebas HTTP de la spec 060a (T8): las cinco ventas de CA-1 (202610) y lecturas de las columnas nuevas. No es una
// prueba ni código de producción. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import { fila, type BancoVentas, type FilaV } from "./soporte-ventas.js";

export const VENTAS_060 = "ventas-propuesta-202610-060.txt";

/** Los doce componentes, en el orden del cuadre de R-1. */
export const DOCE = [
  "baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap",
  "icbper", "otros",
] as const;
export type Componente = (typeof DOCE)[number];
export type Trece = Record<Componente | "total", string>;

export const CERO_13: Readonly<Trece> = Object.freeze(
  Object.fromEntries([...DOCE, "total"].map((c) => [c, "0.00"])) as Trece,
);
export const trece = (o: Partial<Trece> = {}): Trece => ({ ...CERO_13, ...o });

/** Doce valores distintos, uno por campo; su suma es 294.50. */
export const DISTINTOS: Readonly<Trece> = Object.freeze({
  baseGravada: "100.00", descuentoBase: "-50.00", igv: "18.00", descuentoIgv: "-9.00", exportacion: "7.00", exonerada: "5.00",
  inafecta: "3.00", isc: "11.00", baseIvap: "200.00", ivap: "8.00", icbper: "0.50", otros: "1.00", total: "294.50",
});

/** Las cinco ventas de CA-1 como filas de siembra, con el mismo contenido que el TXT `ventas-propuesta-202610-060.txt`. */
export function filasCA1(): { f1: FilaV; f2: FilaV; f3: FilaV; b1: FilaV; nc: FilaV } {
  const sin = { baseGravada: "0.00", igv: "0.00" };
  const generico = { tipoDocContraparte: "6", docContraparte: "20700000096" };
  return {
    f1: fila("F001", 1, { tipo: "01", ...generico, fechaEmision: "2026-10-02", baseGravada: "1000.00", igv: "180.00", total: "1180.00" }),
    f2: fila("F001", 2, {
      tipo: "01", tipoDocContraparte: "0", fechaEmision: "2026-10-03", ...sin, exportacion: "2000.00", total: "2000.00", valorFob: "1950.00",
    }),
    f3: fila("F001", 3, {
      tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000045", ...sin, baseIvap: "500.00", ivap: "20.00", total: "520.00",
    }),
    b1: fila("B001", 1, {
      tipoDocContraparte: "0", fechaEmision: "2026-10-06", ...sin, exonerada: "300.00", total: "300.00", opGratuitas: "25.50",
    }),
    nc: fila("FC01", 1, {
      tipo: "07", ...generico, fechaEmision: "2026-10-10", ...sin, descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00",
    }),
  };
}

/** Nombre del cliente en las facturas y notas, y documento modificado (F002-5) de la nota, con la fecha dada. */
export async function completarDatos(v: BancoVentas, clienteId: string, o: { modFecha?: string | null } = {}): Promise<void> {
  await v.b.sql(
    "update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and serie in ('F001', 'FC01') and doc_contraparte <> '-'",
    [clienteId],
  );
  const fecha = o.modFecha === undefined ? "2026-09-15" : o.modFecha;
  if (fecha === null) return;
  await v.b.sql(
    "update venta set mod_fecha = $2, mod_tipo = '01', mod_serie = 'F002', mod_numero = '5' where cliente_id = $1 and tipo = '07'",
    [clienteId, fecha],
  );
}

export interface FilaBd extends Trece {
  id: string;
  clave: string;
  valor_fob: string | null;
  op_gratuitas: string | null;
  mod_fecha: string | null;
}

const COLUMNAS_SQL = `base_gravada::text as "baseGravada", descuento_base::text as "descuentoBase", igv::text as igv,
  descuento_igv::text as "descuentoIgv", exportacion::text as exportacion, exonerada::text as exonerada, inafecta::text as inafecta,
  isc::text as isc, base_ivap::text as "baseIvap", ivap::text as ivap, icbper::text as icbper, otros::text as otros, total::text as total`;

/** Las ventas del cliente con sus trece montos, FOB, gratuitas y fecha del modificado, por clave `tipo|SERIE|numero`. */
export async function ventasBd(v: BancoVentas, clienteId: string, periodo = "202610"): Promise<Map<string, FilaBd>> {
  const r = (await v.b.sql(
    `select id, clave, ${COLUMNAS_SQL}, valor_fob::text as valor_fob, op_gratuitas::text as op_gratuitas, mod_fecha::text as mod_fecha
       from venta where cliente_id = $1 and periodo = $2 order by clave`,
    [clienteId, periodo],
  )) as FilaBd[];
  return new Map(r.map((f) => [f.clave, f]));
}

/** Los trece montos de una fila, sin lo demás. */
export const montosDe = (f: object): Trece =>
  Object.fromEntries([...DOCE, "total"].map((c) => [c, (f as Record<string, string>)[c]])) as Trece;

/** Las versiones (`venta_version`) del cliente con sus trece montos, por `n`. */
export async function versionesBd(v: BancoVentas, clienteId: string): Promise<(Trece & { n: number; accion: string })[]> {
  return (await v.b.sql(`select n::int as n, accion, ${COLUMNAS_SQL} from venta_version where cliente_id = $1 order by venta_id, n`, [
    clienteId,
  ])) as (Trece & { n: number; accion: string })[];
}
