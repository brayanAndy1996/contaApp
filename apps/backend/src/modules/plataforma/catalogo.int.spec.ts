/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 033 (T5, rojo): catálogo global de proveedores del super-admin por HTTP (D-3, D-8; CA-4, CA-5 parte HTTP, CA-6 parte rutas, CA-8).
// Contrato (plan 033, «API» y `@contapp/shared`: `proveedorGlobalDtoSchema`, `historialCatalogoDtoSchema`, `senalCatalogoDtoSchema`,
// `crearProveedorGlobalSchema`, `editarProveedorGlobalSchema`; detalle en `test/soporte-catalogo-033.ts`):
//  - Cinco rutas de plataforma (`@SinEstudio`, `@SoloPlataforma`, prefijo `plataforma/catalogo`): solo el super-admin con sesión viva y alta en
//    `admin_plataforma` (revalidada en cada llamada); un usuario de estudio (también Dueño, con o sin `X-Estudio`) o sin estudio recibe 403
//    `permiso_denegado`; sin sesión 401. Todo `Cache-Control: no-store`.
//  - `GET ?busqueda=` -> 200 `{proveedores}`; `POST` -> 201 DTO (409 `ruc_existente`); `PUT :ruc` -> 200 DTO con versión + 1 (409
//    `version_cambiada`, 404 `no_encontrado`); `GET :ruc/historial?limite=` -> 200 `{items}`; `GET senales` -> 200 `{senales}` (solo n >= 3).
//  - Cuerpo o consulta inválidos: 400 `entrada_invalida`, sin escribir nada. El historial (creado, editado, activado, desactivado) es la traza:
//    no se escribe en `auditoria` de ningún estudio.
// Rojo: las rutas aún no existen (T12): responden 404 de ruta inexistente.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { forma } from "../../../test/soporte.js";
import { abrirBancoPlanes, type BancoPlanes, type SuperAdmin } from "../../../test/soporte-planes.js";
import { cumple } from "../../../test/soporte-reglas.js";
import {
  abrirLimpieza,
  CANARIO_NOTA,
  CANARIO_RAZON,
  CLAVES_HISTORIAL,
  CLAVES_PROVEEDOR,
  CLAVES_SENAL,
  ENTRADA_INVALIDA,
  NO_ENCONTRADO,
  PERMISO_DENEGADO,
  RUC_EXISTENTE,
  RUTA_CATALOGO,
  RUTA_SENALES,
  rutaCatalogoHistorial,
  rutaCatalogoRuc,
  VERSION_CAMBIADA,
  type LimpiezaCatalogo,
} from "../../../test/soporte-catalogo-033.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let p: BancoPlanes;
let admin: SuperAdmin;
let L: LimpiezaCatalogo;
beforeAll(async () => {
  p = await abrirBancoPlanes();
  L = abrirLimpieza();
  admin = await p.superAdmin();
});
afterAll(async () => {
  await L?.limpiar();
  await L?.cerrar();
  await p?.cerrar();
});

type Cuenta = { cookie: string; csrf: string };
const plat = (metodo: "GET" | "POST" | "PUT", ruta: string, cuerpo?: unknown, a: Cuenta = admin) => p.como(a, metodo, ruta, cuerpo);
const listar = (busqueda?: string) => plat("GET", busqueda === undefined ? RUTA_CATALOGO : `${RUTA_CATALOGO}?busqueda=${encodeURIComponent(busqueda)}`);
const crearApi = (cuerpo: unknown) => plat("POST", RUTA_CATALOGO, cuerpo);
const editar = (ruc: string, cuerpo: unknown) => plat("PUT", rutaCatalogoRuc(ruc), cuerpo);
const historial = (ruc: string, consulta = "") => plat("GET", rutaCatalogoHistorial(ruc, consulta));
const entrada = (ruc: string, o: Record<string, unknown> = {}) => ({ ruc, razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: false, nota: "Verificado en SUNAT", ...o });
const edicion = (o: Record<string, unknown> = {}) => ({ razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 1, ...o });
/** Proveedor nuevo por la API (RUC único registrado para la limpieza). */
async function crear(o: Record<string, unknown> = {}) {
  const ruc = L.ruc();
  const r = await crearApi(entrada(ruc, o));
  expect(r.status, r.text).toBe(201);
  return { ruc, fila: r.body };
}
const filaBd = async (ruc: string) => (await L.sqlONada("select * from proveedor_global where ruc = $1", [ruc]))[0];
const historialBd = (ruc: string) => L.sqlONada("select * from proveedor_global_historial where ruc = $1 order by ocurrida_en, id", [ruc]);
const totalBd = async (): Promise<number> => (await L.sqlONada("select count(*)::int n from proveedor_global"))[0]?.n ?? 0;
const enLista = (r: any, ruc: string) => (r.body.proveedores as any[]).find((x) => x.ruc === ruc);

