// Spec 033 (T3, rojo): las cuatro funciones de plataforma `auth.catalogo_*` de la migracion 0091 (D-3, D-8; CA-4, CA-6). El catalogo
// global lo edita solo el super-admin: sesion viva con alta en `admin_plataforma` y factor distinto de `pendiente` (como
// `auth.plataforma_yo` de 0080), revalidada en cada llamada; compare-and-set por version (CA409), RUC repetido (CA420), entradas
// invalidas (22023) e historial solo insercion con actor, accion, antes y despues. Catalogo: dueño contapp_auth, search_path fijo,
// EXECUTE solo contapp_backend (patron `auth.gnd_global_*`). Contrato en `catalogo-global-soporte.ts`. Hasta T10 fallan por funcion
// o tabla inexistente.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  cod,
  conExecute,
  EscenarioCatalogo,
  filas,
  FIRMAS,
  infoFuncion,
  llamar,
  ROLES_APP,
  SQL,
  textoError,
  type DatosProveedor,
  type Llamada,
} from "./catalogo-global-soporte";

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
const listar = (busqueda: string | null, limite: number | null = 200, t = adm.token) =>
  llamar(app, SQL.listar, [t, busqueda, limite]);
const crear = (ruc: string, d: DatosProveedor = {}, t = adm.token) =>
  llamar(app, SQL.crear, [
    t,
    ruc,
    d.razon === undefined ? null : d.razon,
    d.isc === undefined ? true : d.isc,
    d.icbper === undefined ? false : d.icbper,
    d.nota === undefined ? null : d.nota,
  ]);
const editar = (
  ruc: string,
  d: DatosProveedor & { activa?: boolean | null; version?: number | null },
  t = adm.token,
) =>
  llamar(app, SQL.editar, [
    t,
    ruc,
    d.razon === undefined ? null : d.razon,
    d.isc === undefined ? true : d.isc,
    d.icbper === undefined ? false : d.icbper,
    d.nota === undefined ? null : d.nota,
    d.activa === undefined ? true : d.activa,
    d.version === undefined ? 1 : d.version,
  ]);
const historial = (ruc: string, limite: number | null = 50, t = adm.token) =>
  llamar(app, SQL.historial, [t, ruc, limite]);
async function nuevo(d: DatosProveedor = {}) {
  const ruc = ec.rucNuevo();
  const f = filas(await crear(ruc, d))[0];
  return { ruc, fila: f };
}
const totales = async () => ({
  proveedores: Number((await admin.query("select count(*)::int as n from proveedor_global")).rows[0].n),
  historial: Number((await admin.query("select count(*)::int as n from proveedor_global_historial")).rows[0].n),
});

// =================================================================================================
describe("0091 · las cuatro funciones de plataforma en el catalogo (CA-6)", () => {
  for (const k of ["listar", "crear", "editar", "historial"] as const) {
    it(`${FIRMAS[k]}: SECURITY DEFINER de contapp_auth, search_path fijo, sin PUBLIC; solo contapp_backend la ejecuta`, async () => {
      const i = await infoFuncion(admin, FIRMAS[k]).catch(() => {
        throw new Error(`falta la funcion ${FIRMAS[k]} (migracion 0091)`);
      });
      expect(i).toEqual({
        secdef: true,
        config: ["search_path=pg_catalog, pg_temp"],
        dueno: "contapp_auth",
        duenoSuper: false,
        duenoBypass: false,
      });
      expect(
        await conExecute(admin, FIRMAS[k], ROLES_APP.filter((r) => r !== "contapp_auth")),
      ).toEqual(["contapp_backend"]);
    });
  }

  it("una sola firma por nombre y ninguna lee tablas del estudio (solo sesion, alta y las dos tablas del catalogo)", async () => {
    const r = await admin.query(
      `select p.proname, p.prosrc from pg_proc p where p.pronamespace = 'auth'::regnamespace and p.proname like 'catalogo\\_%'`,
    );
    expect(r.rows.map((x) => x.proname).sort(), "faltan funciones (migracion 0091)").toEqual([
      "catalogo_crear",
      "catalogo_editar",
      "catalogo_historial",
      "catalogo_listar",
    ]);
    for (const f of r.rows)
      for (const t of ["cliente", "compra", "regla_confirmacion", "correccion_confirmacion", "regla_aprendida", "membresia", "auditoria", "tenant"])
        expect(new RegExp(`public\\.${t}\\b`, "i").test(f.prosrc), `${f.proname} menciona ${t}`).toBe(false);
  });
});

