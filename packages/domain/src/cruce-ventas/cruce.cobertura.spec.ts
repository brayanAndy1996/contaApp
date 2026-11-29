// Spec 035 (T15, tester): ramas de `cruzarEmitidos` que las pruebas de T2 no ejercitan y que el umbral de 90 % por archivo mide:
// el orden cuando el primero es el de más dígitos, números que no son solo dígitos y el desempate entre comprobantes que
// normalizan igual (misma serie en otra caja o el mismo número con ceros). D-5, CA-3: solo cambia el orden, nunca qué es faltante.
import { describe, expect, it } from "vitest";
import { cruzarEmitidos } from "./index";

type Emitido = Parameters<typeof cruzarEmitidos>[0][number];

const emitido = (tipo: string, serie: string, numero: string, extra: Record<string, unknown> = {}): Emitido =>
  ({
    tipo,
    serie,
    numero,
    fechaEmision: "2026-10-15",
    tipoDocReceptor: "1",
    docReceptor: "44444444",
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
    ...extra,
  }) as Emitido;

const ids = (xs: Emitido[]) => xs.map((x) => `${x.tipo}|${x.serie}|${x.numero}`);

describe("orden de los faltantes: casos de borde (D-5)", () => {
  it("un número más largo va después aunque llegue primero (10 después de 9, 100 después de 10)", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "100"), emitido("01", "F001", "10"), emitido("01", "F001", "9")], []);
    expect(ids(r.faltantes)).toEqual(["01|F001|9", "01|F001|10", "01|F001|100"]);
  });

  it("los ceros a la izquierda no cambian el orden numérico: 00010 después de 9 y antes de 0011", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "0011"), emitido("01", "F001", "00010"), emitido("01", "F001", "9")], []);
    expect(ids(r.faltantes)).toEqual(["01|F001|9", "01|F001|00010", "01|F001|0011"]);
  });

  it("un número que no es solo dígitos se ordena como texto y no rompe el cruce", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "B2"), emitido("01", "F001", "A9"), emitido("01", "F001", "7")], []);
    expect(r.faltantes).toHaveLength(3);
    expect(ids(r.faltantes)).toEqual(["01|F001|7", "01|F001|A9", "01|F001|B2"]);
  });

  it("dos emitidos que normalizan igual (serie en otra caja o número con ceros) salen ambos, en orden estable e independiente de la entrada", () => {
    const a = emitido("03", "B001", "291");
    const b = emitido("03", "b001", "291");
    const c = emitido("03", "B001", "0291");
    const uno = cruzarEmitidos([a, b, c], []);
    const dos = cruzarEmitidos([c, b, a], []);
    expect(uno.faltantes).toHaveLength(3);
    expect(ids(uno.faltantes)).toEqual(ids(dos.faltantes));
  });

  it("el mismo desempate vale para los anulados", () => {
    const a = emitido("03", "B001", "291", { estado: "anulado" });
    const b = emitido("03", "b001", "291", { estado: "anulado" });
    const uno = cruzarEmitidos([a, b], []);
    const dos = cruzarEmitidos([b, a], []);
    expect(uno.faltantes).toEqual([]);
    expect(ids(uno.anulados)).toEqual(ids(dos.anulados));
    expect(uno.anulados).toHaveLength(2);
  });
});
