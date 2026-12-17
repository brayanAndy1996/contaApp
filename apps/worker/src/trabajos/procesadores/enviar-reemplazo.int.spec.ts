import { randomBytes, randomUUID } from "node:crypto";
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
  erroresDe,
  estadoPeriodo,
  fijarBandera,
  intentar,
  limpiarEnvios,
  TIPO_CONSULTAR,
  TIPO_ENVIAR,
  volcarEnvios,
  type Armado,
  type BaseBd,
  type EstadoEnvio,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { enviarReemplazo } from "./enviar-reemplazo.js";

// Spec 032 · T4 (rojo; integración con PostgreSQL y el mock de `SireEscritura`, sin Redis ni red): procesador `sire.reemplazo.enviar`
// (R-1, R-3, R-4, R-6, R-8; CA-1, CA-3, CA-4, CA-5, CA-7, CA-11, CA-12; plan D-1, D-3, «Decisiones»). Falla por procesador ausente.
//
// CONTRATO que fija (T10), además del de `test/envios.ts`:
// - Secuencia: lee el envío (`withTenant`) -> (interruptor: puerto ausente o bandera apagada -> `cancelado`, motivo `escritura_apagada`,
//   sin leer el ZIP ni pedir token) -> relee el ZIP de `archivo_generado.ruta` y compara su SHA-256 con el del envío (distinto ->
//   `cancelado`, motivo `sha256_distinto`) -> `conToken` -> interruptor otra vez justo antes de subir (bandera apagada entre la
//   lectura y la subida -> `cancelado`) -> `pendiente -> subiendo` -> `reemplazarPropuesta` -> `subiendo -> en_proceso` con el ticket y
//   `proxima_consulta = ahora + 5 s` -> `encolar` de `sire.ticket.consultar` con `disponibleDesde = proxima_consulta`.
// - Antes de `subiendo` (token, lectura del ZIP) un fallo se propaga tal cual y el envío sigue `pendiente`: 008 lo reintenta (R-3).
// - Desde `subiendo`, cualquier error que no sea un rechazo 422 deja el envío `incierto` y lanza `ErrorEnvioIncierto` (un
//   `ErrorTransitorio` plano, un 5xx, un error crudo con texto de SUNAT: todos). Nunca se llama dos veces a SUNAT (ni en un reintento
//   del mismo trabajo, ni en dos trabajos a la vez, ni si el envío ya estaba `subiendo`: murió el worker tras marcarlo).
// - `ErrorEnvioRechazado` (422) -> `rechazado` con la lista en `envio_sire_error`; el trabajo termina normal (resultado `{estado}`).
// - `ErrorCredencial` del puerto se propaga (008 marca la credencial inválida). D-18: si el puerto lanza `ErrorCredencial` o
//   `ErrorDatos` YA en `subiendo` (la petición pudo salir), el envío pasa a `incierto` (audita `envio.incierto`) y se propaga el error
//   ORIGINAL (no `ErrorEnvioIncierto`); no se reintenta: «Verificar» y, sin coincidencia, «Reenviar» con nueva confirmación.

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

const fabrica = enviarReemplazo as unknown as FabricaProcesador;
const montar = (o: Parameters<typeof armar>[2] = {}): Promise<Armado> => armar(bd, fabrica, o, loggerEspia);
const ctxDe = (a: Armado, o: Parameters<typeof ctxEnvio>[3] = {}) => ctxEnvio(a.w.m, a.w.envioId, TIPO_ENVIAR, o);
const correr = (a: Armado, o: Parameters<typeof ctxEnvio>[3] = {}) => intentar(a.proc, ctxDe(a, o));
const TICKET = /^[A-Za-z0-9_-]{1,64}$/;
const reemplazos = (a: Armado) => a.puerto.de("reemplazar");

// ---------------------------------------------------------------------------------------------------------------
describe.each(["compras", "ventas"] as const)("CA-1 y CA-4: envío correcto (%s)", (libro) => {
  it("pendiente -> en_proceso con el ticket; sube el ZIP guardado byte a byte con el nombre oficial", async () => {
    const a = await montar({ libro });
    const r = await correr(a);
    expect(r.error, "no debía fallar").toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("en_proceso");
    expect(f.num_ticket).toMatch(TICKET);
    expect(reemplazos(a)).toHaveLength(1);
    const l = reemplazos(a)[0]!;
    expect(l.solicitud).toMatchObject({
      ruc: a.w.m.c.ruc,
      periodo: a.w.periodo,
      libro,
      nombreArchivo: a.w.version!.nombre,
    });
    expect(Buffer.from(l.zip!).equals(a.w.version!.zip)).toBe(true);
    expect(l.token).toBe(CANARIO_TOKEN);
    expect(a.almacen.lecturas).toEqual([a.w.version!.ruta]);
    expect(Buffer.byteLength(JSON.stringify(r.resultado))).toBeLessThan(4096);
  });
});

