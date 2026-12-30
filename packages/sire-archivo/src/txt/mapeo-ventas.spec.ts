import { describe, expect, it } from "vitest";
import type { FilaVentaSire } from "../filas.js";
import { capturarSync, esperarError, fixture, sinSecretos } from "../pruebas/ayudas-http.js";
import { aBytes, conCelda, conEncabezado, leerTabla, sinColumna } from "../pruebas/ayudas-txt.js";
import { leerTxt } from "./leer-txt.js";
import { mapearCompras } from "./mapeo-compras.js";
import { mapearVentas } from "./mapeo-ventas.js";

// Contrato de `txt/mapeo-ventas.ts` (plan 041, «Mapeo»; spec CA-4, CA-5, CA-6, CA-7, P-5):
//  - `mapearVentas(txt: TxtLeido, esperado: { ruc: string; periodo: string }): FilaVentaSire[]` es SÍNCRONA y pura. Por nombre de
//    encabezado normalizado (`Ruc`, `Razon Social` sin tilde: el BOM ya lo quitó `leerTxt`).
//  - Campos: `tipo`, `serie`, `numero` (de `Nro CP o Doc. Nro Inicial (Rango)`), `fechaEmision` AAAA-MM-DD, `moneda` PEN|USD,
//    `tipoCambio` SOLO si es USD y la columna trae valor (una venta USD sin tipo de cambio sale sin `tipoCambio`),
//    `baseGravada` = `BI Gravada`, `igv` = `IGV / IPM`, `exonerada` = `Mto Exonerado`, `inafecta` = `Mto Inafecto`, `isc`, `icbper`,
//    `otros` = `Otros Tributos`, `total` = `Total CP`. Montos «sin formato fijo» (`500`, `1837.5`, `0.5`) salen con 2 decimales.
//  - Contraparte (P-5): `Tipo Doc Identidad` + `Nro Doc Identidad` vacíos = consumidor final: `docContraparte` "-" y SIN `tipoDocContraparte`.
//    Con documento: `tipoDocContraparte` tal cual y `docContraparte` = el número.
//  - Requeridas (ausente o duplicada -> `ErrorPortalSire("encabezado")`): Ruc, Periodo, Tipo CP/Doc., Serie del CDP, Nro CP o Doc. Nro Inicial (Rango),
//    Tipo Doc Identidad, Nro Doc Identidad, Fecha de emisión, Moneda, Tipo Cambio, BI Gravada, IGV / IPM, Mto Exonerado, Mto Inafecto, ISC, ICBPER,
//    Otros Tributos, Total CP, y las de P-2: Valor Facturado Exportación, Dscto BI, Dscto IGV / IPM, BI Grav IVAP, IVAP, Nro Final (Rango).
//  - `Ruc` ≠ esperado.ruc o `Periodo` ≠ esperado.periodo -> `ErrorDatosSire("respuesta_ajena")`; monto, fecha, moneda o tipo de cambio inválidos
//    (mismas reglas que compras) -> `ErrorDatosSire("fila_invalida")`; se valida TODO antes de devolver filas.
//  - Spec 060a (R-1, R-9; retira P-2 de 041 para estas columnas): `exportacion` = `Valor Facturado Exportación`, `descuentoBase` = `Dscto BI`,
//    `descuentoIgv` = `Dscto IGV / IPM`, `baseIvap` = `BI Grav IVAP`, `ivap` = `IVAP` (siempre presentes; celda vacía = "0.00"; signo tal cual).
//    `valorFob` = `Valor FOB Embarcado` y `opGratuitas` = `Valor OP Gratuitas`: celda vacía = sin dato (ausente o `null`). Formato inválido en
//    cualquiera de las 7 -> `fila_invalida`. Las 7 siguen siendo requeridas en el encabezado.
//    `Nro Final (Rango)` con algo distinto de vacío o cero (también letras o ceros a la izquierda) -> `ErrorDatosSire("rango_no_soportado")`.
//    Compras no cambia (`columna_no_soportada`). CAR y `CLU` se ignoran. Spec 043 (CA-12 b): el vencimiento, el documento modificado y el nombre del cliente YA NO se ignoran: se
//    leen (opcionales) en `datosOficiales`; su contrato está en `mapeo-oficial.spec.ts` y aquí solo se les agrega a las filas esperadas.
const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const BASE = fixture("ventas-propuesta-202610.txt");

