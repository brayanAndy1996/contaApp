// 075 · T13 · ronda adversarial de 0117 contra la BD real (CA-2, CA-3, CA-5, CA-6). Necesita DATABASE_URL y MIGRATIONS_DATABASE_URL.
// Ataques a la guarda `cliente_lectura_buzon_guarda` (solo BEFORE UPDATE): INSERT del worker con la casilla ya activa, upsert,
// la excepción de la FK `on delete set null` usada por el dueño de la tabla para activar, y activación sin auditoría.
import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type ContappDb, type Tx } from "../client";
import { candidatosAperturaBuzon, fijarLecturaCompleta, leerLecturaCompleta } from "./lectura-completa";
import { abrirAdmin, abrirBackend, exigirEntorno, sembrarEstudio, type Estudio } from "./soporte-prueba";

let admin: Pool;
let back: ContappDb;
let worker: ContappDb;
let A: Estudio;

beforeAll(async () => {
  exigirEntorno();
  admin = abrirAdmin();
  back = abrirBackend();
  worker = createDb({ rolApp: "contapp_worker", poolMax: 2 });
  A = await sembrarEstudio(admin, { clientes: 2, semilla: 7513 });
}, 120_000);

afterAll(async () => {
  await admin?.query("delete from cliente where razon_social like 'ADV 075 %'").catch(() => undefined);
  await A?.limpiar().catch(() => undefined);
  await back?.close();
  await worker?.close();
  await admin?.end();
});

const comoWorker = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
  worker.withTenant({ tenantId: A.tenantId, userId: A.dueno.id }, fn);
const comoBackend = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
  back.withTenant({ tenantId: A.tenantId, userId: A.dueno.id }, fn);

const rucNuevo = (): string =>
  `2${String(parseInt(randomBytes(5).toString("hex"), 16)).padStart(10, "0").slice(-10)}`;

async function estado(id: string): Promise<{ completa: boolean } | undefined> {
  const r = await admin.query("select buzon_lectura_completa as completa from cliente where id = $1", [id]);
  return r.rows[0];
}

async function auditoriaLectura(id: string): Promise<string[]> {
  const r = await admin.query(
    "select accion from auditoria where cliente_id = $1 and accion like 'buzon.lectura%' order by ocurrida_en, id",
    [id],
  );
  return r.rows.map((f) => f.accion as string);
}

describe("075 ADV · 0117 · la casilla no nace activa por la puerta de atrás", () => {
  // DEFECTO (media): la guarda es solo BEFORE UPDATE y contapp_worker tiene INSERT en `cliente` (0002:38, también en las
  // columnas nuevas). El worker puede crear un cliente YA autorizado: la revisión abriría y marcaría leídos sus no leídos sin
  // que nadie del estudio marcara la casilla, y sin auditoría `buzon.lectura_activada`. Plan 075: «solo contapp_backend cambia
  // esas 3 columnas».
  it("el worker NO puede insertar un cliente con buzon_lectura_completa = true (42501) y nada queda autorizado", async () => {
    const id = randomUUID();
    const intento = comoWorker((tx) =>
      tx.query(
        `insert into cliente (id, tenant_id, ruc, razon_social, buzon_lectura_completa, buzon_lectura_en)
         values ($1, $2, $3, 'ADV 075 worker', true, now())`,
        [id, A.tenantId, rucNuevo()],
      ),
    );
    const error = await intento.then(
      () => null,
      (e: { code?: string }) => e,
    );
    const fila = await estado(id);
    const autorizadoParaElWorker = fila === undefined ? false : (await comoWorker((tx) => leerLecturaCompleta(tx, id)))?.activa;
    expect(autorizadoParaElWorker).not.toBe(true);
    expect(error).toMatchObject({ code: "42501" });
  });

  // DEFECTO (baja): un INSERT del backend con la casilla activa es una activación sin `buzon.lectura_activada` (CA-3). Hoy
  // ningún camino del backend lo hace (crear/importar nombran sus columnas), pero la BD no lo impide ni lo audita.
  it("un cliente que nace activo (backend) deja buzon.lectura_activada o se rechaza", async () => {
    const id = randomUUID();
    const r = await comoBackend((tx) =>
      tx.query(
        `insert into cliente (id, tenant_id, ruc, razon_social, buzon_lectura_completa, buzon_lectura_en)
         values ($1, $2, $3, 'ADV 075 backend', true, now())`,
        [id, A.tenantId, rucNuevo()],
      ),
    ).then(
      () => "insertado",
      () => "rechazado",
    );
    if (r === "insertado") expect(await auditoriaLectura(id)).toEqual(["buzon.lectura_activada"]);
  });

  it("upsert del worker (ON CONFLICT DO UPDATE) que activa la casilla: 42501", async () => {
    const id = randomUUID();
    await admin.query("insert into cliente (id, tenant_id, ruc, razon_social) values ($1, $2, $3, 'ADV 075 upsert')", [
      id,
      A.tenantId,
      rucNuevo(),
    ]);
    await expect(
      comoWorker((tx) =>
        tx.query(
          `insert into cliente (id, tenant_id, ruc, razon_social) select id, tenant_id, ruc, razon_social from cliente where id = $1
           on conflict (id) do update set buzon_lectura_completa = true, buzon_lectura_en = now()`,
          [id],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await estado(id)).toEqual({ completa: false });
  });

  it("la excepción de la FK no sirve para activar: el dueño de la tabla (contapp_migrator) activando: 42501", async () => {
    const id = randomUUID();
    await admin.query("insert into cliente (id, tenant_id, ruc, razon_social) values ($1, $2, $3, 'ADV 075 dueño')", [
      id,
      A.tenantId,
      rucNuevo(),
    ]);
    const c = await admin.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.tenant_id', $1, true)", [A.tenantId]);
      await c.query("set local role contapp_migrator");
      const e = await c
        .query("update cliente set buzon_lectura_completa = true, buzon_lectura_en = now() where id = $1", [id])
        .then(
          () => null,
          (x: { code?: string }) => x,
        );
      await c.query("rollback");
      expect(e).toMatchObject({ code: "42501" });
    } finally {
      c.release();
    }
    expect(await estado(id)).toEqual({ completa: false });
  });

  it("borrar a quien activó no apaga la casilla ni deja fila de desactivación (y la de activación sigue)", async () => {
    const id = randomUUID();
    await admin.query("insert into cliente (id, tenant_id, ruc, razon_social) values ($1, $2, $3, 'ADV 075 fk')", [
      id,
      A.tenantId,
      rucNuevo(),
    ]);
    const u = randomUUID();
    await admin.query("insert into usuario (id, email, nombre) values ($1, $2, 'ADV 075')", [u, `adv075-${u}@ejemplo.test`]);
    await back.withTenant({ tenantId: A.tenantId, userId: u }, (tx) => fijarLecturaCompleta(tx, id, true));
    await admin.query("delete from usuario where id = $1", [u]);
    expect(await estado(id)).toEqual({ completa: true });
    expect(await auditoriaLectura(id)).toEqual(["buzon.lectura_activada"]);
    // Con `por` en null la casilla sigue siendo una autorización vigente para el worker (no se pierde por borrar usuarios).
    expect((await comoWorker((tx) => leerLecturaCompleta(tx, id)))?.activa).toBe(true);
    expect(await comoWorker((tx) => candidatosAperturaBuzon(tx, id, 10))).toEqual([]);
  });
});
