// Spec 035 (T2, rojo): `cruzarEmitidos` (D-5, plan Contratos: Dominio). Compara los emitidos en SOL con las ventas de la
// propuesta por `claveNormalizada`; lo presente (sire, manual, excluida) no es faltante; el anulado va aparte; orden por
// tipo, serie y número numérico; no muta la entrada. CA-1 (boleta 291), CA-2 (07), CA-3 (clave, presentes, anulados).
import { describe, expect, it } from "vitest";
import { cruzarEmitidos } from "./index";

type Emitido = Parameters<typeof cruzarEmitidos>[0][number];
type Venta = Parameters<typeof cruzarEmitidos>[1][number];

/** Un emitido de SOL con los campos del puerto; solo se indica lo que importa en cada prueba. */
function emitido(tipo: string, serie: string, numero: string, extra: Record<string, unknown> = {}): Emitido {
  return {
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
  } as Emitido;
}

/** Una venta de la propuesta: solo importa su identidad (sire, manual o excluida cuentan igual). */
function venta(tipo: string, serie: string, numero: string, extra: Record<string, unknown> = {}): Venta {
  return { tipo, serie, numero, ...extra } as Venta;
}

const ids = (xs: Emitido[]) => xs.map((x) => `${x.tipo}|${x.serie}|${x.numero}`);

describe("CA-1 · boleta 291: B001-290 y B001-292 en la propuesta, B001-291 en SOL", () => {
  const ventas = [venta("03", "B001", "290"), venta("03", "B001", "292")];
  const emitidos = [emitido("03", "B001", "290"), emitido("03", "B001", "291"), emitido("03", "B001", "292")];
  const r = cruzarEmitidos(emitidos, ventas);

  it("B001-291 es el único faltante y no hay anulados", () => {
    expect(ids(r.faltantes)).toEqual(["03|B001|291"]);
    expect(r.anulados).toEqual([]);
  });

  it("el faltante conserva todos los campos de SOL tal cual (para prellenar el formulario)", () => {
    expect(r.faltantes[0]).toEqual(emitidos[1]);
  });

  // Cambiada por 059a (plan, «Dominio»): el resultado gana `excluidas` (R-4; vacía si no hay ventas excluidas).
  it("el resultado solo tiene faltantes, anulados y excluidas", () => {
    expect(Object.keys(r).sort()).toEqual(["anulados", "excluidas", "faltantes"]);
  });

  it("agregada la 291 a la propuesta, ya no sale (sin volver a cruzar)", () => {
    const despues = cruzarEmitidos(emitidos, [...ventas, venta("03", "B001", "291")]);
    expect(despues.faltantes).toEqual([]);
  });
});

describe("CA-2 · nota de crédito 07 ausente de la propuesta", () => {
  it("sale como faltante con sus montos en negativo intactos", () => {
    const nota = emitido("07", "FC01", "5", { baseGravada: "-50.00", igv: "-9.00", total: "-59.00" });
    const r = cruzarEmitidos([nota], [venta("01", "F001", "1")]);
    expect(ids(r.faltantes)).toEqual(["07|FC01|5"]);
    expect(r.faltantes[0]!.total).toBe("-59.00");
    expect(r.faltantes[0]!.baseGravada).toBe("-50.00");
  });

  it("la 07 no se confunde con una factura de la misma serie y número", () => {
    const r = cruzarEmitidos([emitido("07", "F001", "1")], [venta("01", "F001", "1")]);
    expect(ids(r.faltantes)).toEqual(["07|F001|1"]);
  });
});

