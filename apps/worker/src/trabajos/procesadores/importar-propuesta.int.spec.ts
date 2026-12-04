/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 044 · T2 (rojo; integración con PostgreSQL y Redis reales, el worker real con BullMQ en las dos últimas pruebas): el trabajo
// `sire.propuesta.importar` de COMPRAS (A3, P-2, P-8; CA-2, CA-8). Modelo: `descargar-propuesta.int.spec.ts`.
//
// CONTRATO que fija (T4):
//  - `src/trabajos/procesadores/importar-propuesta.ts` exporta `importarPropuesta({ db, storage, persistidores?, redis?, prefijo?, logger? })`
//    -> `(ctx: ContextoProcesador) => Promise<ResultadoDescarga>` (mismo patrón y mismo `resultado` que `descargarPropuesta`).
//  - Parámetros del trabajo `{ periodo, libro: "compras", objeto }` (catálogo `sire.propuesta.importar`); el cliente y el estudio salen del
//    trabajo. Lee el objeto UNA vez, lo detecta (TXT o ZIP del SIRE), lo mapea con `mapearCompras(leerTxt(bytes), { ruc, periodo })` del
//    RUC del cliente y llama al persistidor de compras con `fuente = "importacion"` y `trabajo_id` = el trabajo. NO usa el token ni SUNAT.
//  - CA-2: mismas compras, versiones, alertas (reglas y sugerencias) y lotes de XML que la descarga del mismo contenido, y el mismo
//    `resultado` (recibidas, nuevas, iguales, distintas, claves, truncado).
//  - CA-8: el objeto se borra al terminar y al fallar (con cualquier error del archivo o de la BD). Un objeto que no es del cliente del
//    trabajo NO se lee ni se borra.
//  - Errores = `ErrorPropuesta` (`ErrorDatos`, `clase: "datos"`, sin reintentos), con `detalle`: `parametros_invalidos` (libro o ruta de objeto
//    mal formados), `usuario_requerido`, `objeto_no_encontrado`, `objeto_ajeno` (la ruta es de otro estudio u otro cliente), `archivo_ajeno`
//    (otro RUC u otro periodo), `archivo_invalido` (ZIP malo, no es UTF-8, encabezado), `fila_invalida`, `columna_sin_equivalente`.
//    Ningún error, log ni resultado lleva el contenido del archivo.
// Rojo: el procesador y el tipo de trabajo aún no existen.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearCompras } from "@contapp/sire-archivo";
import { clasificarError } from "@contapp/sunat";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { comprasDe, hallazgosDe, limpiarCompras, versionesDe } from "../../../test/compras.js";
import { AlmacenFalso, conCelda, enLatin1, filasDeDatos, sinColumna } from "../../../test/sire-archivo.js";
import { leerFixture, zipDe } from "../../../test/sire-http.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import {
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  Escenario,
  fijarConfig,
  limpiarPrefijo,
  nuevoPrefijo,
  restaurarConfig,
} from "../../../test/trabajos.js";
import { encolarYPublicar } from "../../../test/trabajos.js";
import {
  encolarDescarga,
  limpiarVentas,
  mundoVentas,
  PERIODO,
  propuestasDe,
  RUC_FIXTURE,
  type MundoVentas,
} from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";
import { borrarImportacionDescartada, importarPropuesta } from "./importar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const TIPO = "sire.propuesta.importar";
const TXT = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));

/** El encabezado del fixture y `n` filas (cicla las del fixture) separadas por `sep`. */
function conFilas(n: number, sep: string): Uint8Array {
  const [enc, ...datos] = Buffer.from(TXT).toString("utf8").replace("\uFEFF", "").split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l !== "");
  return new Uint8Array(Buffer.from(enc + "\n" + Array.from({ length: n }, (_, i) => datos[i % datos.length]).join(sep) + sep, "utf8"));
}
const FILAS = filasDeDatos(TXT);
const PROVEEDORES = ["PRUEBA PROVEEDOR", "20700000011", "20700000045"];

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
let prefijo = nuevoPrefijo();
const prefijos = [prefijo];
beforeEach(() => {
  prefijo = nuevoPrefijo();
  prefijos.push(prefijo);
});

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker");
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sire", { global: 4, tenant: 2, espera: 0, reintentos: 3, base: 100 });
});

