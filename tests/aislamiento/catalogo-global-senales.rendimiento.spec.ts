// Spec 033 (T3, rojo; CA-10): `catalogo_senales` con 200 estudios con plan pagado vigente, cada uno con 20 proveedores confirmados en
// 021 (regla viva + confirmacion) y 20 correcciones R-ISC/R-ICB, devuelve las celdas esperadas (cada RUC en los 200 estudios: n = 200)
// y escala de forma lineal. El rendimiento se prueba por RAZON DE ESCALA, nunca con un tope de reloj: se mide el tiempo de ejecucion en BD
// (clock_timestamp() dentro de la transaccion, minimo de varias corridas) con K = 50 y con 4K = 200 estudios, y se exige
// t(4K) / t(K) <= UMBRAL_RAZON. Crecimiento lineal daria ~4; el umbral deja holgura de ruido y descarta crecimiento cuadratico (~16).
// Evidencia del umbral: 3 corridas contra contapp_033t17 (ver el valor medido en el comentario de UMBRAL_RAZON).
// Siembra masiva con el superusuario y `session_replication_role = replica` (sin disparadores de auditoria); la limpieza de
// acceso-soporte borra toda tabla con tenant_id de los estudios. Hasta T9-T10 falla por tabla o funcion inexistente.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  cod,
  deRucs,
  EscenarioCatalogo,
  filas,
  llamar,
  SQL,
  tenantDeSesion,
} from "./catalogo-global-soporte";

const K = 50;
const ESTUDIOS = 200; // 4K
const RUCS = 20;
const CORRIDAS = 7;
// Razon maxima aceptada t(4K) / t(K). Lineal = 4; cuadratico = 16. Medido en 3 corridas (K = 50, 4K = 200): 4,45 / 4,31 / 4,43
// (t(50) ~ 5,2-5,8 ms, t(200) ~ 23-26 ms). Umbral 5,5 = ~1,25x la peor razon medida y ~1,4x lo lineal: tolera ruido y detecta O(n^2).
const UMBRAL_RAZON = 5.5;

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let adm: { id: string; token: Buffer };
let rucs: string[];
let plan: string;
let usuario: string;
let sembrados = 0;

/** Siembra `n` estudios mas (con `RUCS` proveedores y correcciones cada uno); los RUC de cliente no se repiten entre tandas. */
async function sembrar(n: number): Promise<void> {
  const tenants = Array.from({ length: n }, () => randomUUID());
  ec.ea.estudios.push(...tenants);
  const base = sembrados;
  sembrados += n;
  const c = await admin.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query(
      `insert into tenant (id, nombre) select t, 'Estudio 033 rend ' || t::text from unnest($1::uuid[]) t`,
      [tenants],
    );
    await c.query(
      `insert into suscripcion (tenant_id, plan_id, estado, prueba_vence_en, rucs_extra_contratados)
       select t, $2, 'activa', null, 0 from unnest($1::uuid[]) t`,
      [tenants, plan],
    );
    await c.query(
      `insert into cliente (tenant_id, ruc, razon_social)
       select t, '2' || lpad(($2::int + row_number() over ())::text, 10, '0'), 'Cliente 033 rend' from unnest($1::uuid[]) t`,
      [tenants, base],
    );
    await c.query(
      `insert into regla_aprendida (tenant_id, cliente_id, doc_tipo, doc_numero, destino, activa, version, periodo_aprendido,
                                    creada_por, actualizada_por)
       select k.tenant_id, k.id, '6', r, (array['DG','DGNG','DNG'])[1 + (abs(hashtext(r)) % 3)], true, 1, '202609', $3, $3
         from cliente k cross join unnest($2::text[]) r where k.tenant_id = any($1::uuid[])`,
      [tenants, rucs, usuario],
    );
    await c.query(
      `insert into regla_confirmacion (tenant_id, regla_id, cliente_id, ruc_proveedor, destino, origen)
       select a.tenant_id, a.id, a.cliente_id, a.doc_numero, a.destino, o
         from regla_aprendida a cross join unnest(array['recordar','aceptada']) o where a.tenant_id = any($1::uuid[])`,
      [tenants],
    );
    await c.query(
      `insert into correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal)
       select k.tenant_id, k.id, gen_random_uuid(), r, case when abs(hashtext(r)) % 2 = 0 then 'R-ISC' else 'R-ICB' end
         from cliente k cross join unnest($2::text[]) r where k.tenant_id = any($1::uuid[])`,
      [tenants, rucs],
    );
    await c.query("COMMIT");
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release(true);
  }
  await admin.query("analyze regla_confirmacion; analyze regla_aprendida; analyze suscripcion");
  await admin.query("analyze correccion_confirmacion").catch(() => undefined);
}

/** Tiempo de ejecucion en BD (ms) de `catalogo_senales`, medido con clock_timestamp() dentro de la transaccion; minimo de CORRIDAS. */
async function msEnBd(): Promise<number> {
  const c = await app.connect();
  const ms: number[] = [];
  try {
    for (let i = 0; i < CORRIDAS + 1; i++) {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      const t0 = Number((await c.query("select extract(epoch from clock_timestamp()) * 1000 as t")).rows[0].t);
      await c.query(SQL.senales, [adm.token]);
      const t1 = Number((await c.query("select extract(epoch from clock_timestamp()) * 1000 as t")).rows[0].t);
      await c.query("COMMIT");
      if (i > 0) ms.push(t1 - t0); // la primera corrida es de calentamiento
    }
  } finally {
    c.release();
  }
  return Math.min(...ms);
}

beforeAll(async () => {
  admin = abrirAdmin(4);
  app = abrirApp(2);
  ec = new EscenarioCatalogo(admin);
  adm = await ec.administrador();
  rucs = Array.from({ length: RUCS }, () => ec.rucNuevo());
  plan = await ec.planDe("99.00");
  usuario = await ec.usuarioDe(await ec.estudioCon());
}, 120_000);
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
}, 120_000);

describe("CA-10 · senales con 200 estudios", () => {
  it(`escala de forma lineal de ${K} a ${ESTUDIOS} estudios y devuelve n = ${ESTUDIOS} por cada RUC y senal sembrados`, async () => {
    await sembrar(K);
    expect(cod(await llamar(app, SQL.senales, [adm.token])), "calentamiento").toBe("ok");
    const tK = await msEnBd();
    await sembrar(ESTUDIOS - K);
    const cpu0 = process.cpuUsage();
    const r = await llamar(app, SQL.senales, [adm.token]);
    const cpuCliente = process.cpuUsage(cpu0);
    const t4K = await msEnBd();

    const mias = deRucs(filas(r), rucs);
    expect(mias, "dos celdas por RUC: su destino y su correccion").toHaveLength(RUCS * 2);
    expect(mias.every((x) => Number(x.n) === ESTUDIOS)).toBe(true);

    const razon = t4K / Math.max(tK, 0.05); // 0,05 ms: suelo contra division por una medida de resolucion
    console.info(
      `[033 rend] t(${K}) = ${tK.toFixed(2)} ms, t(${ESTUDIOS}) = ${t4K.toFixed(2)} ms, razon = ${razon.toFixed(2)}, ` +
        `CPU cliente = ${((cpuCliente.user + cpuCliente.system) / 1000).toFixed(1)} ms`,
    );
    expect(razon, `t(${ESTUDIOS})/t(${K}) = ${razon.toFixed(2)}`).toBeLessThanOrEqual(UMBRAL_RAZON);

    const c = await app.connect();
    try {
      expect(await tenantDeSesion(c), "app.tenant_id restaurado").toBe("");
    } finally {
      c.release();
    }
  }, 120_000);
});