const RUTAS: ReadonlyArray<readonly [string, "GET" | "POST" | "PUT", string, unknown]> = [
  ["listar", "GET", RUTA_CATALOGO, undefined],
  ["crear", "POST", RUTA_CATALOGO, entrada("20330000001")],
  ["editar", "PUT", rutaCatalogoRuc("20330000001"), edicion()],
  ["historial", "GET", rutaCatalogoHistorial("20330000001"), undefined],
  ["señales", "GET", RUTA_SENALES, undefined],
];

describe("acceso · solo el super-admin entra (CA-4, CA-6, D-8)", () => {
  it.each(RUTAS)("%s: un Dueño de estudio (con y sin X-Estudio) y un usuario sin estudio reciben el mismo 403 permiso_denegado y no se escribe nada", async (_n, metodo, ruta, cuerpo) => {
    const E = await p.estudio(await p.plan());
    const sinEstudio = await p.b.h.crearUsuario({ estudios: [] });
    const s = await p.b.h.entrar(sinEstudio);
    const antes = await totalBd();
    const rs = [
      await p.b.llamar(E.titular, metodo, ruta, cuerpo), // con X-Estudio propio
      await plat(metodo, ruta, cuerpo, E.titular), // sin X-Estudio
      await plat(metodo, ruta, cuerpo, s),
    ];
    for (const r of rs) {
      expect(r.status, `${metodo} ${ruta}: ${JSON.stringify(r.body)}`).toBe(403);
      expect(r.body).toEqual(PERMISO_DENEGADO);
      expect(r.text).not.toMatch(/20330000001|Andina|argon/i);
    }
    expect(forma(rs[1]!)).toEqual(forma(rs[2]!));
    expect(await totalBd()).toBe(antes);
  });

  it.each(RUTAS)("%s: sin sesión 401, y con CSRF u Origen ajeno no pasa", async (_n, metodo, ruta, cuerpo) => {
    const anon = await p.b.h.pedir({ metodo, ruta, cuerpo });
    expect(anon.status).toBe(401);
    if (metodo !== "GET") {
      const sinCsrf = await p.b.h.pedir({ metodo, ruta, cuerpo, cookie: admin.cookie });
      expect(sinCsrf.status).toBe(403);
      const origen = await p.como(admin, metodo, ruta, cuerpo, { origen: "https://evil.example" });
      expect(origen.status).toBe(403);
    }
  });

  it("el alta en admin_plataforma se revalida en cada llamada: sin alta, el mismo cookie recibe 403 en las cinco rutas (y con alta, 200)", async () => {
    const otro = await p.superAdmin();
    expect((await plat("GET", RUTA_CATALOGO, undefined, otro)).status).toBe(200);
    await p.sql("delete from admin_plataforma where usuario_id = $1", [otro.id]);
    for (const [, metodo, ruta, cuerpo] of RUTAS) {
      const r = await plat(metodo, ruta, cuerpo, otro);
      expect(r.status, `${metodo} ${ruta}`).toBe(403);
    }
    await p.sql("insert into admin_plataforma (usuario_id) values ($1)", [otro.id]);
    expect((await plat("GET", RUTA_CATALOGO, undefined, otro)).status).toBe(200);
  });
});

