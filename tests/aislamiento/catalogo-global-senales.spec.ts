// Spec 033 (T3, rojo): `public.catalogo_senales` de la migracion 0091 (D-4, D-7, P-1, P-2, P-4, P-5; CA-5, CA-6). Conteos k-anonimos
// para el super-admin: estudios DISTINTOS por (RUC, senal) con N = 3 fijo; cada celda (destino de 021 o correccion R-ISC/R-ICB) se
// suprime aparte; solo cuentan estudios con plan pagado vigente (suscripcion `activa` de plan con precio > 0) y aporte encendido;
// apagar el aporte retira tambien lo previo (sin borrar); las reglas eliminadas no cuentan. La respuesta solo trae RUC, senal y n, en
// orden fijo; `app.tenant_id` queda igual (tambien tras un error y nunca a nivel de sesion); no hay filtros, ventana ni N alterable.
// Contrato en `catalogo-global-soporte.ts`. Hasta T9-T10 fallan por funcion o tabla inexistente (42883, 42P01).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  cod,
  conExecute,
  deRucs,
  EscenarioCatalogo,
  enSavepoint,
  filas,
  FIRMAS,
  infoFuncion,
  llamar,
  N_MIN,
  ROLES_APP,
  SQL,
  tenantDeSesion,
  textoError,
} from "./catalogo-global-soporte";
import type { Destino } from "./reglas-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let adm: { id: string; token: Buffer };

beforeAll(async () => {
  admin = abrirAdmin(6);
  app = abrirApp(6);
  ec = new EscenarioCatalogo(admin);
  adm = await ec.administrador();
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
});

// ---- Ayudas --------------------------------------------------------------------------------------------------------------------
const senales = (t: Buffer = adm.token, o: Parameters<typeof llamar>[3] = {}) =>
  llamar(app, SQL.senales, [t], o);
/** Las celdas visibles de esos RUC, como `ruc|senal|n`. */
async function celdas(...rucs: string[]): Promise<string[]> {
  return deRucs(filas(await senales()), rucs).map((x) => `${x.ruc}|${x.senal}|${x.n}`);
}
/** `n` estudios pagados (por omision) que confirman el RUC en el destino. */
async function estudiosQueConfirman(ruc: string, destino: Destino, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = await ec.estudioCon();
    await ec.confirmacion(x, ruc, destino);
    ids.push(x);
  }
  return ids;
}

// =================================================================================================
describe("0091 · catalogo_senales en el catalogo (D-4, CA-6)", () => {
  it(`${FIRMAS.senales}: SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS), search_path fijo; solo contapp_backend`, async () => {
    const i = await infoFuncion(admin, FIRMAS.senales).catch(() => {
      throw new Error(`falta la funcion ${FIRMAS.senales} (migracion 0091)`);
    });
    expect(i).toEqual({
      secdef: true,
      config: ["search_path=pg_catalog, pg_temp"],
      dueno: "contapp_migrator",
      duenoSuper: false,
      duenoBypass: false,
    });
    expect(await conExecute(admin, FIRMAS.senales, ROLES_APP)).toEqual(["contapp_backend"]);
  });

  it("no acepta filtros, ventana ni N: una sola firma con un unico argumento bytea, y devuelve solo (ruc, senal, n)", async () => {
    const r = await admin.query(
      `select pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as res, p.proconfig as config
         from pg_proc p where p.proname = 'catalogo_senales'`,
    );
    expect(r.rows, "falta catalogo_senales (migracion 0091)").toHaveLength(1);
    expect(r.rows[0].args).toBe("p_token_hash bytea");
    expect(r.rows[0].res).toBe("TABLE(ruc character, senal text, n integer)");
    expect(r.rows[0].config).toEqual(["search_path=pg_catalog, pg_temp"]);
  });

  it("N no se puede alterar desde la sesion: la funcion no lee ningun ajuste salvo app.tenant_id", async () => {
    const r = await admin.query("select p.prosrc from pg_proc p where p.proname = 'catalogo_senales'");
    expect(r.rows, "falta catalogo_senales").toHaveLength(1);
    const lecturas = [...String(r.rows[0].prosrc).matchAll(/current_setting\s*\(\s*'([^']+)'/gi)].map((m) => m[1]);
    expect(lecturas.every((k) => k === "app.tenant_id"), `lee ${lecturas.join()}`).toBe(true);
    expect(String(r.rows[0].prosrc)).not.toMatch(/\bBYPASSRLS\b|row_security|session_replication_role|set_config\s*\([^)]*false\s*\)/i);
  });
});