afterAll(async () => {
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([dbWorker?.close(), backend?.close(), admin?.close()]);
});

/** Contexto mínimo del procesador para un trabajo ya encolado (sin worker en marcha); importar NO usa el token. */
const ctx = (m: MundoVentas, id: string, parametros: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const usos = { token: 0 };
  return {
    usos,
    c: {
      trabajo: {
        id,
        tenantId: m.T,
        clienteId: m.c.id,
        ruc: m.c.ruc,
        tipo: TIPO,
        parametros,
        intentos: 0,
        creadoPor: m.u,
        ...extra,
      },
      conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => {
        void usar;
        usos.token += 1;
        return Promise.reject(new Error("importar no usa el token SIRE"));
      },
    },
  };
};

/** Cancela los trabajos que quedaron en cola sin worker, para que ninguna otra prueba los recoja. */
const cancelarEnCola = (m: MundoVentas) =>
  admin.pool
    .query(
      "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
      [m.c.id],
    )
    .catch(() => undefined);

const rutaObjeto = (tenantId: string, clienteId: string): string => `importaciones/${tenantId}/${clienteId}/${randomUUID()}`;

/** Mundo con el RUC del contribuyente de prueba y un id de trabajo real (el FK de `propuesta.trabajo_id` lo exige). */
async function mundo(): Promise<{ m: MundoVentas; id: string }> {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await cancelarEnCola(m); // el id es solo de apoyo: ningún worker lo recoge
  return { m, id };
}

/** Lo que importa de lo guardado, sin ids de tenant, de usuario ni de operación (comparable entre dos clientes). */
async function resumen(m: MundoVentas): Promise<unknown[]> {
  const salida: unknown[] = [];
  for (const c of await comprasDe(admin, m.c.id)) {
    const vs = await versionesDe(admin, c.id);
    const hs = await hallazgosDe(admin, c.id);
    salida.push({
      clave: c.clave,
      tipo_doc: c.tipo_doc,
      serie: c.serie,
      numero: c.numero,
      doc_tipo: c.doc_tipo,
      doc_numero: c.doc_numero,
      razon_social: c.razon_social,
      fecha: c.fecha,
      moneda: c.moneda,
      tipo_cambio: c.tipo_cambio,
      origen: c.origen,
      version_vigente: c.version_vigente,
      versiones: vs.map((v) => ({ n: v.n, excluida: v.excluida, motivo: v.motivo, clasificada: v.clasificada, accion: v.accion, montos: v.montos })),
      hallazgos: hs.map((h) => ({ version_n: h.version_n, regla: h.regla, requiere_confirmacion: h.requiere_confirmacion, sugerencia: h.sugerencia })),
    });
  }
  return salida;
}

async function lotesXml(m: MundoVentas): Promise<number[]> {
  const r = await admin.pool.query(
    "select jsonb_array_length(parametros->'compraIds')::int as n from job_registro where cliente_id = $1 and tipo = 'xml.obtener' order by n desc",
    [m.c.id],
  );
  return r.rows.map((f) => f.n as number);
}

const sinResultado = (r: any) => {
  const resto = { ...r };
  delete resto.propuestaId;
  return resto;
};

/** La descarga del mismo contenido (servidor del SIRE falso con las filas que produce el mapeo de 041). */
async function descargarMismo(bytes: Uint8Array): Promise<{ m: MundoVentas; resultado: any }> {
  const { m, id } = await mundo();
  const filas = mapearCompras(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  const { c } = ctx(m, id, { periodo: PERIODO, libro: "compras" }, { tipo: "sire.propuesta.descargar" });
  const resultado = await descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })({
    ...c,
    conToken: (usar: (t: string) => Promise<unknown>) => usar("token-de-prueba"),
  } as never);
  return { m, resultado };
}

