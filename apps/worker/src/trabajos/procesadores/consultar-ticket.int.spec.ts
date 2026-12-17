import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { ErrorCredencial, ErrorDatos, ErrorPortalSire, ErrorTransitorio, type EstadoTicketSire } from "@contapp/sunat";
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
  intentar,
  limpiarEnvios,
  sembrarEnvio,
  TIPO_CONSULTAR,
  volcarEnvios,
  type Armado,
  type BaseBd,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { fijarEstado } from "../../../test/archivos.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { consultarTicket } from "./consultar-ticket.js";

// Spec 032 · T4 (rojo; integración con PostgreSQL y el mock de `SireEscritura`, sin Redis ni red): procesador `sire.ticket.consultar`
// (R-6, P-8, P-9, P-11, P-12; CA-5, CA-6, CA-9, CA-10, CA-11, CA-12; plan D-1, D-3, D-4, D-5, D-7). Falla por procesador ausente.
//
// CONTRATO que fija (T10), además del de `test/envios.ts`:
// - Una consulta por trabajo (no sondea dentro del trabajo): lee el envío y actúa según su estado (D-7):
//   `en_proceso`, `sin_respuesta` y `estado_desconocido` -> `consultarTicket(num_ticket)`; `incierto` de `reemplazar` ->
//   `buscarTicketPorArchivo(nom_archivo)`; `incierto` de `aceptar`/`preliminar` -> lee, no puede emparejar (P-12). `pendiente` y
//   `subiendo` -> ErrorDatos; un estado final -> no hace nada. Nunca llama a las operaciones de escritura (jamás reenvía).
// - Códigos (R-6): `en_proceso` (01/02/05) -> sigue `en_proceso` con `cod_estado_sunat`, `proxima_consulta` y un nuevo trabajo diferido
//   (`encolar`, `disponibleDesde = proxima_consulta`) a 5 s, 15 s, 30 s, 60 s y luego cada 5 min: la espera sale de la antigüedad del
//   envío (`creado_en`; el plan no tiene otro contador), con tope de 5 min; `con_errores` -> final con los reportes bajados con
//   `descargarReporte` y guardados en `envios/{tenant}/{cliente}/{envioId}.zip` (D-10, `rutaReporteEnvio` de `@contapp/storage`);
//   `sin_errores` -> final (en `reemplazar` y en `aceptar` el periodo del libro queda `enviado` por la función de BD, U-5; el
//   `preliminar` no lo cambia); `desconocido` -> `estado_desconocido`.
// - Pasadas 24 h desde `creado_en` sin estado final -> `sin_respuesta` y no se vuelve a encolar (se sale con «Consultar de nuevo»).
//   D-19: el tope se mira solo si el envío YA estaba `en_proceso` antes de la consulta; una salida manual («Verificar», «Consultar de
//   nuevo») que deja `en_proceso` con más de 24 h encola una consulta más a 5 min y, si esa sigue en proceso, vuelve a `sin_respuesta`.
// - «Verificar» (P-9, D-4): `incierto` con coincidencia -> `en_proceso` con el ticket (y se sigue el ticket); sin coincidencia -> sigue
//   `incierto` con `sin_coincidencia_en` fijado (permite «Reenviar»); ambos auditados `envio.verificado`. D-8: `buscarTicketPorArchivo`
//   recibe `excluirTickets` = todos los `num_ticket` de `envio_sire` del (cliente, periodo, libro) (el nombre oficial se repite entre
//   envíos); ≥ 2 desconocidos con ese nombre = ambiguo (`ErrorPortalSire`): el envío sigue `incierto` SIN `sin_coincidencia_en`
//   (no habilita «Reenviar», U-4), nunca se escribe de nuevo y no se encola.
// - P-12: un `incierto` de aceptar/preliminar nunca se empareja por nombre: «Verificar» no identifica el ticket sin ambigüedad ->
//   sigue `incierto` con `sin_coincidencia_en` fijado y no vuelve a escribir.
// - Fallo transitorio o de credencial del puerto: se propaga sin cambiar el envío (008 reintenta).
// - Con `SIRE_ESCRITURA=off` (sin puerto) no llama a SUNAT y termina normal con `motivo: "escritura_apagada"` (D-21): un `en_proceso` con
//   menos de 24 h se vuelve a encolar con la espera normal; con 24 h o más pasa a `sin_respuesta` sin consultar; los demás estados no cambian.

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