// =================================================================================================
describe("0091 · quien llama (42501, D-8)", () => {
  it("token desconocido, Dueño de estudio sin alta, sesion `pendiente` y alta retirada dan 42501 `permiso_denegado`", async () => {
    const p = await ec.administrador("pendiente");
    const a = await ec.administrador();
    await admin.query("delete from admin_plataforma where usuario_id = $1", [a.id]);
    for (const [k, t] of [
      ["desconocido", Buffer.alloc(32, 3)],
      ["Dueño", await ec.sesionDeEstudio()],
      ["pendiente", p.token],
      ["alta retirada", a.token],
    ] as const) {
      const r = await senales(t);
      expect(cod(r), k).toBe("42501");
      expect(r.ok ? "" : r.message, k).toBe("permiso_denegado");
    }
  });

  it("el worker y contapp_app no la ejecutan (42501), tampoco con el token del super-admin", async () => {
    for (const rol of ["contapp_worker", "contapp_app"])
      expect(cod(await senales(adm.token, { rol })), rol).toBe("42501");
  });

  it("el super-admin con sesion viva si la ejecuta (la prueba no es vacua)", async () => {
    expect(cod(await senales())).toBe("ok");
  });
});

// =================================================================================================
describe("0091 · k-anonimidad N = 3 (CA-5, P-1)", () => {
  it(`2 estudios: la celda no aparece; 3 estudios: n = ${N_MIN}`, async () => {
    const ruc = ec.rucNuevo();
    await estudiosQueConfirman(ruc, "DNG", 2);
    expect(await celdas(ruc)).toEqual([]);
    await estudiosQueConfirman(ruc, "DNG", 1);
    expect(await celdas(ruc)).toEqual([`${ruc}|DNG|3`]);
  });

  it("un estudio con 10 clientes que confirman el mismo RUC cuenta 1 (estudios distintos, no clientes ni filas)", async () => {
    const ruc = ec.rucNuevo();
    const x = await ec.estudioCon();
    for (let i = 0; i < 10; i++) await ec.confirmacion(x, ruc, "DG", { cliente: await ec.cliente(x) });
    const otro = await ec.estudioCon();
    const regla = await ec.confirmacion(otro, ruc, "DG");
    await ec.confirmacion(otro, ruc, "DG", { regla, origen: "aceptada" });
    expect(await celdas(ruc), "2 estudios (aunque 12 filas)").toEqual([]);
    await estudiosQueConfirman(ruc, "DG", 1);
    expect(await celdas(ruc)).toEqual([`${ruc}|DG|3`]);
  });

  it("cada destino se suprime aparte: 3 en DG y 2 en DNG solo muestra DG; 2+2+1 en tres destinos no muestra nada", async () => {
    const ruc = ec.rucNuevo();
    await estudiosQueConfirman(ruc, "DG", 3);
    await estudiosQueConfirman(ruc, "DNG", 2);
    expect(await celdas(ruc)).toEqual([`${ruc}|DG|3`]);
    const r2 = ec.rucNuevo();
    await estudiosQueConfirman(r2, "DG", 2);
    await estudiosQueConfirman(r2, "DNG", 2);
    await estudiosQueConfirman(r2, "DGNG", 1);
    expect(await celdas(r2), "5 estudios, ninguna celda >= 3").toEqual([]);
  });

  it("las correcciones aceptadas de R-ISC y R-ICB son senales propias (P-2), separadas de los destinos", async () => {
    const ruc = ec.rucNuevo();
    for (let i = 0; i < 3; i++) await ec.correccion(await ec.estudioCon(), ruc, "R-ISC");
    for (let i = 0; i < 2; i++) await ec.correccion(await ec.estudioCon(), ruc, "R-ICB");
    await estudiosQueConfirman(ruc, "DG", 2);
    expect(await celdas(ruc)).toEqual([`${ruc}|R-ISC|3`]);
    await ec.correccion(await ec.estudioCon(), ruc, "R-ICB");
    expect(await celdas(ruc)).toEqual([`${ruc}|R-ICB|3`, `${ruc}|R-ISC|3`].sort());
  });

  it("varias correcciones del mismo estudio sobre el mismo RUC (compras distintas) cuentan 1", async () => {
    const ruc = ec.rucNuevo();
    const x = await ec.estudioCon();
    for (let i = 0; i < 4; i++) await ec.correccion(x, ruc, "R-ICB");
    await ec.correccion(await ec.estudioCon(), ruc, "R-ICB");
    expect(await celdas(ruc)).toEqual([]);
    await ec.correccion(await ec.estudioCon(), ruc, "R-ICB");
    expect(await celdas(ruc)).toEqual([`${ruc}|R-ICB|3`]);
  });
});

