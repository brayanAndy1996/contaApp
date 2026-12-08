// Spec 043 (T2, rojo): formato oficial RVIE, Anexo 3 de la RS 112-2021 (33 campos). CA-1 (líneas de oro escritas a
// mano, campo por campo), CA-4 (separadores), R-2 (parámetros) y R-5 (NC de periodos anteriores). Contratos del
// plan (T1, Apéndice A.2):
//  - `FORMATO_OFICIAL_RVIE` y `POSICIONES` salen de `./oficial-rve`; el campo n del anexo está en la columna n.
//  - Sin palote final una línea trae 33 campos y 32 `|`; el CAR (campo 4) va siempre vacío.
//  - R-5: NC (07, 87) con documento modificado de un periodo anterior llevan base e IGV a los campos 16 y 18;
//    si no, a 15 y 17. Una ND nunca usa 16 ni 18. Los campos 19 a 26 de una NC van negativos en los dos casos.
//  - Nombre del cliente y datos nuevos en `datosOficiales` (`nombreContraparte`, `fechaVencimiento`, `modificado`).
import { describe, expect, it } from "vitest";
import { generarTxt } from "../index";
import type { FilaReemplazoVenta } from "../index";
import { latin1, lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import {
  CAB_RVIE,
  CAMPOS_1_A_3,
  CLIENTE_TRES,
  CLIENTE_UNO,
  CONSUMIDOR_FINAL,
  lineaEsperada as L,
  palotes,
  registroRvie,
  venta,
} from "../../tests/ayudas/oficial";
import { FORMATO_OFICIAL_RVIE, POSICIONES } from "./oficial-rve";

const gen = (filas: readonly FilaReemplazoVenta[], over: Record<string, unknown> = {}) =>
  generarTxt(filas, CAB_RVIE, { registro: registroRvie(over) });
const unaLinea = (fila: FilaReemplazoVenta, over: Record<string, unknown> = {}): string => {
  const lineas = lineasCrlf(gen([fila], over).bytes);
  expect(lineas).toHaveLength(1);
  return lineas[0] as string;
};

/** [n, nombre, largo, tipo] del Apéndice A.2, escritos a mano. */
const ANEXO_3: readonly (readonly [number, string, number, string])[] = [
  [1, "rucDeclarante", 11, "ruc"],
  [2, "razonSocialDeclarante", 1500, "texto"],
  [3, "periodo", 6, "codigo"],
  [4, "car", 27, "codigo"],
  [5, "fechaEmision", 10, "fecha"],
  [6, "fechaVencimiento", 10, "fecha"],
  [7, "tipoComprobante", 2, "codigo"],
  [8, "serie", 20, "codigo"],
  [9, "numero", 20, "codigo"],
  [10, "numeroFinal", 20, "codigo"],
  [11, "tipoDocContraparte", 1, "codigo"],
  [12, "docContraparte", 15, "codigo"],
  [13, "nombreContraparte", 1500, "texto"],
  [14, "valorExportacion", 17, "monto"],
  [15, "baseGravada", 17, "monto"],
  [16, "descuentoBase", 17, "monto"],
  [17, "igv", 17, "monto"],
  [18, "descuentoIgv", 17, "monto"],
  [19, "exonerada", 17, "monto"],
  [20, "inafecta", 17, "monto"],
  [21, "isc", 17, "monto"],
  [22, "biIvap", 17, "monto"],
  [23, "ivap", 17, "monto"],
  [24, "icbper", 17, "monto"],
  [25, "otros", 17, "monto"],
  [26, "total", 17, "monto"],
  [27, "moneda", 3, "codigo"],
  [28, "tipoCambio", 5, "tc"],
  [29, "modFecha", 10, "fecha"],
  [30, "modTipo", 2, "codigo"],
  [31, "modSerie", 20, "codigo"],
  [32, "modNumero", 20, "codigo"],
  [33, "idProyecto", 50, "codigo"],
];

describe("FORMATO_OFICIAL_RVIE · definición y posiciones (CA-1)", () => {
  it("tiene 33 campos y POSICIONES tiene las posiciones 1 a 33", () => {
    expect(FORMATO_OFICIAL_RVIE.campos).toHaveLength(33);
    expect(Object.keys(POSICIONES).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 33 }, (_, i) => i + 1));
  });

  it.each(ANEXO_3)("el campo %i del anexo (%s) está en la columna %i: largo %i y tipo %s", (n, nombre, largo, tipo) => {
    expect((POSICIONES as Record<number, string>)[n]).toBe(nombre);
    const campo = FORMATO_OFICIAL_RVIE.campos[n - 1];
    expect(campo?.nombre).toBe(nombre);
    expect(campo?.longitudMax).toBe(largo);
    expect(campo?.tipo).toBe(tipo);
  });

  it("los nombres de campo no se repiten", () => {
    expect(new Set(FORMATO_OFICIAL_RVIE.campos.map((c) => c.nombre)).size).toBe(33);
  });

  it("es el RVIE (libro 140400), oficial desde 202301 tras el PVSIRE (T11), con los parámetros de R-2", () => {
    expect(FORMATO_OFICIAL_RVIE).toMatchObject({
      libro: "ventas",
      codigoLibro: "140400",
      version: "anexo3-rs112-2021",
      vigenteDesde: "202301",
      oficial: true,
      codificacion: "latin1",
      separador: "|",
      finDeLinea: "\r\n",
      palotFinal: false,
      negativo: "pegado",
      car: "vacio",
      permiteVacio: true,
      incluyeExcluidas: false,
    });
    expect(FORMATO_OFICIAL_RVIE.version).not.toMatch(/candidato/);
  });
});

