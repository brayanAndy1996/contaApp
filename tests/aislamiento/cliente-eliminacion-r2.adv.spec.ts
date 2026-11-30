/* eslint-disable @typescript-eslint/no-explicit-any -- filas de pg sin tipar, como el resto del soporte de aislamiento */
// Spec 037 · T17 · ronda adversarial 2 (BD). Ataques sobre lo corregido en T16 (0096: purga de `gnd_ciiu` por RUC; inventario D-6 de
// `inventarioDetalle`) y su vecindad, con los roles REALES y el superusuario solo para sembrar, mover fechas y mirar. Cada rojo es un
// hallazgo (ver el informe de T17): no se debilita.
//   R2-1  gnd_ciiu: la purga de A en E borra (E, RUC de A) aunque ese RUC sea proveedor de B en E (solo caché: la compra de B queda) y
//         deja (F, RUC de A) y (E, otro RUC).
//   R2-2  gnd_ciiu con RLS: con app.tenant_id de otro estudio ni el worker ni el purgador ven ni borran las filas de E.
//   R2-3  barrido por id tras el flujo real (solicitar → cancelar → solicitar → vencer → purgar): fuera de las tablas conservadas ninguna
//         fila de ningún esquema lleva el id de A ni el de su credencial; en ninguna (tampoco las conservadas) su RUC, razón social o
//         centinela.
//   R2-4  inventario D-6: variantes de columna/relación que todavía le escapan (cliente_id text, ruc bigint/numeric, "RUC" en
//         mayúsculas, jsonb de clientes, vista materializada) frente a las que sí ve (otro esquema, particionada con FK compuesta).
//   R2-5  trabajo en vuelo tras la purga: un ejecutor cuyo arriendo venció (el reconciliador lo deja `error/interrumpido`) sigue
//         corriendo y, tras la purga, vuelve a guardar el CIIU del RUC de A (obtener-xml → asegurarCiiu); nada lo vuelve a purgar.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  cod,
  ejecutar,
  jsonDe,
  texto,
  type ClienteSembrado,
  type ContappDb,
} from "./cliente-eliminacion-soporte";
import { PURGADOR, enRol, sinClasificar } from "./cliente-purga-soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string;
let F: string;
let d1: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 3);
  worker = ep.db("contapp_worker", 3);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  d1 = await ep.dueno(E);
}, 240_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

const solicitar = (c: { id: string; ruc: string }, tenantId = E, userId = d1) =>
  ejecutar(backend, { tenantId, userId }, SQL.solicitar, [c.id, c.ruc]);

async function vencido(tenantId = E, userId = d1): Promise<ClienteSembrado> {
  const a = await ep.clienteCompleto(tenantId);
  const r = await solicitar(a, tenantId, userId);
  expect(cod(r), texto(r)).toBe("ok");
  await ep.vencer(a.id);
  return a;
}

const purgar = async (clienteId: string, tenantId = E): Promise<string> => {
  const r = await ejecutar(worker, { tenantId }, SQL.purgar, [clienteId]);
  return r.ok ? String(jsonDe(r)?.estado) : `error ${texto(r)}`;
};

const ciiu = async (tenantId: string, ruc: string): Promise<number> =>
  Number((await admin.query("select count(*)::int as n from gnd_ciiu where tenant_id = $1 and ruc = $2", [tenantId, ruc])).rows[0].n);

