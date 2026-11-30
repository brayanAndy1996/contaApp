// Spec 037 · T22 (rojo hasta T23) · D-9, CA-13: `barridosPendientes(tx)` de @contapp/db con el rol REAL contapp_worker por withTenant.
// Solo devuelve los clientes del estudio de app.tenant_id (RLS) cuya eliminación tiene `purgada_en > now() - interval '30 days'`, el storage
// ya marcado (`archivos_purgados_en`) y no está cancelada; excluye los de más de 30 días, los sin `archivos_purgados_en`, los sin purgar y
// las canceladas; frontera 30 días ± 1 minuto (fechas sembradas como superusuario). El worker sigue sin UPDATE/DELETE/INSERT en
// `cliente_eliminacion` (42501): el barrido no escribe. Contrato en `purgar-clientes-barrido.spec.ts` y `plan.md#contratos` (Barrido).
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import * as dbModule from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  cod,
  ejecutar,
  hashDe,
  type ContappDb,
} from "./cliente-eliminacion-soporte";

type Barrido = { clienteId: string };
type Tx = Parameters<Parameters<ContappDb["withTenant"]>[1]>[0];

/** Por nombre: si T23 aún no lo exporta, la prueba lo dice (rojo por ausencia, no por un error de compilación). */
function barridosPendientes(): (tx: Tx) => Promise<Barrido[]> {
  const f = (dbModule as Record<string, unknown>).barridosPendientes;
  if (typeof f !== "function")
    throw new Error(
      "@contapp/db no exporta `barridosPendientes` (lo crea T23): rojo por ausencia",
    );
  return f as (tx: Tx) => Promise<Barrido[]>;
}

let admin: Pool;
let ep: EscenarioEliminacion;
let worker: ContappDb;
let X: string;
let Y: string;
let duenoX: string;
let duenoY: string;

/** Ids sembrados en X y en Y por nombre de caso. */
const id: Record<string, string> = {};

interface Caso {
  /** Intervalo SQL hacia el pasado de `purgada_en`; null = sin purgar. */
  purgada: string | null;
  /** Intervalo SQL de `archivos_purgados_en`; null = sin marcar. */
  archivos: string | null;
  cancelada?: boolean;
}

/** Fila de `cliente_eliminacion` con fechas propias (superusuario); cliente sin fila de `cliente` (D-5: ya purgado). */
async function sembrar(
  tenantId: string,
  usuarioId: string,
  nombre: string,
  c: Caso,
): Promise<string> {
  const clienteId = randomUUID();
  await admin.query(
    `insert into cliente_eliminacion (tenant_id, cliente_id, solicitada_en, solicitada_por, purga_en, cancelada_en, cancelada_por, purgada_en, archivos_purgados_en)
     values ($1, $2, now() - interval '200 days', $3, now() - interval '190 days',
             case when $6::boolean then now() - interval '195 days' else null end,
             case when $6::boolean then $3::uuid else null end,
             case when $4::text is null then null else now() - $4::interval end,
             case when $5::text is null then null else now() - $5::interval end)`,
    [
      tenantId,
      clienteId,
      usuarioId,
      c.purgada,
      c.archivos,
      c.cancelada ?? false,
    ],
  );
  id[`${tenantId === X ? "X" : "Y"}:${nombre}`] = clienteId;
  return clienteId;
}

const delEstudio = async (tenantId: string): Promise<string[]> =>
  (await worker.withTenant({ tenantId }, (tx) => barridosPendientes()(tx))).map(
    (f) => f.clienteId,
  );

