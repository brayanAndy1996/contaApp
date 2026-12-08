import { createHash, randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { EstadoTicketSire } from "@contapp/sunat";
import { claveDedupe, crearClaves, jsonCanonico } from "@contapp/queue";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  armar,
  ctxEnvio,
  envioDe,
  intentar,
  limpiarEnvios,
  TIPO_CONSULTAR,
  type BaseBd,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import { crearEncoladoConsulta } from "../encolar-consulta.js";
import { consultarTicket } from "./consultar-ticket.js";

// Spec 032 · T10b (plan D-22, D-23; integración con PostgreSQL y Redis, sin espías de la cola): el seguimiento del ticket encola de verdad
// la siguiente consulta con `envio_sire_encolar_consulta` (0104) y deja su pista en Redis; y al llegar a un final la notificación al
// creador queda en la BD y se avisa en vivo. Datos sintéticos.

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
let bd: BaseBd;
const prefijo = `t10b-${randomUUID()}`;

beforeAll(() => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 4);
  redis = conectarRedis();
  e = new Escenario(admin);
  bd = { e, backend, admin, dbWorker };
});

afterAll(async () => {
  const claves = await redis.keys(`${prefijo}*`).catch(() => [] as string[]);
  if (claves.length > 0) await redis.del(...claves).catch(() => undefined);
  redis.disconnect();
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const TK = "TK-032-T10B";
const fabrica = consultarTicket as unknown as FabricaProcesador;

interface FilaConsulta {
  id: string;
  tenant_id: string;
  tipo: string;
  cola: string;
  canal: string;
  prioridad: string;
  estado: string;
  parametros: { envioId: string };
  clave_dedupe: Buffer;
  creado_por: string | null;
  disponible_desde: Date;
}

async function consultas(envioId: string): Promise<FilaConsulta[]> {
  return (
    await admin.pool.query<FilaConsulta>(
      `select id, tenant_id, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por, disponible_desde
         from job_registro where tipo = $1 and parametros ->> 'envioId' = $2 order by creado_en, id`,
      [TIPO_CONSULTAR, envioId],
    )
  ).rows;
}

/** Envío `en_proceso` con ticket conocido por el mock y el procesador con el encolado REAL (BD + Redis). */
async function montar(guion: EstadoTicketSire[], extra: Record<string, unknown> = {}) {
  const log = loggerEspia();
  const a = await armar(bd, fabrica, { estado: "en_proceso", numTicket: TK }, () => log);
  a.puerto.interno.guionarTicket(TK, ...guion);
  const proc = fabrica({ ...a.deps, encolar: crearEncoladoConsulta({ db: dbWorker, redis, prefijo }), ...extra } as Parameters<FabricaProcesador>[0]);
  return { a, proc, log };
}

describe("D-22: el seguimiento encola de verdad la siguiente consulta", () => {
  it("en proceso: un `sire.ticket.consultar` programado, sin creador, con disponible_desde = proxima_consulta y su pista en Redis", async () => {
    const { a, proc, log } = await montar([{ estado: "en_proceso", codigo: "02" }]);
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.error).toBeUndefined();
    expect(r.resultado).toMatchObject({ envioId: a.w.envioId, estado: "en_proceso" });
    const js = await consultas(a.w.envioId);
    expect(js).toHaveLength(1);
    const j = js[0]!;
    expect(j).toMatchObject({
      tenant_id: a.w.m.T,
      cola: "sire",
      canal: "sire",
      prioridad: "programado",
      estado: "en_cola",
      parametros: { envioId: a.w.envioId },
      creado_por: null,
    });
    const f = await envioDe(admin, a.w.envioId);
    expect(new Date(j.disponible_desde).getTime()).toBe(f.proxima_consulta!.getTime());
    // La misma clave que calcula el backend («Verificar», 008): se deduplican entre sí.
    expect(Buffer.from(j.clave_dedupe).equals(claveDedupe(TIPO_CONSULTAR, a.w.m.c.id, { envioId: a.w.envioId }))).toBe(true);
    const k = crearClaves(prefijo);
    expect(await redis.zscore(k.pend("sire", a.w.m.T), j.id)).not.toBeNull();
    expect(await redis.sismember(k.tenants("sire"), a.w.m.T)).toBe(1);
    expect(volcado(log.llamadas)).not.toContain("envio_consulta_no_encolada");
  });

  it("corriendo como el propio trabajo de consulta (`ejecutando`, misma clave): encola la siguiente sin chocar; repetir no duplica", async () => {
    const { a, proc } = await montar([
      { estado: "en_proceso", codigo: "01" },
      { estado: "en_proceso", codigo: "01" },
    ]);
    const base = claveDedupe(TIPO_CONSULTAR, a.w.m.c.id, { envioId: a.w.envioId });
    await admin.pool.query(
      `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe,
                                 max_intentos, iniciado_en)
       values ($1, $2, $3, $4, 'sire', 'sire', 'programado', 'ejecutando', $5::jsonb, $6, 4, now())`,
      [a.w.m.T, a.w.m.c.id, a.w.m.c.ruc, TIPO_CONSULTAR, JSON.stringify({ envioId: a.w.envioId }), base],
    );
    expect((await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR))).error).toBeUndefined();
    expect((await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR))).error).toBeUndefined();
    const js = await consultas(a.w.envioId);
    expect(js.map((j) => j.estado).sort()).toEqual(["ejecutando", "en_cola"]);
    const alterna = createHash("sha256")
      .update(jsonCanonico([TIPO_CONSULTAR, a.w.m.c.id, { envioId: a.w.envioId }, "seguimiento"]), "utf8")
      .digest();
    expect(Buffer.from(js.find((j) => j.estado === "en_cola")!.clave_dedupe).equals(alterna)).toBe(true);
  });

  it("final: no encola; la notificación al creador queda en la BD y se avisa en vivo solo a él (D-23)", async () => {
    const avisos: { tenantId: string; usuarios: string[] }[] = [];
    const notificador = { avisar: async (tenantId: string, usuarios: string[]) => void avisos.push({ tenantId, usuarios }) };
    const { a, proc } = await montar([{ estado: "sin_errores" }], { notificador });
    const r = await intentar(proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));
    expect(r.resultado).toMatchObject({ estado: "sin_errores" });
    expect(await consultas(a.w.envioId)).toEqual([]);
    const n = (
      await admin.pool.query("select usuario_id, tipo, params from notificacion where clave_dedupe = $1", [
        `envio_finalizado:${a.w.envioId}`,
      ])
    ).rows;
    expect(n).toEqual([
      {
        usuario_id: a.w.m.u,
        tipo: "envio_finalizado",
        params: { operacion: "reemplazar", libro: a.w.libro, periodo: a.w.periodo, estado: "sin_errores" },
      },
    ]);
    expect(avisos).toEqual([{ tenantId: a.w.m.T, usuarios: [a.w.m.u] }]);
  });
});