// =================================================================================================
describe("0091 · quien llama: sesion viva de super-admin con factor (42501, CA-4)", () => {
  let ruc: string;
  beforeAll(async () => {
    ruc = (await nuevo()).ruc;
  });

  /** Una llamada valida de cada funcion con `t` como sesion. */
  const con = (t: Buffer): [string, () => Promise<Llamada>][] => [
    ["listar", () => listar(null, 10, t)],
    ["crear", () => crear(ec.rucNuevo(), {}, t)],
    ["editar", () => editar(ruc, { activa: true, version: 1, isc: false }, t)],
    ["historial", () => historial(ruc, 10, t)],
  ];
  async function rechazadas(t: Buffer, nombre: string) {
    const antes = await totales();
    for (const [k, f] of con(t)) {
      const r = await f();
      expect(cod(r), `${nombre}: ${k}`).toBe("42501");
      expect(r.ok ? "" : r.message, `${nombre}: ${k} mensaje fijo`).toBe("permiso_denegado");
    }
    expect(await totales(), `${nombre}: sin efectos`).toEqual(antes);
    expect((await ec.proveedor(ruc))?.version, `${nombre}: version intacta`).toBe(1);
  }

  it("un token que no es de ninguna sesion da 42501 en las cuatro", async () => {
    await rechazadas(Buffer.alloc(32, 9), "token desconocido");
  });

  it("la sesion viva del Dueño de un estudio (sin alta en admin_plataforma) da 42501 en las cuatro", async () => {
    await rechazadas(await ec.sesionDeEstudio(), "Dueño de estudio");
  });

  it("la sesion `pendiente` del super-admin (sin el segundo factor) da 42501 en las cuatro (CA-4 «sin factor»)", async () => {
    const p = await ec.administrador("pendiente");
    await rechazadas(p.token, "pendiente");
  });

  it("una sesion de administrador revocada, inactiva mas de 2 horas o cuya alta se retiro da 42501 en las cuatro", async () => {
    const a1 = await ec.administrador();
    await admin.query("update auth.sesion set revocada_en = now() where token_hash = $1", [a1.token]);
    await rechazadas(a1.token, "revocada");
    const a2 = await ec.administrador();
    await admin.query("update auth.sesion set ultimo_uso = now() - interval '3 hours' where token_hash = $1", [a2.token]);
    await rechazadas(a2.token, "inactiva");
    const a3 = await ec.administrador();
    await admin.query("delete from admin_plataforma where usuario_id = $1", [a3.id]);
    await rechazadas(a3.token, "alta retirada");
  });

  it("los roles de la app que no son el backend ni siquiera la ejecutan (42501), tampoco con un token valido", async () => {
    for (const rol of ["contapp_worker", "contapp_app", "contapp_platform"]) {
      expect(cod(await llamar(app, SQL.listar, [adm.token, null, 10], { rol })), rol).toBe("42501");
      expect(cod(await llamar(app, SQL.crear, [adm.token, ec.rucNuevo(), null, true, false, null], { rol })), rol).toBe("42501");
    }
  });

  it("la sesion `sin_factor` y la `verificado` del super-admin si las ejecutan (la prueba no es vacua)", async () => {
    const v = await ec.administrador("verificado");
    for (const t of [adm.token, v.token]) {
      for (const [k, f] of con(t)) {
        if (k === "editar") continue; // cambia la version: se prueba aparte
        expect(cod(await f()), k).toBe("ok");
      }
    }
    expect(cod(await editar(ruc, { activa: true, version: 1, isc: false }, v.token))).toBe("ok");
  });
});

