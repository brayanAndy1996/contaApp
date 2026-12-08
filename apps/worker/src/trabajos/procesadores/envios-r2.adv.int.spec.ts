import { randomBytes } from "node:crypto";
import { encolarConsultaTicket, transicionar as transicionarTrabajo, type ContappDb } from "@contapp/db";
import { decidirTrasError } from "@contapp/queue";
import { errorSunatEnvioSchema } from "@contapp/shared";
import { HttpSireEscritura, clasificarError } from "@contapp/sunat";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CANARIO_TOKEN,
  armar,
  ctxEnvio,
  envioDe,
  intentar,
  limpiarEnvios,
  TIPO_CONSULTAR,
  TIPO_ENVIAR,
  type Armado,
  type BaseBd,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { zipDe } from "../../../test/sire-http.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { crearEncoladoConsulta } from "../encolar-consulta.js";
import { consultarTicket } from "./consultar-ticket.js";
import { leerReporteErrores } from "./envios-comun.js";

// Spec 032 · T16 (ronda adversarial 2, caja blanca; PostgreSQL local, sin Redis ni red, nada contra SUNAT). Invariante atacada (R-2,
// R-7, D-21, D-24): un envío no final siempre tiene un trabajo vivo que lo lleva adelante o el usuario tiene una salida («Verificar»
// = `incierto | sin_respuesta | estado_desconocido`, o un final). Un `en_proceso` o `subiendo` sin trabajo bloquea PARA SIEMPRE
// reabrir, generar, enviar y archivar ese cliente (D-2, D-24 archivar). Además: reporte de errores hostil (P-8, R-8), respuestas
// raras de SUNAT en el seguimiento (R-6), concurrencia de las consultas (D-22) y `confirmar` ∥ `archivo.generar` en cola.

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
  if (e !== undefined && e.estudios.length > 0) {
    await admin.pool.query("delete from job_registro where tenant_id = any($1::uuid[])", [e.estudios]).catch(() => undefined);
  }
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const fabrica = consultarTicket as unknown as FabricaProcesador;
const montar = (o: Parameters<typeof armar>[2] = {}): Promise<Armado> => armar(bd, fabrica, o, loggerEspia);
const TK = "TK-032-R2";
/** Salidas del usuario sin trabajo vivo: `verificar` del backend (envios.service.ts:50) o un estado final. */
const VERIFICABLES = ["incierto", "sin_respuesta", "estado_desconocido"];
const FINALES = ["sin_errores", "con_errores", "rechazado", "cancelado", "requiere_no_domiciliados"];

/** Estado del envío y si tiene un trabajo vivo (`en_cola`/`ejecutando`) de cualquiera de los 4 tipos de 032. */
async function salidaDe(envioId: string): Promise<{ estado: string; vivo: boolean; salida: boolean }> {
  const { estado } = await envioDe(admin, envioId);
  const r = await admin.pool.query(
    `select count(*)::int as n from job_registro where parametros ->> 'envioId' = $1 and estado in ('en_cola', 'ejecutando')`,
    [envioId],
  );
  const vivo = (r.rows[0] as { n: number }).n > 0;
  return { estado, vivo, salida: vivo || VERIFICABLES.includes(estado) || FINALES.includes(estado) };
}

/** Trabajo sembrado tal como lo deja el backend (escrituras) o D-22 (consulta), en el estado pedido. */
async function trabajoDe(a: Armado, tipo: string, estado: "en_cola" | "ejecutando", creadoPor: string | null): Promise<string> {
  const r = await admin.pool.query(
    `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por,
                               intentos, max_intentos, disponible_desde, creado_en, iniciado_en, actualizado_en)
     values ($1, $2, $3, $4, 'sire', 'sire', $5, $6, $7::jsonb, $8, $9, 0, 4, now(), now(),
             case when $6 = 'ejecutando' then now() end, now())
     returning id`,
    [
      a.w.m.T,
      a.w.m.c.id,
      a.w.m.c.ruc,
      tipo,
      tipo === TIPO_CONSULTAR ? "programado" : "interactivo",
      estado,
      JSON.stringify({ envioId: a.w.envioId }),
      randomBytes(32),
      creadoPor,
    ],
  );
  return (r.rows[0] as { id: string }).id;
}