/** Deja el archivo en el almacenamiento falso y corre el trabajo de importación. */
async function importar(
  bytes: Uint8Array,
  o: { almacen?: AlmacenFalso; logger?: unknown } = {},
): Promise<{ m: MundoVentas; id: string; almacen: AlmacenFalso; objeto: string; usos: { token: number }; correr: () => Promise<any> }> {
  const { m, id } = await mundo();
  const almacen = o.almacen ?? new AlmacenFalso();
  const objeto = rutaObjeto(m.T, m.c.id);
  await almacen.guardar(objeto, bytes);
  const { c, usos } = ctx(m, id, { periodo: PERIODO, libro: "compras", objeto });
  const proc = importarPropuesta({ db: dbWorker, storage: almacen, ...(o.logger === undefined ? {} : { logger: o.logger as never }) });
  return { m, id, almacen, objeto, usos, correr: () => proc(c as never) };
}

async function nadaEscrito(m: MundoVentas): Promise<void> {
  expect(await propuestasDe(admin, m.c.id), "propuestas").toHaveLength(0);
  expect(await comprasDe(admin, m.c.id), "compras").toHaveLength(0);
  expect(await lotesXml(m), "lotes de XML").toEqual([]);
}

const falla = async (p: Promise<unknown>): Promise<any> => {
  try {
    await p;
  } catch (x) {
    return x;
  }
  throw new Error("se esperaba que el trabajo fallara");
};

describe("CA-2 · el trabajo deja lo mismo que la descarga del mismo contenido", () => {
  it("control: dos descargas del mismo contenido en clientes distintos dan el mismo resumen (la comparación es válida)", async () => {
    const a = await descargarMismo(TXT);
    const b = await descargarMismo(TXT);
    try {
      expect(await resumen(a.m)).toEqual(await resumen(b.m));
      expect(await resumen(a.m)).toHaveLength(FILAS);
    } finally {
      await cancelarEnCola(a.m);
      await cancelarEnCola(b.m);
    }
  });

  it.each([
    ["TXT", (b: Uint8Array) => b],
    ["ZIP con el TXT", (b: Uint8Array) => new Uint8Array(zipDe("LE20700000002202610.txt", b))],
  ] as const)("%s: mismas compras, versiones, alertas y sugerencias, y mismo resultado", async (_n, armar) => {
    const d = await descargarMismo(TXT);
    const i = await importar(armar(TXT));
    try {
      const resultado = await i.correr();
      expect(i.usos.token, "no usa el token SIRE").toBe(0);
      expect(resultado).toMatchObject({ recibidas: FILAS, nuevas: FILAS, iguales: 0, distintas: 0, truncado: false });
      expect(sinResultado(resultado)).toEqual(sinResultado(d.resultado));
      expect(await resumen(i.m)).toEqual(await resumen(d.m));
      expect(await lotesXml(i.m), "encola la obtención de XML igual que la descarga").toEqual(await lotesXml(d.m));
      expect((await lotesXml(i.m)).length).toBeGreaterThan(0);
    } finally {
      await cancelarEnCola(d.m);
      await cancelarEnCola(i.m);
    }
  });

  it("las alertas del archivo real: San Juan (R-ISC), mixta (R-MIX) y un proveedor nuevo (R-NEW) como en la descarga", async () => {
    const i = await importar(TXT);
    try {
      await i.correr();
      const reglas = new Set<string>();
      for (const c of await comprasDe(admin, i.m.c.id)) for (const h of await hallazgosDe(admin, c.id)) reglas.add(h.regla);
      for (const r of ["R-ISC", "R-MIX", "R-NEW"]) expect([...reglas], r).toContain(r);
    } finally {
      await cancelarEnCola(i.m);
    }
  });

  it("la propuesta queda con fuente importacion, libro compras, el usuario que confirmó y el trabajo", async () => {
    const i = await importar(TXT);
    try {
      const r = await i.correr();
      const [p] = await propuestasDe(admin, i.m.c.id);
      expect(p).toMatchObject({
        id: r.propuestaId,
        libro: "compras",
        fuente: "importacion",
        periodo: PERIODO,
        filas_recibidas: FILAS,
        filas_nuevas: FILAS,
        usuario_id: i.m.u,
        trabajo_id: i.id,
      });
    } finally {
      await cancelarEnCola(i.m);
    }
  });

  it("importar el mismo archivo otra vez no duplica (complemento de 013 D16): todas iguales, sin compras nuevas", async () => {
    const almacen = new AlmacenFalso();
    const a = await importar(TXT, { almacen });
    try {
      await a.correr();
      const objeto2 = rutaObjeto(a.m.T, a.m.c.id);
      await almacen.guardar(objeto2, TXT);
      const { c } = ctx(a.m, a.id, { periodo: PERIODO, libro: "compras", objeto: objeto2 });
      const r = await importarPropuesta({ db: dbWorker, storage: almacen })(c as never);
      expect(r).toMatchObject({ recibidas: FILAS, nuevas: 0, iguales: FILAS, distintas: 0 });
      expect(await comprasDe(admin, a.m.c.id)).toHaveLength(FILAS);
    } finally {
      await cancelarEnCola(a.m);
    }
  });

  it("lee el objeto una sola vez", async () => {
    const i = await importar(TXT);
    try {
      await i.correr();
      expect(i.almacen.lecturas).toEqual([i.objeto]);
    } finally {
      await cancelarEnCola(i.m);
    }
  });
});