describe("CA-3 · clave normalizada, presentes y anulados", () => {
  it("03|b001|00291 es la misma clave que 03|B001|291 (en ambos sentidos)", () => {
    expect(cruzarEmitidos([emitido("03", "b001", "00291")], [venta("03", "B001", "291")]).faltantes).toEqual([]);
    expect(cruzarEmitidos([emitido("03", "B001", "291")], [venta("03", "b001", "00291")]).faltantes).toEqual([]);
  });

  it("una venta excluida cuenta como presente", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "7")], [venta("01", "F001", "7", { excluida: true, origen: "sire" })]);
    expect(r.faltantes).toEqual([]);
  });

  it("una venta manual cuenta como presente", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "8")], [venta("01", "F001", "8", { origen: "manual" })]);
    expect(r.faltantes).toEqual([]);
  });

  it("un anulado ausente de la propuesta sale en anulados y no en faltantes", () => {
    const anulado = emitido("01", "F001", "9", { estado: "anulado" });
    const r = cruzarEmitidos([anulado, emitido("01", "F001", "10")], []);
    expect(ids(r.anulados)).toEqual(["01|F001|9"]);
    expect(ids(r.faltantes)).toEqual(["01|F001|10"]);
    expect(r.anulados[0]).toEqual(anulado);
  });

  it("solo anulados: faltantes vacío", () => {
    const r = cruzarEmitidos([emitido("03", "B001", "1", { estado: "anulado" })], []);
    expect(r.faltantes).toEqual([]);
    expect(ids(r.anulados)).toEqual(["03|B001|1"]);
  });

  it("el tipo no se normaliza: 01 y 1 son claves distintas", () => {
    expect(ids(cruzarEmitidos([emitido("01", "F001", "1")], [venta("1", "F001", "1")]).faltantes)).toEqual(["01|F001|1"]);
  });

  it("los ceros solo se quitan a la izquierda: 00100 es 100, no 1", () => {
    expect(cruzarEmitidos([emitido("03", "B001", "00100")], [venta("03", "B001", "100")]).faltantes).toEqual([]);
    expect(ids(cruzarEmitidos([emitido("03", "B001", "00100")], [venta("03", "B001", "1")]).faltantes)).toEqual(["03|B001|00100"]);
  });
});

describe("orden: tipo, serie y número numérico", () => {
  it("ordena por tipo, luego serie, luego número como número (9 antes que 10 y 100)", () => {
    const entrada = [
      emitido("07", "F001", "1"),
      emitido("03", "B002", "3"),
      emitido("03", "B001", "100"),
      emitido("01", "F001", "2"),
      emitido("03", "B001", "9"),
      emitido("03", "B001", "00010"),
    ];
    const r = cruzarEmitidos(entrada, []);
    expect(ids(r.faltantes)).toEqual([
      "01|F001|2",
      "03|B001|9",
      "03|B001|00010",
      "03|B001|100",
      "03|B002|3",
      "07|F001|1",
    ]);
  });

  it("el orden no depende del de entrada", () => {
    const base = [emitido("03", "B001", "5"), emitido("03", "B001", "20"), emitido("01", "F001", "3"), emitido("03", "B003", "1")];
    const a = ids(cruzarEmitidos(base, []).faltantes);
    const b = ids(cruzarEmitidos([...base].reverse(), []).faltantes);
    expect(b).toEqual(a);
  });

  it("los anulados también salen ordenados", () => {
    const r = cruzarEmitidos(
      [
        emitido("03", "B001", "30", { estado: "anulado" }),
        emitido("01", "F001", "4", { estado: "anulado" }),
        emitido("03", "B001", "4", { estado: "anulado" }),
      ],
      [],
    );
    expect(ids(r.anulados)).toEqual(["01|F001|4", "03|B001|4", "03|B001|30"]);
  });
});

describe("vacíos y no mutación", () => {
  // Cambiada por 059a: `excluidas` es un campo nuevo de `ResultadoCruce`.
  it("sin emitidos: nada que listar, con o sin ventas", () => {
    expect(cruzarEmitidos([], [])).toEqual({ faltantes: [], anulados: [], excluidas: [] });
    expect(cruzarEmitidos([], [venta("03", "B001", "1")])).toEqual({ faltantes: [], anulados: [], excluidas: [] });
  });

  it("sin ventas: todo lo vigente es faltante", () => {
    const r = cruzarEmitidos([emitido("03", "B001", "1"), emitido("03", "B001", "2")], []);
    expect(ids(r.faltantes)).toEqual(["03|B001|1", "03|B001|2"]);
  });

  it("no muta las entradas ni devuelve sus mismos arreglos", () => {
    const emitidos = [emitido("03", "B001", "20"), emitido("03", "b001", "00003"), emitido("01", "F001", "1", { estado: "anulado" })];
    const ventas = [venta("03", "B001", "3")];
    const copiaE = structuredClone(emitidos);
    const copiaV = structuredClone(ventas);
    const r = cruzarEmitidos(emitidos, ventas);
    expect(emitidos).toEqual(copiaE);
    expect(ventas).toEqual(copiaV);
    expect(r.faltantes).not.toBe(emitidos);
    expect(ids(r.faltantes)).toEqual(["03|B001|20"]);
  });

  it("es determinista: dos llamadas con la misma entrada dan lo mismo", () => {
    const e = [emitido("03", "B001", "2"), emitido("03", "B001", "1")];
    expect(cruzarEmitidos(e, [])).toEqual(cruzarEmitidos(e, []));
  });
});