// ---------------------------------------------------------------- líneas de oro (CA-1)
describe("CA-1 · RVIE: línea esperada campo por campo", () => {
  it("factura 01 al cliente con RUC y nombre", () => {
    const fila = venta(
      { baseGravada: "200.00", igv: "36.00" },
      { tipo: "01", serie: "F001", numero: "10", fecha: "2026-10-01", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, // 1 ruc, 2 razón social, 3 periodo
          "", // 4 CAR
          "01/10/2026", // 5 emisión
          "", // 6 vencimiento
          "01", "F001", "10", "", // 7 tipo, 8 serie, 9 número, 10 número final
          "6", "20700000011", "CLIENTE UNO SAC", // 11 tipo doc, 12 doc, 13 nombre
          "0.00", // 14 exportación
          "200.00", // 15 base gravada
          "0.00", // 16 descuento base
          "36.00", // 17 IGV
          "0.00", // 18 descuento IGV
          "0.00", // 19 exonerada
          "0.00", // 20 inafecta
          "0.00", // 21 ISC
          "0.00", // 22 BI IVAP
          "0.00", // 23 IVAP
          "0.00", // 24 ICBPER
          "0.00", // 25 otros
          "236.00", // 26 total
          "PEN", // 27 moneda
          "", // 28 tipo de cambio
          "", "", "", "", // 29-32 documento modificado
          "", // 33 id proyecto
        ],
        33,
      ),
    );
  });

  it("boleta 03 al consumidor final (menos de 700.00): campos 11 a 13 vacíos", () => {
    const fila = venta({ baseGravada: "100.00", igv: "18.00" }, { contraparte: CONSUMIDOR_FINAL });
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "03/10/2026", "",
          "03", "B001", "290", "",
          "", "", "",
          "0.00", "100.00", "0.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00",
          "PEN", "",
          "", "", "", "",
          "",
        ],
        33,
      ),
    );
  });

  it("boleta de 700.00 o más con cliente (DNI y nombre)", () => {
    const fila = venta(
      { baseGravada: "593.22", igv: "106.78" },
      {
        numero: "291", fecha: "2026-10-04",
        contraparte: { tipo: "1", numero: "11223344" },
        datosOficiales: { nombreContraparte: "CLIENTE PERSONA UNO" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "04/10/2026", "",
          "03", "B001", "291", "",
          "1", "11223344", "CLIENTE PERSONA UNO",
          "0.00", "593.22", "0.00", "106.78", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "700.00",
          "PEN", "",
          "", "", "", "",
          "",
        ],
        33,
      ),
    );
  });

  it("nota de crédito 07 del periodo: base e IGV negativos en los campos 15 y 17 (R-5)", () => {
    const fila = venta(
      { baseGravada: "-50.00", igv: "-9.00" },
      {
        tipo: "07", serie: "F001", numero: "1", fecha: "2026-10-12", contraparte: CLIENTE_UNO,
        datosOficiales: {
          nombreContraparte: "CLIENTE UNO SAC",
          modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "10" },
        },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "12/10/2026", "",
          "07", "F001", "1", "",
          "6", "20700000011", "CLIENTE UNO SAC",
          "0.00", "-50.00", "0.00", "-9.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-59.00",
          "PEN", "",
          "01/10/2026", "01", "F001", "10",
          "",
        ],
        33,
      ),
    );
  });

  it("nota de crédito 07 de un periodo anterior: base e IGV negativos en los campos 16 y 18 (R-5)", () => {
    const fila = venta(
      { baseGravada: "-30.00", igv: "-5.40" },
      {
        tipo: "07", serie: "F001", numero: "2", fecha: "2026-10-15", contraparte: CONSUMIDOR_FINAL,
        datosOficiales: { modificado: { fecha: "2026-09-10", tipo: "01", serie: "F001", numero: "7" } },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "15/10/2026", "",
          "07", "F001", "2", "",
          "", "", "",
          "0.00", "0.00", "-30.00", "0.00", "-5.40", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "-35.40",
          "PEN", "",
          "10/09/2026", "01", "F001", "7",
          "",
        ],
        33,
      ),
    );
  });

  it("nota de débito 08 de un periodo anterior: sigue en 15 y 17, nunca en 16 ni 18", () => {
    const fila = venta(
      { baseGravada: "20.00", igv: "3.60" },
      {
        tipo: "08", serie: "F001", numero: "3", fecha: "2026-10-18", contraparte: CLIENTE_UNO,
        datosOficiales: {
          nombreContraparte: "CLIENTE UNO SAC",
          modificado: { fecha: "2026-09-10", tipo: "01", serie: "F001", numero: "7" },
        },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "18/10/2026", "",
          "08", "F001", "3", "",
          "6", "20700000011", "CLIENTE UNO SAC",
          "0.00", "20.00", "0.00", "3.60", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "23.60",
          "PEN", "",
          "10/09/2026", "01", "F001", "7",
          "",
        ],
        33,
      ),
    );
  });

  it("tipo 14 con fecha de vencimiento en el campo 6", () => {
    const fila = venta(
      { baseGravada: "100.00", igv: "18.00" },
      {
        tipo: "14", serie: "0001", numero: "4455", fecha: "2026-10-10", contraparte: CONSUMIDOR_FINAL,
        datosOficiales: { fechaVencimiento: "2026-11-05" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "10/10/2026", "05/11/2026",
          "14", "0001", "4455", "",
          "", "", "",
          "0.00", "100.00", "0.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00",
          "PEN", "",
          "", "", "", "",
          "",
        ],
        33,
      ),
    );
  });

  it("USD con tipo de cambio de 3 decimales (3.3 → 3.300)", () => {
    const fila = venta(
      { baseGravada: "200.00", igv: "36.00" },
      {
        tipo: "01", serie: "F002", numero: "1", fecha: "2026-10-20", contraparte: CLIENTE_TRES,
        moneda: "USD", tipoCambio: "3.3", datosOficiales: { nombreContraparte: "CLIENTE TRES SAC" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "20/10/2026", "",
          "01", "F002", "1", "",
          "6", "20700000045", "CLIENTE TRES SAC",
          "0.00", "200.00", "0.00", "36.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "236.00",
          "USD", "3.300",
          "", "", "", "",
          "",
        ],
        33,
      ),
    );
  });

  it("ISC, ICBPER, exonerada, inafecta y otros con valores distintos: cada monto en su posición", () => {
    const fila = venta(
      { baseGravada: "100.00", igv: "18.00", exonerada: "5.00", inafecta: "3.00", isc: "10.00", icbper: "0.50", otros: "1.00" },
      {
        tipo: "01", serie: "F001", numero: "20", fecha: "2026-10-21", contraparte: CLIENTE_UNO,
        datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" },
      },
    );
    expect(unaLinea(fila)).toBe(
      L(
        [
          ...CAMPOS_1_A_3, "",
          "21/10/2026", "",
          "01", "F001", "20", "",
          "6", "20700000011", "CLIENTE UNO SAC",
          "0.00", // 14
          "100.00", // 15 base gravada
          "0.00", // 16
          "18.00", // 17 IGV
          "0.00", // 18
          "5.00", // 19 exonerada
          "3.00", // 20 inafecta
          "10.00", // 21 ISC
          "0.00", // 22 BI IVAP
          "0.00", // 23 IVAP
          "0.50", // 24 ICBPER
          "1.00", // 25 otros
          "137.50", // 26 total
          "PEN", "",
          "", "", "", "",
          "",
        ],
        33,
      ),
    );
  });
});