describe("GET /plataforma/catalogo (D-3)", () => {
  it("200 con {proveedores}; cada ítem cumple proveedorGlobalDtoSchema con solo sus siete claves; sin caché; por RUC", async () => {
    const a = await crear();
    const b = await crear({ razonSocial: null, nota: null, emisorIsc: false, emisorIcbper: true });
    const r = await listar();
    expect(r.status, r.text).toBe(200);
    expect(Object.keys(r.body)).toEqual(["proveedores"]);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    for (const x of r.body.proveedores as any[]) {
      expect(cumple("proveedorGlobalDtoSchema", x), JSON.stringify(x)).toBe(true);
      expect(Object.keys(x).sort()).toEqual(CLAVES_PROVEEDOR);
    }
    expect(enLista(r, a.ruc)).toMatchObject({ razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: false, nota: "Verificado en SUNAT", activa: true, version: 1 });
    expect(enLista(r, b.ruc)).toMatchObject({ razonSocial: null, nota: null, emisorIsc: false, emisorIcbper: true });
    const rucs = (r.body.proveedores as any[]).map((x) => x.ruc);
    expect(rucs).toEqual([...rucs].sort());
  });

  it("incluye los inactivos (el super-admin los puede reactivar)", async () => {
    const { ruc } = await crear();
    expect((await editar(ruc, edicion({ activa: false }))).status).toBe(200);
    expect(enLista(await listar(), ruc)).toMatchObject({ activa: false, version: 2 });
  });

  it("busqueda filtra por RUC (prefijo o completo) y por razón social sin distinguir mayúsculas; sin coincidencias, lista vacía", async () => {
    const { ruc } = await crear({ razonSocial: "Zqbuscable Andina SAC" });
    for (const q of [ruc, ruc.slice(0, 9), "zqbuscable", "ZQBUSCABLE andina"]) {
      const r = await listar(q);
      expect(r.status, `${q}: ${r.text}`).toBe(200);
      expect(enLista(r, ruc), q).toBeDefined();
    }
    const nada = await listar("zqnoexisteenningunlado");
    expect(nada.status, nada.text).toBe(200);
    expect(nada.body).toEqual({ proveedores: [] });
    const filtrada = await listar(ruc);
    expect((filtrada.body.proveedores as any[]).every((x) => x.ruc.includes(ruc) || (x.razonSocial ?? "").toLowerCase().includes(ruc))).toBe(true);
  });

  it("busqueda de más de 200 caracteres: 400 entrada_invalida", async () => {
    const r = await listar("a".repeat(201));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual(ENTRADA_INVALIDA);
  });

  it("no mezcla datos de estudios: ningún tenant ni cliente aparece", async () => {
    const E = await p.estudio(await p.plan());
    await crear();
    const r = await listar();
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toContain(E.tenantId);
  });
});

