// Spec 033 (T3, rojo): `public.correccion_confirmar` de la migracion 0090 (D-7, P-2, P-5; CA-6, CA-7). Al aceptar un `mover` de R-ISC o
// R-ICB el backend, en la misma transaccion, confirma la correccion: una fila por compra y senal (deshacer y re-aceptar no duplica), con
// el cliente y el RUC tomados DE LA COMPRA (nunca del llamador), solo RUC 20 y con el aporte del estudio encendido; si no, `false` sin
// escribir. Solo la ejecuta contapp_backend dentro de su estudio. Contrato en `catalogo-global-soporte.ts`. Hasta T9 fallan por funcion
// o tabla inexistente (42883, 42P01).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  cod,
  conExecute,
  EscenarioCatalogo,
  FIRMAS,
  filas,
  infoFuncion,
  llamar,
  ROLES_APP,
  SQL,
  textoError,
} from "./catalogo-global-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  app = abrirApp(6);
  ec = new EscenarioCatalogo(admin);
  X = await ec.estudioCon();
  Y = await ec.estudioCon();
  ux = await ec.usuarioDe(X);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
});

const confirmar = (
  compra: string | null,
  senal: string | null,
  o: { tenantId?: string | null; rol?: string; userId?: string | null } = {},
) =>
  llamar(app, SQL.confirmar, [compra, senal], {
    tenantId: o.tenantId === undefined ? X : o.tenantId,
    userId: o.userId === undefined ? ux : o.userId,
    rol: o.rol,
  });
const valor = async (p: ReturnType<typeof confirmar>) => filas(await p)[0].confirmada as boolean;

// =================================================================================================
describe("0090 · correccion_confirmar en el catalogo (CA-6)", () => {
  it(`${FIRMAS.confirmar}: SECURITY DEFINER de contapp_migrator, search_path fijo, sin PUBLIC; solo contapp_backend; devuelve boolean`, async () => {
    const i = await infoFuncion(admin, FIRMAS.confirmar).catch(() => {
      throw new Error(`falta la funcion ${FIRMAS.confirmar} (migracion 0090)`);
    });
    expect(i).toEqual({
      secdef: true,
      config: ["search_path=pg_catalog, pg_temp"],
      dueno: "contapp_migrator",
      duenoSuper: false,
      duenoBypass: false,
    });
    expect(await conExecute(admin, FIRMAS.confirmar, ROLES_APP)).toEqual(["contapp_backend"]);
    const r = await admin.query("select pg_get_function_result(to_regprocedure($1)) as r", [`public.${FIRMAS.confirmar}`]);
    expect(r.rows[0].r).toBe("boolean");
  });
});

// =================================================================================================
describe("0090 · quien llama y entradas (42501, 22023, P0002)", () => {
  it("sin app.tenant_id da 42501; el worker y contapp_app no la ejecutan (42501); nada se escribe", async () => {
    const k = await ec.compraDe(X, ec.rucNuevo());
    expect(cod(await confirmar(k.id, "R-ISC", { tenantId: null, userId: null })), "sin estudio").toBe("42501");
    for (const rol of ["contapp_worker", "contapp_app"])
      expect(cod(await confirmar(k.id, "R-ISC", { rol })), rol).toBe("42501");
    expect(await ec.correccionesDe(k.id)).toEqual([]);
  });

  it("una senal que no es R-ISC ni R-ICB (destino de 021, minusculas, nula) da 22023", async () => {
    const k = await ec.compraDe(X, ec.rucNuevo());
    for (const s of ["DG", "R-RED", "r-isc", "", null]) expect(cod(await confirmar(k.id, s)), `senal ${JSON.stringify(s)}`).toBe("22023");
    expect(await ec.correccionesDe(k.id)).toEqual([]);
  });

  it("una compra de otro estudio, inexistente o nula da P0002 y no escribe en ninguno de los dos estudios", async () => {
    const ajena = await ec.compraDe(Y, ec.rucNuevo());
    const antes = [await ec.correccionesDelEstudio(X), await ec.correccionesDelEstudio(Y)];
    for (const [k, id] of [
      ["ajena", ajena.id],
      ["inexistente", "00000000-0000-4000-8000-0000000003c3"],
      ["nula", null],
    ] as const) {
      const r = await confirmar(id, "R-ISC");
      expect(cod(r), k).toBe("P0002");
      expect(textoError(r), `${k}: el error no delata la compra`).not.toContain(ajena.id);
    }
    expect([await ec.correccionesDelEstudio(X), await ec.correccionesDelEstudio(Y)]).toEqual(antes);
  });
});