describe("CA-5 y CA-8 en el dominio: los montos pasan sin tocarse", () => {
  it("una factura USD con tipo de cambio 3.752 conserva moneda, tipo de cambio y montos como cadenas", () => {
    const usd = emitido("01", "F001", "77", { moneda: "USD", tipoCambio: "3.752", baseGravada: "100.00", igv: "18.00", total: "118.00" });
    const [f] = cruzarEmitidos([usd], []).faltantes;
    expect(f!.moneda).toBe("USD");
    expect(f!.tipoCambio).toBe("3.752");
    expect(f!.total).toBe("118.00");
  });

  it("un nombre con <script> llega tal cual (el saneo es de la presentación, no del dominio)", () => {
    const nombre = "<script>alert(1)</script>";
    const [f] = cruzarEmitidos([emitido("01", "F001", "78", { nombreReceptor: nombre })], []).faltantes;
    expect(f!.nombreReceptor).toBe(nombre);
  });
});

// Spec 059a · T1 (R-4, CA-2; 035 D-5). `VentaPresente.excluida?: boolean` y `ResultadoCruce.excluidas`: los emitidos VIGENTES cuya
// clave es la de una venta excluida, en el orden de `faltantes`. La excluida sigue sin ser faltante; no se comparan montos.
describe("059 · excluidas: emitidos vigentes que están en la propuesta como venta excluida", () => {
  const excluidasDe = (r: unknown): Emitido[] => (r as { excluidas: Emitido[] }).excluidas;
  const excluida = (tipo: string, serie: string, numero: string): Venta => venta(tipo, serie, numero, { excluida: true });

  it("F001-11 excluida y vigente en SOL: va en excluidas, no en faltantes ni en anulados", () => {
    const emitidos = [emitido("01", "F001", "10"), emitido("01", "F001", "11", { total: "999.00" })];
    const r = cruzarEmitidos(emitidos, [venta("01", "F001", "10", { excluida: false }), excluida("01", "F001", "11")]);
    expect(r.faltantes).toEqual([]);
    expect(r.anulados).toEqual([]);
    expect(excluidasDe(r)).toEqual([emitidos[1]]);
    expect(excluidasDe(r)[0]).toBe(emitidos[1]); // el mismo objeto, sin tocar montos
  });

  it("boleta 291 excluida (b001 y 00291 en SOL): misma clave normalizada", () => {
    const r = cruzarEmitidos([emitido("03", "b001", "00291")], [excluida("03", "B001", "291")]);
    expect(r.faltantes).toEqual([]);
    expect(ids(excluidasDe(r))).toEqual(["03|b001|00291"]);
  });

  it("una venta presente sin excluir (o agregada a mano) no sale en ninguna lista", () => {
    const r = cruzarEmitidos(
      [emitido("03", "B001", "1"), emitido("03", "B001", "2")],
      [venta("03", "B001", "1"), venta("03", "B001", "2", { excluida: false })],
    );
    expect(r.faltantes).toEqual([]);
    expect(excluidasDe(r)).toEqual([]);
  });

  it("un anulado en SOL que además está excluido no va en excluidas", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "9", { estado: "anulado" })], [excluida("01", "F001", "9")]);
    expect(excluidasDe(r)).toEqual([]);
    expect(r.faltantes).toEqual([]);
  });

  it("una excluida que SOL no lista no aparece", () => {
    const r = cruzarEmitidos([emitido("01", "F001", "10")], [excluida("01", "F001", "11")]);
    expect(excluidasDe(r)).toEqual([]);
    expect(ids(r.faltantes)).toEqual(["01|F001|10"]);
  });

  it("salen en el orden de faltantes: tipo, serie y número numérico", () => {
    const entrada = [emitido("03", "B001", "100"), emitido("03", "B001", "9"), emitido("01", "F001", "2"), emitido("03", "B001", "10")];
    const r = cruzarEmitidos(
      entrada,
      entrada.map((e) => excluida(e.tipo, e.serie, e.numero)),
    );
    expect(ids(excluidasDe(r))).toEqual(["01|F001|2", "03|B001|9", "03|B001|10", "03|B001|100"]);
  });
});
