// Spec 043 (T2, rojo): formato oficial RCE, Anexo 11 de la RS 040-2022 (37 campos). CA-1 (líneas de oro escritas a
// mano, campo por campo), CA-4 (separadores) y R-2 (parámetros). Contratos del plan (T1, Apéndice A.1):
//  - `FORMATO_OFICIAL_RCE` y `POSICIONES` (número del anexo → nombre de campo) salen de `./oficial-rce`.
//  - El campo n del anexo está en la columna n. Sin palote final una línea trae 37 campos y 36 `|`.
//  - Parámetros iniciales (R-2/R-6): latin1, `\r\n`, sin palote final, negativo `pegado`, `car: "vacio"`.
//  - `generarTxt` recibe el formato por registro; el candidato (`oficial: false`) pide `permitirProvisional`.
//  - Datos nuevos de la fila en `datosOficiales` (DatosOficiales del plan): `fechaVencimiento`, `damAnio`,
//    `modificado` y `car`. La cabecera lleva `razonSocialDeclarante` (campo 2).
import { describe, expect, it } from "vitest";
import { generarTxt } from "../index";
import type { FilaReemplazo } from "../index";
import { bytesLatin1, latin1, lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import {
  CAB_RCE,
  CAMPOS_1_A_3,
  PROV_ADUANAS,
  PROV_CUATRO,
  PROV_DOS,
  PROV_TRES,
  PROV_UNO,
  compra,
  lineaEsperada as L,
  palotes,
  registroRce,
} from "../../tests/ayudas/oficial";
import { FORMATO_OFICIAL_RCE, POSICIONES } from "./oficial-rce";

const gen = (filas: readonly FilaReemplazo[], over: Record<string, unknown> = {}) =>
  generarTxt(filas, CAB_RCE, { permitirProvisional: true, registro: registroRce(over) });
const unaLinea = (fila: FilaReemplazo, over: Record<string, unknown> = {}): string => {
  const lineas = lineasCrlf(gen([fila], over).bytes);
  expect(lineas).toHaveLength(1);
  return lineas[0] as string;
};

// ---------------------------------------------------------------- posiciones (Apéndice A.1)
/** [n, nombre, largo, tipo] del Apéndice A.1, escritos a mano. */
const ANEXO_11: readonly (readonly [number, string, number, string])[] = [
  [1, "rucDeclarante", 11, "ruc"],
  [2, "razonSocialDeclarante", 1500, "texto"],
  [3, "periodo", 6, "codigo"],
  [4, "car", 27, "codigo"],
  [5, "fechaEmision", 10, "fecha"],
  [6, "fechaVencimiento", 10, "fecha"],
  [7, "tipoComprobante", 2, "codigo"],
  [8, "serie", 20, "codigo"],
  [9, "damAnio", 4, "codigo"],
  [10, "numero", 20, "codigo"],
  [11, "numeroFinal", 20, "codigo"],
  [12, "tipoDocProveedor", 1, "codigo"],
  [13, "numeroDocProveedor", 15, "codigo"],
  [14, "razonSocial", 1500, "texto"],
  [15, "biDg", 17, "monto"],
  [16, "igvDg", 17, "monto"],
  [17, "biDgng", 17, "monto"],
  [18, "igvDgng", 17, "monto"],
  [19, "biDng", 17, "monto"],
  [20, "igvDng", 17, "monto"],
  [21, "noGravado", 17, "monto"],
  [22, "isc", 17, "monto"],
  [23, "icbper", 17, "monto"],
  [24, "otrosTributos", 17, "monto"],
  [25, "total", 17, "monto"],
  [26, "moneda", 3, "codigo"],
  [27, "tipoCambio", 5, "tc"],
  [28, "modFecha", 10, "fecha"],
  [29, "modTipo", 2, "codigo"],
  [30, "modSerie", 20, "codigo"],
  [31, "modDam", 3, "codigo"],
  [32, "modNumero", 20, "codigo"],
  [33, "clasificacion", 1, "codigo"],
  [34, "idProyecto", 50, "codigo"],
  [35, "porcentajeParticipacion", 5, "codigo"],
  [36, "imb", 17, "monto"],
  [37, "carOriginal", 27, "codigo"],
];

describe("FORMATO_OFICIAL_RCE · definición y posiciones (CA-1)", () => {
  it("tiene 37 campos y POSICIONES tiene las posiciones 1 a 37", () => {
    expect(FORMATO_OFICIAL_RCE.campos).toHaveLength(37);
    expect(Object.keys(POSICIONES).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 37 }, (_, i) => i + 1));
  });

  it.each(ANEXO_11)("el campo %i del anexo (%s) está en la columna %i: largo %i y tipo %s", (n, nombre, largo, tipo) => {
    expect((POSICIONES as Record<number, string>)[n]).toBe(nombre);
    const campo = FORMATO_OFICIAL_RCE.campos[n - 1];
    expect(campo?.nombre).toBe(nombre);
    expect(campo?.longitudMax).toBe(largo);
    expect(campo?.tipo).toBe(tipo);
  });

  it("los nombres de campo no se repiten", () => {
    const nombres = FORMATO_OFICIAL_RCE.campos.map((c) => c.nombre);
    expect(new Set(nombres).size).toBe(37);
  });

  it("es el RCE (libro 080400) y nace como candidato desde 202301 con los parámetros iniciales de R-2 y R-6", () => {
    expect(FORMATO_OFICIAL_RCE).toMatchObject({
      libro: "compras",
      codigoLibro: "080400",
      version: "anexo11-rs040-2022-candidato",
      vigenteDesde: "202301",
      oficial: false,
      codificacion: "latin1",
      separador: "|",
      finDeLinea: "\r\n",
      palotFinal: false,
      negativo: "pegado",
      car: "vacio",
      permiteVacio: true,
      incluyeExcluidas: false,
    });
  });
});