const fabrica = consultarTicket as unknown as FabricaProcesador;
const montar = (o: Parameters<typeof armar>[2] = {}): Promise<Armado> => armar(bd, fabrica, o, loggerEspia);
const correr = (a: Armado, o: Parameters<typeof ctxEnvio>[3] = {}) =>
  intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR, o));

const TK = "TK-032-FIJO";
const MIN = 60_000;
const HORA = 60 * MIN;
const SEMILLA = { token: "token-de-siembra", expiraEn: new Date(Date.now() + HORA) };
const sinEscribir = (a: Armado): void => {
  expect(a.puerto.de("reemplazar")).toHaveLength(0);
  expect(a.puerto.de("aceptar")).toHaveLength(0);
  expect(a.puerto.de("preliminar")).toHaveLength(0);
};

/** Envío con ticket `TK` ya conocido por SUNAT (el mock) con el guion de estados pedido. */
async function conGuion(
  estado: "en_proceso" | "sin_respuesta" | "estado_desconocido",
  guion: EstadoTicketSire[],
  o: Parameters<typeof armar>[2] = {},
): Promise<Armado> {
  const a = await montar({ estado, numTicket: TK, ...o });
  a.puerto.interno.guionarTicket(TK, ...guion);
  return a;
}

/** SUNAT recibió el archivo del envío pero el acuse se perdió (el mock lo recuerda): `buscarTicketPorArchivo` lo encuentra. */
async function recibidoSinAcuse(a: Armado, excluirTickets: string[] = []): Promise<string> {
  a.puerto.interno.fallar("incierto_recibido", { veces: 1 });
  await a.puerto.interno
    .reemplazarPropuesta(SEMILLA, {
      ruc: a.w.m.c.ruc,
      periodo: a.w.periodo,
      libro: a.w.libro,
      nombreArchivo: a.w.version!.nombre,
      zip: a.w.version!.zip,
    })
    .catch(() => undefined);
  const t = await a.puerto.interno.buscarTicketPorArchivo(SEMILLA, {
    periodo: a.w.periodo,
    nomArchivoImportacion: a.w.version!.nombre,
    ...(excluirTickets.length === 0 ? {} : { excluirTickets }), // D-8
  } as Parameters<typeof a.puerto.interno.buscarTicketPorArchivo>[1]);
  expect(t, "el mock debía recordar el envío recibido").not.toBeNull();
  return t!.numTicket;
}