// ---------------------------------------------------------------- R-5 en el borde del periodo
describe("R-5 · NC de periodo anterior según la fecha del documento modificado", () => {
  const nc = (tipo: string, modFecha: string): FilaReemplazoVenta =>
    venta(
      { baseGravada: "-50.00", igv: "-9.00" },
      {
        tipo, serie: "F001", numero: "9", fecha: "2026-10-15", contraparte: CLIENTE_UNO,
        datosOficiales: {
          nombreContraparte: "CLIENTE UNO SAC",
          modificado: { fecha: modFecha, tipo: "01", serie: "F001", numero: "1" },
        },
      },
    );
  /** Campos 15 a 18 (base, descuento base, IGV, descuento IGV). */
  const base15a18 = (f: FilaReemplazoVenta) => unaLinea(f).split("|").slice(14, 18);

  it.each([
    ["07", "2026-10-01", ["-50.00", "0.00", "-9.00", "0.00"]], // primer día del periodo: es del periodo
    ["07", "2026-10-31", ["-50.00", "0.00", "-9.00", "0.00"]],
    ["07", "2026-09-30", ["0.00", "-50.00", "0.00", "-9.00"]], // último día del periodo anterior
    ["07", "2025-12-31", ["0.00", "-50.00", "0.00", "-9.00"]], // año anterior
    ["87", "2026-09-30", ["0.00", "-50.00", "0.00", "-9.00"]], // la NC especial 87 se trata igual
    ["87", "2026-10-02", ["-50.00", "0.00", "-9.00", "0.00"]],
  ])("tipo %s con documento modificado del %s", (tipo, modFecha, esperado) => {
    expect(base15a18(nc(tipo, modFecha))).toEqual(esperado);
  });

  it.each(["08", "88"])("la ND %s nunca usa 16 ni 18 aunque el modificado sea de un periodo anterior", (tipo) => {
    const fila = venta(
      { baseGravada: "50.00", igv: "9.00" },
      {
        tipo, serie: "F001", numero: "9", fecha: "2026-10-15", contraparte: CLIENTE_UNO,
        datosOficiales: {
          nombreContraparte: "CLIENTE UNO SAC",
          modificado: { fecha: "2025-12-31", tipo: "01", serie: "F001", numero: "1" },
        },
      },
    );
    expect(base15a18(fila)).toEqual(["50.00", "0.00", "9.00", "0.00"]);
  });

  it("los campos 19 a 26 de la NC de periodo anterior quedan negativos (el total, por ejemplo)", () => {
    const campos = unaLinea(nc("07", "2026-09-30")).split("|");
    expect(campos[25]).toBe("-59.00");
  });
});

