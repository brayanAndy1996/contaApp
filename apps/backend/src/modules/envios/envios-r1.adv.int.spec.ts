/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 032 · T13 · ADVERSARIO, ronda 1 (caja negra). Ataca por la interfaz pública: rutas HTTP de envíos, `/trabajos/:id/cancelar`,
// `/clientes/:id/archivar`, `GET /acceso/escritura-sire`, las funciones SQL de 0102..0104 y el despachador de `@contapp/queue`
// (lo que hace el sistema con un trabajo encolado ANTES de ejecutarlo). Rojas = defecto real; verdes = el ataque no prosperó.
//
// Invariante que se ataca (R-2, R-7, D-21 «ningún envío queda en_proceso sin trabajo pendiente»): un envío NO final tiene siempre un
// trabajo vivo (`en_cola` | `ejecutando`) que lo hará avanzar, o el usuario tiene una salida (`verificar` 202 o un reenvío). Un envío no
// final sin trabajo y sin salida bloquea para siempre reabrir, generar y enviar ese (cliente, periodo, libro).
import { randomUUID } from "node:crypto";
import { createDb, transicionar, type ContappDb } from "@contapp/db";
import { Despachador, type PayloadTrabajo } from "@contapp/queue";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirEscenarioEnvios,
  ESTADOS_NO_FINALES,
  type Actor,
  type EscenarioEnvios,
  type Listo,
} from "../../../test/soporte-envios.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
let worker: ContappDb;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
  worker = createDb({ rolApp: "contapp_worker", poolMax: 3 });
});
afterAll(async () => {
  await worker?.close();
  await S?.cerrar();
});

const TIPOS = ["sire.reemplazo.enviar", "sire.ticket.consultar", "sire.propuesta.aceptar", "sire.preliminar.registrar"];

/** Envíos no finales del cliente SIN ningún trabajo vivo que los haga avanzar. */
const huerfanos = (clienteId: string) =>
  S.X.sql(
    `select s.id, s.estado from envio_sire s
      where s.cliente_id = $1 and s.estado = any($2::text[])
        and not exists (select 1 from job_registro j
                         where j.cliente_id = s.cliente_id and j.tipo = any($3::text[])
                           and j.parametros->>'envioId' = s.id::text and j.estado in ('en_cola', 'ejecutando'))`,
    [clienteId, [...ESTADOS_NO_FINALES], TIPOS],
  );

/** Un envío no final sin trabajo vivo es aceptable solo si el usuario tiene salida: verificar (202) o preparar un reenvío (200). */
async function sinCallejon(l: Listo, quien: Actor = S.dueno): Promise<void> {
  const h = await huerfanos(l.c.id);
  if (h.length === 0) return;
  const v = await S.verificar(quien, l, h[0].id);
  const p = await S.preparar(quien, l, { versionId: l.version.id, operacion: "reemplazar" });
  expect(
    { huerfano: h[0].estado, verificar: [v.status, v.body?.codigo], preparar: [p.status, p.body?.codigo] },
    "envío no final sin trabajo vivo y sin salida: R-7 bloquea reabrir/generar/enviar para siempre",
  ).toEqual(expect.objectContaining({ verificar: [202, undefined] }));
}

const job = async (id: string) => (await S.X.sql("select * from job_registro where id = $1", [id]))[0];

