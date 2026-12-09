import { randomBytes } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { crearClaves } from "@contapp/queue";
import { ErrorTransitorio, TokenRechazadoError } from "@contapp/sunat";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CANARIO_TOKEN,
  ErrorEnvioIncierto,
  armar,
  ctxEnvio,
  envioDe,
  intentar,
  limpiarEnvios,
  nombreOficial,
  TIPO_ACEPTAR,
  TIPO_CONSULTAR,
  TIPO_ENVIAR,
  TIPO_PRELIMINAR,
  type Armado,
  type BaseBd,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { crearEncoladoConsulta } from "../encolar-consulta.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";
import { consultarTicket } from "./consultar-ticket.js";
import { enviarReemplazo } from "./enviar-reemplazo.js";
import { registrarPreliminar } from "./registrar-preliminar.js";

// Spec 032 · T20c (cobertura de las ramas de control de los procesadores de envío; PostgreSQL local, sin Redis ni red). Cada prueba
// fija un comportamiento que protege el «como máximo una vez» (R-3) o la salida del usuario (R-6, D-26): el RUC del trabajo, la
// coherencia entre el envío y su versión (R-1), la renovación del token tras un 401 (CA-7), y las carreras con otro trabajo del mismo envío
// (el estado cambia entre la lectura y la transición). Una carrera se provoca interceptando `withTenant`: la prueba cambia el envío con
// el rol administrativo (o hace fallar la base) justo ANTES de la transacción número N del procesador.
//
// Orden de las transacciones del procesador de escritura: (1) lectura y verificación; (2) `pendiente -> subiendo` (o `cancelado`);
// (3) `subiendo -> en_proceso` con el ticket, o el `incierto` si la petición falló. El de consulta: (1) lectura; (2) la transición.

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let e: Escenario;
let bd: BaseBd;

beforeAll(() => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  e = new Escenario(admin);
  bd = { e, backend, admin, dbWorker };
});