// =================================================================================================
describe("0091 · que estudios cuentan (CA-5, P-4, P-5, 021 P-9)", () => {
  it("las reglas eliminadas no cuentan (sin borrar la confirmacion)", async () => {
    const ruc = ec.rucNuevo();
    await estudiosQueConfirman(ruc, "DGNG", 2);
    const x = await ec.estudioCon();
    await ec.confirmacion(x, ruc, "DGNG", { eliminada: true });
    expect(await celdas(ruc)).toEqual([]);
    const filasConf = await admin.query("select count(*)::int as n from regla_confirmacion where ruc_proveedor = $1", [ruc]);
    expect(filasConf.rows[0].n).toBe(3);
  });

  it("apagar el aporte retira tambien lo previo (confirmaciones y correcciones) sin borrar; encenderlo lo devuelve", async () => {
    const ruc = ec.rucNuevo();
    const ids = await estudiosQueConfirman(ruc, "DG", 3);
    for (const x of ids) await ec.correccion(x, ruc, "R-ISC");
    expect(await celdas(ruc)).toEqual([`${ruc}|DG|3`, `${ruc}|R-ISC|3`].sort());
    await ec.aporte(ids[0]!, false);
    expect(await celdas(ruc), "aporte apagado").toEqual([]);
    const quedan = await admin.query(
      `select (select count(*)::int from regla_confirmacion where ruc_proveedor = $1) as r,
              (select count(*)::int from correccion_confirmacion where ruc_proveedor = $1) as c`,
      [ruc],
    );
    expect(quedan.rows[0]).toEqual({ r: 3, c: 3 });
    await ec.aporte(ids[0]!, true);
    expect(await celdas(ruc), "aporte encendido de nuevo").toEqual([`${ruc}|DG|3`, `${ruc}|R-ISC|3`].sort());
  });

  it("sin plan pagado vigente no cuenta: en prueba (aunque el plan sea pagado), activa de plan gratuito o sin suscripcion (anti-Sybil)", async () => {
    const ruc = ec.rucNuevo();
    await estudiosQueConfirman(ruc, "DNG", 2);
    for (const o of [{ estado: "prueba" as const }, { estado: "prueba" as const, precio: "0.00" }, { precio: "0.00" }, { estado: null }]) {
      const x = await ec.estudioCon(o);
      await ec.confirmacion(x, ruc, "DNG");
      await ec.correccion(x, ruc, "R-ISC");
    }
    expect(await celdas(ruc), "4 estudios sin plan pagado vigente no completan la celda").toEqual([]);
    await estudiosQueConfirman(ruc, "DNG", 1);
    expect(await celdas(ruc)).toEqual([`${ruc}|DNG|3`]);
  });
});

// =================================================================================================
describe("0091 · la respuesta no delata estudios (CA-5, CA-6)", () => {
  let ruc: string;
  let ids: string[];
  beforeAll(async () => {
    ruc = ec.rucNuevo();
    ids = await estudiosQueConfirman(ruc, "DG", 3);
  });

  it("cada fila trae solo ruc, senal y n (ningun tenant, cliente, fecha ni numero de confirmaciones)", async () => {
    const r = deRucs(filas(await senales()), [ruc]);
    expect(r).toEqual([{ ruc, senal: "DG", n: 3 }]);
    const todo = JSON.stringify(filas(await senales()));
    for (const x of ids) expect(todo, "un tenant en la respuesta").not.toContain(x);
  });

  it("todas las filas tienen n >= 3 y vienen ordenadas por ruc y senal (el orden no depende del estudio ni de la insercion)", async () => {
    const r1 = ec.rucNuevo();
    const r0 = `20${String(Number(r1.slice(2)) > 0 ? Number(r1.slice(2)) - 1 : 1).padStart(9, "0")}`;
    // r1 se siembra antes que r0 y R-ISC antes que DG: el orden de salida no puede seguir al de insercion.
    for (let i = 0; i < 3; i++) {
      const x = await ec.estudioCon();
      await ec.correccion(x, r1, "R-ISC");
      await ec.confirmacion(x, r1, "DG");
    }
    await estudiosQueConfirman(r0, "DNG", 3);
    const todas = filas(await senales());
    expect(todas.every((x) => Number(x.n) >= N_MIN)).toBe(true);
    const orden = await admin.query(
      "select x.ruc, x.senal from jsonb_to_recordset($1::jsonb) as x(ruc text, senal text) order by x.ruc, x.senal",
      [JSON.stringify(todas.map((x) => ({ ruc: x.ruc, senal: x.senal })))],
    );
    expect(todas.map((x) => `${x.ruc}|${x.senal}`)).toEqual(orden.rows.map((x) => `${x.ruc}|${x.senal}`));
    expect(deRucs(todas, [r0, r1]).map((x) => x.ruc)).toEqual([r0, r1, r1].sort());
  });
});