// =================================================================================================
describe("0091 · crear (D-3, CA-4)", () => {
  it("crea la fila activa en version 1 con sus marcas, razon social y nota, y devuelve la fila completa", async () => {
    const { ruc, fila } = await nuevo({ razon: "PROVEEDOR CANARIO SAC", isc: true, icbper: true, nota: "marca de prueba" });
    expect(fila).toMatchObject({
      ruc,
      razon_social: "PROVEEDOR CANARIO SAC",
      emisor_isc: true,
      emisor_icbper: true,
      nota: "marca de prueba",
      activa: true,
      version: 1,
    });
    expect(await ec.proveedor(ruc)).toMatchObject({ ruc, version: 1, activa: true });
  });

  it("deja una fila `creado` en el historial: antes nulo, despues con la fila y el usuario del super-admin", async () => {
    const { ruc } = await nuevo({ razon: "HISTORIAL SAC", isc: false, icbper: true });
    const h = await ec.historialDe(ruc);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ ruc, accion: "creado", antes: null, usuario_id: adm.id });
    expect(h[0].despues).toMatchObject({
      ruc,
      razon_social: "HISTORIAL SAC",
      emisor_isc: false,
      emisor_icbper: true,
      activa: true,
      version: 1,
    });
  });

  it("un RUC ya existente da CA420 y no cambia nada", async () => {
    const { ruc } = await nuevo();
    const antes = await totales();
    expect(cod(await crear(ruc, { isc: false, icbper: true }))).toBe("CA420");
    expect(await totales()).toEqual(antes);
    expect((await ec.proveedor(ruc)).emisor_isc).toBe(true);
  });

  it("RUC que no es 20 de 11 digitos da 22023 (RUC 10, 10 y 12 digitos, letras, nulo)", async () => {
    for (const ruc of ["10123456789", "2012345678", "201234567890", "20A23456789", " 2012345678", null])
      expect(cod(await crear(ruc as string)), `ruc ${JSON.stringify(ruc)}`).toBe("22023");
  });

  it("razon social vacia, de 201, con controles o marcas bidi, nota de 501 o con controles y marcas nulas dan 22023; nada se escribe", async () => {
    const antes = await totales();
    const casos: [string, DatosProveedor][] = [
      ["razon vacia", { razon: "" }],
      ["razon 201", { razon: "R".repeat(201) }],
      ["razon con salto de linea", { razon: "PROVEEDOR\nSAC" }],
      ["razon con BEL", { razon: "PROVEEDOR\u0007SAC" }],
      ["razon con bidi", { razon: "PROVEEDOR ‮CAS" }],
      ["nota 501", { nota: "N".repeat(501) }],
      ["nota con escape", { nota: "nota \u001b[31m roja" }],
      ["isc nulo", { isc: null }],
      ["icbper nulo", { icbper: null }],
    ];
    for (const [k, d] of casos) expect(cod(await crear(ec.rucNuevo(), d)), k).toBe("22023");
    expect(await totales()).toEqual(antes);
  });

  it("razon social de 200 y nota de 500 se admiten; el texto con `<script>` y comillas se guarda tal cual (sin interpretarse)", async () => {
    const r1 = await nuevo({ razon: "R".repeat(200), nota: "N".repeat(500) });
    expect([r1.fila.razon_social.length, r1.fila.nota.length]).toEqual([200, 500]);
    const raro = `<script>alert('x')</script> "; drop table proveedor_global; --`;
    const r2 = await nuevo({ razon: raro, nota: raro });
    expect([r2.fila.razon_social, r2.fila.nota]).toEqual([raro, raro]);
  });
});

// =================================================================================================
describe("0091 · editar: compare-and-set por version, desactivar e historial (D-3, CA-4)", () => {
  it("edita marcas, razon social y nota con la version vigente y devuelve version + 1; historial `editado` con antes y despues", async () => {
    const { ruc } = await nuevo({ razon: "ANTES SAC", isc: true, icbper: false });
    const f = filas(await editar(ruc, { razon: "DESPUES SAC", isc: true, icbper: true, nota: "n", activa: true, version: 1 }))[0];
    expect(f).toMatchObject({ ruc, razon_social: "DESPUES SAC", emisor_icbper: true, nota: "n", activa: true, version: 2 });
    const h = await ec.historialDe(ruc);
    expect(h.map((x) => x.accion)).toEqual(["creado", "editado"]);
    expect(h[1].antes).toMatchObject({ razon_social: "ANTES SAC", emisor_icbper: false, version: 1 });
    expect(h[1].despues).toMatchObject({ razon_social: "DESPUES SAC", emisor_icbper: true, version: 2 });
    expect(h[1].usuario_id).toBe(adm.id);
  });

  it("desactivar deja `desactivado` y reactivar `activado` en el historial (la fila no se borra)", async () => {
    const { ruc } = await nuevo();
    expect(filas(await editar(ruc, { activa: false, version: 1 }))[0]).toMatchObject({ activa: false, version: 2 });
    expect(filas(await editar(ruc, { activa: true, version: 2 }))[0]).toMatchObject({ activa: true, version: 3 });
    expect((await ec.historialDe(ruc)).map((x) => x.accion)).toEqual(["creado", "desactivado", "activado"]);
    expect(await ec.proveedor(ruc)).toBeDefined();
  });

  it("una version distinta de la vigente da CA409 y no cambia la fila ni el historial (409 `version_cambiada`)", async () => {
    const { ruc } = await nuevo();
    expect(cod(await editar(ruc, { isc: false, version: 1 }))).toBe("ok");
    const antes = await totales();
    for (const v of [1, 3]) expect(cod(await editar(ruc, { isc: true, version: v })), `version ${v}`).toBe("CA409");
    expect(await totales()).toEqual(antes);
    expect(await ec.proveedor(ruc)).toMatchObject({ emisor_isc: false, version: 2 });
  });

  it("un RUC que no esta en el catalogo da P0002; entradas invalidas dan 22023 (version y activa nulas, version 0, razon con control)", async () => {
    expect(cod(await editar(ec.rucNuevo(), { version: 1 }))).toBe("P0002");
    const { ruc } = await nuevo();
    for (const [k, d] of [
      ["version nula", { version: null }],
      ["version 0", { version: 0 }],
      ["activa nula", { activa: null }],
      ["razon con control", { razon: "A\u0001B" }],
      ["nota 501", { nota: "N".repeat(501) }],
      ["isc nulo", { isc: null }],
    ] as const)
      expect(cod(await editar(ruc, d)), k).toBe("22023");
    expect((await ec.proveedor(ruc)).version).toBe(1);
  });

  it("un RUC 10 o con formato invalido no se edita (22023, nunca P0002 que delate la forma)", async () => {
    for (const ruc of ["10123456789", "2012345678"]) expect(cod(await editar(ruc, { version: 1 })), ruc).toBe("22023");
  });
});