afterAll(async () => {
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const fReemplazo = enviarReemplazo as unknown as FabricaProcesador;
const fAceptar = aceptarPropuesta as unknown as FabricaProcesador;
const fPreliminar = registrarPreliminar as unknown as FabricaProcesador;
const fConsulta = consultarTicket as unknown as FabricaProcesador;

const montar = (f: FabricaProcesador, o: Parameters<typeof armar>[2] = {}): Promise<Armado> => armar(bd, f, o, loggerEspia);
type Deps = Parameters<FabricaProcesador>[0];
type Db = Deps["db"];

/** `withTenant` que corre `hook(n)` antes de la transacción número `n` (desde 1): puede cambiar el envío o fallar. */
function interceptar(real: Db, hook: (n: number) => Promise<void> | void): Db {
  let n = 0;
  return {
    withTenant: (async (ctx: unknown, fn: unknown) => {
      n += 1;
      await hook(n);
      return (real.withTenant as (c: unknown, f: unknown) => Promise<unknown>)(ctx, fn);
    }) as Db["withTenant"],
  };
}

const poner = (envioId: string, estado: string) =>
  admin.pool.query("update envio_sire set estado = $2 where id = $1", [envioId, estado]);

/** Procesador del armado con la base interceptada. */
const conDb = (a: Armado, f: FabricaProcesador, hook: (n: number) => Promise<void> | void) =>
  f({ ...a.deps, db: interceptar(a.deps.db, hook) } as Deps);

// ---------------------------------------------------------------------------------------------------------------
describe("RUC del trabajo inválido: cancelado `datos_invalidos`, sin token ni llamada a SUNAT (defensa en profundidad)", () => {
  it.each([
    ["sire.reemplazo.enviar", fReemplazo, TIPO_ENVIAR, {}],
    ["sire.propuesta.aceptar", fAceptar, TIPO_ACEPTAR, { operacion: "aceptar", conVersion: true }],
    ["sire.preliminar.registrar", fPreliminar, TIPO_PRELIMINAR, { operacion: "preliminar" }],
  ] as const)("%s", async (_n, f, tipo, o) => {
    const a = await montar(f, o);
    const ctx = ctxEnvio(a.w.m, a.w.envioId, tipo);
    const r = await intentar(a.proc, { ...ctx, trabajo: { ...ctx.trabajo, ruc: "20-70" } });
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo: "datos_invalidos" });
    expect(a.puerto.llamadas).toHaveLength(0);
    expect(ctx.llamadasConToken).toBe(0);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("R-1: el envío debe coincidir con su versión antes de pedir el token", () => {
  const cancelaSinSunat = async (a: Armado, motivo: string) => {
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR);
    const r = await intentar(a.proc, ctx);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo });
    expect(a.puerto.llamadas).toHaveLength(0);
    expect(ctx.llamadasConToken).toBe(0);
    expect(a.almacen.lecturas).toEqual([]); // ni siquiera se relee el ZIP
  };

  it("el nombre del envío no es el oficial del RUC, periodo y libro: `datos_invalidos`", async () => {
    const a = await montar(fReemplazo);
    await admin.pool.query("update envio_sire set nom_archivo = $2 where id = $1", [
      a.w.envioId,
      nombreOficial("20600000005", a.w.periodo, a.w.libro),
    ]);
    await cancelaSinSunat(a, "datos_invalidos");
  });

  it("el nombre del envío es oficial pero no el de su versión: `version_no_encontrada`", async () => {
    const a = await montar(fReemplazo);
    const otro = a.w.version!.nombre.replace(/021112\.zip$/, "021012.zip");
    expect(otro).not.toBe(a.w.version!.nombre);
    await admin.pool.query("update envio_sire set nom_archivo = $2 where id = $1", [a.w.envioId, otro]);
    await cancelaSinSunat(a, "version_no_encontrada");
  });

  it("el SHA-256 del envío no es el de la versión guardada: `sha256_distinto`", async () => {
    const a = await montar(fReemplazo);
    await admin.pool.query("update envio_sire set sha256_zip = $2 where id = $1", [a.w.envioId, randomBytes(32)]);
    await cancelaSinSunat(a, "sha256_distinto");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-7: renovación del token tras un 401 (la caché de 008 repite UNA vez)", () => {
  /** El `conToken` de producción: ante un `TokenRechazadoError` entrega otro token y repite el uso, una sola vez. */
  const conRenovacion = (ctx: ReturnType<typeof ctxEnvio>, tokens: [string, string]): ReturnType<typeof ctxEnvio> => ({
    ...ctx,
    conToken: async <T>(usar: (t: string) => Promise<T>): Promise<T> => {
      try {
        return await usar(tokens[0]);
      } catch (err) {
        if (err instanceof TokenRechazadoError) return usar(tokens[1]);
        throw err;
      }
    },
  });
  const rechazarPrimeras = (a: Armado, veces: number) => {
    let n = 0;
    a.puerto.antes = async () => {
      n += 1;
      if (n <= veces) throw new TokenRechazadoError();
    };
  };

  it("un 401 en la creación: nada salió, se repite con el token renovado y el envío sigue (dos llamadas, un solo `subiendo`)", async () => {
    const a = await montar(fReemplazo);
    rechazarPrimeras(a, 1);
    const r = await intentar(a.proc, conRenovacion(ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR), [CANARIO_TOKEN, `${CANARIO_TOKEN}-2`]));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    expect(a.puerto.de("reemplazar").map((l) => l.token)).toEqual([CANARIO_TOKEN, `${CANARIO_TOKEN}-2`]);
    expect(a.cola.encolados).toHaveLength(1);
  });

  it("un segundo 401 con el token renovado no se repite otra vez: el envío queda `incierto` (R-3, como máximo una vez más)", async () => {
    const a = await montar(fReemplazo);
    rechazarPrimeras(a, 2);
    const r = await intentar(a.proc, conRenovacion(ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR), [CANARIO_TOKEN, `${CANARIO_TOKEN}-2`]));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect(a.puerto.de("reemplazar")).toHaveLength(2);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(a.cola.encolados).toEqual([]);
  });

  it("si la caché repitiera tras un error que NO es un 401, la repetición no sale a SUNAT (una sola llamada)", async () => {
    const a = await montar(fReemplazo);
    a.puerto.lanzarEnReemplazo = new ErrorTransitorio();
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR);
    const repiteSiempre: typeof ctx.conToken = async (usar) => {
      try {
        return await usar(CANARIO_TOKEN);
      } catch {
        return usar(CANARIO_TOKEN);
      }
    };
    const r = await intentar(a.proc, { ...ctx, conToken: repiteSiempre });
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "subiendo", motivo: "en_curso" });
    expect(a.puerto.de("reemplazar")).toHaveLength(1);
  });

  it("si el puerto de escritura desaparece entre el `subiendo` y la llamada, no se llama a SUNAT y el envío queda `incierto`", async () => {
    const a = await montar(fReemplazo);
    let lecturas = 0;
    const deps = { ...a.deps } as Deps;
    Object.defineProperty(deps, "sireEscritura", {
      get: () => {
        lecturas += 1;
        return lecturas <= 2 ? a.puerto : undefined; // lectura inicial y `marcarSubiendo`; la tercera, justo antes de llamar
      },
    });
    const r = await intentar(fReemplazo(deps), ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect(a.puerto.llamadas).toHaveLength(0);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("carreras con otro trabajo del mismo envío: quien llega tarde no lo toca", () => {
  it("otro trabajo ya lo cancelaba al marcar `subiendo`: no se llama a SUNAT y se informa el estado actual (`en_curso`)", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, async (n) => {
      if (n === 2) await poner(a.w.envioId, "cancelado");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toEqual({ envioId: a.w.envioId, estado: "cancelado", motivo: "en_curso" });
    expect(a.puerto.llamadas).toHaveLength(0);
    expect(a.cola.encolados).toEqual([]);
  });

  it("un fallo de la base al marcar `subiendo` se propaga (008 reintenta): el envío sigue `pendiente` y no hay llamada", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, (n) => {
      if (n === 2) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error?.message).toBe("base no disponible (prueba)");
    expect(a.puerto.llamadas).toHaveLength(0);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
  });

  it("el cancelado por una regla (hay cambios) pierde la carrera: devuelve el estado actual y no lo pisa", async () => {
    const a = await montar(fAceptar, { operacion: "aceptar", conVersion: true, cambios: { modificadas: 2 } });
    const proc = conDb(a, fAceptar, async (n) => {
      if (n === 2) await poner(a.w.envioId, "subiendo");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ACEPTAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toEqual({ envioId: a.w.envioId, estado: "subiendo", motivo: "en_curso" });
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("un fallo de la base al cancelar se propaga (no se afirma un estado que no se guardó)", async () => {
    const a = await montar(fAceptar, { operacion: "aceptar", conVersion: true, cambios: { agregadas: 1 } });
    const proc = conDb(a, fAceptar, (n) => {
      if (n === 2) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ACEPTAR));
    expect(r.error?.message).toBe("base no disponible (prueba)");
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-26: SUNAT respondió pero el envío no se pudo guardar como `en_proceso`", () => {
  it("la base falla al guardar el ticket: queda `incierto` (se empareja con «Verificar»), ErrorEnvioIncierto y sin seguimiento", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, (n) => {
      if (n === 3) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect(a.puerto.de("reemplazar")).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(a.cola.encolados).toEqual([]);
  });

  it("otra ejecución ya lo había cancelado mientras subíamos: no se pisa (sigue `cancelado`) y se avisa con ErrorEnvioIncierto", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, async (n) => {
      if (n === 3) await poner(a.w.envioId, "cancelado");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.cola.encolados).toEqual([]);
  });

  it("no se puede ni leer el estado actual tras la carrera: se trata como incierto sin pisar el que otro dejó", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, async (n) => {
      if (n === 3) await poner(a.w.envioId, "cancelado");
      if (n === 4) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
  });

  it("el envío resulta `incierto` tras la carrera: el ticket recibido es la coincidencia y sigue `en_proceso` con su seguimiento", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, async (n) => {
      if (n === 3) await poner(a.w.envioId, "cancelado");
      if (n === 4) await poner(a.w.envioId, "incierto");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(a.cola.encolados).toHaveLength(1);
  });

  it("el envío resulta `incierto` pero tampoco se puede guardar el ticket: queda `incierto` y se avisa con ErrorEnvioIncierto", async () => {
    const a = await montar(fReemplazo);
    const proc = conDb(a, fReemplazo, async (n) => {
      if (n === 3) await poner(a.w.envioId, "cancelado");
      if (n === 4) await poner(a.w.envioId, "incierto");
      if (n === 5) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(a.cola.encolados).toEqual([]);
  });

  it("la petición falla y tampoco se guarda el `incierto`: el fallo de la base se propaga y queda en el registro sin datos de SUNAT", async () => {
    const a = await montar(fReemplazo);
    a.puerto.lanzarEnReemplazo = new Error("corte con CANARIO-TEXTO-SUNAT");
    const proc = conDb(a, fReemplazo, (n) => {
      if (n === 3) throw new Error("base no disponible (prueba)");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR));
    expect(r.error?.message).toBe("base no disponible (prueba)");
    expect(volcado(a.logs.llamadas)).toContain("envio_incierto_no_guardado");
    expect(volcado(a.logs.llamadas)).not.toContain("CANARIO-TEXTO-SUNAT");
    // sigue `subiendo`: el trigger de 0106 lo deja `incierto` cuando el trabajo termina (D-26)
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("subiendo");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("seguimiento del ticket: ramas de control (R-6, D-19)", () => {
  const TK = "TK-032-RAMAS";
  const sinCambio = [{ estado: "en_proceso", codigo: "01" }] as const;

  it("el envío cambió de estado entre la consulta a SUNAT y la transición: se informa el estado actual (`en_curso`) y no se pisa", async () => {
    const a = await montar(fConsulta, { estado: "en_proceso", numTicket: TK });
    a.puerto.interno.guionarTicket(TK, { estado: "sin_errores" });
    const proc = conDb(a, fConsulta, async (n) => {
      if (n === 2) await poner(a.w.envioId, "cancelado");
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toEqual({ envioId: a.w.envioId, estado: "cancelado", motivo: "en_curso" });
    expect(a.cola.encolados).toEqual([]);
  });

  it("un `en_proceso` sin ticket guardado no se puede consultar: ErrorDatos sin llamar a SUNAT", async () => {
    const a = await montar(fConsulta, { estado: "sin_respuesta", numTicket: null });
    const r = await intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.error?.name).toBe("ErrorDatos");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("una salida manual con menos de 24 h consulta de nuevo con la espera de su antigüedad (15 s a los 10 s de vida)", async () => {
    const a = await montar(fConsulta, { estado: "sin_respuesta", numTicket: TK, antiguedadMs: 10_000 });
    a.puerto.interno.guionarTicket(TK, ...sinCambio);
    const antes = Date.now();
    const r = await intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.resultado).toMatchObject({ estado: "en_proceso" });
    const espera = a.cola.encolados[0]!.disponibleDesde.getTime() - antes;
    expect(espera).toBeGreaterThanOrEqual(14_000);
    expect(espera).toBeLessThan(20_000);
  });

  it("una salida manual con más de 24 h consulta una vez más a los 5 min (D-19)", async () => {
    const a = await montar(fConsulta, { estado: "sin_respuesta", numTicket: TK, antiguedadMs: 25 * 3_600_000 });
    a.puerto.interno.guionarTicket(TK, ...sinCambio);
    const antes = Date.now();
    const r = await intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.resultado).toMatchObject({ estado: "en_proceso" });
    const espera = a.cola.encolados[0]!.disponibleDesde.getTime() - antes;
    expect(espera).toBeGreaterThanOrEqual(5 * 60_000 - 1_000);
    expect(espera).toBeLessThan(5 * 60_000 + 10_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-22: encolado de la siguiente consulta con el prefijo de Redis por omisión", () => {
  it("sin `prefijo` la pista va a las claves por omisión, una sola vez aunque se pida dos veces (no duplica la consulta)", async () => {
    const a = await montar(fConsulta, { estado: "en_proceso", numTicket: "TK-032-PREFIJO" });
    const zadd = vi.fn(async () => 1);
    const sadd = vi.fn(async () => 1);
    const encolar = crearEncoladoConsulta({ db: dbWorker, redis: { zadd, sadd } as never });
    const pedido = {
      tipo: TIPO_CONSULTAR,
      tenantId: a.w.m.T,
      clienteId: a.w.m.c.id,
      parametros: { envioId: a.w.envioId },
      disponibleDesde: new Date(Date.now() + 5_000),
      creadoPor: null,
    } as const;
    try {
      await encolar(pedido);
      await encolar(pedido);
      const k = crearClaves();
      expect(zadd).toHaveBeenCalledTimes(1);
      expect(zadd).toHaveBeenCalledWith(k.pend("sire", a.w.m.T), expect.any(Number), expect.any(String));
      expect(sadd).toHaveBeenCalledTimes(1);
      expect(sadd).toHaveBeenCalledWith(k.tenants("sire"), a.w.m.T);
    } finally {
      await admin.pool.query("delete from job_registro where tenant_id = $1 and tipo = $2", [a.w.m.T, TIPO_CONSULTAR]);
    }
  });
});