const otroRuc = (): string => `20${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

// =================================================================================================
describe("R2-1 · gnd_ciiu: solo la clave (estudio, RUC del cliente purgado)", () => {
  it("borra (E, RUC de A) aunque sea proveedor de B en E; quedan (F, RUC de A), (E, otro RUC) y la compra de B a ese RUC", async () => {
    const A = await vencido();
    const B = await ep.sembrar(E);
    const kB = await ep.compra(E, B, { docNumero: A.ruc, razonSocial: "PROVEEDOR ES A" });
    const otro = otroRuc();
    await admin.query("insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711') on conflict do nothing", [F, A.ruc]);
    await admin.query("insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711') on conflict do nothing", [E, otro]);
    expect(await ciiu(E, A.ruc), "sanidad: la siembra deja la caché del RUC de A en E").toBe(1);

    expect(await purgar(A.id)).toBe("purgada");

    expect(await ciiu(E, A.ruc), "la caché del RUC de A en E").toBe(0);
    expect(await ciiu(F, A.ruc), "el mismo RUC en otro estudio no se toca").toBe(1);
    expect(await ciiu(E, otro), "otro RUC del mismo estudio no se toca").toBe(1);
    expect(await ciiu(E, B.ruc), "la caché del RUC de B queda").toBe(1);
    const k = await admin.query("select count(*)::int as n from compra where id = $1 and doc_numero = $2", [kB.id, A.ruc]);
    expect(k.rows[0].n, "la compra de B al RUC de A queda").toBe(1);
  }, 120_000);
});

// =================================================================================================
describe("R2-2 · gnd_ciiu con RLS por app.tenant_id", () => {
  it("con el estudio F el worker y el purgador no ven ni borran (E, RUC); sin estudio, nada", async () => {
    const ruc = otroRuc();
    await admin.query("insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711'), ($3, $2, '4712')", [E, ruc, F]);
    for (const rol of ["contapp_worker", "contapp_backend", PURGADOR]) {
      await enRol(admin, rol, { tenantId: F, clientePurga: null, purgaModo: "cliente" }, async (s) => {
        const ver = await s.q("select tenant_id::text as t from public.gnd_ciiu where ruc = $1", [ruc]);
        expect(ver.ok ? ver.rows.map((x) => x.t) : ver.code, `${rol} ve`).toEqual([F]);
        const borrarE = await s.q("delete from public.gnd_ciiu where tenant_id = $1 and ruc = $2", [E, ruc]);
        expect(borrarE.ok ? borrarE.filas : borrarE.code, `${rol} borra la de E`).not.toBe(1);
      });
      await enRol(admin, rol, {}, async (s) => {
        const ver = await s.q("select count(*)::int as n from public.gnd_ciiu where ruc = $1", [ruc]);
        expect(ver.ok ? ver.rows[0].n : ver.code, `${rol} sin estudio`).not.toBe(2);
        expect(ver.ok ? ver.rows[0].n : 0, `${rol} sin estudio`).toBe(0);
      });
    }
    expect(await ciiu(E, ruc)).toBe(1);
    expect(await ciiu(F, ruc)).toBe(1);
  });
});

// =================================================================================================
/** Tablas base y vistas materializadas de todos los esquemas que no son del sistema, con si tienen tenant_id. */
async function relaciones(): Promise<{ tabla: string; conTenant: boolean }[]> {
  const r = await admin.query(
    `select format('%I.%I', n.nspname, c.relname) as tabla,
            exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as con_tenant
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'm') and n.nspname not in ('information_schema', 'drizzle') and n.nspname !~ '^pg_'
      order by 1`,
  );
  return r.rows.map((f: any) => ({ tabla: String(f.tabla), conTenant: Boolean(f.con_tenant) }));
}

const CONSERVADAS = new Set(["public.auditoria", "public.auditoria_descifrado", "public.cliente_eliminacion"]);

describe("R2-3 · barrido por id y por texto tras el flujo real", () => {
  it("fuera de las conservadas nada lleva el id de A ni el de su credencial; en ninguna su RUC, razón social ni centinela", async () => {
    const A = await ep.clienteCompleto(E);
    expect(cod(await solicitar(A))).toBe("ok");
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.cancelar, [A.id]))).toBe("ok");
    expect(cod(await solicitar(A))).toBe("ok");
    await ep.vencer(A.id);
    expect(await purgar(A.id)).toBe("purgada");
    expect(cod(await ejecutar(worker, { tenantId: E }, SQL.archivos, [A.id]))).toBe("ok");

    const ids = [A.id, A.credencialId];
    const textos = [A.ruc, A.razonSocial, A.centinela];
    const hallazgos: string[] = [];
    for (const { tabla, conTenant } of await relaciones()) {
      const agujas = CONSERVADAS.has(tabla) ? textos : [...ids, ...textos];
      const cols = agujas.map((_, i) => `count(*) filter (where strpos(x::text, $${i + 1}) > 0)::int as a${i}`).join(", ");
      const donde = conTenant ? `where x.tenant_id = $${agujas.length + 1}::uuid` : "";
      const q = await admin.query(`select ${cols} from ${tabla} x ${donde}`, conTenant ? [...agujas, E] : agujas);
      agujas.forEach((ag, i) => {
        const n = Number(q.rows[0][`a${i}`]);
        if (n > 0) hallazgos.push(`${tabla}:${ag === A.id ? "id" : ag === A.credencialId ? "credencial" : ag === A.ruc ? "ruc" : ag === A.razonSocial ? "razon" : "centinela"}=${n}`);
      });
    }
    expect(hallazgos, "restos de A tras la purga").toEqual([]);
  }, 180_000);
});

// =================================================================================================
describe("R2-4 · inventario D-6: variantes que nombran a un cliente", () => {
  it("toda relación nueva que guarda ids o RUC de clientes sale sin clasificar (aquí: ninguna escapa)", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      const ddl: Record<string, string> = {
        adv037_cliente_texto: "create table public.adv037_cliente_texto (tenant_id uuid not null, cliente_id text not null)",
        adv037_ruc_bigint: "create table public.adv037_ruc_bigint (tenant_id uuid not null, ruc bigint not null)",
        adv037_ruc_numeric: "create table public.adv037_ruc_numeric (tenant_id uuid not null, ruc numeric(11, 0) not null)",
        adv037_ruc_mayusculas: `create table public.adv037_ruc_mayusculas (tenant_id uuid not null, "RUC" char(11) not null)`,
        adv037_clientes_jsonb: "create table public.adv037_clientes_jsonb (tenant_id uuid not null, clientes jsonb not null)",
        adv037_mv: "create materialized view public.adv037_mv as select tenant_id, id as cliente_id, ruc, razon_social from public.cliente",
        // Las que el inventario sí debe ver (sanidad).
        "interno.adv037_ruc": "create table interno.adv037_ruc (tenant_id uuid not null, ruc text not null)",
        adv037_part: `create table public.adv037_part (tenant_id uuid not null, cli uuid not null,
                        foreign key (tenant_id, cli) references public.cliente (tenant_id, id)) partition by list (tenant_id)`,
      };
      for (const sql of Object.values(ddl)) await c.query(sql);
      await c.query(`create table public.adv037_part_e partition of public.adv037_part for values in ('${E}')`);
      const sin = new Set(await sinClasificar(c));
      expect([...sin].filter((t) => t === "interno.adv037_ruc" || t === "adv037_part"), "sanidad").toEqual([
        "adv037_part",
        "interno.adv037_ruc",
      ]);
      const escapan = Object.keys(ddl).filter((t) => !sin.has(t));
      expect(escapan, "relaciones con ids o RUC de clientes que el inventario D-6 no ve").toEqual([]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
  });
});

// =================================================================================================
describe("R2-5 · un trabajo de A que sigue corriendo tras la purga", () => {
  it("el ejecutor con el arriendo vencido (reconciliado a error/interrumpido) guarda el CIIU del RUC de A tras purgar: no debe quedar", async () => {
    const A = await vencido();
    const job = await ep.job(E, A, { estado: "ejecutando", tipo: "compras.obtener_xml", cola: "xml", canal: "ninguno" });
    expect(await purgar(A.id), "con el trabajo ejecutando la purga espera").toBe("esperando");

    // El reconciliador (packages/queue/src/reconciliador.ts): sin `ejec:{jobId}` vivo, `ejecutando` → `error`/`interrumpido`, aunque el
    // proceso del procesador (latido caído) siga vivo. Ahora la purga avanza.
    await admin.query(
      "update job_registro set estado = 'error', motivo = 'interrumpido', terminado_en = now(), actualizado_en = now() where id = $1",
      [job],
    );
    expect(await purgar(A.id)).toBe("purgada");
    expect(await ciiu(E, A.ruc)).toBe(0);

    // El procesador zombi de A llega a `asegurarCiiu(…, [proveedor, RUC del cliente])` (obtener-xml.ts): con el rol del worker.
    const g = await ejecutar(worker, { tenantId: E }, "select public.gnd_ciiu_guardar($1::jsonb) as n", [
      JSON.stringify([{ ruc: A.ruc, ciiu: "4711" }]),
    ]);
    expect(cod(g), texto(g)).toBe("ok");
    // La corrida siguiente ya no vuelve sobre A (purgada); el RUC de A queda en la caché del estudio sin fecha de fin.
    expect(await purgar(A.id)).toBe("ya_purgada");
    expect(await ciiu(E, A.ruc), "RUC de A en gnd_ciiu de E después de la purga").toBe(0);
  }, 120_000);
});