// =================================================================================================
describe("0091 · app.tenant_id no queda fijado (CA-6, D-4)", () => {
  let ruc: string;
  beforeAll(async () => {
    ruc = ec.rucNuevo();
    await estudiosQueConfirman(ruc, "DNG", 3);
  });

  it("con app.tenant_id de un estudio: igual antes y despues, en la misma transaccion, y la celda se ve igual", async () => {
    const X = await ec.estudioCon();
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      await c.query("select set_config('app.tenant_id', $1, true)", [X]);
      const r = await enSavepoint(c, SQL.senales, [adm.token]);
      expect(cod(r)).toBe("ok");
      expect(deRucs(filas(r), [ruc])).toEqual([{ ruc, senal: "DNG", n: 3 }]);
      expect(await tenantDeSesion(c)).toBe(X);
      // dos llamadas en la misma transaccion (tabla temporal ON COMMIT DROP): misma respuesta y mismo app.tenant_id
      const r2 = await enSavepoint(c, SQL.senales, [adm.token]);
      expect(cod(r2)).toBe("ok");
      expect(filas(r2)).toEqual(filas(r));
      expect(await tenantDeSesion(c)).toBe(X);
      await c.query("COMMIT");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("sin app.tenant_id: sigue vacio despues de la llamada y tras el COMMIT (nunca queda a nivel de sesion en el pool)", async () => {
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      expect(await tenantDeSesion(c)).toBe("");
      expect(cod(await enSavepoint(c, SQL.senales, [adm.token]))).toBe("ok");
      expect(await tenantDeSesion(c), "en la misma transaccion").toBe("");
      await c.query("COMMIT");
      expect(await tenantDeSesion(c), "en la conexion, tras el COMMIT").toBe("");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("tras un error a mitad de la funcion (lock_timeout): la conexion no queda con el tenant de ningun estudio y el error no lo delata", async () => {
    const X = await ec.estudioCon();
    const bloqueo = await admin.connect();
    const c = await app.connect();
    try {
      await bloqueo.query("BEGIN");
      await bloqueo.query("LOCK TABLE public.correccion_confirmacion IN ACCESS EXCLUSIVE MODE");
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      await c.query("select set_config('app.tenant_id', $1, true)", [X]);
      await c.query("SET LOCAL lock_timeout = '300ms'");
      const r = await enSavepoint(c, SQL.senales, [adm.token]);
      expect(r.ok, "la funcion espera el bloqueo y corta (lock_timeout)").toBe(false);
      expect(cod(r), "no es un rechazo de permisos").not.toBe("42501");
      expect(await tenantDeSesion(c), "tras el error, el de antes").toBe(X);
      const t = textoError(r);
      const todos = (await admin.query("select id::text from tenant")).rows.map((x) => x.id as string).filter((id) => id !== X);
      for (const id of todos) expect(t.includes(id), "el error delata un estudio").toBe(false);
      expect(t).not.toContain(ruc);
      await c.query("ROLLBACK");
      expect(await tenantDeSesion(c), "en la conexion, tras el ROLLBACK").toBe("");
    } finally {
      await bloqueo.query("ROLLBACK").catch(() => undefined);
      bloqueo.release();
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("los rechazos (42501) tampoco cambian app.tenant_id ni traen datos", async () => {
    const X = await ec.estudioCon();
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      await c.query("select set_config('app.tenant_id', $1, true)", [X]);
      const r = await enSavepoint(c, SQL.senales, [Buffer.alloc(32, 5)]);
      expect(cod(r)).toBe("42501");
      expect(textoError(r)).not.toContain(X);
      expect(await tenantDeSesion(c)).toBe(X);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });
});
