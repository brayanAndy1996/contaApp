// Spec 043 (T5; R-3, D-7): el previo de un periodo sin operaciones con un formato que permite el archivo vacío (el oficial) lleva el AVISO
// `SIN_FILAS` (sin fila): «Sin operaciones: se enviará un archivo vacío». Con el provisional sigue siendo el error de `prevalidar` y no hay aviso.
import { describe, expect, it } from "vitest";
import { prepararArchivo, REGISTRO_PROVISIONAL } from "../index";
import { CAB_RCE, CAB_RVIE, compra, registroRce, registroRvie, venta } from "../../tests/ayudas/oficial";

const COMPRAS = (vigente: ReturnType<typeof compra>[], original: ReturnType<typeof compra>[] = []) =>
  prepararArchivo({ libro: "compras", cabecera: CAB_RCE, original, vigente, permitirProvisional: true, registro: registroRce() });
const VENTAS = (vigente: ReturnType<typeof venta>[]) =>
  prepararArchivo({ libro: "ventas", cabecera: CAB_RVIE, original: [], vigente, saltos: [], permitirProvisional: true, registro: registroRvie() });

describe("aviso SIN_FILAS con el formato oficial (R-3)", () => {
  it("compras y ventas sin filas: apto, generable y un aviso SIN_FILAS sin fila", () => {
    for (const p of [COMPRAS([]), VENTAS([])]) {
      expect(p.resultado.apto).toBe(true);
      expect(p.generable).toBe(true);
      expect(p.avisos).toEqual([expect.objectContaining({ codigo: "SIN_FILAS", filaId: null })]);
    }
  });

  it("con todas las filas excluidas también avisa; con una fila generable no", () => {
    const original = compra({ biDg: "100.00", igvDg: "18.00" }, { id: "c1" });
    const excluida = compra({ biDg: "100.00", igvDg: "18.00" }, { id: "c1", estado: "excluida" });
    expect(COMPRAS([excluida], [original]).avisos.map((a) => a.codigo)).toEqual(["SIN_FILAS"]);
    const viva = compra({ biDg: "100.00", igvDg: "18.00" }, { estado: "agregada" });
    expect(COMPRAS([viva]).avisos).toEqual([]);
  });

  it("con el provisional no hay aviso: SIN_FILAS sigue siendo el error de la prevalidación", () => {
    const p = prepararArchivo({
      libro: "compras",
      cabecera: { rucDeclarante: "20700000002", periodo: "202610", libro: "compras" },
      original: [],
      vigente: [],
      permitirProvisional: true,
      registro: REGISTRO_PROVISIONAL,
    });
    expect(p.avisos).toEqual([]);
    expect(p.resultado.apto).toBe(false);
    expect(p.resultado.errores.map((e) => e.codigo)).toEqual(["SIN_FILAS"]);
  });
});
