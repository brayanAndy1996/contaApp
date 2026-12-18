// 046 · T13 · Forma REAL del detalle `obtenerDetalleNotiMen` (corrida `leer` contra SOL real del 2026-12-10: solo nombres y
// tipos). El contenido es `msjMensaje` (+ el gendoc de `url` si es usable); los adjuntos salen de `listAttach` solo como
// metadatos (046 no pide `bajarArchivo`); `codUsuario`/`nombUsuario` (RUC y nombre del titular) nunca salen; `updateLeido:
// true` es una ALERTA (`marcado_por_sunat`).
import { clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clasificarUrlContenido, leerDetalle } from "./buzon/json.js";
import type { EventoDiagnosticoSol } from "./diagnostico.js";
import { ErrorMarcadoSol, ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import {
  CRED_CANARIO,
  crearEntorno,
  crearSolFalso,
  errorDe,
  espiarSalidas,
  superficies,
  type Entorno,
  type OpcionesBuzon,
  type SolFalso,
} from "../test/ayudas.js";

const COD = "7000020";

/** Detalle con la forma EXACTA de SOL real (valores sintéticos). */
function detalleReal(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codMensaje: null, indTipmsj: null, desAsunto: null, msjMensaje: "<p>Texto sintético.</p>", codUsremisor: null, indTexto: "3",
    codUsuario: "20999999991", nombUsuario: "TITULAR SINTETICO SAC", indEstado: null, fecEnvio: null, fecLectura: null,
    fecEliminado: null, fecVigencia: null, tipoDestino: 0, objDestino: null,
    listAttach: [
      { codMensaje: null, codArchivo: 901, nomArchivo: "anexo-sintetico.pdf", nomAdjunto: null, cntTamarch: 85, numId: 4321, indMensaje: "2", numEcm: "" },
      { codMensaje: null, codArchivo: null, nomArchivo: null, nomAdjunto: null, cntTamarch: null, numId: null, indMensaje: "3", numEcm: "" },
    ],
    archivoAdjunto: false, indTipGen: null, fecPublica: null, indAlerta: null, msjAdicional: null, nombreEmisor: null,
    registroEmisor: null, mailEmisor: null, codTipnotif: null, codDepen: "0023", indAviso: null, updateLeido: false,
    url: `https://ww1.sunat.gob.pe/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${COD}`, indDesta: 0, indUrg: 0, sistema: 0,
    countNotiMen: [0, 9, 0], codTipos: ["00", "01", "00"],
    ...extra,
  };
}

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

describe("leerDetalle con la forma real (puro)", () => {
  it("contenido = msjMensaje, url tal cual, updateLeido y solo los adjuntos con nombre; nada del titular", () => {
    const d = leerDetalle(JSON.stringify(detalleReal()), COD);
    expect(d).toEqual({
      mensaje: "<p>Texto sintético.</p>",
      url: `https://ww1.sunat.gob.pe/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${COD}`,
      updateLeido: false,
      adjuntos: [{ id: "4321", nombre: "anexo-sintetico.pdf", tamanoKb: 85 }],
    });
    expect(JSON.stringify(d)).not.toContain("20999999991");
    expect(JSON.stringify(d)).not.toContain("TITULAR");
  });

  it("updateLeido true se informa; msjMensaje y url null, y listAttach null o ausente, se aceptan", () => {
    expect(leerDetalle(JSON.stringify(detalleReal({ updateLeido: true })), COD).updateLeido).toBe(true);
    const d = leerDetalle(JSON.stringify(detalleReal({ msjMensaje: null, url: null, listAttach: null })), COD);
    expect(d).toMatchObject({ mensaje: "", url: null, adjuntos: [] });
    const sinLista = detalleReal();
    delete sinLista["listAttach"];
    expect(leerDetalle(JSON.stringify(sinLista), COD).adjuntos).toEqual([]);
  });

  it("adjunto con nombre sin numId ni tamaño: id vacío y tamaño null; nombre vacío o solo espacios se ignora", () => {
    const lista = [
      { nomArchivo: "a.pdf", numId: null, cntTamarch: null },
      { nomArchivo: "   ", numId: 5 },
      { nomArchivo: "" },
      {},
    ];
    expect(leerDetalle(JSON.stringify(detalleReal({ listAttach: lista })), COD).adjuntos).toEqual([{ id: "", nombre: "a.pdf", tamanoKb: null }]);
  });

  it.each([
    ["sin updateLeido", { updateLeido: undefined }],
    ["updateLeido no booleano", { updateLeido: "false" }],
    ["msjMensaje no texto", { msjMensaje: 3 }],
    ["msjMensaje con NUL", { msjMensaje: "a\u0000b" }],
    ["url no texto", { url: { x: 1 } }],
    ["listAttach no arreglo", { listAttach: {} }],
    ["elemento de listAttach no objeto", { listAttach: ["x"] }],
    ["nomArchivo no texto", { listAttach: [{ nomArchivo: 5 }] }],
    ["nomArchivo con control", { listAttach: [{ nomArchivo: "a\nb.pdf" }] }],
    ["cntTamarch negativo", { listAttach: [{ nomArchivo: "a.pdf", cntTamarch: -1 }] }],
    ["numId no entero", { listAttach: [{ nomArchivo: "a.pdf", numId: 1.5 }] }],
    ["codMensaje de otro mensaje", { codMensaje: 7000099 }],
    ["clave prohibida", { listAttach: [JSON.parse('{"__proto__": {"x": 1}, "nomArchivo": "a.pdf"}') as unknown] }],
  ])("%s → formato", (_n, extra) => {
    const v = detalleReal(extra as Record<string, unknown>);
    for (const k of Object.keys(v)) if (v[k] === undefined) delete v[k];
    formato(() => leerDetalle(JSON.stringify(v), COD));
  });

  it("codMensaje igual al pedido (número o texto) se acepta", () => {
    expect(() => leerDetalle(JSON.stringify(detalleReal({ codMensaje: Number(COD) })), COD)).not.toThrow();
    expect(() => leerDetalle(JSON.stringify(detalleReal({ codMensaje: COD })), COD)).not.toThrow();
  });
});

