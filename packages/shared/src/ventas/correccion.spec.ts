import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 059b · C1 (rojo). Contratos HTTP de corregir ventas y ponerlas en 0.00 (plan 059b «HTTP»; R-7 a R-9, R-12). Los
// esquemas se leen por nombre del índice del paquete para que el typecheck no dependa de que ya existan. Nombres que fija
// esta prueba para C2 (`ventas/correccion.ts`):
//  - corregirVentaSchema: ESTRICTO, {versionBase, montos}; montos ESTRICTO con los 12 componentes (sin total), cadenas.
//    Spec 060a (R-6, CA-3): antes eran 7; se suman exportación, descuentos e IVAP, y si falta uno se rechaza (nunca 0.00 por omisión).
//    Los montos de las respuestas (antes, después, historial) son 13 (12 + total), y los avisos suman `ivap_no_cuadra`.
//  - vistaCorregirVentaSchema: ESTRICTO, {montos}.
//  - ponerVentaEnCeroSchema y volverVentaAlOriginalSchema: ESTRICTOS, {versionBase}.
//  - vistaCorregirVentaRespuestaSchema: {antes: 8 montos, despues: 8 montos, bloqueos: {codigo, campo: string | null,
//    explicacion}[], avisos: ("nota_en_positivo" | "venta_en_negativo" (P-10, C10b))[]}.
//  - ACCIONES_VERSION_VENTA = corregir, cero, original.
//  - versionesVentaSchema: {version, versiones: {n, accion, montos (8), autor: Autor | null, en: ISO}[]}. La versión 1 (la
//    fila guardada) va en la lista con accion «original»; su autor es null si vino del SIRE.
//  - cabeceraVentaSchema (lupa) suma `corregida: boolean`, false si no viene (como en compras).
type Resultado = { success: boolean; data?: unknown };
const exportado = <T>(nombre: string): T => {
  const v = (shared as Record<string, unknown>)[nombre];
  if (v === undefined) throw new Error(`@contapp/shared aun no exporta ${nombre} (implementacion pendiente, C2)`);
  return v as T;
};
const analizar = (nombre: string, v: unknown): Resultado => exportado<{ safeParse: (v: unknown) => Resultado }>(nombre).safeParse(v);
const datos = (nombre: string, v: unknown) => {
  const r = analizar(nombre, v);
  expect(r.success).toBe(true);
  return r.data;
};
const rechaza = (nombre: string, v: unknown) => expect(analizar(nombre, v).success).toBe(false);

const componentes = {
  baseGravada: "550.00",
  igv: "99.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
};
const NUEVOS = ["exportacion", "descuentoBase", "descuentoIgv", "baseIvap", "ivap"] as const;
const sinClaves = (o: object, claves: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !claves.includes(k)));
/** Un valor distinto por componente: ninguno puede perderse ni cambiar de clave. */
const doce = {
  baseGravada: "1.01",
  igv: "2.02",
  exonerada: "3.03",
  inafecta: "4.04",
  isc: "5.05",
  icbper: "6.06",
  otros: "7.07",
  exportacion: "8.08",
  descuentoBase: "-9.09",
  descuentoIgv: "-10.10",
  baseIvap: "11.11",
  ivap: "0.44",
};
const montos = { ...componentes, total: "649.00" };