// ---------------------------------------------------------------- líneas de oro (CA-1)
describe("CA-1 · RCE: línea esperada campo por campo", () => {
  it("factura 01 en PEN", () => {
    const fila = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: PROV_UNO });
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, // 1 ruc, 2 razón social, 3 periodo
          "", // 4 CAR (R-6: vacío)
          "05/10/2026", // 5 emisión
          "", // 6 vencimiento: no aplica en 01
          "01", // 7 tipo
          "F001", // 8 serie
          "", // 9 año DAM
          "123", // 10 número
          "", // 11 número final
          "6", // 12 tipo doc proveedor
          "20700000011", // 13 doc proveedor
          "PROVEEDOR UNO SAC", // 14 razón social
          "100.00", // 15 BI DG
          "18.00", // 16 IGV DG
          "0.00", // 17 BI DGNG
          "0.00", // 18 IGV DGNG
          "0.00", // 19 BI DNG
          "0.00", // 20 IGV DNG
          "0.00", // 21 no gravado
          "0.00", // 22 ISC
          "0.00", // 23 ICBPER
          "0.00", // 24 otros tributos
          "118.00", // 25 total
          "PEN", // 26 moneda
          "", // 27 tipo de cambio: vacío en PEN
          "", // 28 fecha modificado
          "", // 29 tipo modificado
          "", // 30 serie modificado
          "", // 31 DAM modificado
          "", // 32 número modificado
          "", // 33 clasificación (F-3)
          "", // 34 id proyecto (F-3)
          "", // 35 % participación (F-3)
          "0.00", // 36 IMB
          "", // 37 CAR original
        ],
        37,
      ),
    );
  });

  it("DGNG (campos 17 y 18): factura con destino gravado y no gravado, cifras sintéticas", () => {
    const fila = compra(
      { biDg: "40.00", igvDg: "7.20", biDgng: "60.00", igvDgng: "10.80" },
      { proveedor: PROV_DOS, numero: "2056" },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "05/10/2026", "",
          "01", "F001", "", "2056", "",
          "6", "20700000045", "PROVEEDOR DOS SAC",
          "40.00", "7.20", "60.00", "10.80", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("mixta corregida (21.48 con IGV 1.61 → BI 8.97 + no gravado 12.51)", () => {
    const fila = compra(
      { biDg: "8.97", igvDg: "1.61", noGravado: "12.51" },
      { proveedor: PROV_DOS, numero: "2057" },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "05/10/2026", "",
          "01", "F001", "", "2057", "",
          "6", "20700000045", "PROVEEDOR DOS SAC",
          "8.97", "1.61", "0.00", "0.00", "0.00", "0.00", "12.51", "0.00", "0.00", "0.00", "23.09",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("ISC (caso San Juan: ISC 770.00, sin BI ni IGV)", () => {
    const fila = compra({ isc: "770.00" }, { proveedor: PROV_UNO, numero: "1040", fecha: "2026-10-02" });
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "02/10/2026", "",
          "01", "F001", "", "1040", "",
          "6", "20700000011", "PROVEEDOR UNO SAC",
          "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "770.00", "0.00", "0.00", "770.00",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("ICBPER (campo 23)", () => {
    const fila = compra(
      { biDg: "100.00", igvDg: "18.00", icbper: "1.50" },
      { proveedor: PROV_TRES, numero: "3064", fecha: "2026-10-08" },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "08/10/2026", "",
          "01", "F001", "", "3064", "",
          "6", "20700000053", "PROVEEDOR TRES SAC",
          "100.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "1.50", "0.00", "119.50",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("USD con tipo de cambio de 3 decimales (3.3 → 3.300)", () => {
    const fila = compra(
      { biDg: "0.15", igvDg: "0.03" },
      { proveedor: PROV_CUATRO, numero: "4062", fecha: "2026-10-12", moneda: "USD", tipoCambio: "3.3" },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "12/10/2026", "",
          "01", "F001", "", "4062", "",
          "6", "20700000061", "PROVEEDOR CUATRO SAC",
          "0.15", "0.03", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.18",
          "USD", "3.300",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("todas las columnas con un valor distinto: cada monto va en su posición (15 a 25)", () => {
    const fila = compra({
      biDg: "1.00", igvDg: "0.18", biDgng: "2.00", igvDgng: "0.36", biDng: "3.00", igvDng: "0.54",
      noGravado: "4.00", isc: "5.00", icbper: "0.50", otrosTributos: "6.00",
    });
    const campos = unaLinea(fila).split("|");
    expect(campos.slice(14, 25)).toEqual(["1.00", "0.18", "2.00", "0.36", "3.00", "0.54", "4.00", "5.00", "0.50", "6.00", "22.58"]);
  });

  it("nota de crédito 07 del periodo: montos negativos y documento modificado en 28 a 32", () => {
    const fila = compra(
      { biDg: "-100.00", igvDg: "-18.00" },
      {
        tipo: "07", serie: "F001", numero: "55", fecha: "2026-10-14",
        datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" } },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "14/10/2026", "",
          "07", "F001", "", "55", "",
          "6", "20700000011", "PROVEEDOR UNO SAC",
          "-100.00", "-18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-118.00",
          "PEN", "",
          "01/10/2026", "01", "F001", "", "9",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("nota de crédito que modifica una DAM (tipo 50): el código de aduana va en el campo 31", () => {
    const fila = compra(
      { biDg: "-1000.00", igvDg: "-180.00" },
      {
        tipo: "07", serie: "FC01", numero: "7", fecha: "2026-10-16", proveedor: PROV_ADUANAS,
        datosOficiales: { modificado: { fecha: "2026-09-20", tipo: "50", serie: "118", numero: "123456", dam: "118" } },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "16/10/2026", "",
          "07", "FC01", "", "7", "",
          "6", "20700000096", "AGENTE ADUANAS UNO SAC",
          "-1000.00", "-180.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-1180.00",
          "PEN", "",
          "20/09/2026", "50", "118", "118", "123456",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("nota de débito 08 con documento modificado", () => {
    const fila = compra(
      { biDg: "20.00", igvDg: "3.60" },
      {
        tipo: "08", serie: "F001", numero: "80", fecha: "2026-10-20",
        datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" } },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "20/10/2026", "",
          "08", "F001", "", "80", "",
          "6", "20700000011", "PROVEEDOR UNO SAC",
          "20.00", "3.60", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "23.60",
          "PEN", "",
          "01/10/2026", "01", "F001", "", "9",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("tipo 14 con fecha de vencimiento en el campo 6", () => {
    const fila = compra(
      { biDg: "100.00", igvDg: "18.00" },
      {
        tipo: "14", serie: "0001", numero: "98765", fecha: "2026-10-10", proveedor: PROV_TRES,
        datosOficiales: { fechaVencimiento: "2026-11-05" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "10/10/2026", "05/11/2026",
          "14", "0001", "", "98765", "",
          "6", "20700000053", "PROVEEDOR TRES SAC",
          "100.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("tipo 50 (DAM): código de aduana en la serie, año en el campo 9 y fecha de pago en el 6", () => {
    const fila = compra(
      { biDg: "1000.00", igvDg: "180.00" },
      {
        tipo: "50", serie: "118", numero: "123456", fecha: "2026-10-06", proveedor: PROV_ADUANAS,
        datosOficiales: { fechaVencimiento: "2026-10-06", damAnio: "2026" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "06/10/2026", "06/10/2026",
          "50", "118", "2026", "123456", "",
          "6", "20700000096", "AGENTE ADUANAS UNO SAC",
          "1000.00", "180.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "1180.00",
          "PEN", "",
          "", "", "", "", "",
          "", "", "",
          "0.00", "",
        ],
        37,
      ),
    );
  });

  it("tipo 46 con fecha de pago y sin año de DAM (campo 9 vacío)", () => {
    const fila = compra(
      { biDg: "100.00", igvDg: "18.00" },
      {
        tipo: "46", serie: "0001", numero: "1234", fecha: "2026-10-20", proveedor: PROV_TRES,
        datosOficiales: { fechaVencimiento: "2026-10-20", damAnio: "2026" },
      },
    );
    const campos = unaLinea(fila).split("|");
    expect(campos[4]).toBe("20/10/2026");
    expect(campos[5]).toBe("20/10/2026");
    expect(campos[6]).toBe("46");
    expect(campos[8]).toBe("");
  });

  it.each(["50", "51", "52", "53", "54"])("tipo %s: fecha de pago (campo 6) y año de DAM (campo 9)", (tipo) => {
    const fila = compra(
      { biDg: "100.00", igvDg: "18.00" },
      {
        tipo, serie: "118", numero: "654321", fecha: "2026-10-06", proveedor: PROV_ADUANAS,
        datosOficiales: { fechaVencimiento: "2026-10-09", damAnio: "2025" },
      },
    );
    const campos = unaLinea(fila).split("|");
    expect(campos[5]).toBe("09/10/2026");
    expect(campos[6]).toBe(tipo);
    expect(campos[7]).toBe("118");
    expect(campos[8]).toBe("2025");
    expect(campos[9]).toBe("654321");
  });
});

// ---------------------------------------------------------------- archivo completo, orden y bytes
describe("RCE · archivo con varias filas", () => {
  const f1 = compra({ biDg: "100.00", igvDg: "18.00" }, { numero: "123", fecha: "2026-10-05" });
  const f2 = compra({ isc: "770.00" }, { numero: "1040", fecha: "2026-10-02", proveedor: PROV_UNO });
  const f3 = compra({ biDg: "100.00", igvDg: "18.00", icbper: "1.50" }, { numero: "3064", fecha: "2026-10-08", proveedor: PROV_TRES });

  it("ordena por fecha, une con CRLF también en la última línea y cuenta las líneas", () => {
    const r = gen([f3, f1, f2]);
    const lineas = lineasCrlf(r.bytes);
    expect(lineas.map((l) => l.split("|")[4])).toEqual(["02/10/2026", "05/10/2026", "08/10/2026"]);
    expect(r.lineas).toBe(3);
    expect(latin1(r.bytes).endsWith("\r\n")).toBe(true);
  });

  it("es determinista: el orden de entrada no cambia los bytes", () => {
    expect(Array.from(gen([f1, f2, f3]).bytes)).toEqual(Array.from(gen([f3, f2, f1]).bytes));
  });

  it("codifica en latin1: la Ñ del texto es el byte 0xD1 y el archivo no tiene UTF-8", () => {
    const fila = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: { ...PROV_UNO, razonSocial: "PEÑA UNO SAC" } });
    const r = gen([fila]);
    expect(r.bytes).toContain(0xd1);
    expect(r.bytes).not.toContain(0xc3);
    const esperado = latin1(r.bytes).split("|")[13];
    expect(esperado).toBe("PEÑA UNO SAC");
    expect(Array.from(r.bytes).slice(-2)).toEqual(bytesLatin1("\r\n"));
  });
});

// ---------------------------------------------------------------- CA-4 · separadores
describe("CA-4 · RCE: número fijo de separadores", () => {
  const filas = [
    compra({ biDg: "100.00", igvDg: "18.00" }, { numero: "1" }),
    compra({ biDg: "-100.00", igvDg: "-18.00" }, {
      tipo: "07", numero: "2",
      datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1" } },
    }),
    compra({ biDg: "0.15", igvDg: "0.03" }, { numero: "3", moneda: "USD", tipoCambio: "3.3" }),
  ];

  it("sin palote final cada línea tiene 36 `|` y 37 campos", () => {
    for (const l of lineasCrlf(gen(filas).bytes)) {
      expect(palotes(l)).toBe(36);
      expect(l.split("|")).toHaveLength(37);
    }
  });

  it("con `palotFinal: true` cada línea tiene 37 `|` y termina en `|` antes del CRLF", () => {
    const base = lineasCrlf(gen(filas).bytes);
    const conPalote = lineasCrlf(gen(filas, { palotFinal: true }).bytes);
    expect(conPalote).toEqual(base.map((l) => `${l}|`));
    for (const l of conPalote) expect(palotes(l)).toBe(37);
  });

  it("el campo 37 (CAR original) y los de SUNAT no aparecen: nada después del campo 37", () => {
    for (const l of lineasCrlf(gen(filas).bytes)) expect(l.split("|")[36]).toBe("");
  });
});

// ---------------------------------------------------------------- R-2 · parámetros viven en el formato
describe("R-2 · los parámetros del formato cambian el archivo", () => {
  const fila = compra({ biDg: "100.00", igvDg: "18.00" }, { numero: "1" });

  it("`finDeLinea: \"\\n\"` usa solo LF", () => {
    const t = latin1(gen([fila], { finDeLinea: "\n" }).bytes);
    expect(t.endsWith("\n")).toBe(true);
    expect(t).not.toContain("\r");
  });

  it("`codificacion: \"utf8\"` escribe la Ñ en dos bytes", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: { ...PROV_UNO, razonSocial: "PEÑA UNO SAC" } });
    const r = gen([f], { codificacion: "utf8" });
    expect(Array.from(r.bytes)).toContain(0xc3);
    expect(Array.from(r.bytes)).not.toContain(0xd1);
  });

  it("un periodo de otro mes usa la cabecera: el campo 3 es el periodo y la emisión no puede ser posterior", () => {
    const r = generarTxt([compra({ biDg: "100.00", igvDg: "18.00" }, { fecha: "2026-09-30" })], { ...CAB_RCE, periodo: "202609" }, {
      permitirProvisional: true,
      registro: registroRce(),
    });
    expect(lineasCrlf(r.bytes)[0]?.split("|").slice(0, 5)).toEqual([...CAMPOS_1_A_3.slice(0, 2), "202609", "", "30/09/2026"]);
  });
});
