import { describe, expect, it } from "vitest";
import { validarFilaCompraSire } from "./fila-compras.js";

// Spec 043 (T4; CA-7, CA-12, CA-9). `validarFilaCompraSire` es lo que el persistidor de compras del worker usa para la descarga (041)
// y la importación (044). CONTRATO que fija T4:
//  - La fila puede traer `datosOficiales` (mismo tipo que `DatosOficiales` del dominio; en compras: car, fechaVencimiento, damAnio
//    como TEXTO, modificado con `dam`). La fila válida devuelve `datosOficiales` tal cual, con CAR, serie y DAM en mayúsculas.
//  - Sin `datosOficiales` (o vacío), la fila válida es exactamente la de hoy y NO trae la propiedad (CA-12).
//  - Un dato nuevo ilegible (CAR fuera de `^[0-9A-Z]{1,27}$`, año de DAM <= 1981 o no numérico, fecha imposible, `mod_tipo` de más de
//    2 caracteres, `mod_dam` de más de 3, serie o número del modificado de más de 20, o con `|`) hace la fila ILEGIBLE (`null`),
//    igual que un NUL en la razón social (DU-24): jamás se recorta ni se limpia, y la BD (CHECK de 0100) nunca ve un valor que
//    tumbaría toda la descarga. DECISIÓN de T4 (ambigüedad del plan): se rechaza la fila, no solo el dato.
const FILA = {
  tipo: "01",
  serie: "F001",
  numero: "1040",
  rucContraparte: "20700000011",
  tipoDocContraparte: "6",
  razonSocialContraparte: "PRUEBA PROVEEDOR SINTETICO S.A.C.",
  fechaEmision: "2026-10-05",
  moneda: "PEN",
  biDg: "770.00",
  igvDg: "0.00",
  biDgng: "0.00",
  igvDgng: "0.00",
  biDng: "0.00",
  igvDng: "0.00",
  noGravado: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "770.00",
};
const DATOS = {
  car: "2070000001101F0010000001040",
  fechaVencimiento: "2026-11-05",
  damAnio: "2026",
  modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" },
};
const valida = (datosOficiales: unknown) => validarFilaCompraSire({ ...FILA, datosOficiales }) as (ReturnType<typeof validarFilaCompraSire> & { datosOficiales?: unknown }) | null;

describe("validarFilaCompraSire · CA-12 sin regresiones", () => {
  it("sin `datosOficiales`: la fila válida de hoy y sin esa propiedad", () => {
    const f = validarFilaCompraSire(FILA);
    expect(f).not.toBeNull();
    expect(f).not.toHaveProperty("datosOficiales");
    expect(f!.clave).toBe("01|F001|1040|6|20700000011");
    expect(f!.montos.biDg).toBe("770.00");
  });

  it("`datosOficiales` vacío ({}) se trata como ausente", () => {
    expect(valida({})).not.toHaveProperty("datosOficiales");
  });

  it("los datos nuevos no cambian la clave ni los montos", () => {
    const sin = validarFilaCompraSire(FILA)!;
    const con = valida(DATOS)!;
    expect(con.clave).toBe(sin.clave);
    expect(con.montos).toEqual(sin.montos);
    expect(con.fecha).toBe(sin.fecha);
  });
});

describe("validarFilaCompraSire · CA-7 datos nuevos", () => {
  it("devuelve los datos nuevos válidos tal cual", () => {
    expect(valida(DATOS)).toMatchObject({ datosOficiales: DATOS });
  });

  it("devuelve solo los que vienen (CAR solo)", () => {
    expect(valida({ car: "ABC123" })).toMatchObject({ datosOficiales: { car: "ABC123" } });
  });

  it("CAR, serie y DAM del modificado en minúsculas del archivo salen en mayúsculas", () => {
    const f = valida({ car: "abc123", modificado: { fecha: "2026-10-01", tipo: "01", serie: "f001", numero: "10" } })!;
    expect(f.datosOficiales).toMatchObject({ car: "ABC123", modificado: { serie: "F001" } });
  });

  it("el año de la DAM es texto en la fila (nunca number)", () => {
    expect(typeof (valida({ damAnio: "2026" })!.datosOficiales as { damAnio: unknown }).damAnio).toBe("string");
  });
});

describe("validarFilaCompraSire · CA-9 datos nuevos ilegibles = fila ilegible (null), sin limpiar", () => {
  it.each([
    ["CAR con guion", { car: "20700000011-01" }],
    ["CAR de 28 caracteres", { car: "A".repeat(28) }],
    ["CAR con barra vertical", { car: "AB|CD" }],
    ["CAR con espacio", { car: "AB CD" }],
    ["CAR no es texto", { car: 123 }],
    ["año de DAM 1981", { damAnio: "1981" }],
    ["año de DAM no numérico", { damAnio: "20x6" }],
    ["año de DAM como number", { damAnio: 2026 }],
    ["año de DAM de 5 dígitos", { damAnio: "20260" }],
    ["fecha de vencimiento imposible", { fechaVencimiento: "2026-02-30" }],
    ["fecha de vencimiento en otro formato", { fechaVencimiento: "05/11/2026" }],
    ["modificado: tipo de 3 caracteres", { modificado: { ...DATOS.modificado, tipo: "501" } }],
    ["modificado: dam de 4 caracteres", { modificado: { ...DATOS.modificado, dam: "1180" } }],
    ["modificado: serie de 21 caracteres", { modificado: { ...DATOS.modificado, serie: "S".repeat(21) } }],
    ["modificado: número de 21 caracteres", { modificado: { ...DATOS.modificado, numero: "9".repeat(21) } }],
    ["modificado: serie con barra vertical", { modificado: { ...DATOS.modificado, serie: "F|01" } }],
    ["modificado: fecha imposible", { modificado: { ...DATOS.modificado, fecha: "2026-13-01" } }],
    ["datosOficiales no es un objeto", "CAR"],
    ["datosOficiales es un arreglo", []],
  ])("%s", (_nombre, datos) => {
    expect(valida(datos)).toBeNull();
  });

  it("una propiedad heredada de Object.prototype no cuenta como dato nuevo", () => {
    const heredado = Object.create({ car: "ABC123" }) as unknown;
    expect(valida(heredado)).not.toHaveProperty("datosOficiales");
  });
});