describe.each([
  ["corregirVentaSchema", { versionBase: 1 }],
  ["vistaCorregirVentaSchema", {}],
])("%s", (nombre, base) => {
  it("acepta los 12 componentes y no los altera", () => {
    const cuerpo = { ...base, montos: doce };
    expect(datos(nombre, cuerpo)).toEqual(cuerpo);
  });

  it("con solo los 7 de antes se rechaza (CA-3: nunca se completa con 0.00)", () => {
    rechaza(nombre, { ...base, montos: sinClaves(componentes, NUEVOS) });
  });

  it.each(NUEVOS)("rechaza %s como number, nulo o con 3 decimales", (clave) => {
    for (const v of [5, null, "5.001", ""]) rechaza(nombre, { ...base, montos: { ...componentes, [clave]: v } });
  });

  it.each(["valorFob", "opGratuitas"])("no admite %s: no se corrige", (clave) => {
    rechaza(nombre, { ...base, montos: { ...componentes, [clave]: "1.00" } });
  });

  it("acepta negativos (notas) y menos de 2 decimales", () => {
    const cuerpo = { ...base, montos: { ...componentes, baseGravada: "-550", igv: "-99.0" } };
    expect(datos(nombre, cuerpo)).toEqual(cuerpo);
  });

  it.each(Object.keys(componentes))("exige %s (cada uno de los 12)", (clave) => {
    const resto = Object.fromEntries(Object.entries(componentes).filter(([k]) => k !== clave));
    rechaza(nombre, { ...base, montos: resto });
  });

  it.each([
    ["number", 550],
    ["3 decimales", "550.001"],
    ["coma", "550,00"],
    ["notación científica", "5e2"],
    ["vacío", ""],
    ["nulo", null],
  ])("rechaza un monto como %s", (_n, baseGravada) => {
    rechaza(nombre, { ...base, montos: { ...componentes, baseGravada } });
  });

  it("es estricto: no admite total ni otras claves, dentro o fuera de los montos", () => {
    rechaza(nombre, { ...base, montos });
    rechaza(nombre, { ...base, montos: { ...componentes, moneda: "PEN" } });
    for (const extra of [{ tenantId: randomUUID() }, { ventaId: randomUUID() }, { usuarioId: "u" }, { accion: "cero" }]) {
      rechaza(nombre, { ...base, montos: componentes, ...extra });
    }
  });

  it("sin montos o sin ser objeto se rechaza", () => {
    for (const v of [{ ...base }, null, "x", []]) rechaza(nombre, v);
  });
});

describe("la versión base", () => {
  it.each([{}, { versionBase: 0 }, { versionBase: "1" }, { versionBase: 1.5 }])("corregir la exige: %j", (b) => {
    rechaza("corregirVentaSchema", { ...b, montos: componentes });
  });

  it("la vista no la admite (estricta)", () => {
    rechaza("vistaCorregirVentaSchema", { versionBase: 1, montos: componentes });
  });
});

describe.each(["ponerVentaEnCeroSchema", "volverVentaAlOriginalSchema"])("%s", (nombre) => {
  it("acepta {versionBase}", () => {
    expect(datos(nombre, { versionBase: 3 })).toEqual({ versionBase: 3 });
  });

  it.each([{}, { versionBase: 0 }, { versionBase: "1" }, { versionBase: 1, montos: componentes }, { versionBase: 1, motivo: "x" }])(
    "rechaza %j",
    (v) => {
      rechaza(nombre, v);
    },
  );
});

describe("vistaCorregirVentaRespuestaSchema", () => {
  const vista = {
    antes: { ...montos, baseGravada: "500.00", igv: "90.00", total: "590.00" },
    despues: montos,
    bloqueos: [{ codigo: "IGV", campo: "igv", explicacion: "99.02 no es 18 % ni 10.5 % de 550.00" }],
    avisos: ["nota_en_positivo"],
  };

  it("acepta la vista completa y la limpia", () => {
    expect(datos("vistaCorregirVentaRespuestaSchema", vista)).toEqual(vista);
    const limpia = { ...vista, bloqueos: [], avisos: [] };
    expect(datos("vistaCorregirVentaRespuestaSchema", limpia)).toEqual(limpia);
  });

  it("admite el aviso `ivap_no_cuadra` (060a, P-5) sin bloqueos", () => {
    const conIvap = { ...vista, bloqueos: [], avisos: ["ivap_no_cuadra"] };
    expect(datos("vistaCorregirVentaRespuestaSchema", conIvap)).toEqual(conIvap);
  });

  it("admite el aviso `descuento_sin_igv` (060a, P-7) sin bloqueos", () => {
    const sinIgv = { ...vista, bloqueos: [], avisos: ["descuento_sin_igv"] };
    expect(datos("vistaCorregirVentaRespuestaSchema", sinIgv)).toEqual(sinIgv);
  });

  it.each(NUEVOS)("exige %s en `antes` y en `despues`", (clave) => {
    rechaza("vistaCorregirVentaRespuestaSchema", { ...vista, antes: sinClaves(vista.antes, [clave]) });
    rechaza("vistaCorregirVentaRespuestaSchema", { ...vista, despues: sinClaves(vista.despues, [clave]) });
  });

  it("admite el aviso `venta_en_negativo` (P-10)", () => {
    const negativa = { ...vista, bloqueos: [], avisos: ["venta_en_negativo"] };
    expect(datos("vistaCorregirVentaRespuestaSchema", negativa)).toEqual(negativa);
  });

  it.each([
    ["un monto como number", { ...vista, despues: { ...montos, total: 649 } }],
    ["sin total", { ...vista, despues: componentes }],
    ["un aviso desconocido", { ...vista, avisos: ["otro"] }],
    ["sin antes", { ...vista, antes: undefined }],
    ["sin bloqueos", { ...vista, bloqueos: undefined }],
  ])("rechaza %s", (_n, v) => {
    rechaza("vistaCorregirVentaRespuestaSchema", v);
  });
});