describe("clasificarUrlContenido (puro): solo el gendoc del mismo origen y de ese código se pide", () => {
  const V = "https://ww1.sunat.gob.pe";
  const G = "/cl-ti-iagenerador/gendocS1Alias";
  it.each([
    [null, "vacia"],
    ["  ", "vacia"],
    ["http://[x", "invalida"],
    [`https://evil.example${G}?codigoMensaje=${COD}`, "ajena"],
    [`http://ww1.sunat.gob.pe${G}?codigoMensaje=${COD}`, "ajena"],
    [`https://e-menu.sunat.gob.pe${G}?codigoMensaje=${COD}`, "otro_origen_sunat"],
    [`${V}/cl-ti-iagenerador/otraCosa?codigoMensaje=${COD}`, "otra_ruta"],
    [`${V}${G}?codigoMensaje=7000099`, "otros_parametros"],
    [`${V}${G}?codigoMensaje=0${COD}`, "otros_parametros"],
    [`${V}${G}?codigoMensaje=${COD}&codigoMensaje=7000099`, "otros_parametros"],
    [`${V}${G}?codigoMensaje=${COD};codigoMensaje=7000099`, "otros_parametros"],
    [`${V}${G}?codigoMensaje=${COD}&x=bajarArchivo`, "otros_parametros"],
    [`${V}${G}?x=1`, "otros_parametros"],
    [`${V}${G}?codigoMensaje=${COD}&x=1#f`, "usable"],
    [`${G}?codigoMensaje=${COD}`, "usable"],
  ] as const)("%s → %s", (url, clase) => {
    const r = clasificarUrlContenido(url, V, COD);
    expect(r.clase).toBe(clase);
    expect(r.href === null).toBe(clase !== "usable");
    if (r.href !== null) expect(r.href.includes("#")).toBe(false);
  });

  it("127.0.0.1 solo vale si el visor es el de pruebas", () => {
    expect(clasificarUrlContenido(`http://127.0.0.1:9${G}?codigoMensaje=${COD}`, "http://127.0.0.1:9", COD).clase).toBe("usable");
    expect(clasificarUrlContenido(`http://127.0.0.1:9${G}?codigoMensaje=${COD}`, V, COD).clase).toBe("ajena");
  });
});

// ── Contra el SOL falso (detalle con la forma exacta de SOL real) ─────────────────────────────────────────────────

let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso();
});
afterEach(async () => {
  await sol.cerrar();
  esperarVisorLimpio(sol);
  expect(ent.contextosAbiertos()).toBe(0);
});

const TITULAR = { codUsuario: "20777777771", nombUsuario: "CANARIO-TITULAR NOMBRE SAC" };
const BUZON: OpcionesBuzon = {
  titular: TITULAR,
  mensaje: (cod) => `<p>CANARIO-MSJ ${cod}</p>`,
  contenido: (cod) => `<html><body><p>CANARIO-CONTENIDO ${cod}</p></body></html>`,
};

function preparar(buzon: OpcionesBuzon = BUZON) {
  const eventos: EventoDiagnosticoSol[] = [];
  const url = sol.urlPara({ buzon });
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev) });
  return { portal, eventos, buzonFalso: sol.buzon(url), cred: () => ({ ...CRED_CANARIO }) };
}

const sinTitular = (texto: string, donde: string): void => {
  for (const v of Object.values(TITULAR)) expect(texto.includes(v), `${donde}: ${v.length} caracteres`).toBe(false);
  expect(/CANARIO-TITULAR/i.test(texto), donde).toBe(false);
};

