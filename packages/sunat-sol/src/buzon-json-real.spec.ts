// 046 · T13 · Forma REAL del JSON de `listNotiMenPag` (corrida `listar` contra SOL real del 2026-12-09: solo nombres y
// tipos). Puras, sin navegador: `rows`, `codMensaje` numérico, `indEstado` con el leído que falla cerrado, `fecPublica`,
// `cantidadArchAdj`, `total` como total de páginas [I].
import { describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { leerListado } from "./buzon/json.js";
import { INDICADOR_LEIDO, INDICADOR_LEIDO_CONFIRMADO } from "./selectores.js";

const LEIDO: number = INDICADOR_LEIDO;
const NO_LEIDO = LEIDO === 0 ? 1 : 0;

/** Fila con los 20 campos de SOL real (valores sintéticos). */
function filaReal(cod: number, minutosAtras: number, indEstado: unknown = INDICADOR_LEIDO): Record<string, unknown> {
  const d = new Date(Date.UTC(2026, 11, 8, 22, 0, 0) - minutosAtras * 60_000 - 5 * 3600_000);
  const p = (n: number): string => String(n).padStart(2, "0");
  const f = `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  return {
    numPag: 1, codMensaje: cod, indEstado, indDesta: 0, indUrg: 0, fecVigencia: f, indTipmsj: 1, desAsunto: `Asunto sintético ${cod}`,
    fecEnvio: f, fecPublica: f, codUsremisor: "SINTETICO", indTexto: 1, indTipgen: 1, codDepen: null, indAviso: 0,
    cantidadArchAdj: 2, codEtiqueta: "00", indMensaje: 1, codCarpeta: null, numRuc: null,
  };
}

function cuerpoReal(rows: unknown[], raiz: Record<string, unknown> = {}): string {
  return JSON.stringify({ estadoRespuesta: null, page: null, startPage: 1, endPage: 2, total: 2, records: 30, rows, ...raiz });
}

const leer = (texto: string, pagina = 1): ReturnType<typeof leerListado> => leerListado(texto, { tipoMsj: 1, pagina });

function formato(fn: () => unknown): void {
  let e: unknown;
  try {
    fn();
  } catch (x) {
    e = x;
  }
  expect(e).toBeInstanceOf(ErrorPortalSol);
  expect((e as ErrorPortalSol).detalle).toBe("formato");
}

describe("listNotiMenPag con la forma de SOL real", () => {
  it("lee rows: código numérico → texto canónico, asunto, remitente (codUsremisor), fecha de fecPublica en ISO -05:00", () => {
    const p = leer(cuerpoReal([filaReal(7000099, 0), filaReal(7000098, 37, NO_LEIDO)]));
    expect(p.filas.map((f) => f.meta)).toEqual([
      { idSunat: "7000099", asunto: "Asunto sintético 7000099", remitente: "SINTETICO", fecha: "2026-12-08T17:00:00-05:00", codigoTipo: null, leidoEnSunat: true, adjuntos: [], adjuntosDeclarados: 2 },
      { idSunat: "7000098", asunto: "Asunto sintético 7000098", remitente: "SINTETICO", fecha: "2026-12-08T16:23:00-05:00", codigoTipo: null, leidoEnSunat: false, adjuntos: [], adjuntosDeclarados: 2 },
    ]);
    expect(p.filas.map((f) => f.adjuntos)).toEqual([2, 2]); // cantidadArchAdj
    // T14-2: el conteo declarado llega al puerto sin inventar nombres (los nombres solo vienen con el detalle).
    const cero = leer(cuerpoReal([{ ...filaReal(7000099, 0), cantidadArchAdj: 0 }]));
    expect(cero.filas[0]!.meta).toMatchObject({ adjuntos: [], adjuntosDeclarados: 0 });
    expect(p).toMatchObject({ pagina: 1, totalPaginas: 2, ultima: false });
  });

  it("la fecha sale de fecPublica, no de fecEnvio", () => {
    const f = { ...filaReal(7000099, 0), fecEnvio: "01/01/2020 00:00:00" };
    expect(leer(cuerpoReal([f])).filas[0]!.meta.fecha).toBe("2026-12-08T17:00:00-05:00");
  });

  it("leído falla cerrado: solo el número exacto INDICADOR_LEIDO es leído; otro número, texto, null, arreglo u objeto es no leído", () => {
    const raros: unknown[] = [NO_LEIDO, 2, -1, String(INDICADOR_LEIDO), null, [INDICADOR_LEIDO], { v: INDICADOR_LEIDO }, true, INDICADOR_LEIDO + 0.5];
    const p = leer(cuerpoReal(raros.map((v, i) => filaReal(7000090 - i, i, v))));
    expect(p.filas.map((f) => f.meta.leidoEnSunat)).toEqual(raros.map(() => false));
    expect(leer(cuerpoReal([filaReal(7000099, 0, INDICADOR_LEIDO)])).filas[0]!.meta.leidoEnSunat).toBe(true);
  });

  it("sin el campo indEstado: formato (no se inventa un no leído ni un leído)", () => {
    const f = filaReal(7000099, 0);
    delete f["indEstado"];
    formato(() => leer(cuerpoReal([f])));
  });

  it("codMensaje no entero positivo seguro: formato", () => {
    for (const cod of [0, -5, 1.5, 2 ** 53, "abc", true, null]) formato(() => leer(cuerpoReal([{ ...filaReal(1, 0), codMensaje: cod }])));
  });

  it("cantidadArchAdj ausente, negativa o no entera: formato", () => {
    for (const n of [undefined, -1, 1.5, "2"]) formato(() => leer(cuerpoReal([{ ...filaReal(7000099, 0), cantidadArchAdj: n }])));
  });

  it("estadoRespuesta no vacío, page distinta de la pedida, total/records imposibles o rows que no es arreglo: formato", () => {
    const filas = [filaReal(7000099, 0)];
    formato(() => leer(cuerpoReal(filas, { estadoRespuesta: "ERROR" })));
    formato(() => leer(cuerpoReal(filas, { page: 3 })));
    formato(() => leer(cuerpoReal(filas, { total: -3 })));
    formato(() => leer(cuerpoReal(filas, { records: "muchos" })));
    formato(() => leer(cuerpoReal(filas, { startPage: "1" })));
    formato(() => leer(cuerpoReal(filas, { rows: { x: 1 } })));
    expect(leer(cuerpoReal(filas, { page: 1 })).filas).toHaveLength(1); // si la trae, debe ser la pedida
  });

  it("última página [I]: sin filas o página ≥ total (páginas); el tamaño de página no se supone", () => {
    expect(leer(cuerpoReal([filaReal(7000099, 0)]), 2).ultima).toBe(true);
    expect(leer(cuerpoReal([filaReal(7000099, 0)], { total: 5 }), 2).ultima).toBe(false);
    expect(leer(cuerpoReal([], { total: 5 }), 2).ultima).toBe(true);
  });
});

describe("indicador de leído confirmado (T13)", () => {
  it("confirmado en SOL real: indEstado 1 es leído (P-1 abierto); sigue fallando cerrado con cualquier otro valor o tipo", () => {
    expect(INDICADOR_LEIDO).toBe(1);
    expect(INDICADOR_LEIDO_CONFIRMADO).toBe(true);
    expect(leer(cuerpoReal([filaReal(7000099, 0, 1)])).filas[0]!.meta.leidoEnSunat).toBe(true);
    for (const v of [0, 2, "1", true, null, [1], { v: 1 }]) {
      expect(leer(cuerpoReal([filaReal(7000099, 0, v)])).filas[0]!.meta.leidoEnSunat).toBe(false);
    }
  });
});
