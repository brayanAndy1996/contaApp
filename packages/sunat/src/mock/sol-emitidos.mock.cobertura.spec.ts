import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorDatos } from "../errores.js";
import type { ComprobanteEmitidoSol, CredencialSol, FilaVentaSire, PropuestaSire } from "../puertos.js";
import { MockSireApiClient } from "./sire-api-client.mock.js";
import { MockSolEmitidos } from "./sol-emitidos.mock.js";

// Spec 035 · T15 (tester). Ramas de `sol-emitidos.mock.ts` que las pruebas de T1 no ejercitan y que el umbral de
// 90 % por archivo del CI del worker mide (cobertura-worker: packages/sunat/src/**): filas inyectadas mal formadas,
// RUC "centinela" del SIRE mock (termina en 7, 8 o 9), ventas del SIRE sin documento del receptor y propuesta que no
// es de ventas. Prueban comportamiento público del mock (D-1, D-2, CA-4, CA-8), no detalles internos.
const PERIODO = "202610";
const RUC = "20100000001";
const cred = (ruc: string): CredencialSol => ({ ruc, usuarioSol: "CANARIO-USUARIO-sol", claveSol: "CANARIO-SOL-clave" });
const fila = (o: Partial<ComprobanteEmitidoSol> = {}): ComprobanteEmitidoSol => ({
  tipo: "03",
  serie: "B001",
  numero: "291",
  fechaEmision: "2026-10-04",
  tipoDocReceptor: "1",
  docReceptor: "12345678",
  nombreReceptor: "CLIENTE DE PRUEBA",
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
// Spec 060a: componentes nuevos de `FilaVentaSire`. Van con spread para que compile antes y después de agregarlos al tipo.
const NUEVOS_EN_CERO = { exportacion: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00" };
const venta = (o: Partial<FilaVentaSire> = {}): FilaVentaSire => ({
  tipo: "01",
  serie: "F001",
  numero: "1",
  docContraparte: "20999999991",
  fechaEmision: "2026-10-02",
  moneda: "PEN",
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  ...NUEVOS_EN_CERO,
  ...o,
});
const claveDe = (f: { tipo: string; serie: string; numero: string }) => `${f.tipo}|${f.serie.toUpperCase()}|${f.numero.replace(/^0+(?=.)/, "")}`;

afterEach(() => vi.restoreAllMocks());

describe("MockSolEmitidos · filas inyectadas mal formadas -> ErrorDatos (CA-4, CA-8)", () => {
  it.each([
    ["fecha con otro formato", { fechaEmision: "04/10/2026" }],
    ["fecha sin guiones", { fechaEmision: "20261004" }],
    ["un componente que es number", { baseGravada: 100 }],
    ["un componente con 3 decimales", { igv: "18.000" }],
    ["un componente vacío", { isc: "" }],
  ])("%s", (_c, defecto) => {
    const m = new MockSolEmitidos();
    expect(() => m.inyectar({ ruc: RUC, periodo: PERIODO, filas: [{ ...fila(), ...defecto } as unknown as ComprobanteEmitidoSol] })).toThrow(ErrorDatos);
  });

  it.each([
    ["null", null],
    ["un texto", "B001-291"],
    ["un número", 291],
    ["un arreglo", []],
  ])("una fila que es %s", (_c, mala) => {
    const m = new MockSolEmitidos();
    expect(() => m.inyectar({ ruc: RUC, periodo: PERIODO, filas: [mala as unknown as ComprobanteEmitidoSol] })).toThrow(ErrorDatos);
  });

  it.each([
    ["un texto", "no-es-lista"],
    ["un objeto", { 0: fila() }],
    ["null", null],
    ["undefined", undefined],
  ])("las filas son %s y no una lista", (_c, malas) => {
    const m = new MockSolEmitidos();
    expect(() => m.inyectar({ ruc: RUC, periodo: PERIODO, filas: malas as unknown as ComprobanteEmitidoSol[] })).toThrow(ErrorDatos);
  });

  it("el error es de mensaje fijo: no copia ni el documento ni el nombre de la fila mala", () => {
    const m = new MockSolEmitidos();
    let e: unknown;
    try {
      m.inyectar({ ruc: RUC, periodo: PERIODO, filas: [{ ...fila({ docReceptor: "DOC-CANARIO-77", nombreReceptor: "NOMBRE-CANARIO" }), total: 5 } as unknown as ComprobanteEmitidoSol] });
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(ErrorDatos);
    const t = `${(e as Error).message} ${JSON.stringify(e)}`;
    expect(t).not.toContain("DOC-CANARIO-77");
    expect(t).not.toContain("NOMBRE-CANARIO");
  });
});

describe("MockSolEmitidos · generado con RUC centinela del SIRE mock (D-2)", () => {
  it.each(["20100000007", "20100000008", "20100000009"])("el RUC %s no hereda el centinela del SIRE: trae el conjunto genérico con B001-291", async (ruc) => {
    const m = new MockSolEmitidos();
    const r = await m.listarComprobantesEmitidos(cred(ruc), { periodo: PERIODO });
    const claves = r.map(claveDe);
    expect(claves).toContain("03|B001|291");
    expect(new Set(claves).size).toBeGreaterThan(1);
    const neutro = await m.listarComprobantesEmitidos(cred(RUC), { periodo: PERIODO });
    expect(r).toEqual(neutro);
  });
});

describe("MockSolEmitidos · ventas del SIRE convertidas a emitidos (D-2)", () => {
  const propuesta = (filas: FilaVentaSire[]): PropuestaSire => ({ libro: "ventas", periodo: PERIODO, filas });

  it("una venta del SIRE con documento del receptor lleva su nombre de prueba y tipo de cambio; sin documento queda sin nombre ni tipo", async () => {
    vi.spyOn(MockSireApiClient.prototype, "descargarPropuesta").mockResolvedValue(
      propuesta([
        venta({ numero: "1", tipoDocContraparte: "6", docContraparte: "20999999991" }),
        venta({ numero: "2", tipoDocContraparte: undefined, docContraparte: "-" }),
        venta({ numero: "3", tipoDocContraparte: "6", moneda: "USD", tipoCambio: "3.752", total: "118.00" }),
      ]),
    );
    const r = await new MockSolEmitidos().listarComprobantesEmitidos(cred(RUC), { periodo: PERIODO });
    const f1 = r.find((f) => f.serie === "F001" && f.numero === "1");
    const f2 = r.find((f) => f.serie === "F001" && f.numero === "2");
    const f3 = r.find((f) => f.serie === "F001" && f.numero === "3");
    expect(f1).toMatchObject({ tipoDocReceptor: "6", docReceptor: "20999999991", tipoCambio: null, estado: "vigente", fuente: "portal" });
    expect(f1?.nombreReceptor).toContain("20999999991");
    expect(f2).toMatchObject({ tipoDocReceptor: null, nombreReceptor: null, tipoCambio: null });
    expect(f3).toMatchObject({ moneda: "USD", tipoCambio: "3.752" });
  });

  it("lo que el SIRE ya trae no se repite: la propuesta con B001-291 en cualquier forma no duplica la boleta", async () => {
    vi.spyOn(MockSireApiClient.prototype, "descargarPropuesta").mockResolvedValue(
      propuesta([venta({ tipo: "03", serie: "b001", numero: "00291", tipoDocContraparte: "1", docContraparte: "12345678" })]),
    );
    const r = await new MockSolEmitidos().listarComprobantesEmitidos(cred(RUC), { periodo: PERIODO });
    expect(r.filter((f) => claveDe(f) === "03|B001|291")).toHaveLength(1);
  });

  it("una propuesta que no es de ventas es ErrorDatos de mensaje fijo", async () => {
    vi.spyOn(MockSireApiClient.prototype, "descargarPropuesta").mockResolvedValue({ libro: "compras", periodo: PERIODO, filas: [] });
    const r = new MockSolEmitidos().listarComprobantesEmitidos(cred(RUC), { periodo: PERIODO });
    await expect(r).rejects.toBeInstanceOf(ErrorDatos);
    await r.catch((e: unknown) => {
      const t = `${(e as Error).message} ${JSON.stringify(e)}`;
      expect(t).not.toContain(RUC);
      expect(t).not.toContain("CANARIO");
    });
  });
});
