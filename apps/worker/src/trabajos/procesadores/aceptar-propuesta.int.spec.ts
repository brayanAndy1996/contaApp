import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { ErrorCredencial, ErrorDatos, ErrorTransitorio } from "@contapp/sunat";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CANARIO_TOKEN,
  ErrorEnvioIncierto,
  armar,
  auditoriaDe,
  ctxEnvio,
  dentroDe,
  envioDe,
  estadoPeriodo,
  fijarBandera,
  intentar,
  limpiarEnvios,
  TIPO_ACEPTAR,
  TIPO_CONSULTAR,
  volcarEnvios,
  type Armado,
  type BaseBd,
  type EstadoEnvio,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";

// Spec 032 · T4 (rojo; integración con PostgreSQL y el mock de `SireEscritura`, sin Redis ni red): procesador `sire.propuesta.aceptar`
// (P-7, P-11, P-12; R-3, R-4; CA-3, CA-9, CA-10, CA-11, CA-12; plan D-1, D-3). Falla por procesador ausente.
//
// CONTRATO que fija (T10), además del de `test/envios.ts` y del de `enviar-reemplazo.int.spec.ts` (misma secuencia sin ZIP):
// - Operación `aceptar`: lee el envío -> interruptor (puerto ausente o bandera apagada -> `cancelado` `escritura_apagada`) ->
//   CA-9, defensa en profundidad además del 409 del backend: solo con 0 cambios en la última versión generada del (cliente, periodo,
//   libro) (`modificadas + excluidas + agregadas = 0`; si no, `cancelado` con motivo `hay_cambios`) -> `conToken` -> interruptor otra
//   vez -> `pendiente -> subiendo` -> `aceptarPropuesta({ ruc, periodo, libro })` -> `en_proceso` con el ticket (auditoría
//   `envio.propuesta_aceptada`) y seguimiento a 5 s.
// - Como máximo una vez (R-3) y P-12: cualquier corte, timeout o 5xx después de `subiendo` deja el envío `incierto` y lanza
//   `ErrorEnvioIncierto`; no hay reintento ni segunda llamada. «Verificar» se prueba en `consultar-ticket.int.spec.ts`.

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

const fabrica = aceptarPropuesta as unknown as FabricaProcesador;
/** Envío `aceptar` con una versión generada sin cambios (CA-9), salvo que se pida otra cosa. */
const montar = (o: Parameters<typeof armar>[2] = {}): Promise<Armado> =>
  armar(bd, fabrica, { operacion: "aceptar", conVersion: true, ...o }, loggerEspia);
const correr = (a: Armado, o: Parameters<typeof ctxEnvio>[3] = {}) => intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_ACEPTAR, o));
const aceptaciones = (a: Armado) => a.puerto.de("aceptar");
const TICKET = /^[A-Za-z0-9_-]{1,64}$/;

describe.each(["compras", "ventas"] as const)("CA-9: aceptar la propuesta con 0 cambios (%s)", (libro) => {
  it("pendiente -> en_proceso con el ticket; SUNAT recibe RUC, periodo y libro del envío (sin archivo)", async () => {
    const a = await montar({ libro });
    const r = await correr(a);
    expect(r.error, "no debía fallar").toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toMatch(TICKET);
    expect(aceptaciones(a)).toHaveLength(1);
    expect(aceptaciones(a)[0]).toMatchObject({
      solicitud: { ruc: a.w.m.c.ruc, periodo: a.w.periodo, libro },
      token: CANARIO_TOKEN,
      txAbiertas: 0,
    });
    expect(a.puerto.de("reemplazar")).toHaveLength(0);
    expect(a.puerto.de("preliminar")).toHaveLength(0);
  });
});