// =================================================================================================
describe("0091 · listar e historial", () => {
  it("listar: busqueda por parte del RUC o de la razon social (sin distinguir mayusculas), ordenada por RUC; nula = todas", async () => {
    const marca = `BUSCA${ec.ea.esc.marca.toUpperCase()}`;
    const a = await nuevo({ razon: `${marca} UNO SAC` });
    const b = await nuevo({ razon: `${marca} DOS SAC` });
    const porRazon = filas(await listar(marca.toLowerCase()));
    expect(porRazon.map((x) => x.ruc)).toEqual([a.ruc, b.ruc].sort());
    expect(Object.keys(porRazon[0]).sort()).toEqual(
      ["activa", "actualizada_en", "emisor_icbper", "emisor_isc", "nota", "razon_social", "ruc", "version"],
    );
    expect(filas(await listar(a.ruc.slice(2))).map((x) => x.ruc)).toContain(a.ruc);
    const todas = filas(await listar(null)).map((x) => x.ruc as string);
    expect(todas).toEqual([...todas].sort());
    expect(filas(await listar("", 200)).length).toBe(Math.min(200, todas.length));
  });

  it("listar: limite fuera de 1..200 o nulo da 22023; con limite 1 devuelve una fila", async () => {
    await nuevo();
    for (const l of [0, 201, -1, null]) expect(cod(await listar(null, l)), `limite ${l}`).toBe("22023");
    expect(filas(await listar(null, 1))).toHaveLength(1);
  });

  it("historial: solo el del RUC pedido, lo mas reciente primero, con accion, antes, despues, actor y fecha; limite 1..200", async () => {
    const { ruc } = await nuevo();
    const otro = await nuevo();
    await editar(ruc, { isc: false, version: 1 });
    await editar(ruc, { activa: false, isc: false, version: 2 });
    const h = filas(await historial(ruc));
    expect(h.map((x) => x.accion)).toEqual(["desactivado", "editado", "creado"]);
    expect(h.every((x) => x.ruc === ruc)).toBe(true);
    expect(h[0]).toMatchObject({ usuario_id: adm.id });
    for (const k of ["id", "antes", "despues", "ocurrida_en"]) expect(h[0], k).toHaveProperty(k);
    expect(filas(await historial(ruc, 1)).map((x) => x.accion)).toEqual(["desactivado"]);
    expect(filas(await historial(otro.ruc)).map((x) => x.accion)).toEqual(["creado"]);
    for (const l of [0, 201, null]) expect(cod(await historial(ruc, l)), `limite ${l}`).toBe("22023");
  });

  it("el historial es solo insercion: ni contapp_auth (dueño de las funciones) lo actualiza ni lo borra", async () => {
    const { ruc } = await nuevo();
    for (const s of [
      "update proveedor_global_historial set accion = 'editado' where ruc = $1",
      "delete from proveedor_global_historial where ruc = $1",
    ]) {
      const c = await admin.connect();
      try {
        await c.query("BEGIN");
        await c.query("SET LOCAL ROLE contapp_auth");
        const r = await c.query(s, [ruc]).then(
          () => "ok",
          (e: { code?: string }) => String(e.code),
        );
        expect(r, s).toBe("42501");
      } finally {
        await c.query("ROLLBACK").catch(() => undefined);
        c.release();
      }
    }
    expect(await ec.historialDe(ruc)).toHaveLength(1);
  });

  it("los rechazos no delatan datos: el mensaje no trae el RUC, la razon social ni la nota", async () => {
    const { ruc } = await nuevo({ razon: "CANARIO-RAZON-033", nota: "CANARIO-NOTA-033" });
    for (const r of [
      await crear(ruc, { razon: "CANARIO-RAZON-033", nota: "CANARIO-NOTA-033" }),
      await editar(ruc, { razon: "CANARIO-RAZON-033", nota: "CANARIO-NOTA-033", version: 9 }),
      await crear(ruc, { razon: "CANARIO-RAZON-033\u0007" }),
    ]) {
      expect(r.ok).toBe(false);
      const t = textoError(r);
      for (const c of [ruc, "CANARIO-RAZON-033", "CANARIO-NOTA-033"]) expect(t, c).not.toContain(c);
    }
  });
});
