// Spec 072 (R-3): `conMarca`, el único lugar que decide la marca de la versión nueva, sin BD. Los estados se leen a lo sumo una vez por
// petición (un lote de 5.000 filas no puede hacer una consulta por fila) y solo si alguna fila los necesita.
import type { CompraConXml, TransformarCompra } from "@contapp/db";
import { describe, expect, it, vi } from "vitest";
import { conMarca, estadosUnaVez, transformarExcluir, transformarRestaurar, type CargarEstadosMontos } from "./transformar.js";

const fila = (id: string, o: Partial<CompraConXml> = {}): CompraConXml =>
  ({ id, origen: "sire", moneda: "USD", tipoCambio: "3.750", monedaMontos: null, excluida: false, motivo: null, clasificada: false, montos: {}, ...o }) as CompraConXml;
const estados = (m: [string, "por_confirmar" | "por_revisar"][] = []) => vi.fn<CargarEstadosMontos>(async () => new Map(m));

describe("conMarca", () => {
  it("fila del SIRE en dólares sin marca: por revisar la conserva vacía; si no, escribe `PEN`; una sola lectura para el lote", async () => {
    const cargar = estados([["revisar", "por_revisar"]]);
    const t = conMarca(transformarExcluir, estadosUnaVez(cargar));
    expect(await t(fila("revisar"), {})).toMatchObject({ monedaMontos: null });
    for (const id of ["a", "b", "c"]) expect(await t(fila(id), {})).toMatchObject({ monedaMontos: "PEN", excluida: true });
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it("no toca ni consulta nada para una fila en soles, una ya marcada, una agregada por confirmar o una del SIRE sin tipo de cambio", async () => {
    const cargar = estados();
    const t = conMarca(transformarExcluir, cargar);
    expect(await t(fila("pen", { moneda: "PEN", tipoCambio: null }), {})).toMatchObject({ monedaMontos: null });
    expect(await t(fila("marcada", { monedaMontos: "PEN" }), {})).toMatchObject({ monedaMontos: "PEN" });
    expect(await t(fila("agregada", { origen: "agregada" }), {})).toMatchObject({ monedaMontos: null });
    expect(await t(fila("sinTc", { tipoCambio: null }), {})).toMatchObject({ monedaMontos: null });
    expect(cargar).not.toHaveBeenCalled();
  });

  it("un rechazo pasa tal cual, sin leer estados", async () => {
    const cargar = estados();
    expect(await conMarca(transformarRestaurar as TransformarCompra, cargar)(fila("a"), {})).toEqual({ rechazo: "no_excluida" });
    expect(cargar).not.toHaveBeenCalled();
  });
});
