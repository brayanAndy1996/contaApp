// Spec 033 (T3, rojo; CA-10): `catalogo_senales` con 200 estudios con plan pagado vigente, cada uno con 20 proveedores confirmados en
// 021 (regla viva + confirmacion) y 20 correcciones R-ISC/R-ICB, responde en menos de 2 s y con las celdas esperadas (cada RUC en los
// 200 estudios: n = 200). Siembra masiva con el superusuario y `session_replication_role = replica` (sin disparadores de auditoria);
// la limpieza de acceso-soporte borra toda tabla con tenant_id de los estudios. Hasta T9-T10 falla por tabla o funcion inexistente.
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import { cod, deRucs, EscenarioCatalogo, filas, llamar, SQL } from "./catalogo-global-soporte";

const ESTUDIOS = 200;
const RUCS = 20;
const LIMITE_MS = 2000;

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let adm: { id: string; token: Buffer };
let rucs: string[];

beforeAll(async () => {
  admin = abrirAdmin(4);
  app = abrirApp(2);
  ec = new EscenarioCatalogo(admin);
  adm = await ec.administrador();
  rucs = Array.from({ length: RUCS }, () => ec.rucNuevo());
  const plan = await ec.planDe("99.00");
  const usuario = await ec.usuarioDe(await ec.estudioCon());
  const tenants = Array.from({ length: ESTUDIOS }, () => randomUUID());
  ec.ea.estudios.push(...tenants);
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
       select t, '2' || lpad((row_number() over ())::text, 10, '0'), 'Cliente 033 rend' from unnest($1::uuid[]) t`,
      [tenants],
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
}, 120_000);
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
}, 120_000);

describe("CA-10 · senales con 200 estudios", () => {
  it(`responde en menos de ${LIMITE_MS} ms con n = ${ESTUDIOS} por cada RUC y senal sembrados`, async () => {
    expect(cod(await llamar(app, SQL.senales, [adm.token])), "calentamiento").toBe("ok");
    const t0 = performance.now();
    const r = await llamar(app, SQL.senales, [adm.token]);
    const ms = performance.now() - t0;
    const mias = deRucs(filas(r), rucs);
    expect(mias, "dos celdas por RUC: su destino y su correccion").toHaveLength(RUCS * 2);
    expect(mias.every((x) => Number(x.n) === ESTUDIOS)).toBe(true);
    expect(ms, `catalogo_senales tardo ${Math.round(ms)} ms`).toBeLessThan(LIMITE_MS);
  });
});