describe("POST /plataforma/catalogo (D-3, CA-4)", () => {
  it("201 con el DTO (activa, versión 1) y deja su fila `creado` en el historial con el autor y antes null", async () => {
    const ruc = L.ruc();
    const r = await crearApi(entrada(ruc, { razonSocial: CANARIO_RAZON, nota: CANARIO_NOTA }));
    expect(r.status, r.text).toBe(201);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(cumple("proveedorGlobalDtoSchema", r.body), r.text).toBe(true);
    expect(Object.keys(r.body).sort()).toEqual(CLAVES_PROVEEDOR);
    expect(r.body).toMatchObject({ ruc, razonSocial: CANARIO_RAZON, emisorIsc: true, emisorIcbper: false, nota: CANARIO_NOTA, activa: true, version: 1 });
    expect(await filaBd(ruc)).toMatchObject({ ruc, emisor_isc: true, emisor_icbper: false, activa: true, version: 1 });
    const h = await historialBd(ruc);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ accion: "creado", antes: null, usuario_id: admin.id });
    expect(h[0].despues).toMatchObject({ emisor_isc: true, emisor_icbper: false, activa: true });
  });

  it("razón social y nota son opcionales; null o ausentes quedan en null", async () => {
    const ruc = L.ruc();
    const r = await crearApi({ ruc, emisorIsc: false, emisorIcbper: true });
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({ ruc, razonSocial: null, nota: null, emisorIsc: false, emisorIcbper: true });
  });

  it("una razón social con etiqueta se guarda y devuelve como texto, sin interpretarse", async () => {
    const { fila } = await crear({ razonSocial: "<script>alert(1)</script>", nota: "<img src=x onerror=alert(1)>" });
    expect(fila.razonSocial).toBe("<script>alert(1)</script>");
    expect(fila.nota).toBe("<img src=x onerror=alert(1)>");
  });

  it("un RUC que ya existe (también desactivado): 409 ruc_existente, sin cambios y sin historial nuevo", async () => {
    const { ruc } = await crear();
    const otra = await crearApi(entrada(ruc, { razonSocial: "Otra razón", emisorIsc: false }));
    expect(otra.status, otra.text).toBe(409);
    expect(otra.body).toEqual(RUC_EXISTENTE);
    expect((await editar(ruc, edicion({ activa: false }))).status).toBe(200);
    const inactiva = await crearApi(entrada(ruc));
    expect(inactiva.status, inactiva.text).toBe(409);
    expect(inactiva.body).toEqual(RUC_EXISTENTE);
    expect(await filaBd(ruc)).toMatchObject({ razon_social: "Distribuidora Andina SAC", version: 2 });
    expect((await historialBd(ruc)).map((x) => x.accion)).toEqual(["creado", "desactivado"]);
  });

  it.each([
    ["RUC 10 (persona natural)", (r: string) => entrada("10" + r.slice(2))],
    ["RUC de 10 dígitos", (r: string) => entrada(r.slice(0, 10))],
    ["RUC de 12 dígitos", (r: string) => entrada(r + "1")],
    ["RUC con letras", (r: string) => entrada("20abc" + r.slice(5))],
    ["RUC con espacios", (r: string) => entrada(` ${r} `)],
    ["sin RUC", () => ({ razonSocial: "x", emisorIsc: true, emisorIcbper: false })],
    ["razón social de 201 caracteres", (r: string) => entrada(r, { razonSocial: "a".repeat(201) })],
    ["razón social con salto de línea", (r: string) => entrada(r, { razonSocial: "Andina\nSAC" })],
    ["razón social con carácter nulo", (r: string) => entrada(r, { razonSocial: "Andina\u0000SAC" })],
    ["nota de 501 caracteres", (r: string) => entrada(r, { nota: "n".repeat(501) })],
    ["nota con carácter de control", (r: string) => entrada(r, { nota: "a\u001fb" })],
    ["sin emisorIsc", (r: string) => ({ ruc: r, emisorIcbper: true })],
    ["sin emisorIcbper", (r: string) => ({ ruc: r, emisorIsc: true })],
    ["emisorIsc como texto", (r: string) => entrada(r, { emisorIsc: "true" })],
    ["clave extra (tenantId)", (r: string) => entrada(r, { tenantId: randomUUID() })],
    ["activa y versión (las pone el sistema)", (r: string) => entrada(r, { activa: false, version: 5 })],
    ["cuerpo vacío", () => ({})],
  ])("400 entrada_invalida y no se crea nada: %s", async (_n, armar) => {
    const ruc = L.ruc();
    const antes = await totalBd();
    const r = await crearApi(armar(ruc));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual(ENTRADA_INVALIDA);
    expect(await totalBd()).toBe(antes);
    expect(await filaBd(ruc)).toBeUndefined();
  });

  it("D-3 · la traza es el historial del catálogo: no se escribe en la auditoría de ningún estudio", async () => {
    await crear();
    const f = await p.sql("select count(*)::int n from auditoria where usuario_id = $1", [admin.id]);
    expect(f[0].n).toBe(0);
  });
});