describe("Estados, seguimiento y auditoría (CA-10)", () => {
  it("está `subiendo` en BD cuando sale la petición", async () => {
    const a = await montar();
    const vistos: EstadoEnvio[] = [];
    a.puerto.antes = async () => {
      vistos.push((await envioDe(admin, a.w.envioId)).estado);
    };
    await correr(a);
    expect(vistos).toEqual(["subiendo"]);
  });

  it("programa el seguimiento a los 5 s con `sire.ticket.consultar`", async () => {
    const a = await montar();
    const antes = Date.now();
    await correr(a);
    const despues = Date.now();
    expect(a.cola.encolados).toHaveLength(1);
    const c = a.cola.encolados[0]!;
    expect(c).toMatchObject({ tipo: TIPO_CONSULTAR, tenantId: a.w.m.T, clienteId: a.w.m.c.id, parametros: { envioId: a.w.envioId } });
    expect(dentroDe(c.disponibleDesde, antes, despues, 5_000, 5_000 + 2_000)).toBe(true);
    expect((await envioDe(admin, a.w.envioId)).proxima_consulta?.getTime()).toBe(c.disponibleDesde.getTime());
  });

  it("audita la propuesta aceptada y deja el periodo como estaba", async () => {
    const a = await montar();
    await correr(a);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.propuesta_aceptada")).toHaveLength(1);
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
  });
});

describe("CA-9: solo con 0 cambios en el resumen de 012b", () => {
  it.each([
    ["una modificada", { modificadas: 1 }],
    ["una excluida", { excluidas: 1 }],
    ["una agregada", { agregadas: 1 }],
  ])("%s -> cancelado `hay_cambios`, sin llamar a SUNAT ni encolar", async (_c, cambios) => {
    const a = await montar({ cambios });
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo: "hay_cambios" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.puerto.llamadas).toHaveLength(0);
    expect(a.cola.encolados).toHaveLength(0);
  });
});

