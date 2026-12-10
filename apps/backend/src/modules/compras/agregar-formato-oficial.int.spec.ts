/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 043 (T5, TDD): el ALTA MANUAL de una compra (014, `POST …/compras`, D-7) lleva los datos nuevos del formato oficial en la versión 1
// (CA-7; alcance de la spec: «datos nuevos también en el alta manual de compras», aprobado por el usuario 2026-12-05). Mismo estilo y
// contrato que `formato-oficial.int.spec.ts` (edición).
//
// CONTRATO:
//  - El cuerpo de `agregarCompraSchema` admite `datosOficiales?` = `{ car?, fechaVencimiento?, damAnio?, modificado? }` (`modificado` completo:
//    fecha, tipo, serie y número; `dam` opcional). Sin `nombreContraparte` ni claves desconocidas (400). Todo opcional: sin `datosOficiales`
//    el alta es la de hoy (CA-12).
//  - La versión 1 (acción `agregada`, usuario del actor, sin operación) guarda los datos; la respuesta (`fila`) los devuelve solo si hay.
//  - Un dato inválido es 400 `solicitud_invalida` y no se escribe nada. Una clave repetida sigue siendo 409 `duplicado`, con o sin datos.
//  - Una edición posterior (versión 2) parte de esos datos y la mezcla por dato los conserva.
import { createDb, type ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let E: Estudio;
let contador: Actor;
let lectura: Actor;
let admin: ContappDb;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  lectura = await p.miembro(E.tenantId, "lectura");
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url) throw new Error("falta MIGRATIONS_DATABASE_URL para las pruebas de formato oficial");
  admin = createDb({ rolApp: "contapp_backend", url, poolMax: 2 });
});
afterAll(async () => {
  await admin?.close();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
async function escenario(): Promise<{ c: Cliente }> {
  const c = await v.cliente(E, { responsable: contador.id, colaboradores: [lectura.id] });
  await v.sembrarFixture(E.tenantId, c.id, { usuarioId: E.titular.id, conocidos: true });
  return { c };
}
const post = (a: Actor, c: Cliente, ruta: string, cuerpo?: unknown) => v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo ?? {});
const agregar = (c: Cliente, cuerpo: unknown, a: Actor = E.titular) => post(a, c, "", cuerpo);
const editar = (c: Cliente, id: string, versionBase: number, cambios: unknown) => post(E.titular, c, `/${id}/editar`, { versionBase, cambios });

const cuerpo = (numero: string, extra: Record<string, unknown> = {}) => ({
  tipo: "01",
  serie: "F001",
  numero,
  proveedor: { tipo: "6", numero: "20700000099", razonSocial: "PROVEEDOR AGREGADO SAC" },
  fecha: "2026-10-15",
  moneda: "PEN",
  montos: { biDg: "100.00", igvDg: "18.00" },
  ...extra,
});

const DATOS = {
  car: "2070000009901F0010000007001",
  fechaVencimiento: "2026-11-05",
  damAnio: "2026",
  modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" },
};
const COLUMNAS = {
  car: "2070000009901F0010000007001",
  fecha_vencimiento: "2026-11-05",
  dam_anio: 2026,
  mod_fecha: "2026-10-01",
  mod_tipo: "50",
  mod_serie: "118",
  mod_numero: "123456",
  mod_dam: "118",
};
const NULOS = { car: null, fecha_vencimiento: null, dam_anio: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, mod_dam: null };

/** Las versiones de la compra con sus datos nuevos, con el superusuario (lo que de verdad quedó guardado). */
const versiones = async (id: string): Promise<Record<string, any>[]> =>
  (
    await admin.pool.query(
      `select n::int as n, accion, operacion_id, usuario_id, bi_dg::text as bi_dg, car, fecha_vencimiento::text as fecha_vencimiento,
              dam_anio::int as dam_anio, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero, mod_dam
         from compra_version where compra_id = $1 order by n`,
      [id],
    )
  ).rows;
const soloDatos = (x: Record<string, any>) => Object.fromEntries(Object.keys(NULOS).map((k) => [k, x[k]]));

// =================================================================================================
describe("CA-7 · alta manual con los datos nuevos", () => {
  it("201: la versión 1 (acción `agregada`) lleva los 8 datos y la respuesta los devuelve", async () => {
    const { c } = await escenario();
    const r = await agregar(c, cuerpo("7001", { datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(201);
    expect(r.body.fila).toMatchObject({ origen: "agregada", version: 1, numero: "7001" });
    expect(r.body.fila.datosOficiales).toEqual(DATOS);
    const vs = await versiones(r.body.fila.id);
    expect(vs).toHaveLength(1);
    expect(vs[0]).toMatchObject({ n: 1, accion: "agregada", usuario_id: E.titular.id, operacion_id: null, bi_dg: "100.00" });
    expect(soloDatos(vs[0]!)).toEqual(COLUMNAS);
  });

  it("201 con solo parte de los datos (CAR y vencimiento): el resto NULL y sin `modificado` en la respuesta", async () => {
    const { c } = await escenario();
    const r = await agregar(c, cuerpo("7002", { datosOficiales: { car: "ABC123", fechaVencimiento: "2026-12-01" } }));
    expect(r.status, r.text).toBe(201);
    expect(r.body.fila.datosOficiales).toEqual({ car: "ABC123", fechaVencimiento: "2026-12-01" });
    expect(soloDatos((await versiones(r.body.fila.id))[0]!)).toEqual({ ...NULOS, car: "ABC123", fecha_vencimiento: "2026-12-01" });
  });

  it("documento modificado sin `dam`: se guarda sin código de aduana", async () => {
    const { c } = await escenario();
    const modificado = { fecha: "2026-09-30", tipo: "01", serie: "F002", numero: "77" };
    const r = await agregar(c, cuerpo("7003", { tipo: "07", montos: { biDg: "-100.00", igvDg: "-18.00" }, datosOficiales: { modificado } }));
    expect(r.status, r.text).toBe(201);
    expect(r.body.fila.datosOficiales).toEqual({ modificado });
    expect(soloDatos((await versiones(r.body.fila.id))[0]!)).toEqual({
      ...NULOS,
      mod_fecha: "2026-09-30",
      mod_tipo: "01",
      mod_serie: "F002",
      mod_numero: "77",
    });
  });

  it("la edición posterior parte de los datos del alta: la mezcla por dato conserva lo que no se toca", async () => {
    const { c } = await escenario();
    const r = await agregar(c, cuerpo("7004", { datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(201);
    const e = await editar(c, r.body.fila.id, 1, { datosOficiales: { car: "NUEVO99" } });
    expect(e.status, e.text).toBe(200);
    const vs = await versiones(r.body.fila.id);
    expect(vs.map((x) => [x.n, x.accion])).toEqual([[1, "agregada"], [2, "editar"]]);
    expect(soloDatos(vs[0]!)).toEqual(COLUMNAS);
    expect(soloDatos(vs[1]!)).toEqual({ ...COLUMNAS, car: "NUEVO99" });
  });

  it("deshacer no aplica al alta (DU-14) y la lectura del detalle trae los datos de la versión vigente", async () => {
    const { c } = await escenario();
    const r = await agregar(c, cuerpo("7005", { datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(201);
    const d = await v.llamar(E.titular, "GET", `${base(c.id)}/${r.body.fila.id}`);
    expect(d.status, d.text).toBe(200);
    expect(d.body.vigente.datosOficiales).toEqual(DATOS);
  });
});

describe("CA-12 · sin datos nuevos el alta es la de hoy", () => {
  it("sin `datosOficiales`: las 8 columnas NULL y la respuesta no trae la propiedad", async () => {
    const { c } = await escenario();
    const r = await agregar(c, cuerpo("7010"));
    expect(r.status, r.text).toBe(201);
    expect(r.body.fila).not.toHaveProperty("datosOficiales");
    expect(soloDatos((await versiones(r.body.fila.id))[0]!)).toEqual(NULOS);
  });
});

describe("CA-7 · datos nuevos inválidos en el alta: 400 y no se escribe nada", () => {
  it.each([
    ["CAR en minúsculas", { car: "carprueba" }],
    ["CAR vacío", { car: "" }],
    ["CAR de 28 caracteres", { car: "A".repeat(28) }],
    ["CAR con guion", { car: "AB-12" }],
    ["CAR que no es texto", { car: 123 }],
    ["año de DAM 1981 (debe ser > 1981)", { damAnio: "1981" }],
    ["año de DAM como número", { damAnio: 2026 }],
    ["año de DAM de 3 dígitos", { damAnio: "202" }],
    ["fecha de vencimiento imposible", { fechaVencimiento: "2026-02-30" }],
    ["fecha de vencimiento DD/MM/AAAA", { fechaVencimiento: "05/11/2026" }],
    ["modificado sin número", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001" } }],
    ["modificado con tipo de 3 caracteres", { modificado: { fecha: "2026-10-01", tipo: "501", serie: "118", numero: "1" } }],
    ["modificado con dam de 4 caracteres", { modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "1", dam: "1180" } }],
    ["modificado con número de 21 caracteres", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9".repeat(21) } }],
    ["modificado con serie con barra vertical", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F|1", numero: "1" } }],
    ["modificado null (null solo borra en la edición)", { modificado: null }],
    ["datosOficiales vacío con null en un dato", { car: null }],
    ["nombreContraparte (solo ventas)", { nombreContraparte: "NO VA" }],
    ["clave desconocida", { cualquiera: "x" }],
  ])("%s", async (_n, datos) => {
    const { c } = await escenario();
    const antes = await v.foto(c.id);
    const r = await agregar(c, cuerpo("7020", { datosOficiales: datos }));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("`datosOficiales` que no es un objeto: 400 y no escribe", async () => {
    const { c } = await escenario();
    const antes = await v.foto(c.id);
    for (const datos of ["texto", 5, [], null]) {
      const r = await agregar(c, cuerpo("7021", { datosOficiales: datos }));
      expect(r.status, r.text).toBe(400);
    }
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("el lector no puede agregar (403 permiso_denegado) y no escribe", async () => {
    const { c } = await escenario();
    const antes = await v.foto(c.id);
    const r = await agregar(c, cuerpo("7022", { datosOficiales: DATOS }), lectura);
    expect(r.status, r.text).toBe(403);
    expect(r.body).toEqual({ codigo: "permiso_denegado" });
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("los datos nuevos no cambian la clave de repetición: la misma compra con y sin datos sigue siendo 409 duplicado y no escribe", async () => {
    const { c } = await escenario();
    const primera = await agregar(c, cuerpo("7023"));
    expect(primera.status, primera.text).toBe(201);
    const antes = await v.foto(c.id);
    const r = await agregar(c, cuerpo("7023", { datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(409);
    expect(r.body).toMatchObject({ codigo: "duplicado", id: primera.body.fila.id });
    expect(await v.foto(c.id)).toEqual(antes);
  });
});