// 060a: las columnas nuevas se declaran aquí para que el typecheck no dependa de que `FilaVentaSire` ya las tenga.
type Nuevas060 = { exportacion: string; descuentoBase: string; descuentoIgv: string; baseIvap: string; ivap: string };
type Informativas060 = { valorFob?: string | null; opGratuitas?: string | null };
type FilaVenta060 = FilaVentaSire & Nuevas060 & Informativas060;

/** «Sin dato» de FOB y gratuitas: ausente o `null` valen lo mismo, así que un `null` se quita antes de comparar. */
const sinNulos = (f: FilaVenta060): FilaVenta060 =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null)) as unknown as FilaVenta060;

function mapear(bytes: Uint8Array, esperado: { ruc: string; periodo: string } = ESPERADO): FilaVenta060[] {
  return (mapearVentas(leerTxt(bytes), esperado) as FilaVenta060[]).map(sinNulos);
}
function falla(bytes: Uint8Array, esperado: { ruc: string; periodo: string } = ESPERADO): unknown {
  return capturarSync(() => mapear(bytes, esperado));
}

const CERO = "0.00";
function fila(p: Partial<FilaVenta060> & Pick<FilaVentaSire, "serie" | "numero" | "fechaEmision" | "total" | "docContraparte">): FilaVenta060 {
  return {
    tipo: "01",
    moneda: "PEN",
    baseGravada: CERO,
    igv: CERO,
    exonerada: CERO,
    inafecta: CERO,
    isc: CERO,
    icbper: CERO,
    otros: CERO,
    exportacion: CERO,
    descuentoBase: CERO,
    descuentoIgv: CERO,
    baseIvap: CERO,
    ivap: CERO,
    ...p,
  };
}
const ESPERADAS_SIN_DATOS: FilaVenta060[] = [
  fila({ serie: "F001", numero: "10", tipoDocContraparte: "6", docContraparte: "20700000096", fechaEmision: "2026-10-02", baseGravada: "500.00", igv: "90.00", total: "590.00" }),
  fila({ serie: "F001", numero: "11", tipoDocContraparte: "6", docContraparte: "20700000045", fechaEmision: "2026-10-03", baseGravada: "1837.50", igv: "330.75", total: "2168.25" }),
  fila({ tipo: "03", serie: "B001", numero: "290", docContraparte: "-", fechaEmision: "2026-10-04", baseGravada: "100.00", igv: "18.00", total: "118.00" }),
  fila({ tipo: "03", serie: "B001", numero: "292", docContraparte: "-", fechaEmision: "2026-10-04", baseGravada: "50.00", igv: "9.00", icbper: "0.50", total: "59.50" }),
  fila({ tipo: "07", serie: "F001", numero: "1", tipoDocContraparte: "6", docContraparte: "20700000096", fechaEmision: "2026-10-10", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" }),
  fila({ serie: "F002", numero: "1", tipoDocContraparte: "6", docContraparte: "20700000061", fechaEmision: "2026-10-11", moneda: "USD", tipoCambio: "3.300", baseGravada: "660.00", igv: "118.80", total: "778.80" }), // 072: en soles (US$ 236.00 a 3.300)
  fila({ serie: "F001", numero: "12", tipoDocContraparte: "6", docContraparte: "20700000100", fechaEmision: "2026-10-12", exonerada: "150.00", total: "150.00" }),
  fila({ serie: "F001", numero: "13", tipoDocContraparte: "6", docContraparte: "20700000045", fechaEmision: "2026-10-13", inafecta: "80.00", total: "80.00" }),
];

// Spec 043 (CA-12 b): los datos nuevos que trae el fixture (nombre del cliente de la columna 13 y documento modificado de la nota de
// crédito; las boletas a consumidor final no traen nombre). Ningún valor ya comprobado cambia: solo se agrega `datosOficiales`.
const DATOS_NUEVOS: (NonNullable<FilaVentaSire["datosOficiales"]> | undefined)[] = [
  { nombreContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C." },
  { nombreContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C." },
  undefined,
  undefined,
  { nombreContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", modificado: { fecha: "2026-10-05", tipo: "01", serie: "F001", numero: "10" } },
  { nombreContraparte: "PRUEBA PROVEEDOR USD S.A.C." },
  { nombreContraparte: "PRUEBA CONTRIBUYENTE HUANUCO S.A.C." },
  { nombreContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C." },
];
const conDatos = (filas: FilaVenta060[], datos: typeof DATOS_NUEVOS): FilaVenta060[] =>
  filas.map((f, i) => (datos[i] === undefined ? f : { ...f, datosOficiales: datos[i]! }));
const ESPERADAS: FilaVenta060[] = conDatos(ESPERADAS_SIN_DATOS, DATOS_NUEVOS);

describe("mapearVentas · fixture base con BOM (CA-4)", () => {
  it("las 8 filas esperadas, en orden: facturas, boletas, NC, USD, exonerada e inafecta", () => {
    expect(mapear(BASE)).toEqual(ESPERADAS);
  });

  it("montos sin formato fijo: `500` -> 500.00, `1837.5` -> 1837.50, `0.5` -> 0.50", () => {
    const r = mapear(BASE);
    expect([r[0]!.baseGravada, r[1]!.baseGravada, r[3]!.icbper]).toEqual(["500.00", "1837.50", "0.50"]);
  });

  it("boleta a consumidor final: `-` y sin `tipoDocContraparte` (P-5)", () => {
    for (const i of [2, 3]) {
      const f = mapear(BASE)[i]!;
      expect(f.docContraparte).toBe("-");
      expect(f).not.toHaveProperty("tipoDocContraparte");
    }
  });

  it("boleta a consumidor final con `-` en tipo y número de documento (así lo manda el SIRE real): igual que vacíos", () => {
    let bytes = BASE;
    for (const i of [3, 4]) {
      bytes = conCelda(bytes, i, "Tipo Doc Identidad", "-");
      bytes = conCelda(bytes, i, "Nro Doc Identidad", "-");
    }
    expect(mapear(bytes)).toEqual(mapear(BASE));
    for (const i of [2, 3]) {
      const f = mapear(bytes)[i]!;
      expect(f.docContraparte).toBe("-");
      expect(f).not.toHaveProperty("tipoDocContraparte");
    }
  });

  it("`-` solo en el tipo de documento con el número vacío: también es consumidor final", () => {
    const f = mapear(conCelda(BASE, 3, "Tipo Doc Identidad", "-"))[2]!;
    expect(f.docContraparte).toBe("-");
    expect(f).not.toHaveProperty("tipoDocContraparte");
  });

  it("`tipoCambio` solo en USD (en PEN el archivo trae 1.000 y no se copia)", () => {
    const r = mapear(BASE);
    expect(r.filter((f) => f.tipoCambio !== undefined).map((f) => f.numero)).toEqual(["1"]);
    expect(r[5]!.tipoCambio).toBe("3.300");
  });

  it("USD sin tipo de cambio en el archivo: la fila sale sin `tipoCambio` (no es error)", () => {
    const f = mapear(conCelda(BASE, 6, "Tipo Cambio", ""))[5]!;
    expect(f.moneda).toBe("USD");
    expect(f).not.toHaveProperty("tipoCambio");
  });

  it("el mismo archivo sin BOM da el mismo resultado", () => {
    const t = leerTabla(BASE);
    t.bom = false;
    expect(mapear(aBytes(t))).toEqual(ESPERADAS);
  });

  it("montos como cadenas: ningún `number`", () => {
    for (const f of mapear(BASE)) {
      for (const [k, v] of Object.entries(f)) {
        // Spec 043: `datosOficiales` es un objeto de textos.
        if (k === "datosOficiales") {
          for (const [kd, vd] of Object.entries(v as object)) expect(["string", "object"], kd).toContain(typeof vd);
          continue;
        }
        expect(typeof v, k).toBe("string");
      }
    }
  });

  it("documento con tipo distinto de RUC (DNI): se conserva tal cual", () => {
    const b = conCelda(conCelda(BASE, 3, "Tipo Doc Identidad", "1"), 3, "Nro Doc Identidad", "70000001");
    const f = mapear(b)[2]!;
    expect([f.tipoDocContraparte, f.docContraparte]).toEqual(["1", "70000001"]);
  });
});

describe("mapearVentas · encabezado por nombre (CA-5)", () => {
  it("columnas permutadas: mismo resultado que el base", () => {
    expect(mapear(fixture("ventas-propuesta-202610-permutado.txt"))).toEqual(ESPERADAS);
  });

  it("una columna extra se ignora", () => {
    expect(mapear(fixture("ventas-propuesta-202610-columna-extra.txt"))).toEqual(ESPERADAS);
  });

  it("mayúsculas, espacios de más y tildes descompuestas (NFD): mismo resultado", () => {
    expect(mapear(conEncabezado(BASE, (c) => c.map((x) => x.toUpperCase())))).toEqual(ESPERADAS);
    expect(mapear(conEncabezado(BASE, (c) => c.map((x) => `  ${x}  `)))).toEqual(ESPERADAS);
    expect(mapear(conEncabezado(BASE, (c) => c.map((x) => x.normalize("NFD"))))).toEqual(ESPERADAS);
  });

  it("el `Total CP` faltante (fixture) -> ErrorPortalSire encabezado", () => {
    esperarError(falla(fixture("ventas-propuesta-202610-columna-faltante.txt")), "ErrorPortalSire", "encabezado");
  });

  it.each([
    "Ruc",
    "Periodo",
    "Tipo CP/Doc.",
    "Serie del CDP",
    "Nro CP o Doc. Nro Inicial (Rango)",
    "Tipo Doc Identidad",
    "Nro Doc Identidad",
    "Fecha de emisión",
    "Moneda",
    "Tipo Cambio",
    "BI Gravada",
    "IGV / IPM",
    "Mto Exonerado",
    "Mto Inafecto",
    "ISC",
    "ICBPER",
    "Otros Tributos",
    "Total CP",
    "Valor Facturado Exportación",
    "Dscto BI",
    "Dscto IGV / IPM",
    "BI Grav IVAP",
    "IVAP",
    "Nro Final (Rango)",
    "Valor FOB Embarcado",
    "Valor OP Gratuitas",
  ])("columna requerida ausente (%s) -> ErrorPortalSire encabezado", (nombre) => {
    esperarError(falla(sinColumna(BASE, nombre)), "ErrorPortalSire", "encabezado");
  });

  it("columna requerida duplicada -> ErrorPortalSire encabezado", () => {
    const b = conEncabezado(BASE, (c) => c.map((x) => (x === "ISC" ? "total cp" : x)));
    esperarError(falla(b), "ErrorPortalSire", "encabezado");
  });

  it("`Razon Social` (sin tilde) y `Apellidos Nombres/ Razón Social` no son requeridas: sin ellas el resultado es el mismo", () => {
    // Spec 043: `Apellidos Nombres/ Razón Social` es ahora el nombre del cliente (opcional): sin ella las filas no traen nombre, pero sí
    // el documento modificado de la NC; todo lo demás es igual.
    const sinNombre = conDatos(ESPERADAS_SIN_DATOS, [undefined, undefined, undefined, undefined, DATOS_NUEVOS[4] === undefined ? undefined : { modificado: DATOS_NUEVOS[4].modificado! }]);
    expect(mapear(sinColumna(sinColumna(BASE, "Razon Social"), "Apellidos Nombres/ Razón Social"))).toEqual(sinNombre);
  });
});

describe("mapearVentas · filas ajenas (CA-6)", () => {
  it("fixture con una fila de otro RUC -> ErrorDatosSire respuesta_ajena", () => {
    esperarError(falla(fixture("ventas-propuesta-202610-ruc-ajeno.txt")), "ErrorDatosSire", "respuesta_ajena");
  });

  it("fixture con una fila de otro periodo -> ErrorDatosSire respuesta_ajena", () => {
    esperarError(falla(fixture("ventas-propuesta-202610-periodo-ajeno.txt")), "ErrorDatosSire", "respuesta_ajena");
  });

  it("se pidió otro RUC u otro periodo -> respuesta_ajena", () => {
    esperarError(falla(BASE, { ruc: "20700000011", periodo: "202610" }), "ErrorDatosSire", "respuesta_ajena");
    esperarError(falla(BASE, { ruc: "20700000002", periodo: "202611" }), "ErrorDatosSire", "respuesta_ajena");
  });

  it("la fila ajena puede ser la última y no deja filas a medias", () => {
    esperarError(falla(conCelda(BASE, 8, "Ruc", "20700000011")), "ErrorDatosSire", "respuesta_ajena");
  });

  it("el error no copia el RUC ni el periodo ajenos", () => {
    const e = falla(conCelda(BASE, 2, "Periodo", "209912"));
    esperarError(e, "ErrorDatosSire", "respuesta_ajena");
    sinSecretos(e, ["209912", "20700000002"]);
  });
});

describe("mapearVentas · filas inválidas (CA-6): nunca se redondea", () => {
  it.each([
    ["3 decimales", "500.001"],
    ["separador de miles", "1,500"],
    ["coma decimal", "500,5"],
    ["exponente", "5E2"],
    ["13 dígitos enteros", "1000000000000"],
    ["texto", "abc"],
    ["vacío", ""],
  ])("monto con %s -> fila_invalida", (_n, valor) => {
    esperarError(falla(conCelda(BASE, 1, "BI Gravada", valor)), "ErrorDatosSire", "fila_invalida");
  });

  it.each(["Total CP", "IGV / IPM", "ICBPER", "Mto Exonerado", "Mto Inafecto", "ISC", "Otros Tributos"])("monto inválido en %s", (col) => {
    esperarError(falla(conCelda(BASE, 2, col, "1.234")), "ErrorDatosSire", "fila_invalida");
  });

  it("el máximo de NUMERIC(14,2) se acepta", () => {
    expect(mapear(conCelda(BASE, 1, "BI Gravada", "999999999999.99"))[0]!.baseGravada).toBe("999999999999.99");
  });

  it.each(["31/02/2026", "29/02/2026", "13/13/2026", "2026-10-02", "02-10-2026", ""])("fecha inválida: «%s»", (valor) => {
    esperarError(falla(conCelda(BASE, 1, "Fecha de emisión", valor)), "ErrorDatosSire", "fila_invalida");
  });

  it.each(["EUR", "US$", ""])("moneda no soportada: «%s»", (valor) => {
    esperarError(falla(conCelda(BASE, 1, "Moneda", valor)), "ErrorDatosSire", "fila_invalida");
  });

  it.each(["3,300", "3.3000000", "abc"])("tipo de cambio inválido en USD: «%s»", (valor) => {
    esperarError(falla(conCelda(BASE, 6, "Tipo Cambio", valor)), "ErrorDatosSire", "fila_invalida");
  });

  it("tipo o número de comprobante vacíos", () => {
    esperarError(falla(conCelda(BASE, 1, "Tipo CP/Doc.", "")), "ErrorDatosSire", "fila_invalida");
    esperarError(falla(conCelda(BASE, 1, "Nro CP o Doc. Nro Inicial (Rango)", "")), "ErrorDatosSire", "fila_invalida");
  });

  it("una sola fila mala (la última) invalida todo el archivo", () => {
    esperarError(falla(conCelda(BASE, 8, "Total CP", "80.005")), "ErrorDatosSire", "fila_invalida");
  });

  it("el error no copia el valor inválido ni datos de la fila", () => {
    const e = falla(conCelda(BASE, 1, "Total CP", "CANARIO-MONTO"));
    esperarError(e, "ErrorDatosSire", "fila_invalida");
    sinSecretos(e, ["CANARIO-MONTO", "20700000096", "PRUEBA PROVEEDOR GENERICO"]);
  });
});

// Spec 060a: reemplaza el `describe` «columnas sin equivalente (CA-7, P-2)» de 041. Motivo del cambio: R-1 de 060 hace que las 7 columnas
// entren en vez de rechazar todo el archivo, y el rango pasa a tener motivo propio (R-9).
const COLUMNAS_060 = [
  ["Valor Facturado Exportación", "exportacion"],
  ["Dscto BI", "descuentoBase"],
  ["Dscto IGV / IPM", "descuentoIgv"],
  ["BI Grav IVAP", "baseIvap"],
  ["IVAP", "ivap"],
  ["Valor FOB Embarcado", "valorFob"],
  ["Valor OP Gratuitas", "opGratuitas"],
] as const;
const MONTOS_EN_CERO: Nuevas060 = { exportacion: CERO, descuentoBase: CERO, descuentoIgv: CERO, baseIvap: CERO, ivap: CERO };

/** Fila 2 del fixture base con un valor distinto en cada una de las 7 columnas (para que un monto no pueda cambiar de campo). */
const DISTINTOS = ["100", "-10", "-1.8", "200", "8", "95.5", "25.50"] as const;
const conLas7 = (valores: readonly string[]): Uint8Array =>
  COLUMNAS_060.reduce((b, [col], n) => conCelda(b, 2, col, valores[n]!), BASE);

describe("mapearVentas · exportación, descuentos, IVAP, FOB y gratuitas (060a CA-1, CA-6)", () => {
  it("cada columna va a su campo, con 2 decimales y su signo; nada más cambia en la fila", () => {
    const r = mapear(conLas7(DISTINTOS));
    expect(r[1]).toEqual({
      ...ESPERADAS[1],
      exportacion: "100.00",
      descuentoBase: "-10.00",
      descuentoIgv: "-1.80",
      baseIvap: "200.00",
      ivap: "8.00",
      valorFob: "95.50",
      opGratuitas: "25.50",
    });
    expect(r.filter((_f, n) => n !== 1)).toEqual(ESPERADAS.filter((_f, n) => n !== 1));
  });

  it.each(COLUMNAS_060)("«%s» sola entra en `%s` y el total del archivo no se toca", (col, campo) => {
    const r = mapear(conCelda(BASE, 2, col, "77.7"));
    expect(r[1]).toEqual({ ...ESPERADAS[1], [campo]: "77.70" });
    expect(r[1]!.total).toBe("2168.25");
  });

  it("las 7 vacías (como en el SIRE sin esos montos): 0.00 en las 5 y sin dato en FOB y gratuitas", () => {
    const r = mapear(conLas7(Array<string>(7).fill("")))[1]!;
    expect(r).toMatchObject(MONTOS_EN_CERO);
    expect(r.valorFob ?? null).toBeNull();
    expect(r.opGratuitas ?? null).toBeNull();
    expect(r).toEqual(ESPERADAS[1]);
  });

  it.each(["0", "0.00", "-0.00", "-0"])("las 7 en «%s»: 0.00 sin signo en todas (FOB y gratuitas son dato, no vacío)", (valor) => {
    const r = mapear(conLas7(Array<string>(7).fill(valor)))[1]!;
    expect(r).toEqual({ ...ESPERADAS[1], valorFob: CERO, opGratuitas: CERO });
  });

  it.each(COLUMNAS_060.flatMap(([col]) => ["1,5", "abc", "10.001", "5E2", "1,000.00"].map((v) => [col, v] as const)))(
    "%s ilegible «%s» -> fila_invalida",
    (col, valor) => {
      const e = falla(conCelda(BASE, 2, col, valor));
      esperarError(e, "ErrorDatosSire", "fila_invalida");
      sinSecretos(e, ["20700000045", "PRUEBA PROVEEDOR MIXTO"]);
    },
  );
});

describe("mapearVentas · comprobantes por rango (060a R-9, CA-6, P-4)", () => {
  it.each(["300", "1", "000300", "0001", "A300", "300A", "ABC"])("`Nro Final (Rango)` = «%s» -> rango_no_soportado", (valor) => {
    const e = falla(conCelda(BASE, 2, "Nro Final (Rango)", valor));
    esperarError(e, "ErrorDatosSire", "rango_no_soportado");
    sinSecretos(e, ["20700000045", "PRUEBA PROVEEDOR MIXTO"]);
  });

  it("basta un rango en la última fila para rechazar todo el archivo (no se devuelve ninguna)", () => {
    esperarError(falla(conCelda(BASE, 8, "Nro Final (Rango)", "20")), "ErrorDatosSire", "rango_no_soportado");
  });

  it.each(["", "0", "000", "0.00"])("`Nro Final (Rango)` = «%s» no es un rango", (valor) => {
    expect(mapear(conCelda(BASE, 2, "Nro Final (Rango)", valor))).toEqual(ESPERADAS);
  });

  it("compras no cambia: su rango sigue siendo columna_no_soportada", () => {
    const compras = conCelda(fixture("compras-propuesta-202610.txt"), 2, "Nro Final (Rango)", "300");
    esperarError(capturarSync(() => mapearCompras(leerTxt(compras), ESPERADO)), "ErrorDatosSire", "columna_no_soportada");
  });
});

describe("mapearVentas · propuesta de CA-1 (fixture 060)", () => {
  const ventas = (): FilaVenta060[] => mapear(fixture("ventas-propuesta-202610-060.txt"));
  const porClave = (): Map<string, FilaVenta060> => new Map(ventas().map((f) => [`${f.serie}-${f.numero}`, f]));

  it("las cinco ventas, cada monto en su columna", () => {
    const r = porClave();
    expect([...r.keys()]).toEqual(["F001-1", "F001-2", "F001-3", "B001-1", "FC01-1"]);
    expect(r.get("F001-1")).toMatchObject({ ...MONTOS_EN_CERO, baseGravada: "1000.00", igv: "180.00", total: "1180.00" });
    expect(r.get("F001-2")).toMatchObject({ ...MONTOS_EN_CERO, baseGravada: CERO, igv: CERO, exportacion: "2000.00", total: "2000.00", valorFob: "1950.00", docContraparte: "-" });
    expect(r.get("F001-2")).not.toHaveProperty("tipoDocContraparte");
    expect(r.get("F001-3")).toMatchObject({ ...MONTOS_EN_CERO, baseGravada: CERO, igv: CERO, baseIvap: "500.00", ivap: "20.00", total: "520.00" });
    expect(r.get("B001-1")).toMatchObject({ ...MONTOS_EN_CERO, exonerada: "300.00", total: "300.00", opGratuitas: "25.50" });
    expect(r.get("FC01-1")).toMatchObject({
      tipo: "07",
      baseGravada: CERO,
      igv: CERO,
      descuentoBase: "-100.00",
      descuentoIgv: "-18.00",
      exportacion: CERO,
      total: "-118.00",
      datosOficiales: { modificado: { fecha: "2026-09-15", tipo: "01", serie: "F002", numero: "5" } },
    });
  });

  it("los totales suman 3882.00 (FOB y gratuitas no cuentan) y cada fila cuadra con sus 12 componentes", () => {
    // Céntimos como BigInt: sin `number` para dinero y sin añadir dependencias al lector.
    const centimos = (v: string): bigint => BigInt(v.replace(".", ""));
    const componentes = ["baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap", "icbper", "otros"] as const;
    let suma = 0n;
    for (const f of ventas()) {
      const partes = componentes.reduce((a, k) => a + centimos(f[k] ?? "sin dato"), 0n);
      expect(partes, `${f.serie}-${f.numero}`).toBe(centimos(f.total));
      suma += centimos(f.total);
    }
    expect(suma).toBe(388200n);
  });
});

describe("mapearVentas · columnas ignoradas", () => {
  it("las columnas ignoradas (CAR, CLU) no cambian el resultado; el vencimiento y el documento modificado se leen (spec 043)", () => {
    let b = conCelda(BASE, 1, "CAR SUNAT", "CARPRUEBA-OTRO");
    b = conCelda(b, 2, "Fecha Vcto/Pago", "30/10/2026");
    b = conCelda(b, 5, "Serie CP Modificado", "F009");
    b = conCelda(b, 3, "CLU", "X");
    const datos = [...DATOS_NUEVOS];
    datos[1] = { ...datos[1]!, fechaVencimiento: "2026-10-30" };
    datos[4] = { ...datos[4]!, modificado: { ...datos[4]!.modificado!, serie: "F009" } };
    expect(mapear(b)).toEqual(conDatos(ESPERADAS_SIN_DATOS, datos));
  });
});
