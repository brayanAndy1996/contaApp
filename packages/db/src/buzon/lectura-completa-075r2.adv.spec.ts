// 075 · T13 ronda 2 · ataques a 0119 (la casilla nace desactivada, T14-1), a desactivar en archivados (T14-2) y a la marca
// `apertura_auto_fallida_en` (T14-3) contra la BD real. Necesita DATABASE_URL y MIGRATIONS_DATABASE_URL (superusuario).
// Caminos de alta que la ronda 1 no probó: COPY, INSERT … SELECT que copia un cliente autorizado, el dueño de la tabla y el
// superusuario, y el rol de login común (contapp_app) que el worker puede cambiar por contapp_backend.
import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type ContappDb, type Tx } from "../client";
import { candidatosAperturaBuzon, fijarLecturaCompleta, leerLecturaCompleta, marcarAperturaFallidaBuzon } from "./lectura-completa";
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
  A = await sembrarEstudio(admin, { clientes: 2, semilla: 7529 });
}, 120_000);

afterAll(async () => {
  await admin?.query("delete from cliente where razon_social like 'ADV 075r2 %'").catch(() => undefined);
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

const codigo = (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code ?? "sin_codigo",
  );

async function completa(id: string): Promise<boolean | undefined> {
  const r = await admin.query("select buzon_lectura_completa as c from cliente where id = $1", [id]);
  return r.rows[0]?.c as boolean | undefined;
}

async function auditoriaLectura(id: string): Promise<string[]> {
  const r = await admin.query(
    "select accion from auditoria where cliente_id = $1 and accion like 'buzon.lectura%' order by ocurrida_en, id",
    [id],
  );
  return r.rows.map((f) => f.accion as string);
}

async function clienteNuevo(etiqueta: string): Promise<string> {
  const id = randomUUID();
  await admin.query("insert into cliente (id, tenant_id, ruc, razon_social) values ($1, $2, $3, $4)", [
    id,
    A.tenantId,
    rucNuevo(),
    `ADV 075r2 ${etiqueta}`,
  ]);
  return id;
}

/** Corre `sql` como `rol` (SET LOCAL ROLE desde el superusuario) con el tenant puesto; devuelve el código de error o null. */
async function como(rol: string, sql: string, params: unknown[] = []): Promise<string | null> {
  const c = await admin.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.tenant_id', $1, true)", [A.tenantId]);
    // eslint-disable-next-line sql-crudo/sin-sql-crudo -- `rol` es uno de los nombres fijos de las pruebas (SET ROLE no admite $n)
    if (rol !== "superusuario") await c.query(`set local role ${rol}`);
    const e = await codigo(c.query(sql, params));
    await c.query(e === null ? "commit" : "rollback");
    return e;
  } finally {
    c.release();
  }
}

describe("075r2 ADV · 0119: ningún camino crea un cliente ya autorizado", () => {
  it("worker: INSERT … SELECT que copia las columnas de un cliente autorizado (otro RUC): 42501", async () => {
    const origen = await clienteNuevo("origen");
    await comoBackend((tx) => fijarLecturaCompleta(tx, origen, true));
    const id = randomUUID();
    const e = await codigo(
      comoWorker((tx) =>
        tx.query(
          `insert into cliente (id, tenant_id, ruc, razon_social, buzon_lectura_completa, buzon_lectura_por, buzon_lectura_en)
           select $1, tenant_id, $3, 'ADV 075r2 copia', buzon_lectura_completa, buzon_lectura_por, buzon_lectura_en
             from cliente where id = $2`,
          [id, origen, rucNuevo()],
        ),
      ),
    );
    expect(e).toBe("42501");
    expect(await completa(id)).toBeUndefined();
  });

  it.each(["contapp_migrator", "superusuario"])("%s: INSERT con la casilla activa (sin por/en): 42501", async (rol) => {
    const id = randomUUID();
    const e = await como(
      rol,
      `insert into cliente (id, tenant_id, ruc, razon_social, buzon_lectura_completa) values ($1, $2, $3, 'ADV 075r2 ${rol}', true)`,
      [id, A.tenantId, rucNuevo()],
    );
    expect(e).toBe("42501");
    expect(await completa(id)).toBeUndefined();
  });

  it("solo `buzon_lectura_en` (casilla en false) también se rechaza: no nace un «quién/cuándo» falso", async () => {
    const id = randomUUID();
    const e = await como(
      "contapp_backend",
      `insert into cliente (id, tenant_id, ruc, razon_social, buzon_lectura_en) values ($1, $2, $3, 'ADV 075r2 en', now())`,
      [id, A.tenantId, rucNuevo()],
    );
    expect(e).toBe("42501");
  });

  it("superusuario: COPY … FROM (carga masiva / restauración de datos) con la casilla activa: rechazado", async () => {
    const id = randomUUID();
    const csv = `${id},${A.tenantId},${rucNuevo()},ADV 075r2 copy,t`;
    const e = await codigo(
      admin.query(
        // eslint-disable-next-line sql-crudo/sin-sql-crudo -- COPY FROM PROGRAM no admite $n; la fila son ids y un RUC generados aquí
        `copy cliente (id, tenant_id, ruc, razon_social, buzon_lectura_completa) from program 'printf "%s\\n" "${csv}"' with (format csv)`,
      ),
    );
    expect(e).toBe("42501");
    expect(await completa(id)).toBeUndefined();
  });

  it("(control) backend: upsert ON CONFLICT DO UPDATE que activa deja buzon.lectura_activada", async () => {
    const id = await clienteNuevo("upsert backend");
    await comoBackend((tx) =>
      tx.query(
        `insert into cliente (id, tenant_id, ruc, razon_social) select id, tenant_id, ruc, razon_social from cliente where id = $1
         on conflict (id) do update set buzon_lectura_completa = true, buzon_lectura_en = now()`,
        [id],
      ),
    );
    expect(await completa(id)).toBe(true);
    expect(await auditoriaLectura(id)).toEqual(["buzon.lectura_activada"]);
  });

  // DEFECTO (baja, defensa en profundidad): la guarda de 0118/0119 confía en `current_user = 'contapp_backend'`, pero backend y worker
  // entran con el MISMO rol de login (contapp_app, miembro de contapp_backend y de contapp_worker con SET). Desde la conexión del
  // worker basta `SET LOCAL ROLE contapp_backend` para activar la casilla de cualquier cliente del estudio (y la auditoría la atribuye
  // al usuario del contexto). «Solo la activa el estudio» depende solo de la disciplina del código del worker.
  // `it.fails` = hallazgo abierto H-075-1 (ESTADO.md): fuera del alcance de 075 (roles de 0002); quitar la anotación al corregirlo.
  it.fails("conexión del worker (contapp_app): SET LOCAL ROLE contapp_backend no debe permitir activar la casilla", async () => {
    const id = await clienteNuevo("cambio de rol");
    const e = await codigo(
      comoWorker(async (tx) => {
        await tx.query("set local role contapp_backend");
        await fijarLecturaCompleta(tx, id, true);
      }),
    );
    expect(e).not.toBeNull();
    expect(await completa(id)).toBe(false);
  });
});

describe("075r2 ADV · T14-2: desactivar en un archivado contra la BD real", () => {
  it("archivado con la casilla activa: el backend la desactiva y queda buzon.lectura_desactivada", async () => {
    const id = await clienteNuevo("archivado");
    await comoBackend((tx) => fijarLecturaCompleta(tx, id, true));
    await admin.query("update cliente set archivado_at = now() where id = $1", [id]);
    await comoBackend((tx) => fijarLecturaCompleta(tx, id, false));
    expect(await completa(id)).toBe(false);
    expect(await auditoriaLectura(id)).toEqual(["buzon.lectura_activada", "buzon.lectura_desactivada"]);
    expect((await comoWorker((tx) => leerLecturaCompleta(tx, id)))?.activa).toBe(false);
  });
});

describe("075r2 ADV · T14-3: la marca de fallo automático no tiene salida", () => {
  // DEFECTO (media, mismo origen que revisar-buzon-075r2): ahora también un transitorio deja `apertura_auto_fallida_en`, y nada la
  // borra: ni desactivar y volver a activar la casilla (lo único que el estudio puede hacer, porque la marca no se muestra en
  // ninguna parte). El mensaje sale de los candidatos para siempre; solo vuelve si alguien pulsa «Abrir en SUNAT» sabiendo que falta.
  // T14 r2 (decisión 1 del orquestador, plan D-5 enmendado): la salida es el tiempo, no la casilla. La marca es un enfriamiento
  // de 24 h: marcado hace menos, no es candidato; pasado ese tiempo vuelve, detrás de los nunca marcados; marcar otra vez lo
  // reinicia.
  it("mensaje marcado: fuera durante 24 h; pasado el enfriamiento vuelve a ser candidato, al final de la cola", async () => {
    const cliente = await clienteNuevo("enfriamiento");
    const sembrarMsj = async (dia: number): Promise<string> => {
      const id = randomUUID();
      await admin.query(
        `insert into buzon_mensaje (id, tenant_id, cliente_id, id_sunat, asunto, remitente, fecha, categoria, critico,
            version_catalogo, avisado, leido_sunat)
         values ($1, $2, $3, $4, 'ADV 075r2', 'SUNAT', $5::timestamptz, 'otro', false, 1, false, false)`,
        [id, A.tenantId, cliente, `075r2-${id}`, `2026-12-${String(dia).padStart(2, "0")}T12:00:00Z`],
      );
      return id;
    };
    const id = await sembrarMsj(30); // el más reciente
    const otros = [await sembrarMsj(29), await sembrarMsj(28)];
    const ids = async (): Promise<string[]> =>
      (await comoWorker((tx) => candidatosAperturaBuzon(tx, cliente, 10))).map((c) => c.id);
    const enfriar = (horas: number) =>
      admin.query("update buzon_mensaje set apertura_auto_fallida_en = now() - make_interval(hours => $2) where id = $1", [
        id,
        horas,
      ]);
    try {
      expect(await ids()).toEqual([id, ...otros]);
      await comoWorker((tx) => marcarAperturaFallidaBuzon(tx, id));
      expect(await ids()).toEqual(otros);
      await enfriar(23);
      expect(await ids()).toEqual(otros);
      await enfriar(25);
      // Vuelve, y aun siendo el más reciente va detrás de los nunca marcados (un «veneno» no encabeza el lote).
      expect(await ids()).toEqual([...otros, id]);
      // Falla de nuevo: el enfriamiento se reinicia.
      await comoWorker((tx) => marcarAperturaFallidaBuzon(tx, id));
      expect(await ids()).toEqual(otros);
    } finally {
      await admin.query("delete from buzon_mensaje where cliente_id = $1", [cliente]);
    }
  });
});
