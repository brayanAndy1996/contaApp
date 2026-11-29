// Spec 037 · T3 (rojo hasta T9) · D-5, D-7, CA-7: tras purgar A, TODA su auditoria (cliente_id = A o entidad_id = A, tambien la de
// hace > 5 años y la que escriben los triggers durante el borrado) queda con datos = {"anonimizado": true}; accion, actor, fecha e ids
// quedan; estan `cliente.eliminacion_solicitada`, `…_cancelada` y `cliente.eliminado` con actor; ningun RUC, razon social ni centinela
// de A en la auditoria del estudio; B (mismo estudio) y F (otro estudio) intactos. Contrato en `cliente-eliminacion-soporte.ts`.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  cod,
  ejecutar,
  hashDe,
  huellas,
  jsonDe,
  sinCentinelas,
  texto,
  type ClienteSembrado,
  type ContappDb,
  type Huella,
} from "./cliente-eliminacion-soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string;
let F: string;
let d1: string;
let d2: string;
let A: ClienteSembrado;
let B: ClienteSembrado;
let C: ClienteSembrado;

const COLUMNAS_FIJAS = "id, tenant_id, ocurrida_en, actor_tipo, usuario_id, trabajo_id, accion, cliente_id, entidad, entidad_id";
let fijasAntes: unknown[];
let audB: Huella;
let audF: Huella;
let teniaCentinelas: string[];

beforeAll(async () => {
  admin = abrirAdmin(6);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 3);
  worker = ep.db("contapp_worker", 2);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  d1 = await ep.dueno(E);
  d2 = await ep.dueno(E);
  A = await ep.clienteCompleto(E);
  B = await ep.sembrar(E);
  C = await ep.sembrar(F);
  const comoDueno = (u: string, sql: string, v: unknown[]) => ejecutar(backend, { tenantId: E, userId: u }, sql, v);
  // d1 solicita, d2 cancela, d1 vuelve a solicitar; vence y el worker purga.
  for (const [u, sql, v] of [
    [d1, SQL.solicitar, [A.id, A.ruc]],
    [d2, SQL.cancelar, [A.id]],
    [d1, SQL.solicitar, [A.id, A.ruc]],
  ] as const) {
    const r = await comoDueno(u, sql, [...v]);
    expect(cod(r), texto(r)).toBe("ok");
  }
  await ep.vencer(A.id);
  const t = (await admin.query(`select datos::text as t from auditoria where tenant_id = $1`, [E])).rows.map((x) => x.t).join(" ");
  teniaCentinelas = sinCentinelas(t, A);
  fijasAntes = (await admin.query(`select ${COLUMNAS_FIJAS} from auditoria where cliente_id = $1 or entidad_id = $1 order by id`, [A.id]))
    .rows;
  audB = (await huellas(admin, B.id, ["auditoria"])).auditoria!;
  audF = await hashDe(admin, "select * from auditoria where tenant_id = $1", [F]);
  const r = await ejecutar(worker, { tenantId: E }, SQL.purgar, [A.id]);
  expect(cod(r), texto(r)).toBe("ok");
  expect(jsonDe(r).estado).toBe("purgada");
}, 240_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

describe("CA-7 · auditoria de A anonimizada", () => {
  it("la siembra tenia el RUC y la razon social de A en la auditoria (sanidad)", () => {
    expect(teniaCentinelas).toContain(A.ruc);
    expect(teniaCentinelas).toContain(A.razonSocial);
  });

  it("toda fila con cliente_id = A o entidad_id = A tiene datos = {\"anonimizado\": true} (la reciente, la que solo lo nombra por entidad_id y la de hace 6 años)", async () => {
    const filas = await ep.auditoriaDe(A.id);
    expect(filas.length).toBeGreaterThanOrEqual(fijasAntes.length + 1);
    for (const f of filas) expect(f.datos, `${f.accion} ${f.id}`).toEqual({ anonimizado: true });
    const ids = filas.map((f) => f.id);
    for (const id of [A.auditoria.conCliente, A.auditoria.porEntidad, A.auditoria.vieja]) expect(ids).toContain(id);
  });

  it("accion, actor, fecha e ids de las filas que ya existian no cambian (ninguna se borra)", async () => {
    const despues = (
      await admin.query(`select ${COLUMNAS_FIJAS} from auditoria where id = any($1::uuid[]) order by id`, [
        (fijasAntes as { id: string }[]).map((x) => x.id),
      ])
    ).rows;
    expect(despues).toEqual(fijasAntes);
  });

  it("quedan las tres acciones con actor: solicitada (d1) x2, cancelada (d2) y un solo cliente.eliminado (actor = quien solicito)", async () => {
    const filas = await ep.auditoriaDe(A.id);
    const de = (accion: string) => filas.filter((f) => f.accion === accion).map((f) => [f.actor_tipo, f.usuario_id]);
    expect(de("cliente.eliminacion_solicitada")).toEqual([
      ["usuario", d1],
      ["usuario", d1],
    ]);
    expect(de("cliente.eliminacion_cancelada")).toEqual([["usuario", d2]]);
    expect(de("cliente.eliminado")).toEqual([["usuario", d1]]);
    const eliminado = filas.find((f) => f.accion === "cliente.eliminado");
    expect([eliminado.entidad, eliminado.entidad_id]).toEqual(["cliente", A.id]);
  });

  it("las filas que escribieron los triggers durante el borrado (p. ej. asignacion.quitada) tambien quedan anonimizadas", async () => {
    const nuevas = (await ep.auditoriaDe(A.id)).filter((f) => !(fijasAntes as { id: string }[]).some((x) => x.id === f.id));
    expect(nuevas.map((f) => f.accion)).toContain("cliente.eliminado");
    for (const f of nuevas) expect(f.datos, f.accion).toEqual({ anonimizado: true });
  });

  it("ningun RUC, razon social ni centinela de credencial de A en ninguna fila de auditoria del estudio", async () => {
    const t = (await admin.query("select datos::text as t from auditoria where tenant_id = $1", [E])).rows.map((x) => x.t).join(" ");
    expect(sinCentinelas(t, A)).toEqual([]);
  });

  it("ni en las notificaciones del estudio (la de completada va sin cliente_id ni RUC)", async () => {
    const t = (await admin.query("select params::text as t from notificacion where tenant_id = $1", [E])).rows.map((x) => x.t).join(" ");
    expect(sinCentinelas(t, A)).toEqual([]);
  });

  it("la auditoria de B (mismo estudio) y la de todo F quedan iguales", async () => {
    expect((await huellas(admin, B.id, ["auditoria"])).auditoria).toEqual(audB);
    expect(await hashDe(admin, "select * from auditoria where tenant_id = $1", [F])).toEqual(audF);
    expect(C.tenantId).toBe(F);
  });
});