describe("PUT /plataforma/catalogo/:ruc (D-3, CA-4)", () => {
  it("edita razón social, marcas y nota: 200 con el DTO (versión + 1, el RUC no cambia); el historial guarda antes y después con el autor", async () => {
    const { ruc } = await crear({ emisorIsc: true, emisorIcbper: false });
    const r = await editar(ruc, edicion({ razonSocial: "Nueva razón SAC", emisorIsc: false, emisorIcbper: true, nota: "Cambió de rubro" }));
    expect(r.status, r.text).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(cumple("proveedorGlobalDtoSchema", r.body), r.text).toBe(true);
    expect(r.body).toMatchObject({ ruc, razonSocial: "Nueva razón SAC", emisorIsc: false, emisorIcbper: true, nota: "Cambió de rubro", activa: true, version: 2 });
    expect(await filaBd(ruc)).toMatchObject({ razon_social: "Nueva razón SAC", emisor_isc: false, emisor_icbper: true, version: 2 });
    const h = await historialBd(ruc);
    expect(h.map((x) => x.accion)).toEqual(["creado", "editado"]);
    expect(h[1]).toMatchObject({ usuario_id: admin.id });
    expect(h[1].antes).toMatchObject({ emisor_isc: true, emisor_icbper: false, activa: true });
    expect(h[1].despues).toMatchObject({ emisor_isc: false, emisor_icbper: true, activa: true });
  });

  it("desactivar y reactivar: 200 cada vez, con las acciones `desactivado` y `activado` en el historial", async () => {
    const { ruc } = await crear();
    const d = await editar(ruc, edicion({ activa: false }));
    expect(d.status, d.text).toBe(200);
    expect(d.body).toMatchObject({ activa: false, version: 2 });
    const a = await editar(ruc, edicion({ activa: true, version: 2 }));
    expect(a.status, a.text).toBe(200);
    expect(a.body).toMatchObject({ activa: true, version: 3 });
    expect((await historialBd(ruc)).map((x) => x.accion)).toEqual(["creado", "desactivado", "activado"]);
  });

  it("una versión vieja o futura: 409 version_cambiada, sin cambios y sin historial nuevo", async () => {
    const { ruc } = await crear();
    for (const version of [2, 5]) {
      const r = await editar(ruc, edicion({ version, razonSocial: "No debe guardarse" }));
      expect(r.status, `versión ${version}: ${r.text}`).toBe(409);
      expect(r.body).toEqual(VERSION_CAMBIADA);
    }
    expect(await filaBd(ruc)).toMatchObject({ razon_social: "Distribuidora Andina SAC", version: 1 });
    expect(await historialBd(ruc)).toHaveLength(1);
  });

  it("dos ediciones con la misma versión a la vez: una gana (200) y la otra recibe 409 version_cambiada", async () => {
    const { ruc } = await crear();
    const [a, b] = await Promise.all([editar(ruc, edicion({ emisorIsc: false })), editar(ruc, edicion({ emisorIcbper: true }))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)!.body).toEqual(VERSION_CAMBIADA);
  });

  it("un RUC inexistente: 404 no_encontrado (con control: uno existente sí se edita)", async () => {
    const { ruc } = await crear();
    expect((await editar(ruc, edicion())).status, "control").toBe(200);
    const r = await editar(L.ruc(), edicion());
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual(NO_ENCONTRADO);
  });

  it.each([
    ["sin versión", { razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null, activa: true }],
    ["sin activa", { razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null, version: 1 }],
    ["sin emisorIsc", { razonSocial: null, emisorIcbper: false, nota: null, activa: true, version: 1 }],
    ["versión 0", edicion({ version: 0 })],
    ["versión decimal", edicion({ version: 1.5 })],
    ["razón social de 201 caracteres", edicion({ razonSocial: "a".repeat(201) })],
    ["nota con carácter de control", edicion({ nota: "a\nb" })],
    ["el RUC en el cuerpo (no se renombra)", edicion({ ruc: "20330000002" })],
    ["clave extra", edicion({ tenantId: randomUUID() })],
    ["cuerpo vacío", {}],
  ])("400 entrada_invalida y no cambia nada: %s", async (_n, cuerpo) => {
    const { ruc } = await crear();
    const r = await editar(ruc, cuerpo);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual(ENTRADA_INVALIDA);
    expect(await filaBd(ruc)).toMatchObject({ razon_social: "Distribuidora Andina SAC", version: 1 });
    expect(await historialBd(ruc)).toHaveLength(1);
  });

  it.each([["RUC 10", "10330000001"], ["RUC corto", "2033"], ["RUC con letras", "20abcdefghi"]])("400 entrada_invalida con la ruta mal formada: %s", async (_n, ruc) => {
    const r = await editar(ruc, edicion());
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual(ENTRADA_INVALIDA);
  });
});