describe("CA-3 y R-4: interruptor doble", () => {
  it("SIRE_ESCRITURA=off (sin puerto): cancelado `escritura_apagada`, sin pedir token", async () => {
    const a = await montar({ sinPuerto: true });
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_ACEPTAR);
    const r = await intentar(a.proc, ctx);
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo: "escritura_apagada" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(ctx.llamadasConToken).toBe(0);
  });

  it("bandera del estudio apagada: cancelado `escritura_apagada` sin llamar a SUNAT", async () => {
    const a = await montar({ habilitada: false });
    const r = await correr(a);
    expect(r.resultado).toMatchObject({ estado: "cancelado", motivo: "escritura_apagada" });
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("la bandera se apaga mientras se pide el token: se mira otra vez justo antes de llamar -> cancelado, nunca `subiendo`", async () => {
    const a = await montar();
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_ACEPTAR);
    const conToken = ctx.conToken;
    ctx.conToken = async (usar) => {
      await fijarBandera(admin, a.w.m.T, false);
      return conToken(usar);
    };
    const r = await intentar(a.proc, ctx);
    expect(r.resultado).toMatchObject({ estado: "cancelado", motivo: "escritura_apagada" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.puerto.llamadas).toHaveLength(0);
  });
});

describe("R-3 y P-12: un corte tras el POST deja el envío `incierto`, sin reintento", () => {
  it.each(["timeout", "5xx"] as const)("%s después de marcar `subiendo`: `incierto`, ErrorEnvioIncierto, una sola llamada", async (modo) => {
    const a = await montar();
    a.puerto.interno.fallar(modo, { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(aceptaciones(a)).toHaveLength(1);
    expect(a.cola.encolados).toHaveLength(0);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.incierto")).toHaveLength(1);
  });

  it("el reintento del mismo trabajo sobre el `incierto` no vuelve a aceptar", async () => {
    const a = await montar();
    a.puerto.interno.fallar("timeout", { veces: 1 });
    await correr(a);
    await correr(a);
    expect(aceptaciones(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });

  it("un envío que ya estaba `subiendo` (murió el worker) pasa a `incierto` sin llamar a SUNAT", async () => {
    const a = await montar({ estado: "subiendo" });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("dos trabajos a la vez: SUNAT recibe una sola aceptación", async () => {
    const a = await montar();
    await Promise.all([correr(a), correr(a)]);
    expect(aceptaciones(a)).toHaveLength(1);
  });

  it.each(["en_proceso", "con_errores", "sin_errores", "rechazado", "cancelado", "incierto", "sin_respuesta", "estado_desconocido"] as const)(
    "un envío ya `%s` no se vuelve a aceptar ni se modifica",
    async (estado) => {
      const a = await montar({ estado });
      await correr(a);
      expect(a.puerto.llamadas).toHaveLength(0);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe(estado);
    },
  );
});

describe("Fallos antes de subir y errores del puerto", () => {
  it("sin token (transitorio): se propaga, el envío sigue `pendiente` y se puede reintentar", async () => {
    const a = await montar();
    const r = await correr(a, { falloToken: new ErrorTransitorio() });
    expect(r.error).toBeInstanceOf(ErrorTransitorio);
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
    expect((await correr(a)).error).toBeUndefined();
    expect(aceptaciones(a)).toHaveLength(1);
  });

  it("credencial rechazada al pedir el token: ErrorCredencial, sigue `pendiente`", async () => {
    const a = await montar();
    const r = await correr(a, { falloToken: new ErrorCredencial() });
    expect(r.error).toBeInstanceOf(ErrorCredencial);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
  });

  it("credencial rechazada por SUNAT (401/403): ErrorCredencial se propaga con una sola llamada y el envío queda `incierto` (D-18)", async () => {
    const a = await montar();
    a.puerto.interno.fallar("401", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorCredencial);
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect(aceptaciones(a)).toHaveLength(1);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.sin_coincidencia_en).toBeNull();
    expect(a.cola.encolados).toHaveLength(0);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.incierto")).toHaveLength(1);
  });

  it("D-18: ErrorDatos del puerto ya en `subiendo`: el envío queda `incierto` y se propaga el ErrorDatos original", async () => {
    const a = await montar();
    a.puerto.interno.fallar("datos", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect(aceptaciones(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(await auditoriaDe(admin, a.w.m.T, "envio.incierto")).toHaveLength(1);
  });

  it.each(["401", "datos"] as const)("D-18: el reintento del mismo trabajo tras %s sobre el `incierto` no vuelve a llamar a SUNAT", async (modo) => {
    const a = await montar();
    a.puerto.interno.fallar(modo, { veces: 1 });
    await correr(a);
    await correr(a);
    expect(aceptaciones(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });
});

describe("CA-12 y rechazos de negocio", () => {
  it("el trabajo trae otro estudio u otro cliente: ErrorDatos sin llamar a SUNAT", async () => {
    const a = await montar();
    const otro = await montar();
    const ajeno = await correr(a, { tenantId: otro.w.m.T, clienteId: otro.w.m.c.id });
    const otroCliente = await correr(a, { clienteId: randomUUID() });
    expect(ajeno.error).toBeInstanceOf(ErrorDatos);
    expect(otroCliente.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each([
    ["sin envioId", {}],
    ["envioId que no es uuid", { envioId: "no-es-uuid" }],
    ["clave extra", { envioId: randomUUID(), periodo: "202610" }],
    ["envío inexistente", { envioId: randomUUID() }],
  ])("parámetros inválidos (%s)", async (_c, parametros) => {
    const a = await montar();
    const r = await correr(a, { parametros });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each(["reemplazar", "preliminar"] as const)("un envío de operación `%s` no es de este procesador", async (operacion) => {
    const a = await montar({ operacion });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });
});

describe("CA-11: secretos", () => {
  it("token, clave SOL y client_secret no aparecen en resultado, logs, tablas, auditoría ni en el error de un corte", async () => {
    const ok = await montar();
    const r1 = await correr(ok);
    const corte = await montar();
    corte.puerto.interno.fallar("5xx", { veces: 1 });
    const r2 = await correr(corte);
    for (const [a, r] of [[ok, r1], [corte, r2]] as const) {
      const { clave, clientSecret, clientId } = a.w.m.secretos;
      const visible = [
        volcado(r.resultado ?? null),
        volcado(r.error ?? null),
        volcado(a.logs.llamadas),
        await volcarEnvios(admin, [a.w.m.T]),
        await e.volcarJobs(),
      ].join("\n");
      for (const secreto of [CANARIO_TOKEN, clave, clientSecret, clientId]) expect(visible).not.toContain(secreto);
    }
  });
});
