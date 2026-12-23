// Spec 053 · T3, CA-9: el mismo comprobante da igual resultado en las rutas de R-4 (R-MIX, prevalidación de compras,
// prevalidación de ventas y edición de celdas), contra un oráculo en céntimos enteros con su propia tabla de tasas.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { crearEvaluarCompras, type CompraEvaluable } from "./compras/evaluar";
import { aplicarEdicion } from "./compras/edicion";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import { erroresDeFilaVenta, prevalidar } from "./prevalidacion/index";
import { de, evaluar, fila, montosDe, PROV } from "../tests/ayudas/filas";
import { CABECERA, filaReemplazo } from "../tests/ayudas/filas-reemplazo";
import { CABECERA_VENTAS, ventaNum } from "../tests/ayudas/filas-venta";

const PERIODO = "202912";
const TIPOS = ["01", "03", "07", "08", "87", "88"] as const;
const NOTAS: readonly string[] = ["07", "08", "87", "88"];
const FECHAS = [
  "2022-08-31", "2022-09-01", "2025-12-31", "2026-01-01", "2026-12-31", "2027-01-01", "2027-12-31", "2028-01-01",
] as const;

/** Oráculo: tasas en milésimos con su vigencia (R-1), independiente de la tabla del dominio. */
const TASAS: readonly (readonly [number, string, string])[] = [
  [180, "0000-00-00", "9999-99-99"],
  [100, "2022-09-01", "2025-12-31"],
  [105, "2026-01-01", "2026-12-31"],
  [150, "2027-01-01", "2027-12-31"],
];
function tasasOraculo(tipo: string, emision: string, modificado: string | undefined): number[] {
  const desconocida = modificado === undefined || modificado === "";
  return TASAS.filter(([, desde, hasta]) => {
    const vigente = (f: string) => desde <= f && f <= hasta;
    if (!NOTAS.includes(tipo)) return vigente(emision);
    return desconocida ? desde <= emision : vigente(emision) || vigente(modificado);
  }).map(([t]) => t);
}
const esperadoDe = (bi: number, porMil: number) => Math.floor((bi * porMil + 500) / 1000);

const dec = (c: number): string => {
  const a = Math.abs(c);
  return `${c < 0 ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
};

const caso = fc.record({
  tipo: fc.constantFrom(...TIPOS),
  emision: fc.constantFrom(...FECHAS),
  modificado: fc.constantFrom(undefined, "", ...FECHAS),
  bi: fc.integer({ min: 100, max: 100_000_000 }),
  porMil: fc.constantFrom(180, 100, 105, 150, 70),
  delta: fc.integer({ min: -3, max: 3 }),
  signo: fc.constantFrom(1, -1),
});

const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };
const evaluarCompra = crearEvaluarCompras([PROV]);

describe("CA-9 · las rutas de R-4 coinciden con el oráculo", () => {
  it("R-MIX, compras, ventas y edición dan el mismo «cuadra»", () => {
    fc.assert(
      fc.property(caso, ({ tipo, emision, modificado, bi, porMil, delta, signo }) => {
        const igv = esperadoDe(bi, porMil) + delta;
        if (igv <= 0) return;
        const cuadra = tasasOraculo(tipo, emision, modificado).some((t) => Math.abs(igv - esperadoDe(bi, t)) <= 1);
        const biT = dec(signo * bi);
        const igvT = dec(signo * igv);
        const total = dec(signo * (bi + igv));
        const comprobante = { tipo, serie: "F001", numero: "1" };
        const datos =
          modificado === undefined
            ? {}
            : { datosOficiales: { modificado: { fecha: modificado, tipo: "01", serie: "F001", numero: "9" } } };
        const columnas = { biDg: biT, igvDg: igvT };

        const reglas = de(
          evaluar([
            fila(columnas, { comprobante, fechaEmision: emision, ...(modificado === undefined ? {} : { fechaModificado: modificado }) }),
          ]).hallazgos,
          "R-MIX",
        );
        const compraLeida: CompraEvaluable = {
          docTipo: PROV.tipo,
          docNumero: PROV.numero,
          tipoDoc: tipo,
          serie: "F001",
          numero: "1",
          fecha: emision,
          moneda: "PEN",
          tipoCambio: null, origen: "sire", monedaMontos: null,
          clasificada: false,
          montos: { ...CERO, ...columnas, total },
          ...datos,
        };
        const guardados = evaluarCompra(compraLeida).filter((h) => h.regla === "R-MIX");
        const compras = prevalidar(
          [filaReemplazo(columnas, { comprobante, fechaEmision: emision, ...datos })],
          { registro: REGISTRO_PROVISIONAL, cabecera: { ...CABECERA, periodo: PERIODO } },
        ).errores.filter((e) => e.codigo === "IGV");
        const venta = erroresDeFilaVenta(
          { ...CABECERA_VENTAS, periodo: PERIODO },
          ventaNum(tipo, "F001", "1", { fechaEmision: emision, montos: { baseGravada: biT, igv: igvT }, ...datos }),
          REGISTRO_PROVISIONAL,
        ).filter((e) => e.codigo === "IGV");
        const celda = aplicarEdicion(montosDe("PEN", {}), columnas, {
          tipo,
          emision,
          ...(modificado === undefined ? {} : { modificado }),
        }, { moneda: "PEN", tipoCambio: null }).cuadre.celdas.find((c) => c.columna === "igvDg")!;

        expect({
          reglas: reglas.length === 0,
          guardados: guardados.length === 0,
          compras: compras.length === 0,
          ventas: venta.length === 0,
          edicion: celda.cuadra,
        }).toEqual({ reglas: cuadra, guardados: cuadra, compras: cuadra, ventas: cuadra, edicion: cuadra });
      }),
      { seed: 53, numRuns: 400 },
    );
  });
});