describe("historial de versiones (R-9, CA-8)", () => {
  const version = (n: number, accion: string, m = montos) => ({
    n,
    accion,
    montos: m,
    autor: n === 1 ? null : { id: randomUUID(), nombre: "Usuario de prueba", activo: true },
    en: "2026-12-27T10:00:00.000Z",
    // 072 corte 2: en qué moneda están los montos de la versión.
    monedaMontos: "PEN",
  });
  const cero = { ...componentes, baseGravada: "0.00", igv: "0.00", total: "0.00" };

  // 072 corte 2 (plan «BD»): «convertir» y «confirmar».
  it("las acciones son corregir, cero, original, convertir y confirmar", () => {
    expect([...exportado<readonly string[]>("ACCIONES_VERSION_VENTA")].sort()).toEqual([
      "cero", "confirmar", "convertir", "corregir", "original",
    ]);
  });

  it.each(NUEVOS)("una versión del historial exige %s", (clave) => {
    rechaza("versionesVentaSchema", { version: 1, versiones: [{ ...version(1, "original"), montos: sinClaves(montos, [clave]) }] });
  });

  it("el historial conserva los 13 montos de cada versión", () => {
    const v = { version: 1, versiones: [version(1, "original", { ...doce, total: "99.99" })] };
    expect(datos("versionesVentaSchema", v)).toEqual(v);
  });

  it("acepta original, en 0.00 y vuelta: 3 versiones", () => {
    const v = { version: 3, versiones: [version(1, "original"), version(2, "cero", cero), version(3, "original")] };
    expect(datos("versionesVentaSchema", v)).toEqual(v);
  });

  it.each([
    ["una acción desconocida", { version: 2, versiones: [version(2, "excluir")] }],
    ["n = 0", { version: 1, versiones: [version(0, "original")] }],
    ["sin total en los montos", { version: 1, versiones: [{ ...version(1, "original"), montos: componentes }] }],
    ["sin versión vigente", { versiones: [] }],
    ["una fecha que no es ISO", { version: 1, versiones: [{ ...version(1, "original"), en: "ayer" }] }],
  ])("rechaza %s", (_n, v) => {
    rechaza("versionesVentaSchema", v);
  });
});

describe("cabecera de la lupa: «corregida»", () => {
  const cabecera = {
    ruc: "20700000002",
    contraparte: { docTipo: "0", docNumero: "-", razonSocial: null, consumidorFinal: true },
    tipo: "03",
    serie: "B001",
    numero: "291",
    fecha: "2026-10-05",
    moneda: "PEN",
    tipoCambio: null,
    origen: "sire",
    origenSerie: null,
    noCuadra: false,
    excluida: false,
  };

  it("conserva true y es false si no viene", () => {
    expect(shared.cabeceraVentaSchema.parse({ ...cabecera, corregida: true })).toMatchObject({ corregida: true });
    expect(shared.cabeceraVentaSchema.parse(cabecera)).toMatchObject({ corregida: false });
  });
});