describe("GET /plataforma/catalogo/:ruc/historial (D-3)", () => {
  it("200 con {items}: las más recientes primero; cada ítem cumple historialCatalogoDtoSchema con solo sus claves (sin tenant)", async () => {
    const { ruc } = await crear({ emisorIsc: true });
    expect((await editar(ruc, edicion({ emisorIsc: false }))).status).toBe(200);
    expect((await editar(ruc, edicion({ emisorIsc: false, activa: false, version: 2 }))).status).toBe(200);
    const r = await historial(ruc);
    expect(r.status, r.text).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(Object.keys(r.body)).toEqual(["items"]);
    expect((r.body.items as any[]).map((i) => i.accion)).toEqual(["desactivado", "editado", "creado"]);
    for (const i of r.body.items as any[]) {
      expect(cumple("historialCatalogoDtoSchema", i), JSON.stringify(i)).toBe(true);
      expect(Object.keys(i).sort()).toEqual(CLAVES_HISTORIAL);
      expect(i).toMatchObject({ ruc, usuarioId: admin.id });
    }
    expect(r.body.items[2].antes).toBeNull();
    expect(r.body.items[1].antes).toMatchObject({ emisorIsc: true });
    expect(r.body.items[1].despues).toMatchObject({ emisorIsc: false });
    const fechas = (r.body.items as any[]).map((i) => i.ocurridaEn);
    expect([...fechas].sort().reverse()).toEqual(fechas);
  });

  it("limite acota el tamaño: limite=1 trae solo la acción más reciente", async () => {
    const { ruc } = await crear();
    expect((await editar(ruc, edicion({ emisorIsc: false }))).status).toBe(200);
    const r = await historial(ruc, "?limite=1");
    expect(r.status, r.text).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0].accion).toBe("editado");
  });

  it("el historial de un RUC no trae el de otro", async () => {
    const a = await crear();
    const b = await crear();
    expect((await editar(b.ruc, edicion({ emisorIsc: false }))).status).toBe(200);
    const r = await historial(a.ruc, "?limite=200");
    expect(r.status, r.text).toBe(200);
    expect((r.body.items as any[]).every((i) => i.ruc === a.ruc)).toBe(true);
    expect(r.body.items).toHaveLength(1);
  });

  it.each([
    ["limite 0", "?limite=0"],
    ["limite 201", "?limite=201"],
    ["limite decimal", "?limite=1.5"],
    ["limite con letras", "?limite=abc"],
  ])("400 entrada_invalida: %s", async (_n, consulta) => {
    const { ruc } = await crear();
    const r = await historial(ruc, consulta);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual(ENTRADA_INVALIDA);
  });

  it("un RUC sin catálogo: 404 no_encontrado; un RUC mal formado: 400", async () => {
    const r = await historial(L.ruc());
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual(NO_ENCONTRADO);
    const m = await historial("10330000001");
    expect(m.status, m.text).toBe(400);
    expect(m.body).toEqual(ENTRADA_INVALIDA);
  });
});

describe("GET /plataforma/catalogo/senales (D-4, D-8; CA-5 parte HTTP)", () => {
  it("200 con {senales}: cada celda cumple senalCatalogoDtoSchema con solo ruc, señal y n (>= 3); sin caché; ordenadas por RUC y señal", async () => {
    const r = await plat("GET", RUTA_SENALES);
    expect(r.status, r.text).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(Object.keys(r.body)).toEqual(["senales"]);
    expect(Array.isArray(r.body.senales)).toBe(true);
    for (const s of r.body.senales as any[]) {
      expect(cumple("senalCatalogoDtoSchema", s), JSON.stringify(s)).toBe(true);
      expect(Object.keys(s).sort()).toEqual(CLAVES_SENAL);
      expect(s.n).toBeGreaterThanOrEqual(3);
    }
    const claves = (r.body.senales as any[]).map((s) => `${s.ruc}|${s.senal}`);
    expect(claves).toEqual([...claves].sort());
  });

  it("no acepta filtros ni ventana (D-4): una consulta con parámetros se rechaza con 400 entrada_invalida", async () => {
    for (const consulta of ["?desde=2026-01-01", "?ruc=20330000001", "?n=1"]) {
      const r = await plat("GET", `${RUTA_SENALES}${consulta}`);
      expect(r.status, `${consulta}: ${r.text}`).toBe(400);
      expect(r.body).toEqual(ENTRADA_INVALIDA);
    }
  });
});
