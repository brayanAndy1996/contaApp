// Spec 060 · T1 (rojo). Líneas del Anexo 3 con exportación, IVAP y descuentos (R-3, R-5; CA-2, CA-5), escritas a mano
// campo por campo. RUC de fixtures/rucs-prueba.json.
import { describe, expect, it } from "vitest";
import { generarTxt, ventaAFila } from "../index";
import type { VentaLeidaPlana } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import { CAB_RVIE, CAMPOS_1_A_3, lineaEsperada as L } from "../../tests/ayudas/oficial";
import { CA1, DOCE_DISTINTOS, F1, F2, NC, NC_A_MANO, TOTAL_DOCE, leida, modifica } from "../../tests/ayudas/ventas-060";

const lineas = (...v: VentaLeidaPlana[]): string[] => lineasCrlf(generarTxt(v.map(ventaAFila), CAB_RVIE).bytes);
const campos = (v: VentaLeidaPlana): string[] => {
  const [l] = lineas(v);
  return (l as string).split("|");
};
/** Campos n a m del anexo (desde 1, ambos incluidos). */
const del = (v: VentaLeidaPlana, n: number, m: number): string[] => campos(v).slice(n - 1, m);

const CLIENTE = ["6", "20700000011", "CLIENTE UNO SAC"];
const SIN_CLIENTE = ["", "", ""];
const MOD_09 = ["15/09/2026", "01", "F001", "99"];
const SIN_MOD = ["", "", "", ""];

/** Línea completa: `montos` son los campos 14 a 26. */
const linea = (fecha: string, comprobante: readonly string[], cliente: readonly string[], montos: readonly string[], mod = SIN_MOD): string =>
  L([...CAMPOS_1_A_3, "", fecha, "", ...comprobante, "", ...cliente, ...montos, "PEN", "", ...mod, ""], 33);

const LINEA_NC = linea("05/10/2026", ["07", "FC01", "1"], CLIENTE,
  ["0.00", "0.00", "-100.00", "0.00", "-18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-118.00"], MOD_09);

describe("060 · CA-2: las cinco ventas de CA-1", () => {
  it("cada línea, campo por campo, en orden de fecha", () => {
    //        14         15         16        17        18        19        20      21      22        23       24      25      26
    expect(lineas(...CA1)).toEqual([
      linea("01/10/2026", ["01", "F001", "1"], CLIENTE,
        ["0.00", "1000.00", "0.00", "180.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "1180.00"]),
      linea("02/10/2026", ["01", "F001", "2"], SIN_CLIENTE,
        ["2000.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "2000.00"]),
      linea("03/10/2026", ["01", "F001", "3"], CLIENTE,
        ["0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "500.00", "20.00", "0.00", "0.00", "520.00"]),
      linea("04/10/2026", ["03", "B001", "1"], SIN_CLIENTE,
        ["0.00", "0.00", "0.00", "0.00", "0.00", "300.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "300.00"]),
      LINEA_NC,
    ]);
  });

  it("la nota escrita a mano en base e IGV da la misma línea que con descuentos", () => {
    expect(lineas(NC)).toEqual([LINEA_NC]);
    expect(lineas(NC_A_MANO)).toEqual([LINEA_NC]);
  });
});

describe("060 · doce valores distintos: cada uno en su campo", () => {
  it("una factura con los doce: campos 14 a 26", () => {
    const v: VentaLeidaPlana = { ...F1, ...DOCE_DISTINTOS, total: TOTAL_DOCE };
    //                              14      15        16        17       18       19      20      21       22        23      24      25      26
    expect(del(v, 14, 26)).toEqual(["7.00", "100.00", "-50.00", "18.00", "-9.00", "5.00", "3.00", "11.00", "200.00", "8.00", "0.50", "1.00", "294.50"]);
  });
});

describe("060 · R-3: notas de crédito", () => {
  const montos = { baseGravada: "-30.00", igv: "-5.40", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-153.40" };
  const nota = (fechaModificado: string, over: Record<string, string> = {}): VentaLeidaPlana =>
    ({ ...NC, ...montos, ...over, datosOficiales: modifica(fechaModificado) }) as VentaLeidaPlana;

  it("de un periodo anterior: 16 = base + descuento, 18 = IGV + descuento, 15 y 17 en 0.00", () => {
    expect(del(nota("2026-09-30"), 15, 18)).toEqual(["0.00", "-130.00", "0.00", "-23.40"]);
  });

  it("del periodo en curso: cada monto en su campo", () => {
    expect(del(nota("2026-10-01"), 15, 18)).toEqual(["-30.00", "-100.00", "-5.40", "-18.00"]);
  });

  it("exportación e IVAP siguen en 14, 22 y 23 aunque sea de un periodo anterior", () => {
    const v = nota("2026-09-15", { exportacion: "-200.00", baseIvap: "-500.00", ivap: "-20.00", total: "-873.40" });
    expect([...del(v, 14, 18), ...del(v, 22, 23)]).toEqual(["-200.00", "0.00", "-130.00", "0.00", "-23.40", "-500.00", "-20.00"]);
  });

  it.each(["2026-09-15", "2026-10-01"])("CA-5: una nota de exportación de -200.00 (modificado %s) va en el 14", (fecha) => {
    const v = leida({ tipo: "07", serie: "FC01", numero: "2", fecha: "2026-10-05", exportacion: "-200.00", total: "-200.00", datosOficiales: modifica(fecha) });
    expect(del(v, 14, 26)).toEqual(["-200.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-200.00"]);
  });

  it("CA-5: F001-2 sale sin cliente en los campos 11 a 13", () => {
    expect(del(F2, 11, 14)).toEqual(["", "", "", "2000.00"]);
  });
});