describe("CA-8 · el objeto temporal se borra al terminar y al fallar", () => {
  it("al terminar bien: el objeto ya no está en el almacenamiento", async () => {
    const i = await importar(TXT);
    try {
      await i.correr();
      expect(i.almacen.objetos.has(i.objeto)).toBe(false);
      expect(i.almacen.borrados).toContain(i.objeto);
    } finally {
      await cancelarEnCola(i.m);
    }
  });

  const INVALIDOS: Array<[string, Uint8Array, string]> = [
    ["otro RUC (fixture)", new Uint8Array(leerFixture("compras-propuesta-202610-ruc-ajeno.txt")), "archivo_ajeno"],
    ["otro periodo (fixture)", new Uint8Array(leerFixture("compras-propuesta-202610-periodo-ajeno.txt")), "archivo_ajeno"],
    ["una sola fila con otro RUC", conCelda(TXT, 4, "RUC", "20700000011"), "archivo_ajeno"],
    ["columna faltante", sinColumna(TXT, "Total CP"), "archivo_invalido"],
    ["TXT en latin1", enLatin1(TXT), "archivo_invalido"],
    ["ZIP truncado", new Uint8Array(zipDe("a.txt", TXT)).slice(0, 60), "archivo_invalido"],
    ["vacío", new Uint8Array(0), "archivo_invalido"],
    ["monto ilegible", conCelda(TXT, 2, "BI Gravado DG", "12,5x"), "fila_invalida"],
    ["columna sin equivalente con monto", conCelda(TXT, 2, "IMB", "5.00"), "columna_sin_equivalente"],
    // H-044-2-1: el mismo tope que el backend (filas y celdas) antes de `leerTxt`.
    ["20.001 filas", conFilas(20_001, "\n"), "propuesta_demasiado_grande"],
    ["25.000 filas separadas solo por `\r` (una línea con más celdas que el tope)", conFilas(25_000, "\r"), "propuesta_demasiado_grande"],
  ];

  it.each(INVALIDOS)("archivo con %s: el trabajo falla (datos, sin reintento), no escribe nada y borra el objeto", async (_n, bytes, detalle) => {
    const { logger, llamadas } = loggerEspia();
    const i = await importar(bytes, { logger });
    try {
      const err = await falla(i.correr());
      expect(err).toMatchObject({ clase: "datos", codigo: "datos_invalidos", detalle });
      await nadaEscrito(i.m);
      expect(i.almacen.objetos.has(i.objeto), "el objeto se borró").toBe(false);
      const rastro = [String(err.message), String(err.stack), JSON.stringify(err), volcado(llamadas)].join("\n");
      for (const prohibido of PROVEEDORES) expect(rastro).not.toContain(prohibido);
    } finally {
      await cancelarEnCola(i.m);
    }
  });

  // H-044-1-4: un fallo transitorio (la BD se cortó) lo reintenta el ejecutor; el archivo debe sobrevivir al reintento y, si era el
  // último intento, lo borra el gancho `alTerminarConError` del ejecutor (`borrarImportacionDescartada`, el que cablea `iniciar.ts`).
  async function fallaPorBdCaida() {
    const { m, id } = await mundo();
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const dbRota = { withTenant: () => Promise.reject(new Error("BD caída")) } as never;
    const parametros = { periodo: PERIODO, libro: "compras", objeto };
    const { c } = ctx(m, id, parametros);
    const err = await falla(importarPropuesta({ db: dbRota, storage: almacen })(c as never));
    return { m, almacen, objeto, parametros, err };
  }

  it("un fallo transitorio de la BD al guardar (con reintentos disponibles): el trabajo falla, no escribe nada y el objeto se CONSERVA para el reintento", async () => {
    const { m, almacen, objeto, err } = await fallaPorBdCaida();
    try {
      expect(String(err.message)).toContain("BD caída");
      expect(clasificarError(err).clase).toBe("transitorio");
      expect(almacen.objetos.has(objeto), "el objeto sigue para el reintento").toBe(true);
      expect(almacen.borrados).not.toContain(objeto);
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });

  it("el último intento de un fallo transitorio: el gancho del ejecutor borra el objeto y no queda nada escrito", async () => {
    const { m, almacen, objeto, parametros, err } = await fallaPorBdCaida();
    try {
      expect(String(err.message)).toContain("BD caída");
      expect(almacen.objetos.has(objeto), "hasta aquí el procesador lo conservó").toBe(true);
      const fila = { tipo: TIPO, tenantId: m.T, clienteId: m.c.id, parametros };
      await borrarImportacionDescartada(almacen)(fila as never);
      expect(almacen.objetos.has(objeto), "el objeto se borró").toBe(false);
      expect(almacen.borrados).toContain(objeto);
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });
});

describe("el objeto y los parámetros: sin escribir y sin tocar lo ajeno", () => {
  it("objeto ausente: falla con objeto_no_encontrado y no escribe nada", async () => {
    const { m, id } = await mundo();
    const almacen = new AlmacenFalso();
    const { c } = ctx(m, id, { periodo: PERIODO, libro: "compras", objeto: rutaObjeto(m.T, m.c.id) });
    try {
      const err = await falla(importarPropuesta({ db: dbWorker, storage: almacen })(c as never));
      expect(err).toMatchObject({ clase: "datos", codigo: "datos_invalidos", detalle: "objeto_no_encontrado" });
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });

  it("objeto de OTRO cliente del mismo estudio: falla con objeto_ajeno, no lo lee ni lo borra y no escribe nada", async () => {
    const { m, id } = await mundo();
    const otro = await e.cliente(m.T);
    const almacen = new AlmacenFalso();
    const ajeno = rutaObjeto(m.T, otro.id);
    await almacen.guardar(ajeno, TXT);
    const { c } = ctx(m, id, { periodo: PERIODO, libro: "compras", objeto: ajeno });
    try {
      const err = await falla(importarPropuesta({ db: dbWorker, storage: almacen })(c as never));
      expect(err).toMatchObject({ clase: "datos", codigo: "datos_invalidos", detalle: "objeto_ajeno" });
      expect(almacen.lecturas, "ni lo leyó").toEqual([]);
      expect(almacen.objetos.has(ajeno), "ni lo borró").toBe(true);
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });

  it("objeto de OTRO estudio: falla con objeto_ajeno, no lo lee ni lo borra y no escribe nada", async () => {
    const { m, id } = await mundo();
    const otroMundo = await mundoVentas(e, backend);
    const almacen = new AlmacenFalso();
    const ajeno = rutaObjeto(otroMundo.T, otroMundo.c.id);
    await almacen.guardar(ajeno, TXT);
    const { c } = ctx(m, id, { periodo: PERIODO, libro: "compras", objeto: ajeno });
    try {
      const err = await falla(importarPropuesta({ db: dbWorker, storage: almacen })(c as never));
      expect(err).toMatchObject({ clase: "datos", detalle: "objeto_ajeno" });
      expect(almacen.lecturas).toEqual([]);
      expect(almacen.objetos.has(ajeno)).toBe(true);
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
      await cancelarEnCola(otroMundo);
    }
  });

  it.each([
    ["libro ventas", (o: string) => ({ periodo: PERIODO, libro: "ventas", objeto: o })],
    ["sin objeto", () => ({ periodo: PERIODO, libro: "compras" })],
    ["objeto con ..", (o: string) => ({ periodo: PERIODO, libro: "compras", objeto: `${o}/../../x` })],
    ["objeto de otra área", (o: string) => ({ periodo: PERIODO, libro: "compras", objeto: o.replace("importaciones/", "xml/") })],
    ["periodo mal formado", (o: string) => ({ periodo: "2026-10", libro: "compras", objeto: o })],
  ])("parámetros inválidos (%s): parametros_invalidos, no lee nada y no escribe", async (_n, params) => {
    const { m, id } = await mundo();
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const { c } = ctx(m, id, params(objeto));
    try {
      const err = await falla(importarPropuesta({ db: dbWorker, storage: almacen })(c as never));
      expect(err).toMatchObject({ clase: "datos", codigo: "datos_invalidos", detalle: "parametros_invalidos" });
      expect(almacen.lecturas).toEqual([]);
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });

  it("un trabajo sin usuario (creadoPor nulo): usuario_requerido, como la descarga", async () => {
    const { m, id } = await mundo();
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const { c } = ctx(m, id, { periodo: PERIODO, libro: "compras", objeto }, { creadoPor: null });
    try {
      const err = await falla(importarPropuesta({ db: dbWorker, storage: almacen })(c as never));
      expect(err).toMatchObject({ clase: "datos", detalle: "usuario_requerido" });
      await nadaEscrito(m);
    } finally {
      await cancelarEnCola(m);
    }
  });
});

describe("el worker real: sire.propuesta.importar por la cola (BullMQ)", () => {
  async function conWorker<T>(almacen: AlmacenFalso, fn: () => Promise<T>): Promise<T> {
    const p = await arrancar007b({ prefijo, storage: almacen } as Parameters<typeof arrancar007b>[0]);
    try {
      return await fn();
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  }
  const encolar = async (m: MundoVentas, objeto: string) =>
    (
      await encolarYPublicar(backend, redis, prefijo, m.T, {
        tipo: TIPO,
        clienteId: m.c.id,
        parametros: { periodo: PERIODO, libro: "compras", objeto },
        prioridad: "interactivo",
        creadoPor: m.u,
      })
    ).trabajo.id as string;

  it("un archivo del cliente: el trabajo termina completado con los conteos de la descarga, deja las compras y borra el objeto", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    await conWorker(almacen, async () => {
      const id = await encolar(m, objeto);
      const f: any = await esperarTerminal(e, id, 60_000);
      expect([f.estado, f.motivo, f.intentos]).toEqual(["completado", null, 0]);
      expect(f.resultado).toMatchObject({ recibidas: FILAS, nuevas: FILAS, iguales: 0, distintas: 0 });
      expect(await comprasDe(admin, m.c.id)).toHaveLength(FILAS);
      const [p] = await propuestasDe(admin, m.c.id);
      expect(p).toMatchObject({ fuente: "importacion", libro: "compras", trabajo_id: id });
      expect(almacen.objetos.has(objeto)).toBe(false);
    });
  });

  it("un archivo de otro RUC: el trabajo queda error/datos_invalidos sin reintentos, sin escribir nada y el objeto borrado", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, new Uint8Array(leerFixture("compras-propuesta-202610-ruc-ajeno.txt")));
    await conWorker(almacen, async () => {
      const id = await encolar(m, objeto);
      const f: any = await esperarTerminal(e, id, 60_000);
      expect([f.estado, f.motivo, f.intentos]).toEqual(["error", "datos_invalidos", 0]);
      expect(await propuestasDe(admin, m.c.id)).toHaveLength(0);
      expect(await comprasDe(admin, m.c.id)).toHaveLength(0);
      expect(almacen.objetos.has(objeto)).toBe(false);
    });
  });
});