describe("obtenerMensaje con el detalle real (SOL falso)", () => {
  it("contenido = msjMensaje + gendoc; adjuntos con nombre como metadatos; sin bajarArchivo; el titular nunca sale", async () => {
    const { portal, eventos, buzonFalso, cred } = preparar();
    const c = cred();
    const objetivo = buzonFalso.mensajes(2).find((m) => m.leido && m.adjuntos.length > 0)!;
    const espia = espiarSalidas();
    let m: Awaited<ReturnType<typeof portal.obtenerMensaje>>;
    let escrito = "";
    try {
      m = await conSesion(portal, c, () => portal.obtenerMensaje(c, objetivo.codMensaje, topes));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect(m.contenido.formato).toBe("html");
    expect(m.contenido.cuerpo).toContain(`CANARIO-MSJ ${objetivo.codMensaje}`);
    expect(m.contenido.cuerpo).toContain(`CANARIO-CONTENIDO ${objetivo.codMensaje}`);
    expect(m.adjuntos).toEqual(objetivo.adjuntos.map((a) => ({ idSunat: expect.stringMatching(/^[0-9]+$/), nombre: a.nombre, descargable: false, tamanoKb: 123 })));
    expect(m.marcaLeido).toBe(false);
    expect(sol.contadores.porMensaje[objetivo.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(sol.contadores.bajarArchivo).toBe(0);
    expect(sol.contadores.marcadosLeido).toEqual([]);
    sinTitular(JSON.stringify(m), "resultado");
    sinTitular(escrito, "consola");
    sinTitular(JSON.stringify(eventos), "eventos");
  });

  it("url de otro mensaje: no se pide ningún gendoc (tampoco el del otro); el contenido es msjMensaje", async () => {
    const otro = { valor: "" };
    const { portal, buzonFalso, cred } = preparar({
      ...BUZON,
      urlContenido: (_cod, origen) => `${origen}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${otro.valor}`,
    });
    const c = cred();
    const [noLeido] = buzonFalso.noLeidos(2);
    otro.valor = noLeido!;
    const objetivo = buzonFalso.mensajes(2).find((m) => m.leido)!;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, objetivo.codMensaje, topes));
    expect(m.contenido.cuerpo).toBe(`<p>CANARIO-MSJ ${objetivo.codMensaje}</p>`);
    expect(sol.contadores.gendoc).toBe(0);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([objetivo.codMensaje]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it("url ajena (otro host): no se pide; sin url y sin msjMensaje: formato", async () => {
    const a = preparar({ ...BUZON, urlContenido: (cod) => `https://evil.example/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${cod}` });
    const objetivo = a.buzonFalso.mensajes(2).find((m) => m.leido)!;
    const c = a.cred();
    const m = await conSesion(a.portal, c, () => a.portal.obtenerMensaje(c, objetivo.codMensaje, topes));
    expect(m.contenido.cuerpo).toBe(`<p>CANARIO-MSJ ${objetivo.codMensaje}</p>`);
    expect(sol.contadores.gendoc).toBe(0);

    const b = preparar({ ...BUZON, mensaje: () => "", urlContenido: () => null });
    const objetivoB = b.buzonFalso.mensajes(2).find((m) => m.leido)!;
    const c2 = b.cred();
    const e = await conSesion(b.portal, c2, () => errorDe(b.portal.obtenerMensaje(c2, objetivoB.codMensaje, topes)));
    expect((e as ErrorPortalSol).detalle).toBe("formato");
  });

  it("ALERTA: updateLeido true → ErrorMarcadoSol (motivo propio, T14-3), sin reintento, nada más se pide y la sesión se cierra", async () => {
    const { portal, eventos, buzonFalso, cred } = preparar({ ...BUZON, updateLeido: true });
    const c = cred();
    const objetivo = buzonFalso.mensajes(2).find((m) => m.leido)!;
    const espia = espiarSalidas();
    let e: unknown;
    let escrito = "";
    try {
      e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, objetivo.codMensaje, topes)));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    // T14-3: ya no es un cambio del portal (`portal_cambio`): clase y motivo propios, que 008 tampoco reintenta.
    expect(e).toBeInstanceOf(ErrorMarcadoSol);
    expect(e).not.toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorMarcadoSol).detalle).toBe("marcado_por_sunat");
    expect(clasificarError(e)).toEqual({ clase: "marcado", motivo: "marcado_por_sunat" });
    expect(sol.contadores.porMensaje[objetivo.codMensaje]).toEqual({ detalle: 1, gendoc: 0, bajarArchivo: 0 });
    expect(eventos.filter((x) => x.tipo === "fallo_lectura")).toEqual([
      expect.objectContaining({ paso: "parseo_detalle", claseError: "ErrorMarcadoSol" }),
    ]);
    expect(sol.contadores).toMatchObject({ sesionesAbiertas: 0, postSalida: 1 });
    for (const [i, t] of superficies(e).entries()) sinTitular(t, `error ${i}`);
    sinTitular(escrito, "consola");
    sinTitular(JSON.stringify(eventos), "eventos");
  });

  it("con un mensaje ya leído el falso manda updateLeido false (como SOL real): no hay alerta", async () => {
    const { portal, buzonFalso, cred } = preparar({ notificaciones: 25 });
    const c = cred();
    const objetivo = buzonFalso.mensajes(2).find((m) => m.leido)!;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, objetivo.codMensaje, topes));
    expect(m.marcaLeido).toBe(false);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });
});