// ---------------------------------------------------------------- CAR siempre vacío
describe("RVIE · CAR vacío (campo 4)", () => {
  it("no escribe un CAR aunque la fila lo traiga ni aunque el parámetro `car` sea `propuesta`", () => {
    const fila = venta(
      { baseGravada: "100.00", igv: "18.00" },
      { datosOficiales: { car: "CARPRUEBA000000000000000001" } },
    );
    expect(unaLinea(fila).split("|")[3]).toBe("");
    expect(unaLinea(fila, { car: "propuesta" }).split("|")[3]).toBe("");
  });
});

// ---------------------------------------------------------------- CA-4 · separadores
describe("CA-4 · RVIE: número fijo de separadores", () => {
  const filas = [
    venta({ baseGravada: "100.00", igv: "18.00" }, { numero: "1" }),
    venta(
      { baseGravada: "-30.00", igv: "-5.40" },
      {
        tipo: "07", numero: "2", contraparte: CLIENTE_UNO,
        datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", modificado: { fecha: "2026-09-10", tipo: "01", serie: "F001", numero: "7" } },
      },
    ),
    venta({ baseGravada: "200.00", igv: "36.00" }, {
      tipo: "01", serie: "F002", numero: "1", contraparte: CLIENTE_TRES, moneda: "USD", tipoCambio: "3.3",
      datosOficiales: { nombreContraparte: "CLIENTE TRES SAC" },
    }),
  ];

  it("sin palote final cada línea tiene 32 `|` y 33 campos", () => {
    for (const l of lineasCrlf(gen(filas).bytes)) {
      expect(palotes(l)).toBe(32);
      expect(l.split("|")).toHaveLength(33);
    }
  });

  it("con `palotFinal: true` cada línea tiene 33 `|` y termina en `|` antes del CRLF", () => {
    const base = lineasCrlf(gen(filas).bytes);
    const conPalote = lineasCrlf(gen(filas, { palotFinal: true }).bytes);
    expect(conPalote).toEqual(base.map((l) => `${l}|`));
    for (const l of conPalote) expect(palotes(l)).toBe(33);
  });
});

// ---------------------------------------------------------------- archivo completo
describe("RVIE · archivo con varias filas", () => {
  const boleta = venta({ baseGravada: "100.00", igv: "18.00" }, { numero: "290", fecha: "2026-10-03" });
  const factura = venta({ baseGravada: "200.00", igv: "36.00" }, {
    tipo: "01", serie: "F001", numero: "10", fecha: "2026-10-01", contraparte: CLIENTE_UNO,
    datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" },
  });

  it("ordena por fecha, usa CRLF y latin1, y cuenta las líneas", () => {
    const r = gen([boleta, factura]);
    expect(lineasCrlf(r.bytes).map((l) => l.split("|")[4])).toEqual(["01/10/2026", "03/10/2026"]);
    expect(r.lineas).toBe(2);
    expect(latin1(r.bytes).endsWith("\r\n")).toBe(true);
  });

  it("es determinista y deja fuera las excluidas", () => {
    const excluida = venta({ baseGravada: "10.00", igv: "1.80" }, { numero: "999", estado: "excluida" });
    expect(Array.from(gen([boleta, factura, excluida]).bytes)).toEqual(Array.from(gen([factura, boleta]).bytes));
  });
});
