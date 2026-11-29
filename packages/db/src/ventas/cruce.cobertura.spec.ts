// Spec 035 (T15, tester): ramas de `cruce.ts` que las pruebas de T3 no ejercitan y que el umbral de 90 % por archivo mide:
// un emitido que no es objeto (guarda 22023 sin ir a la BD), una respuesta de la funcion sin id (VentasRepoError «desconocido»,
// sin filtrar nada) y un cruce sin trabajo asociado (`trabajo_id` nulo). Comportamiento publico del repositorio (D-3, D-4, CA-4, CA-8).
import { describe, expect, it } from "vitest";
import { txFalso } from "../trabajos/soporte-prueba";
import { leerUltimoCruce, registrarCruce, type EmitidoNuevo } from "./cruce";
import { VentasRepoError } from "./errores";

const CLIENTE = "00000000-0000-4000-8000-0000000000c1";
const TRABAJO = "00000000-0000-4000-8000-0000000000e1";
const CRUCE = "00000000-0000-4000-8000-0000000000d1";

const emitido = (o: Partial<EmitidoNuevo> = {}): EmitidoNuevo => ({
  tipo: "03",
  serie: "B001",
  numero: "291",
  clave: "03|B001|291",
  fechaEmision: "2026-10-15",
  tipoDocReceptor: "1",
  docReceptor: "12345678",
  nombreReceptor: "Cliente de prueba",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: null,
  inafecta: null,
  isc: null,
  icbper: null,
  otros: null,
  total: "118.00",
  estado: "vigente",
  fuente: "portal",
  ...o,
});
const entrada = (emitidos: EmitidoNuevo[]) => ({ clienteId: CLIENTE, periodo: "202610", trabajoId: TRABAJO, emitidos });

async function falla(p: Promise<unknown>): Promise<VentasRepoError> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof VentasRepoError)) throw e;
    return e;
  }
  throw new Error("se esperaba un VentasRepoError y no fallo");
}

describe("registrarCruce: entradas que no son emitidos (22023 sin consultar)", () => {
  it.each([
    ["null", null],
    ["un texto", "03|B001|291"],
    ["un numero", 291],
  ])("un elemento que es %s da 22023 y no llama a la BD", async (_c, malo) => {
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    const e = await falla(registrarCruce(tx, entrada([emitido(), malo as unknown as EmitidoNuevo])));
    expect(e.codigo).toBe("22023");
    expect(llamadas).toHaveLength(0);
  });
});

describe("registrarCruce: la funcion no devuelve el id del encabezado", () => {
  it.each([
    ["sin filas", { rows: [] }],
    ["con id nulo", { rows: [{ id: null }] }],
    ["con id que no es texto", { rows: [{ id: 7 }] }],
  ])("%s: VentasRepoError «desconocido»", async (_c, respuesta) => {
    const { tx } = txFalso(respuesta);
    const e = await falla(registrarCruce(tx, entrada([emitido()])));
    expect(e.codigo).toBe("desconocido");
    expect(`${e.message} ${JSON.stringify(e)}`).not.toContain("12345678");
  });
});

describe("leerUltimoCruce: un cruce sin trabajo asociado", () => {
  it("trabajo_id nulo sale como trabajoId null y las filas se leen igual", async () => {
    const fila = {
      tipo: "03",
      serie: "B001",
      numero: "291",
      clave: "03|B001|291",
      fecha_emision: "2026-10-15",
      tipo_doc_receptor: "1",
      doc_receptor: "12345678",
      nombre_receptor: null,
      moneda: "PEN",
      tipo_cambio: null,
      base_gravada: "100.00",
      igv: "18.00",
      exonerada: null,
      inafecta: null,
      isc: null,
      icbper: null,
      otros: null,
      total: "118.00",
      estado: "vigente",
      fuente: "portal",
    };
    const { tx } = txFalso(
      { rows: [{ id: CRUCE, periodo: "202610", trabajo_id: null, ejecutado_en: new Date("2026-11-29T15:00:00Z"), emitidos: 1, vigentes: 1, anulados: 0 }] },
      { rows: [fila] },
    );
    const c = await leerUltimoCruce(tx, CLIENTE, "202610");
    expect(c).not.toBeNull();
    expect(c!.trabajoId).toBeNull();
    expect(c!.filas).toHaveLength(1);
    expect(c!.filas[0]!.nombreReceptor).toBeNull();
    expect(c!.filas[0]!.total).toBe("118.00");
  });
});