beforeAll(async () => {
  admin = abrirAdmin(4);
  ep = new EscenarioEliminacion(admin);
  worker = ep.db("contapp_worker", 2);
  X = await ep.estudioPurga();
  Y = await ep.estudioPurga();
  duenoX = await ep.dueno(X);
  duenoY = await ep.dueno(Y);

  // Incluidos (X): purgados hace < 30 días y con el storage marcado.
  await sembrar(X, duenoX, "hoy", {
    purgada: "1 minute",
    archivos: "1 minute",
  });
  await sembrar(X, duenoX, "d29", { purgada: "29 days", archivos: "29 days" });
  await sembrar(X, duenoX, "borde_dentro", {
    purgada: "30 days - 1 minute",
    archivos: "30 days - 1 minute",
  });
  // Excluidos (X).
  await sembrar(X, duenoX, "borde_fuera", {
    purgada: "30 days + 1 minute",
    archivos: "30 days + 1 minute",
  });
  await sembrar(X, duenoX, "d31", { purgada: "31 days", archivos: "31 days" });
  await sembrar(X, duenoX, "d90", { purgada: "90 days", archivos: "90 days" });
  await sembrar(X, duenoX, "sin_archivos", {
    purgada: "2 days",
    archivos: null,
  });
  await sembrar(X, duenoX, "sin_purgar", { purgada: null, archivos: null });
  await sembrar(X, duenoX, "cancelada", {
    purgada: null,
    archivos: null,
    cancelada: true,
  });
  // Otro estudio (Y): reciente y válido en Y, invisible desde X.
  await sembrar(Y, duenoY, "d3", { purgada: "3 days", archivos: "3 days" });
  await sembrar(Y, duenoY, "d40", { purgada: "40 days", archivos: "40 days" });
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

describe("CA-13 · barridosPendientes con el rol worker y RLS", () => {
  it("devuelve solo los purgados hace menos de 30 días con el storage marcado, del estudio de app.tenant_id, como {clienteId}", async () => {
    const r = await worker.withTenant({ tenantId: X }, (tx) =>
      barridosPendientes()(tx),
    );
    expect(r.every((f) => Object.keys(f).join() === "clienteId")).toBe(true);
    expect(new Set(r.map((f) => f.clienteId))).toEqual(
      new Set([id["X:hoy"], id["X:d29"], id["X:borde_dentro"]]),
    );
  });

  it("orden estable: purgada_en ascendente (el más antiguo primero)", async () => {
    expect(await delEstudio(X)).toEqual([
      id["X:borde_dentro"],
      id["X:d29"],
      id["X:hoy"],
    ]);
  });

  it.each(["borde_fuera", "d31", "d90"])(
    "excluye %s: purgado hace 30 días o más",
    async (caso) => {
      expect(await delEstudio(X)).not.toContain(id[`X:${caso}`]);
    },
  );

  it("frontera: 30 días - 1 minuto entra y 30 días + 1 minuto no (el corte va en SQL con now())", async () => {
    const r = await delEstudio(X);
    expect(r).toContain(id["X:borde_dentro"]);
    expect(r).not.toContain(id["X:borde_fuera"]);
  });

  it("excluye al que no tiene `archivos_purgados_en` (lo atiende la purga normal), al sin purgar y a la cancelada", async () => {
    const r = await delEstudio(X);
    for (const caso of ["sin_archivos", "sin_purgar", "cancelada"])
      expect(r, caso).not.toContain(id[`X:${caso}`]);
  });

  it("RLS: desde X no se ve nada de Y y viceversa; cada estudio ve solo lo suyo", async () => {
    expect(await delEstudio(X)).not.toContain(id["Y:d3"]);
    expect(await delEstudio(Y)).toEqual([id["Y:d3"]]);
  });

  it("un estudio sin eliminaciones devuelve []", async () => {
    const Z = await ep.estudioPurga();
    expect(await delEstudio(Z)).toEqual([]);
  });

  it("una fecha movida cambia el resultado: al pasar d29 a 31 días sale del barrido (corte móvil con now())", async () => {
    const antes = await delEstudio(X);
    expect(antes).toContain(id["X:d29"]);
    await admin.query(
      "update cliente_eliminacion set purgada_en = now() - interval '31 days', archivos_purgados_en = now() - interval '31 days' where cliente_id = $1",
      [id["X:d29"]],
    );
    expect(await delEstudio(X)).not.toContain(id["X:d29"]);
    await admin.query(
      "update cliente_eliminacion set purgada_en = now() - interval '29 days', archivos_purgados_en = now() - interval '29 days' where cliente_id = $1",
      [id["X:d29"]],
    );
    expect(await delEstudio(X)).toEqual(antes);
  });

  it("solo lee: la tabla queda idéntica tras leer el barrido", async () => {
    const q =
      "select * from cliente_eliminacion where tenant_id = any($1::uuid[])";
    const antes = await hashDe(admin, q, [[X, Y]]);
    await delEstudio(X);
    await delEstudio(Y);
    expect(await hashDe(admin, q, [[X, Y]])).toEqual(antes);
  });
});

describe("CA-13 · el worker no gana escritura sobre cliente_eliminacion (sin migración)", () => {
  it("UPDATE, DELETE e INSERT de contapp_worker en cliente_eliminacion: 42501", async () => {
    const c = id["X:hoy"]!;
    expect(
      cod(
        await ejecutar(
          worker,
          { tenantId: X },
          "update public.cliente_eliminacion set archivos_purgados_en = null where cliente_id = $1::uuid",
          [c],
        ),
      ),
    ).toBe("42501");
    expect(
      cod(
        await ejecutar(
          worker,
          { tenantId: X },
          "delete from public.cliente_eliminacion where cliente_id = $1::uuid",
          [c],
        ),
      ),
    ).toBe("42501");
    expect(
      cod(
        await ejecutar(
          worker,
          { tenantId: X },
          "insert into public.cliente_eliminacion (cliente_id, solicitada_por, purga_en) values (gen_random_uuid(), $1::uuid, now() + interval '7 days')",
          [duenoX],
        ),
      ),
    ).toBe("42501");
  });

  it("el worker sí puede leer la tabla con RLS (SELECT): el barrido no necesita grants nuevos", async () => {
    const r = await ejecutar(
      worker,
      { tenantId: X },
      "select count(*)::int as n from public.cliente_eliminacion",
    );
    expect(cod(r)).toBe("ok");
    expect(r.ok && r.rows[0].n).toBeGreaterThanOrEqual(9);
  });
});