// =================================================================================================
describe("0090 · confirmar (D-7, CA-7)", () => {
  it("compra de RUC 20 con aporte encendido: true y 1 fila con el estudio, el cliente y el RUC de la compra", async () => {
    const ruc = ec.rucNuevo();
    const k = await ec.compraDe(X, ruc);
    expect(await valor(confirmar(k.id, "R-ISC"))).toBe(true);
    expect(await ec.correccionesDe(k.id)).toEqual([
      { tenant_id: X, cliente_id: k.clienteId, compra_id: k.id, ruc_proveedor: ruc, senal: "R-ISC" },
    ]);
  });

  it("deshacer y volver a aceptar (otra llamada con la misma compra y senal): sigue 1 fila y no falla", async () => {
    const k = await ec.compraDe(X, ec.rucNuevo());
    expect(await valor(confirmar(k.id, "R-ICB"))).toBe(true);
    expect(cod(await confirmar(k.id, "R-ICB"))).toBe("ok");
    expect(cod(await confirmar(k.id, "R-ICB"))).toBe("ok");
    expect(await ec.correccionesDe(k.id)).toHaveLength(1);
  });

  it("la misma compra con R-ISC y con R-ICB: una fila por senal", async () => {
    const k = await ec.compraDe(X, ec.rucNuevo());
    await confirmar(k.id, "R-ISC");
    await confirmar(k.id, "R-ICB");
    expect((await ec.correccionesDe(k.id)).map((x) => x.senal)).toEqual(["R-ICB", "R-ISC"]);
  });

  it("masiva: tres compras aceptadas en la misma transaccion dan 1 fila por compra", async () => {
    const ruc = ec.rucNuevo();
    const ks = [await ec.compraDe(X, ruc), await ec.compraDe(X, ruc), await ec.compraDe(X, ruc)];
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      await c.query("select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)", [X, ux]);
      for (const k of ks) await c.query(SQL.confirmar, [k.id, "R-ISC"]);
      await c.query("COMMIT");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
    for (const k of ks) expect(await ec.correccionesDe(k.id), k.id).toHaveLength(1);
  });

  it("RUC 10 o documento que no es RUC (doc_tipo distinto de 6): false y 0 filas", async () => {
    const r10 = await ec.compraDe(X, "10456789012");
    expect(await valor(confirmar(r10.id, "R-ISC"))).toBe(false);
    const dni = await ec.compraDe(X, "20123456789", { docTipo: "1" });
    expect(await valor(confirmar(dni.id, "R-ISC"))).toBe(false);
    expect([...(await ec.correccionesDe(r10.id)), ...(await ec.correccionesDe(dni.id))]).toEqual([]);
  });

  it("aporte apagado: false y 0 filas; al encenderlo, la siguiente aceptacion si confirma (P-5)", async () => {
    const Z = await ec.estudioCon();
    const uz = await ec.usuarioDe(Z);
    await ec.aporte(Z, false);
    const k = await ec.compraDe(Z, ec.rucNuevo());
    expect(await valor(confirmar(k.id, "R-ISC", { tenantId: Z, userId: uz }))).toBe(false);
    expect(await ec.correccionesDe(k.id)).toEqual([]);
    await ec.aporte(Z, true);
    expect(await valor(confirmar(k.id, "R-ISC", { tenantId: Z, userId: uz }))).toBe(true);
    expect(await ec.correccionesDe(k.id)).toHaveLength(1);
  });

  it("app.tenant_id queda igual tras confirmar y el backend no puede leer lo que confirmo (42501)", async () => {
    const k = await ec.compraDe(X, ec.rucNuevo());
    const r = await llamar(
      app,
      `with x as (select public.correccion_confirmar($1::uuid, 'R-ISC') as v)
       select x.v, current_setting('app.tenant_id', true) as t from x`,
      [k.id],
      { tenantId: X, userId: ux },
    );
    expect(filas(r)[0]).toEqual({ v: true, t: X });
    expect(cod(await llamar(app, "select count(*) from correccion_confirmacion", [], { tenantId: X, userId: ux }))).toBe("42501");
  });
});