/** La misma transición que hacen el despachador (descartar), el ejecutor (error) y el reconciliador (arriendo vencido). */
async function terminar(a: Armado, jobId: string, desde: "en_cola" | "ejecutando", hacia: "cancelado" | "error", motivo: string) {
  const ok = await dbWorker.withTenant({ tenantId: a.w.m.T }, (tx) =>
    transicionarTrabajo(tx as never, jobId, desde, hacia, { motivo: motivo as never }, { intentos: 0 }),
  );
  expect(ok, "la transición del trabajo debía aplicarse").toBe(true);
}

/** `fetch` falso para el adaptador http: responde `cuerpo` a `consultaestadotickets`. */
function httpCon(cuerpo: string | object): HttpSireEscritura {
  const f = (async () =>
    new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), {
      status: 200,
      headers: { "content-type": typeof cuerpo === "string" ? "text/html" : "application/json" },
    })) as typeof fetch;
  return new HttpSireEscritura({ urlsDePrueba: { seguridad: "https://seg.prueba.test", sire: "https://sire.prueba.test" }, fetch: f });
}

// ---------------------------------------------------------------------------------------------------------------
describe("T16 · el seguimiento nunca deja un envío sin trabajo ni salida", () => {
  it.each([
    ["despachador: credencial `sire_api` inválida (pendiente de T15)", "en_cola", "cancelado", "credencial_invalida"],
    ["el Dueño cancela la consulta en cola (POST /trabajos/:id/cancelar)", "en_cola", "cancelado", "cancelado_usuario"],
    ["ejecutor: respuesta del portal que no se entiende (ErrorPortalSire, sin reintento)", "ejecutando", "error", "portal_cambio"],
    ["ejecutor: ErrorCredencial al pedir el token (sin reintento)", "ejecutando", "error", "credencial_invalida"],
    ["ejecutor: transitorios hasta agotar los intentos", "ejecutando", "error", "sunat_no_responde"],
    ["reconciliador: arriendo vencido en el último intento", "ejecutando", "error", "interrumpido"],
  ] as const)("ADV2-W1 · `en_proceso` y su consulta termina: %s → el envío conserva una salida", async (_c, desde, hacia, motivo) => {
    const a = await montar({ estado: "en_proceso", numTicket: TK });
    // La consulta la encola D-22 (sin creador), como tras recibir el ticket.
    const enc = await dbWorker.withTenant({ tenantId: a.w.m.T }, (tx) =>
      encolarConsultaTicket(tx, { envioId: a.w.envioId, disponibleDesde: new Date() }),
    );
    if (desde === "ejecutando") {
      await dbWorker.withTenant({ tenantId: a.w.m.T }, (tx) => transicionarTrabajo(tx as never, enc.trabajoId, "en_cola", "ejecutando"));
    }
    await terminar(a, enc.trabajoId, desde, hacia, motivo);
    const s = await salidaDe(a.w.envioId);
    // Hoy: `en_proceso`, sin trabajo vivo; `verificar` → 409 `estado_no_verificable`; reabrir, generar y archivar → 409.
    expect(s, JSON.stringify(s)).toMatchObject({ salida: true });
  });

  it("ADV2-W2 · el worker muere ya en `subiendo` (corte de proceso): el reconciliador da el reemplazo por `error interrumpido` y el envío no queda `subiendo` para siempre", async () => {
    const a = await montar({ estado: "subiendo" });
    const job = await trabajoDe(a, TIPO_ENVIAR, "ejecutando", a.w.m.u);
    // reconciliador.ts:140-154: `idempotente: false` → `ejecutando → error {motivo: interrumpido}`; nadie vuelve a correr el
    // procesador, así que la rama «`subiendo` = el worker murió → incierto» de escritura-envio.ts:134-137 nunca se ejecuta.
    await terminar(a, job, "ejecutando", "error", "interrumpido");
    const s = await salidaDe(a.w.envioId);
    expect(s, JSON.stringify(s)).toMatchObject({ salida: true });
  });

  it.each([
    ["codEstadoProceso numérico", { registros: [{ numTicket: TK, codEstadoProceso: 4 }], paginacion: { totalRegistros: 1 } }],
    ["codEstadoProceso nulo", { registros: [{ numTicket: TK, codEstadoProceso: null }], paginacion: { totalRegistros: 1 } }],
    ["registro sin codEstadoProceso", { registros: [{ numTicket: TK }], paginacion: { totalRegistros: 1 } }],
    ["el ticket ya no aparece", { registros: [], paginacion: { totalRegistros: 0 } }],
    ["página HTML de mantenimiento", "<html><body>Servicio en mantenimiento</body></html>"],
  ] as const)("ADV2-W3 · respuesta rara de SUNAT al seguir el ticket (%s): o el envío sale de `en_proceso` o 008 lo reintenta; nunca un error final con el envío en proceso, y sin el token", async (_c, cuerpo) => {
    const a = await montar({ estado: "en_proceso", numTicket: TK });
    const proc = fabrica({ ...a.deps, sireEscritura: httpCon(cuerpo) });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    const { estado } = await envioDe(admin, a.w.envioId);
    expect(volcado(r) + volcado(a.logs.llamadas)).not.toContain(CANARIO_TOKEN);
    if (r.error !== undefined) {
      const d = decidirTrasError(clasificarError(r.error), { intentos: 0, reintentos: 3, baseMs: 1000, ahora: new Date() });
      if (d.accion === "terminar") expect(estado, `error final ${d.motivo} con el envío ${estado}`).not.toBe("en_proceso");
    }
  });

  it("ADV2-W4 · si no se pudo encolar la siguiente consulta, el trabajo no termina `completado` dejando el envío `en_proceso` sin trabajo", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK });
    a.puerto.interno.guionarTicket(TK, { estado: "en_proceso", codigo: "02" });
    const proc = fabrica({
      ...a.deps,
      encolar: async () => {
        throw new Error("conexión cerrada");
      },
    });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    const s = await salidaDe(a.w.envioId);
    // envios-comun.ts:150-167 se traga el fallo («el envío conserva proxima_consulta»), pero nada lee `proxima_consulta`.
    expect(r.error !== undefined || s.salida, `resultado ${JSON.stringify(r.resultado)}, ${JSON.stringify(s)}`).toBe(true);
  });

  it("ADV2-W5 · dos consultas del mismo envío a la vez (D-22): el envío sigue `en_proceso`, sin errores y con UNA sola consulta en cola", async () => {
    const a = await montar({ estado: "en_proceso", numTicket: TK });
    a.puerto.interno.guionarTicket(TK, { estado: "en_proceso", codigo: "01" }, { estado: "en_proceso", codigo: "02" });
    const enc = await dbWorker.withTenant({ tenantId: a.w.m.T }, (tx) =>
      encolarConsultaTicket(tx, { envioId: a.w.envioId, disponibleDesde: new Date() }),
    );
    await dbWorker.withTenant({ tenantId: a.w.m.T }, (tx) => transicionarTrabajo(tx as never, enc.trabajoId, "en_cola", "ejecutando"));
    const proc = fabrica({ ...a.deps, encolar: crearEncoladoConsulta({ db: dbWorker }) as never });
    const ctx = () => {
      const c = ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR);
      c.trabajo.id = enc.trabajoId;
      return c;
    };
    const [r1, r2] = await Promise.all([intentar(proc, ctx()), intentar(proc, ctx())]);
    expect(r1.error).toBeUndefined();
    expect(r2.error).toBeUndefined();
    expect((await envioDe(admin, a.w.envioId)).estado).toBe("en_proceso");
    const cola = await admin.pool.query(
      `select count(*)::int as n from job_registro where parametros ->> 'envioId' = $1 and tipo = $2 and estado = 'en_cola'`,
      [a.w.envioId, TIPO_CONSULTAR],
    );
    expect((cola.rows[0] as { n: number }).n).toBe(1);
    // Consulta tras el final (otro trabajo lo cerró): no llama a SUNAT ni encola.
    await admin.pool.query("update envio_sire set estado = 'cancelado' where id = $1", [a.w.envioId]);
    const antes = a.puerto.llamadas.length;
    const r3 = await intentar(proc, ctx());
    expect(r3.resultado).toMatchObject({ estado: "cancelado", motivo: "final" });
    expect(a.puerto.llamadas.length).toBe(antes);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("T16 · reporte de errores hostil (P-8, R-8)", () => {
  const reporte = (txt: string): Uint8Array => zipDe("LE20700000002202610reporte.txt", new TextEncoder().encode(txt));

  it("ADV2-W6 · todo error leído del reporte cumple `errorSunatEnvioSchema` (cod ≤ 20, línea ≥ 1): si no, el detalle del envío no se puede mostrar", async () => {
    const errores = leerReporteErrores(
      reporte(["0|1024|Línea cero", "7|ABCDEFGHIJKLMNOPQRSTUVWXYZ012345|Código de 32", "8|1044|Normal"].join("\n")),
    );
    // apps/frontend/lib/envios.ts:286 valida el detalle con `envioDetalleSchema` (errores: errorSunatEnvioSchema[]).
    for (const x of errores) expect(errorSunatEnvioSchema.safeParse(x).success, JSON.stringify(x)).toBe(true);
  });

  it("ADV2-W7 · el texto del reporte sale saneado como el de un rechazo 422: sin marcas de dirección ni de ancho cero", async () => {
    const errores = leerReporteErrores(reporte("3|1024|Factura ‮fdp.exe‬ de ​proveedor⁦x⁩ <b>ok</b>﻿"));
    expect(errores).toHaveLength(1);
    // errores.ts (sunat) quita U+200B–U+200F, U+202A–U+202E, U+2066–U+2069 y U+FEFF; envios-comun.ts:189 solo C0/C1.
    expect(errores[0]!.mensaje).not.toMatch(/[​-‏‪-‮⁦-⁩﻿]/);
  });

  it("ADV2-W8 · ZIP hostil (bomba, `../`, nombre con control, cortado, muchas entradas, mensajes de 5000 caracteres): nunca lanza y respeta los topes", async () => {
    const bomba = zipDe("r.txt", new Uint8Array(40 * 1024 * 1024));
    const ruta = zipDe("../../etc/r.txt", new TextEncoder().encode("1|1024|x"));
    const control = zipDe("r\u0000\u001b.txt", new TextEncoder().encode("1|1024|x"));
    const cortado = reporte("1|1024|x").slice(0, 40);
    const largo = reporte(Array.from({ length: 300 }, (_v, i) => `${i + 1}|1024|${"\u0007<script>".repeat(500)}`).join("\n"));
    const inicio = Date.now();
    for (const z of [bomba, ruta, control, cortado, new Uint8Array(0), largo]) {
      const r = leerReporteErrores(z);
      expect(r.length).toBeLessThanOrEqual(200);
      for (const x of r) {
        expect(x.mensaje.length).toBeLessThanOrEqual(500);
        expect(x.mensaje).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
      }
    }
    expect(leerReporteErrores(bomba)).toEqual([]);
    expect(Date.now() - inicio).toBeLessThan(10_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("T16 · `confirmar` ∥ `archivo.generar` ya en cola (pendiente de T13)", () => {
  it("ADV2-W9 · el CA409 `envio_en_curso` del trigger D-2 en el INSERT de la versión es permanente: el ejecutor no lo reintenta como «SUNAT no responde»", () => {
    // generar-archivo.ts:436-446 relanza el error de pg tal cual; ejecutor.ts:394 lo clasifica con `clasificarError` (sunat).
    const pg = Object.assign(new Error("envio_sire: envio_en_curso"), { code: "CA409" });
    const d = decidirTrasError(clasificarError(pg), { intentos: 0, reintentos: 3, baseMs: 1000, ahora: new Date() });
    expect(d).toMatchObject({ accion: "terminar" });
    expect((d as { motivo?: string }).motivo).not.toBe("sunat_no_responde");
  });
});