describe("CA-1: estados y seguimiento (R-3, R-6)", () => {
  it("el envío está `subiendo` en BD cuando sale la petición y no hay transacción abierta (008 D6)", async () => {
    const a = await montar();
    const vistos: EstadoEnvio[] = [];
    a.puerto.antes = async () => {
      vistos.push((await envioDe(admin, a.w.envioId)).estado);
    };
    await correr(a);
    expect(vistos).toEqual(["subiendo"]);
    expect(reemplazos(a)[0]!.txAbiertas).toBe(0);
  });

  it("programa el seguimiento a los 5 s: `proxima_consulta` y el trabajo diferido de `sire.ticket.consultar`", async () => {
    const a = await montar();
    const antes = Date.now();
    await correr(a);
    const despues = Date.now();
    const f = await envioDe(admin, a.w.envioId);
    expect(a.cola.encolados).toHaveLength(1);
    const c = a.cola.encolados[0]!;
    expect(c).toMatchObject({
      tipo: TIPO_CONSULTAR,
      tenantId: a.w.m.T,
      clienteId: a.w.m.c.id,
      parametros: { envioId: a.w.envioId },
      creadoPor: a.w.m.u,
    });
    expect(dentroDe(c.disponibleDesde, antes, despues, 5_000, 5_000 + 2_000)).toBe(true);
    expect(f.proxima_consulta?.getTime()).toBe(c.disponibleDesde.getTime());
  });

  it("audita el ticket recibido (D-1) y deja el periodo `generado`", async () => {
    const a = await montar();
    await correr(a);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.ticket_recibido")).toHaveLength(1);
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("R-1: verificación previa en el worker", () => {
  it("el ZIP guardado ya no coincide con el SHA-256 del envío -> cancelado `sha256_distinto`, sin llamar a SUNAT", async () => {
    const a = await montar();
    a.almacen.guardados.set(a.w.version!.ruta, randomBytes(700));
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo: "sha256_distinto" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.puerto.llamadas).toHaveLength(0);
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("el storage falla al leer: el error se propaga (008 reintenta), el envío sigue `pendiente` y no se llama a SUNAT", async () => {
    const a = await montar();
    a.almacen.fallarLectura = true;
    const r = await correr(a);
    expect(r.error).toBeDefined();
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("no hay token (transitorio): se propaga, el envío sigue `pendiente`, se puede reintentar y no se llama a SUNAT", async () => {
    const a = await montar();
    const r = await correr(a, { falloToken: new ErrorTransitorio() });
    expect(r.error).toBeInstanceOf(ErrorTransitorio);
    expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
    const otra = await correr(a);
    expect(otra.error, "el reintento debe poder subir").toBeUndefined();
    expect(reemplazos(a)).toHaveLength(1);
  });

  it("credencial rechazada al pedir el token: ErrorCredencial, el envío sigue `pendiente` y no se llama a SUNAT", async () => {
    const a = await montar();
    const r = await correr(a, { falloToken: new ErrorCredencial() });
    expect(r.error).toBeInstanceOf(ErrorCredencial);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-3 y R-4: interruptor doble (P-6)", () => {
  it("SIRE_ESCRITURA=off (sin puerto): cancelado `escritura_apagada`, sin leer el ZIP ni pedir token", async () => {
    const a = await montar({ sinPuerto: true });
    const ctx = ctxDe(a);
    const r = await intentar(a.proc, ctx);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "cancelado", motivo: "escritura_apagada" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.almacen.lecturas).toEqual([]);
    expect(ctx.llamadasConToken).toBe(0);
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("bandera del estudio apagada después de encolar: cancelado `escritura_apagada` sin llamar a SUNAT", async () => {
    const a = await montar({ habilitada: false });
    const r = await correr(a);
    expect(r.resultado).toMatchObject({ estado: "cancelado", motivo: "escritura_apagada" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("la bandera se apaga mientras se lee el ZIP: se mira otra vez justo antes de subir -> cancelado, nunca `subiendo`", async () => {
    const a = await montar();
    a.almacen.alLeer = () => fijarBandera(admin, a.w.m.T, false);
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ estado: "cancelado", motivo: "escritura_apagada" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("cancelado");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("el cancelado queda auditado como final (D-1)", async () => {
    const a = await montar({ habilitada: false });
    await correr(a);
    const f = await auditoriaDe(admin, a.w.m.T, "envio.finalizado");
    expect(f).toHaveLength(1);
    expect(f[0]!.datos).toMatchObject({ estado: "cancelado" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("R-3 y CA-5: como máximo una vez; un corte deja el envío `incierto`", () => {
  it("corte tras crear la subida (ErrorEnvioIncierto): `incierto`, lanza ErrorEnvioIncierto, una sola llamada, auditado", async () => {
    const a = await montar();
    a.puerto.interno.fallar("incierto", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    const f = await envioDe(admin, a.w.envioId);
    expect(f.estado).toBe("incierto");
    expect(f.num_ticket).toBeNull();
    expect(reemplazos(a)).toHaveLength(1);
    expect(a.cola.encolados).toHaveLength(0);
    expect(await auditoriaDe(admin, a.w.m.T, "envio.incierto")).toHaveLength(1);
  });

  it.each(["timeout", "5xx"] as const)(
    "un ErrorTransitorio plano (%s) después de marcar `subiendo` también es `incierto`, no se reintenta",
    async (modo) => {
      const a = await montar();
      a.puerto.interno.fallar(modo, { veces: 1 });
      const r = await correr(a);
      expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
      expect(reemplazos(a)).toHaveLength(1);
    },
  );

  it("un error crudo con el token en su texto: `incierto` y ni el error ni la BD llevan el token", async () => {
    const a = await montar();
    a.puerto.lanzarEnReemplazo = new Error(`conexión cortada con Bearer ${CANARIO_TOKEN}`);
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    const visible = [volcado(r.error), await volcarEnvios(admin, [a.w.m.T]), volcado(a.logs.llamadas)].join("\n");
    expect(visible).not.toContain(CANARIO_TOKEN);
  });

  it("el reintento del mismo trabajo sobre un `incierto` no vuelve a llamar a SUNAT", async () => {
    const a = await montar();
    a.puerto.interno.fallar("incierto", { veces: 1 });
    await correr(a);
    await correr(a);
    await correr(a);
    expect(reemplazos(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });

  it("un envío que ya estaba `subiendo` (el worker murió tras marcarlo) pasa a `incierto` sin llamar a SUNAT", async () => {
    const a = await montar({ estado: "subiendo" });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorEnvioIncierto);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("dos trabajos del mismo envío a la vez: SUNAT recibe una sola subida", async () => {
    const a = await montar();
    await Promise.all([correr(a), correr(a)]);
    expect(reemplazos(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
  });

  it.each(["en_proceso", "con_errores", "sin_errores", "rechazado", "cancelado", "incierto", "sin_respuesta", "estado_desconocido", "requiere_no_domiciliados"] as const)(
    "un envío ya `%s` no se vuelve a subir ni se modifica",
    async (estado) => {
      const a = await montar({ estado });
      await correr(a);
      expect(a.puerto.llamadas).toHaveLength(0);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe(estado);
      expect(a.cola.encolados).toHaveLength(0);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-7 y R-8: respuesta de SUNAT", () => {
  it("422 con la lista de errores (1024, 1044) -> `rechazado` con `cod` y mensaje; el trabajo termina normal", async () => {
    const a = await montar();
    a.puerto.rechazo = [
      { cod: "1024", mensaje: "Archivo previamente enviado" },
      { cod: "1044", mensaje: "Nombre de archivo incorrecto" },
    ];
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "rechazado" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("rechazado");
    expect(await erroresDe(admin, a.w.envioId)).toEqual([
      { cod: "1024", mensaje: "Archivo previamente enviado", linea: null },
      { cod: "1044", mensaje: "Nombre de archivo incorrecto", linea: null },
    ]);
    expect(reemplazos(a)).toHaveLength(1);
    expect(a.cola.encolados).toHaveLength(0);
    expect(await estadoPeriodo(admin, a.w)).toBe("generado");
    expect(await auditoriaDe(admin, a.w.m.T, "envio.finalizado")).toHaveLength(1);
  });

  it("T20b/F-3: el centinela 6 del mock (RUC terminado en 6) rechaza como un 422 con su lista y el envío termina `rechazado`", async () => {
    const a = await montar({ ruc: "20700000096" });
    const r = await correr(a);
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "rechazado" });
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("rechazado");
    expect((await erroresDe(admin, a.w.envioId)).map((e) => e.cod)).toEqual(["1024", "1044"]);
    expect(a.cola.encolados).toHaveLength(0);
  });

  it("credencial rechazada por SUNAT en la subida (401/403): ErrorCredencial se propaga con una sola llamada y el envío queda `incierto` (D-18)", async () => {
    const a = await montar();
    a.puerto.interno.fallar("401", { veces: 1 });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorCredencial);
    expect(reemplazos(a)).toHaveLength(1);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
  });

  // D-18: `subiendo` ante ErrorCredencial o ErrorDatos del puerto -> `incierto` y se propaga el error original.
  describe("D-18: ErrorCredencial / ErrorDatos del puerto ya en `subiendo`", () => {
    it.each([
      ["401", ErrorCredencial],
      ["datos", ErrorDatos],
    ] as const)("%s: el envío queda `incierto`, se audita `envio.incierto`, no se reencola y se propaga el error original", async (modo, clase) => {
      const a = await montar();
      a.puerto.interno.fallar(modo, { veces: 1 });
      const r = await correr(a);
      expect(r.error).toBeInstanceOf(clase);
      expect(r.error).not.toBeInstanceOf(ErrorEnvioIncierto);
      const f = await envioDe(admin, a.w.envioId);
      expect(f.estado).toBe("incierto");
      expect(f.num_ticket).toBeNull();
      expect(f.sin_coincidencia_en).toBeNull(); // no se verificó: todavía no se puede «Reenviar»
      expect(reemplazos(a)).toHaveLength(1);
      expect(a.cola.encolados).toHaveLength(0);
      expect(await auditoriaDe(admin, a.w.m.T, "envio.incierto")).toHaveLength(1);
      expect(await erroresDe(admin, a.w.envioId)).toEqual([]);
    });

    it("el estado pasó por `subiendo` antes de la petición (la petición pudo salir)", async () => {
      const a = await montar();
      const vistos: EstadoEnvio[] = [];
      a.puerto.antes = async () => {
        vistos.push((await envioDe(admin, a.w.envioId)).estado);
      };
      a.puerto.interno.fallar("401", { veces: 1 });
      await correr(a);
      expect(vistos).toEqual(["subiendo"]);
    });

    it.each(["401", "datos"] as const)("%s: el reintento del mismo trabajo sobre el `incierto` no vuelve a llamar a SUNAT (como máximo una vez)", async (modo) => {
      const a = await montar();
      a.puerto.interno.fallar(modo, { veces: 1 });
      await correr(a);
      await correr(a);
      expect(reemplazos(a)).toHaveLength(1);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
    });

    it("un ErrorCredencial con el token en su texto: `incierto` y ni el error propagado ni la BD ni los logs lo llevan", async () => {
      const a = await montar();
      a.puerto.lanzarEnReemplazo = new ErrorCredencial(new Error(`403 con Bearer ${CANARIO_TOKEN}`));
      const r = await correr(a);
      expect(r.error).toBeInstanceOf(ErrorCredencial);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("incierto");
      const visible = [volcado(r.error), await volcarEnvios(admin, [a.w.m.T]), volcado(a.logs.llamadas)].join("\n");
      expect(visible).not.toContain(CANARIO_TOKEN);
    });

    it("el fallo del token ANTES de `subiendo` sigue siendo `pendiente` (D-18 solo alcanza a lo que pudo salir)", async () => {
      const a = await montar();
      const r = await correr(a, { falloToken: new ErrorCredencial() });
      expect(r.error).toBeInstanceOf(ErrorCredencial);
      expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
      expect(a.puerto.llamadas).toHaveLength(0);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-12 y rechazos de negocio: ErrorDatos sin llamar a SUNAT ni tocar el envío", () => {
  it("el trabajo trae el estudio de OTRO estudio: la RLS no ve el envío", async () => {
    const a = await montar();
    const otro = await montar();
    const r = await correr(a, { tenantId: otro.w.m.T, clienteId: otro.w.m.c.id });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("el trabajo trae otro cliente del mismo estudio", async () => {
    const a = await montar();
    const r = await correr(a, { clienteId: randomUUID() });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it("envío inexistente", async () => {
    const a = await montar();
    const r = await correr(a, { parametros: { envioId: randomUUID() } });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each([
    ["sin envioId", {}],
    ["envioId que no es uuid", { envioId: "no-es-uuid" }],
    ["clave extra", { envioId: randomUUID(), zip: "UEsDBA==" }],
    ["null", null],
  ])("parámetros inválidos (%s)", async (_c, parametros) => {
    const a = await montar();
    const r = await correr(a, { parametros });
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect(a.puerto.llamadas).toHaveLength(0);
  });

  it.each(["aceptar", "preliminar"] as const)("un envío de operación `%s` no es de este procesador", async (operacion) => {
    const a = await montar({ operacion });
    const r = await correr(a);
    expect(r.error).toBeInstanceOf(ErrorDatos);
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("pendiente");
    expect(a.puerto.llamadas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-11: secretos", () => {
  it("el token, la clave SOL y el client_secret no aparecen en resultado, logs, tablas de envíos, auditoría ni trabajos", async () => {
    const a = await montar();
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

  it("no pide credenciales descifradas por su cuenta: el token llega solo por `conToken`", async () => {
    const a = await montar();
    const ctx = ctxDe(a);
    await intentar(a.proc, ctx);
    expect(ctx.llamadasConToken).toBe(1);
    const n = await admin.pool.query("select count(*)::int as n from auditoria_descifrado where tenant_id = $1", [a.w.m.T]);
    expect(n.rows[0].n).toBe(0);
  });
});