/** Una pasada (o varias) del despachador REAL de 008 sobre el prefijo de Redis de este banco (no toca colas ajenas). */
let despachador: Despachador | undefined;
async function despachar(jobId: string): Promise<any> {
  const despachados: string[] = [];
  // Una sola instancia: el liderazgo de la cola (D4 de 008) es por instancia y dura ARRIENDO_MS.
  const d = (despachador ??= new Despachador({
    db: worker,
    redis: S.v.b.redis as any,
    reloj: { ahora: () => new Date() },
    prefijo: S.v.b.prefijo,
    agregarACola: async (_cola: string, p: PayloadTrabajo) => {
      despachados.push(p.jobId);
    },
  }));
  for (let i = 0; i < 5; i++) {
    await d.ciclo();
    const f = await job(jobId);
    if (f.estado !== "en_cola") return f;
  }
  return job(jobId);
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe("R-2/R-7 · el trabajo de escritura termina sin ejecutarse: el envío no puede quedar `pendiente` para siempre", () => {
  it("ADV-1 · el usuario cancela el trabajo `sire.reemplazo.enviar` en cola (POST /trabajos/:id/cancelar): o 409, o el envío deja de ser no final", async () => {
    const l = await S.listo();
    const { envioId, jobId } = await S.enviarOk(S.dueno, l);
    const r = await S.v.llamar(S.dueno, "POST", `/trabajos/${jobId}/cancelar`, {});
    if (r.status === 200) {
      expect((await job(jobId)).estado).toBe("cancelado");
      const e = await S.X.filaEnvio(envioId);
      expect(e?.estado, "el trabajo se canceló pero el envío sigue no final").not.toBe("pendiente");
    }
    await sinCallejon(l);
  });

  it("ADV-2 · el creador pierde `sire.enviar` tras confirmar (Administrador pasa a Contador): el despachador descarta el trabajo (acceso_retirado) y el envío queda huérfano", async () => {
    const admin2 = await S.v.b.c.p.b.miembro(S.E.tenantId, "admin");
    const l = await S.listo();
    const { jobId } = await S.enviarOk(admin2 as Actor, l);
    await S.X.sql("update membresia set rol = 'contador' where tenant_id = $1 and usuario_id = $2", [S.E.tenantId, admin2.id]);
    const f = await despachar(jobId);
    expect([f.estado, f.motivo]).toEqual(["cancelado", "acceso_retirado"]); // lo que hace 008/030 (precondición del ataque)
    await sinCallejon(l);
  });

  it("ADV-3 · el cliente se archiva con un envío `pendiente`: o archivar es 409, o el envío no queda huérfano cuando el despachador descarta el trabajo", async () => {
    const l = await S.listo();
    const { jobId } = await S.enviarOk(S.dueno, l);
    const a = await S.v.llamar(S.dueno, "POST", `/clientes/${l.c.id}/archivar`, {});
    if (a.status >= 400) return; // archivar se niega con un envío en curso: el ataque no prospera
    const f = await despachar(jobId);
    expect(f.estado).toBe("cancelado");
    await S.v.llamar(S.dueno, "POST", `/clientes/${l.c.id}/reactivar`, {});
    expect(await huerfanos(l.c.id), "archivar dejó el envío no final sin trabajo; al reactivar sigue bloqueado").toEqual([]);
  });

  it("ADV-4 · la credencial `sire_api` pasa a inválida después de confirmar (p. ej. una descarga de 041 la rechazó): el despachador cancela el trabajo y el envío queda huérfano", async () => {
    const l = await S.listo();
    const { jobId } = await S.enviarOk(S.dueno, l);
    const previo = (await S.X.sql("select estado from credencial where cliente_id = $1 and tipo = 'sire_api'", [l.c.id]))[0].estado;
    await S.X.sql("update credencial set estado = 'invalida', estado_motivo = 'credencial_invalida' where cliente_id = $1 and tipo = 'sire_api'", [l.c.id]);
    const f = await despachar(jobId);
    expect([f.estado, f.motivo]).toEqual(["cancelado", "credencial_invalida"]);
    // El usuario corrige la credencial: aun así nada vuelve a encolar el envío.
    await S.X.sql("update credencial set estado = $2, estado_motivo = null where cliente_id = $1 and tipo = 'sire_api'", [l.c.id, previo]);
    await sinCallejon(l);
  });

  it.each([
    ["error", "credencial_invalida"], // ErrorCredencial al pedir el token (D-20: se propaga, 008 no reintenta)
    ["error", "sunat_no_responde"], // transitorios previos a `subiendo` hasta agotar los intentos
  ] as const)(
    "ADV-5 · el trabajo de escritura termina %s/%s ANTES de `subiendo` (envío aún `pendiente`): el envío no puede quedar sin salida",
    async (estado, motivo) => {
      const l = await S.listo();
      const { jobId } = await S.enviarOk(S.dueno, l);
      await worker.withTenant({ tenantId: S.E.tenantId }, async (tx) => {
        expect(await transicionar(tx, jobId, "en_cola", "ejecutando")).toBe(true);
        expect(await transicionar(tx, jobId, "ejecutando", estado, { motivo })).toBe(true);
      });
      await sinCallejon(l);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe("CA-10 / D-23 · sin avisos intermedios (desvío 4 de T10b: las escrituras se encolan `interactivo`)", () => {
  it("ADV-6 · el trabajo de subida termina con el envío `en_proceso`: el creador NO recibe `trabajo_terminado` (el envío no terminó)", async () => {
    const l = await S.listo();
    const { envioId, jobId } = await S.enviarOk(S.dueno, l);
    await worker.withTenant({ tenantId: S.E.tenantId }, async (tx) => {
      await transicionar(tx, jobId, "en_cola", "ejecutando");
      await tx.query("select public.envio_sire_transicionar($1, 'subiendo', null, null, null, null)", [envioId]);
      await tx.query("select public.envio_sire_transicionar($1, 'en_proceso', '01', 'T' || $2, now() + interval '5 seconds', null)", [
        envioId,
        randomUUID().slice(0, 8),
      ]);
      await transicionar(tx, jobId, "ejecutando", "completado", { resultado: { envioId, estado: "en_proceso" } });
    });
    const avisos = await S.X.sql("select tipo, params from notificacion where tenant_id = $1 and usuario_id = $2 and trabajo_id = $3", [
      S.E.tenantId,
      S.dueno.id,
      jobId,
    ]);
    expect(avisos, "aviso «trabajo terminado» con el envío todavía en proceso en SUNAT").toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe("P-5 / R-5 · el permiso se mira al confirmar, no solo al preparar", () => {
  it("ADV-7 · Administrador prepara, lo bajan a Contador y confirma con su confirmación: 403 y sin envío ni trabajo", async () => {
    const adm = (await S.v.b.c.p.b.miembro(S.E.tenantId, "admin")) as Actor;
    const l = await S.listo();
    const prep = await S.prepararOk(adm, l);
    await S.X.sql("update membresia set rol = 'contador' where tenant_id = $1 and usuario_id = $2", [S.E.tenantId, adm.id]);
    const r = await S.confirmar(adm, l, S.cuerpoConfirmar(prep, l));
    expect([403, 404], r.text).toContain(r.status); // 404: el Contador no tiene el cliente asignado (012b D9)
    expect(await S.X.enviosDe(l.c.id)).toEqual([]);
  });

  it("ADV-8 · Administrador prepara y lo dan de baja del estudio: su confirmación ya no sirve (401/403/404) y sin envío", async () => {
    const adm = (await S.v.b.c.p.b.miembro(S.E.tenantId, "admin")) as Actor;
    const l = await S.listo();
    const prep = await S.prepararOk(adm, l);
    await S.X.sql("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [S.E.tenantId, adm.id]);
    const r = await S.confirmar(adm, l, S.cuerpoConfirmar(prep, l));
    expect([401, 403, 404], r.text).toContain(r.status);
    expect(await S.X.enviosDe(l.c.id)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe("D-11 · GET /acceso/escritura-sire no lee la bandera de otro estudio", () => {
  it("ADV-9 · X-Estudio de un estudio ajeno (F encendida, E apagada): nunca devuelve la de F", async () => {
    await S.X.bandera(S.F.tenantId, true);
    await S.X.bandera(S.E.tenantId, false);
    const r = await S.v.llamar({ ...S.dueno, tenantId: S.F.tenantId }, "GET", "/acceso/escritura-sire");
    expect(r.body?.habilitada === true, r.text).toBe(false);
    expect([403, 404, 409], r.text).toContain(r.status); // 409 estudio_desfasado: convención de 005
  });

  it("ADV-10 · miembro activo en E y dado de baja en F, con X-Estudio F: 403/404, sin la bandera de F", async () => {
    const m = (await S.v.b.c.p.b.miembro(S.E.tenantId, "contador")) as Actor;
    await S.X.sql("insert into membresia (tenant_id, usuario_id, rol, desactivada_en) values ($1, $2, 'admin', now())", [S.F.tenantId, m.id]);
    await S.X.bandera(S.F.tenantId, true);
    const r = await S.v.llamar({ ...m, tenantId: S.F.tenantId }, "GET", "/acceso/escritura-sire");
    expect(r.body?.habilitada === true, r.text).toBe(false);
    expect([401, 403, 404, 409], r.text).toContain(r.status);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe("P-5 · verificar exige sire.enviar", () => {
  it("ADV-11 · el Contador asignado (ve el cliente, sin sire.enviar) no puede verificar un incierto: 403 y sin trabajo", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "incierto" });
    const r = await S.verificar(S.contador, l, id);
    expect(r.status, r.text).toBe(403);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });
});