// ---------------------------------------------------------------------------------------------------------------
describe("CA-6 y R-6: seguimiento del ticket", () => {
  it("01/02/05 = en proceso: sigue `en_proceso`, guarda el código y deja otro trabajo diferido (`proxima_consulta`)", async () => {
    const a = await conGuion("en_proceso", [{ estado: "en_proceso", codigo: "02" }]);
    const antes = Date.now();
    const r = await correr(a);
    const despues = Date.now();
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.cod_estado_sunat).toBe("02");
    expect(a.puerto.de("consultar")).toHaveLength(1);
    expect(a.puerto.de("consultar")[0]).toMatchObject({ solicitud: { periodo: a.w.periodo, numTicket: TK }, token: CANARIO_TOKEN, txAbiertas: 0 });
    expect(a.cola.encolados).toHaveLength(1);
    const c = a.cola.encolados[0]!;
    expect(c).toMatchObject({ tipo: TIPO_CONSULTAR, tenantId: a.w.m.T, clienteId: a.w.m.c.id, parametros: { envioId: a.w.envioId } });
    expect(f.proxima_consulta?.getTime()).toBe(c.disponibleDesde.getTime());
    expect(c.disponibleDesde.getTime()).toBeGreaterThanOrEqual(antes + 5_000);
    expect(c.disponibleDesde.getTime()).toBeLessThanOrEqual(despues + 5 * MIN + 2_000);
    sinEscribir(a);
  });

  it("la espera crece con la antigüedad: pasada la primera hora de seguimiento es cada 5 min", async () => {
    const a = await conGuion("en_proceso", [{ estado: "en_proceso", codigo: "01" }], { antiguedadMs: 10 * MIN });
    const antes = Date.now();
    await correr(a);
    const despues = Date.now();
    expect(dentroDe(a.cola.encolados[0]!.disponibleDesde, antes, despues, 5 * MIN, 5 * MIN + 2_000)).toBe(true);
  });

  it("un envío recién subido se consulta de nuevo en menos de 1 min", async () => {
    const a = await conGuion("en_proceso", [{ estado: "en_proceso", codigo: "01" }], { antiguedadMs: 1_000 });
    const antes = Date.now();
    await correr(a);
    const d = a.cola.encolados[0]!.disponibleDesde.getTime();
    expect(d).toBeGreaterThanOrEqual(antes + 5_000);
    expect(d).toBeLessThanOrEqual(Date.now() + MIN + 2_000);
  });

  it.each(["compras", "ventas"] as const)(
    "sin errores (%s, reemplazar): final `sin_errores`, el periodo queda `enviado`, no se vuelve a encolar y se audita",
    async (libro) => {
      const a = await conGuion("en_proceso", [{ estado: "sin_errores" }], { libro });
      const r = await correr(a);
      expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "sin_errores" });
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
      expect(await estadoPeriodo(admin, a.w)).toBe("enviado");
      expect(a.cola.encolados).toHaveLength(0);
      const fin = await auditoriaDe(admin, a.w.m.T, "envio.finalizado");
      expect(fin).toHaveLength(1);
      expect(fin[0]!.datos).toMatchObject({ estado: "sin_errores" });
    },
  );

  it.each(["compras", "ventas"] as const)(
    "sin errores (%s, aceptar; U-5): final `sin_errores` y el periodo también queda `enviado`",
    async (libro) => {
      const a = await conGuion("en_proceso", [{ estado: "sin_errores" }], { operacion: "aceptar", libro });
      await correr(a);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
      expect(await estadoPeriodo(admin, a.w)).toBe("enviado");
      expect(a.cola.encolados).toHaveLength(0);
    },
  );

  it("sin errores de `preliminar`: final y el periodo NO cambia (U-5 solo alcanza a reemplazar y aceptar)", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }], { operacion: "preliminar" });
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
  });

  it("sin errores de `preliminar` con el periodo ya `enviado` (D-17): sigue `enviado`", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }], { operacion: "preliminar" });
    await fijarEstado(admin, a.w.libro, a.w.m, "enviado" as never, a.w.periodo);
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
    expect(await estadoPeriodo(admin, a.w)).toBe("enviado");
  });

  it("con errores (03): final `con_errores`, el reporte bajado queda en `envios/{tenant}/{cliente}/{envioId}.zip` (D-10) y el periodo no cambia", async () => {
    const reportes = [{ nombre: "errores.zip", codTipo: "01" }];
    const a = await conGuion("en_proceso", [{ estado: "con_errores", reportes }]);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "con_errores" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("con_errores");
    expect(a.puerto.de("reporte")).toHaveLength(1);
    expect(a.puerto.de("reporte")[0]!.solicitud).toMatchObject({ numTicket: TK, reporte: reportes[0] });
    const ruta = `envios/${a.w.m.T}/${a.w.m.c.id}/${a.w.envioId}.zip`;
    expect(a.almacen.escrituras).toContain(ruta);
    expect(Buffer.from(a.almacen.guardados.get(ruta)!).equals(Buffer.from(a.puerto.reportes[0]!))).toBe(true);
    expect(a.cola.encolados).toHaveLength(0);
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
    expect(await auditoriaDe(admin, a.w.m.T, "envio.finalizado")).toHaveLength(1);
  });

  it("código desconocido: `estado_desconocido` (no final, sigue bloqueando)", async () => {
    const a = await conGuion("en_proceso", [{ estado: "desconocido" }]);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "estado_desconocido" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("estado_desconocido");
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
  });

  it("a las 24 h sin estado final: `sin_respuesta` y no se vuelve a encolar", async () => {
    const a = await conGuion("en_proceso", [{ estado: "en_proceso", codigo: "01" }], { antiguedadMs: 25 * HORA });
    const r = await correr(a);
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "sin_respuesta" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_respuesta");
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("antes de las 24 h el seguimiento continúa", async () => {
    const a = await conGuion("en_proceso", [{ estado: "en_proceso", codigo: "01" }], { antiguedadMs: 23 * HORA });
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
    expect(a.cola.encolados).toHaveLength(1);
  });

  it("si en la consulta de las 24 h SUNAT ya terminó, gana el estado de SUNAT", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }], { antiguedadMs: 25 * HORA });
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
  });

  it.each(["sin_respuesta", "estado_desconocido"] as const)(
    "«Consultar de nuevo» desde `%s`: vuelve a preguntar por el ticket y puede terminar",
    async (estado) => {
      const a = await conGuion(estado, [{ estado: "sin_errores" }], { antiguedadMs: 30 * HORA });
      const r = await correr(a);
      expect(r.error).toBeUndefined();
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_errores");
      expect(a.puerto.de("consultar")).toHaveLength(1);
    },
  );

  it.each(["sin_respuesta", "estado_desconocido"] as const)(
    "`%s` que sigue en proceso vuelve a `en_proceso` y se audita la verificación (D-1)",
    async (estado) => {
      const a = await conGuion(estado, [{ estado: "en_proceso", codigo: "05" }], { antiguedadMs: 30 * HORA });
      await correr(a);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
      expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(1);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-19: salida manual con más de 24 h", () => {
  it.each(["sin_respuesta", "estado_desconocido"] as const)(
    "«Consultar de nuevo» desde `%s` con 30 h que sigue en proceso: queda `en_proceso` y encola una consulta más a 5 min (no vuelve a `sin_respuesta` en el acto)",
    async (estado) => {
      const a = await conGuion(estado, [{ estado: "en_proceso", codigo: "02" }], { antiguedadMs: 30 * HORA });
      const antes = Date.now();
      const r = await correr(a);
      const despues = Date.now();
      expect(r.error).toBeUndefined();
      expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
      expect(a.cola.encolados).toHaveLength(1);
      expect(a.cola.encolados[0]).toMatchObject({ tipo: TIPO_CONSULTAR, parametros: { envioId: a.w.envioId } });
      expect(dentroDe(a.cola.encolados[0]!.disponibleDesde, antes, despues, 5 * MIN, 5 * MIN + 2_000)).toBe(true);
      expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(1);
      sinEscribir(a);
    },
  );

  it("esa consulta extra, si SUNAT sigue en proceso, manda el envío a `sin_respuesta` y ya no encola", async () => {
    const a = await conGuion("sin_respuesta", [{ estado: "en_proceso", codigo: "01" }], { antiguedadMs: 30 * HORA });
    await correr(a); // salida manual -> en_proceso + una consulta a 5 min
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
    expect(a.cola.encolados).toHaveLength(1);
    const r = await correr(a); // la consulta diferida: el envío YA estaba en_proceso con más de 24 h
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "sin_respuesta" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_respuesta");
    expect(a.cola.encolados).toHaveLength(1);
  });

  it("«Verificar» de un `incierto` de reemplazo con 30 h y coincidencia: queda `en_proceso` con su ticket y encola una consulta a 5 min", async () => {
    const a = await montar({ estado: "incierto", antiguedadMs: 30 * HORA });
    const ticket = await recibidoSinAcuse(a);
    const antes = Date.now();
    await correr(a);
    const despues = Date.now();
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toBe(ticket);
    expect(a.cola.encolados).toHaveLength(1);
    expect(dentroDe(a.cola.encolados[0]!.disponibleDesde, antes, despues, 5 * MIN, 5 * MIN + 2_000)).toBe(true);
  });

  it("«Consultar de nuevo» con 30 h cuando SUNAT ya terminó: gana el estado de SUNAT y no encola", async () => {
    const a = await conGuion("sin_respuesta", [{ estado: "con_errores", reportes: [{ nombre: "errores.zip", codTipo: "01" }] }], { antiguedadMs: 30 * HORA });
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("con_errores");
    expect(a.cola.encolados).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("Fallos del puerto y estados que el procesador no atiende", () => {
  it("fallo transitorio al consultar: se propaga (008 reintenta), el envío no cambia y no se reencola", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }]);
    a.puerto.interno.fallar("5xx", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorTransitorio);
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("credencial rechazada: ErrorCredencial se propaga y el envío no cambia", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }]);
    a.puerto.interno.fallar("401", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorCredencial);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
  });

  it("sin token (transitorio): se propaga y no consulta", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }]);
    const r = await correr(a, { falloToken: new ErrorTransitorio() });
    expect(r.error).toBeInstanceOf(ErrorTransitorio);
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each(["pendiente", "subiendo"] as const)("un envío `%s` todavía no se consulta: ErrorDatos sin llamar a SUNAT", async (estado) => {
    const a = await montar({ estado });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe(estado);
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each(["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const)(
    "un envío ya final (%s) no se consulta ni se modifica",
    async (estado) => {
      const a = await montar({ estado, numTicket: TK });
      a.puerto.interno.guionarTicket(TK, { estado: "en_proceso", codigo: "01" });
      const r = await correr(a);
      expect(r.error).toBeUndefined();
      expect(a.puerto.llamadas).toHaveLength(0);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe(estado);
      expect(a.cola.encolados).toHaveLength(0);
    },
  );

  it("SIRE_ESCRITURA=off (sin puerto): no consulta, no cambia el envío y termina normal", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK, sinPuerto: true });
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR);
    const r = await intentar(a.proc, ctx);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso", motivo: "escritura_apagada" });
    expect(ctx.llamadasConToken).toBe(0);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-21: SIRE_ESCRITURA=off (el seguimiento no depende de la bandera del estudio ni escribe)", () => {
  const sinSunat = (a: Armado, ctx: { llamadasConToken: number }): void => {
    expect(ctx.llamadasConToken).toBe(0);
    expect(a.puerto.llamadas).toHaveLength(0);
  };

  it("`en_proceso` con menos de 24 h: no consulta, sigue `en_proceso` y se vuelve a encolar con la espera normal", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK, sinPuerto: true, antiguedadMs: 10 * MIN });
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR);
    const antes = Date.now();
    const r = await intentar(a.proc, ctx);
    const despues = Date.now();
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso", motivo: "escritura_apagada" });
    sinSunat(a, ctx);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
    expect(a.cola.encolados).toHaveLength(1);
    expect(a.cola.encolados[0]).toMatchObject({ tipo: TIPO_CONSULTAR, tenantId: a.w.m.T, clienteId: a.w.m.c.id, parametros: { envioId: a.w.envioId } });
    expect(dentroDe(a.cola.encolados[0]!.disponibleDesde, antes, despues, 5 * MIN, 5 * MIN + 2_000)).toBe(true);
  });

  it("`en_proceso` recién creado: la espera sale de la antigüedad (5 s a 1 min), igual que con el puerto", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK, sinPuerto: true, antiguedadMs: 1_000 });
    const antes = Date.now();
    await intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    const d = a.cola.encolados[0]!.disponibleDesde.getTime();
    expect(d).toBeGreaterThanOrEqual(antes + 5_000);
    expect(d).toBeLessThanOrEqual(Date.now() + MIN + 2_000);
  });

  it("`en_proceso` con 24 h o más: pasa a `sin_respuesta` sin consultar y no se encola", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK, sinPuerto: true, antiguedadMs: 25 * HORA });
    const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR);
    const r = await intentar(a.proc, ctx);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "sin_respuesta", motivo: "escritura_apagada" });
    sinSunat(a, ctx);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("sin_respuesta");
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("no mira la bandera del estudio: con la bandera apagada se comporta igual (no escribe, solo sigue el ticket)", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK, sinPuerto: true, habilitada: false, antiguedadMs: 10 * MIN });
    const r = await intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ estado: "en_proceso", motivo: "escritura_apagada" });
    expect(a.cola.encolados).toHaveLength(1);
  });

  it.each(["incierto", "sin_respuesta", "estado_desconocido"] as const)(
    "`%s`: no cambia, no consulta, no encola y termina normal con `motivo: escritura_apagada`",
    async (estado) => {
      const a = await montar({ estado, numTicket: estado === "incierto" ? null : TK, sinPuerto: true, antiguedadMs: 30 * HORA });
      const ctx = ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR);
      const r = await intentar(a.proc, ctx);
      expect(r.error).toBeUndefined();
      expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado, motivo: "escritura_apagada" });
      sinSunat(a, ctx);
      const f = await envioDe(admin, a.w.envioId);
      expect(f.estado).toBe(estado);
      expect(f.sin_coincidencia_en).toBeNull();
      expect(a.cola.encolados).toHaveLength(0);
      expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(0);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-5 y D-7: «Verificar en SUNAT» sobre un `incierto` de reemplazo", () => {
  it("SUNAT sí lo recibió: empareja por nomArchivoImportacion -> `en_proceso` con su ticket, se audita y se sigue el ticket", async () => {
    const a = await montar({ estado: "incierto" });
    const ticket = await recibidoSinAcuse(a);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toBe(ticket);
    expect(a.puerto.de("buscar")).toHaveLength(1);
    const buscar = a.puerto.de("buscar")[0]!.solicitud as { excluirTickets?: string[] };
    expect(buscar).toMatchObject({ periodo: a.w.periodo, nomArchivoImportacion: a.w.version!.nombre });
    expect(buscar.excluirTickets ?? []).toEqual([]); // sin envíos previos con ticket no hay nada que excluir (D-8)
    expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(1);
    expect(a.cola.encolados).toHaveLength(1);
    expect(a.cola.encolados[0]).toMatchObject({ tipo: TIPO_CONSULTAR, parametros: { envioId: a.w.envioId } });
    sinEscribir(a);
  });

  it("SUNAT no lo recibió: sigue `incierto` con `sin_coincidencia_en` (permite «Reenviar»), no se encola y nunca reenvía", async () => {
    const a = await montar({ estado: "incierto" });
    const antes = Date.now();
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "incierto" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(f.sin_coincidencia_en).not.toBeNull();
    expect(f.sin_coincidencia_en!.getTime()).toBeGreaterThanOrEqual(antes - 5_000);
    expect(a.cola.encolados).toHaveLength(0);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(1);
    sinEscribir(a);
  });

  it("coincidencia tardía: un `incierto` que ya se verificó sin coincidencia y ahora sí aparece pasa a `en_proceso`", async () => {
    const a = await montar({ estado: "incierto", sinCoincidenciaEn: new Date(Date.now() - 10 * MIN) });
    const ticket = await recibidoSinAcuse(a);
    await correr(a);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toBe(ticket);
  });

  // ── D-8: el nombre oficial se repite entre envíos del mismo periodo y libro ────────────────────────────────
  /** Un envío anterior (final) del mismo cliente, periodo y libro cuyo ticket SUNAT ya conoce con el MISMO nombre oficial. */
  async function envioPrevioConocido(a: Armado, estado: "con_errores" | "sin_errores" = "con_errores"): Promise<string> {
    const t = await a.puerto.interno.reemplazarPropuesta(SEMILLA, {
      ruc: a.w.m.c.ruc,
      periodo: a.w.periodo,
      libro: a.w.libro,
      nombreArchivo: a.w.version!.nombre,
      zip: a.w.version!.zip,
    });
    await sembrarEnvio(admin, a.w.m, {
      libro: a.w.libro,
      periodo: a.w.periodo,
      operacion: "reemplazar",
      estado,
      archivoId: a.w.version!.id,
      sha256: a.w.version!.sha256,
      nomArchivo: a.w.version!.nombre,
      numTicket: t.numTicket,
      creadoEn: new Date(Date.now() - 2 * HORA),
    });
    return t.numTicket;
  }
  const excluidos = (a: Armado): string[] =>
    [...((a.puerto.de("buscar")[0]!.solicitud as { excluirTickets?: string[] }).excluirTickets ?? [])].sort();

  it("D-8: el ticket de un envío anterior con el mismo nombre se excluye: no se confunde con el de este -> sin coincidencia (permite «Reenviar»)", async () => {
    const a = await montar({ estado: "incierto" });
    const previo = await envioPrevioConocido(a);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(excluidos(a)).toEqual([previo]);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(f.sin_coincidencia_en).not.toBeNull();
    expect(a.cola.encolados).toHaveLength(0);
    sinEscribir(a);
  });

  it("D-8: excluye todos los `num_ticket` del (cliente, periodo, libro), de cualquier operación y estado final, y no los de otro libro", async () => {
    const a = await montar({ estado: "incierto" });
    const p1 = await envioPrevioConocido(a);
    const p2 = await envioPrevioConocido(a, "sin_errores");
    await sembrarEnvio(admin, a.w.m, { libro: a.w.libro, periodo: a.w.periodo, operacion: "aceptar", estado: "sin_errores", numTicket: "TK-ACEPTAR-1" });
    await sembrarEnvio(admin, a.w.m, {
      libro: a.w.libro === "compras" ? "ventas" : "compras",
      periodo: a.w.periodo,
      operacion: "aceptar",
      estado: "sin_errores",
      numTicket: "TK-OTRO-LIBRO",
    });
    await correr(a);
    expect(excluidos(a)).toEqual([p1, p2, "TK-ACEPTAR-1"].sort());
  });

  it("D-8: con un ticket anterior conocido y otro desconocido con el mismo nombre, empareja el desconocido (es el de este envío)", async () => {
    const a = await montar({ estado: "incierto" });
    const previo = await envioPrevioConocido(a);
    const nuevo = await recibidoSinAcuse(a, [previo]); // en el mock, ya hay dos con el mismo nombre; sin excluir sería ambiguo
    expect(nuevo).not.toBe(previo);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toBe(nuevo);
    expect(f.sin_coincidencia_en).toBeNull();
    expect(a.cola.encolados).toHaveLength(1);
  });

  it("D-8 / U-4: dos desconocidos con el mismo nombre (ambiguo) -> sigue `incierto` SIN `sin_coincidencia_en`, sin escribir ni encolar", async () => {
    const a = await montar({ estado: "incierto" });
    await recibidoSinAcuse(a);
    await a.puerto.interno
      .reemplazarPropuesta(SEMILLA, { ruc: a.w.m.c.ruc, periodo: a.w.periodo, libro: a.w.libro, nombreArchivo: a.w.version!.nombre, zip: a.w.version!.zip })
      .catch(() => undefined);
    const r = await correr(a);
    // Contrato pendiente de T10: puede terminar normal o propagar el `ErrorPortalSire` del puerto; lo que NO puede es habilitar «Reenviar».
    if (r.error !== undefined) expect(r.error).toBeInstanceOf(ErrorPortalSire);
    expect(a.puerto.de("buscar")).toHaveLength(1);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(f.sin_coincidencia_en).toBeNull();
    expect(a.cola.encolados).toHaveLength(0);
    sinEscribir(a);
  });

  it("D-8 / U-4: la ambigüedad se repite en cada verificación (no se «resuelve» sola) y no deja el envío en `sin_coincidencia_en`", async () => {
    const a = await montar({ estado: "incierto" });
    await recibidoSinAcuse(a);
    await a.puerto.interno
      .reemplazarPropuesta(SEMILLA, { ruc: a.w.m.c.ruc, periodo: a.w.periodo, libro: a.w.libro, nombreArchivo: a.w.version!.nombre, zip: a.w.version!.zip })
      .catch(() => undefined);
    await correr(a);
    await correr(a);
    expect(a.puerto.de("buscar")).toHaveLength(2);
    expect((await envioDe(admin, a.w.envioId)).sin_coincidencia_en).toBeNull();
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });

  it("fallo transitorio al buscar: se propaga y el envío sigue `incierto` sin `sin_coincidencia_en`", async () => {
    const a = await montar({ estado: "incierto" });
    a.puerto.interno.fallar("timeout", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorTransitorio);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.sin_coincidencia_en).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("P-12: «Verificar» sobre un `incierto` de aceptar o registrar preliminar", () => {
  it.each(["aceptar", "preliminar"] as const)(
    "%s: no hay nombre con que emparejar -> sigue `incierto` con `sin_coincidencia_en` y no escribe de nuevo",
    async (operacion) => {
      const a = await montar({ estado: "incierto", operacion });
      const r = await correr(a);
      expect(r.error).toBeUndefined();
      expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "incierto" });
      const f = await envioDe(admin, a.w.envioId);
      expect(f.estado).toBe("incierto");
      expect(f.num_ticket).toBeNull();
      expect(f.sin_coincidencia_en).not.toBeNull();
      expect(a.cola.encolados).toHaveLength(0);
      expect(await auditoriaDe(admin, a.w.m.T, "envio.verificado")).toHaveLength(1);
      sinEscribir(a);
    },
  );

  it("ambigüedad: dos tickets del periodo posteriores al intento no identifican cuál es -> sigue `incierto` y no escribe", async () => {
    const a = await montar({ estado: "incierto", operacion: "aceptar" });
    const s = { ruc: a.w.m.c.ruc, periodo: a.w.periodo, libro: a.w.libro };
    await a.puerto.interno.aceptarPropuesta(SEMILLA, s);
    await a.puerto.interno.aceptarPropuesta(SEMILLA, s);
    await correr(a);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(f.sin_coincidencia_en).not.toBeNull();
    sinEscribir(a);
  });

  it("un `incierto` sin verificar nunca queda en `en_proceso` por un ticket que no es suyo (otro periodo)", async () => {
    const a = await montar({ estado: "incierto", operacion: "preliminar" });
    await a.puerto.interno.registrarPreliminar(SEMILLA, { ruc: a.w.m.c.ruc, periodo: "202609", libro: a.w.libro });
    await correr(a);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-12 y rechazos de negocio", () => {
  it("el trabajo trae otro estudio u otro cliente: ErrorDatos sin llamar a SUNAT", async () => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }]);
    const otro = await montar();
    const ajeno = await correr(a, { tenantId: otro.w.m.T, clienteId: otro.w.m.c.id });
    const otroCliente = await correr(a, { clienteId: randomUUID() });
    expect(ajeno.error).toBeInstanceOf(ErrorDatos);
    expect(otroCliente.error).toBeInstanceOf(ErrorDatos);
    expect(a.puerto.llamadas).toHaveLength(0);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
  });

  it.each([
    ["sin envioId", {}],
    ["envioId que no es uuid", { envioId: "no-es-uuid" }],
    ["clave extra", { envioId: randomUUID(), numTicket: "TK" }],
    ["envío inexistente", { envioId: randomUUID() }],
  ])("parámetros inválidos (%s)", async (_c, parametros) => {
    const a = await conGuion("en_proceso", [{ estado: "sin_errores" }]);
    const r = await correr(a, { parametros });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect(a.puerto.llamadas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-11: secretos", () => {
  it("token, clave SOL y client_secret no aparecen en resultado, logs, tablas, auditoría ni storage (seguimiento con errores)", async () => {
    const a = await conGuion("en_proceso", [{ estado: "con_errores", reportes: [{ nombre: "errores.zip", codTipo: "01" }] }]);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    const { clave, clientSecret, clientId } = a.w.m.secretos;
    const visible = [
      volcado(r.resultado),
      volcado(a.logs.llamadas),
      await volcarEnvios(admin, [a.w.m.T]),
      await e.volcarJobs(),
      a.almacen.volcado(),
    ].join("\n");
    for (const secreto of [CANARIO_TOKEN, clave, clientSecret, clientId]) expect(visible).not.toContain(secreto);
  });
});
