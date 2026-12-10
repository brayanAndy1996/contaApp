/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 043 (T4, rojo): la edición de una compra (014, `POST …/compras/:id/editar`) lleva los datos nuevos del formato oficial, con
// versión y auditoría como cualquier otro campo (CA-7), sin romper nada de hoy (CA-12).
//
// CONTRATO que fija T4 (plan 043: «DTO zod en packages/shared para la edición de compras; endpoints existentes sin rutas nuevas»):
//  - `cambios` admite, además de las columnas de monto, `datosOficiales` (`{ car?, fechaVencimiento?, damAnio?, modificado? }`). Un
//    `cambios` con solo `datosOficiales` es válido (no cuenta como «sin cambios»). `nombreContraparte` NO existe en compras (400).
//  - Es una MEZCLA por dato: lo que viene se cambia, lo que no viene queda como estaba, `null` borra ese dato. `modificado` se reemplaza
//    entero (o `null` lo borra) porque solo vale completo: fecha, tipo, serie y número (`dam` opcional).
//  - La versión nueva (acción `editar`, `operacion_id`, `usuario_id` del actor y una fila `compra.operacion` en la auditoría) lleva
//    los datos mezclados; la versión anterior no cambia. Las demás acciones (clasificar, excluir, restaurar, editar solo montos…) arrastran
//    los datos nuevos tal cual: una versión nueva nunca los pierde.
//  - La respuesta (`fila`) trae `datosOficiales` solo si la compra tiene alguno.
import { createDb, type ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  type Actor,
  type BancoCompras,
  type Estudio,
  type IdsPorNumero,
} from "../../../test/soporte-compras.js";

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
const titular = (): Actor => E.titular;

/**
 * Control de que `datosOficiales` ES una forma válida (si no, todo 400 de abajo sería por la razón equivocada): una edición válida
 * de OTRA compra del mismo cliente tiene que dar 200. Después de esta llamada se toma la foto de «antes».
 */
async function conControl(c: Cliente, ids: IdsPorNumero): Promise<void> {
  const r = await editar(c, ids["F001-1040"]!, 1, { datosOficiales: { car: "CONTROL1" } });
  expect(r.status, `control: ${r.text}`).toBe(200);
}

async function escenario(): Promise<{ c: Cliente; ids: IdsPorNumero; id: string }> {
  const c = await v.cliente(E, { responsable: contador.id, colaboradores: [lectura.id] });
  const ids = await v.sembrarFixture(E.tenantId, c.id, { usuarioId: E.titular.id, conocidos: true });
  return { c, ids, id: ids["F001-3064"]! };
}
const post = (a: Actor, c: Cliente, ruta: string, cuerpo?: unknown) => v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo ?? {});
const editar = (c: Cliente, id: string, versionBase: number, cambios: unknown) => post(titular(), c, `/${id}/editar`, { versionBase, cambios });

const DATOS = {
  car: "2070000004501F0010000000123",
  fechaVencimiento: "2026-11-05",
  damAnio: "2026",
  modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" },
};
const COLUMNAS = {
  car: "2070000004501F0010000000123",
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
      `select n::int as n, accion, operacion_id, usuario_id, excluida, clasificada, bi_dg::text as bi_dg, car,
              fecha_vencimiento::text as fecha_vencimiento, dam_anio::int as dam_anio, mod_fecha::text as mod_fecha, mod_tipo,
              mod_serie, mod_numero, mod_dam from compra_version where compra_id = $1 order by n`,
      [id],
    )
  ).rows;
const soloDatos = (x: Record<string, any>) => Object.fromEntries(Object.keys(NULOS).map((k) => [k, x[k]]));

// =================================================================================================
describe("CA-7 · editar los datos nuevos de una compra: versión y auditoría", () => {
  it("200: la versión 2 lleva los 8 datos nuevos; la 1 no cambia; la operación `editar` queda a nombre de quien editó", async () => {
    const { c, id } = await escenario();
    const r = await editar(c, id, 1, { datosOficiales: DATOS });
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila.datosOficiales).toEqual(DATOS);

    const vs = await versiones(id);
    expect(vs.map((x) => [x.n, x.accion])).toEqual([[1, "original"], [2, "editar"]]);
    expect(soloDatos(vs[0]!)).toEqual(NULOS);
    expect(soloDatos(vs[1]!)).toEqual(COLUMNAS);
    expect(vs[1]!.bi_dg).toBe(vs[0]!.bi_dg); // no cambió ningún monto
    expect(vs[1]!.usuario_id).toBe(E.titular.id);
    expect(vs[1]!.operacion_id).not.toBeNull();

    const ops = await v.operaciones(c.id);
    expect(ops.filter((o) => o.tipo === "editar")).toHaveLength(1);
    const aud = await admin.pool.query(
      "select actor_tipo, usuario_id, cliente_id, datos from auditoria where tenant_id = $1 and accion = 'compra.operacion' and entidad_id = $2",
      [E.tenantId, vs[1]!.operacion_id],
    );
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]).toMatchObject({ usuario_id: E.titular.id, cliente_id: c.id });
    expect(aud.rows[0].datos).toMatchObject({ tipo: "editar", filas: 1 });
    expect(JSON.stringify(aud.rows[0].datos), "la auditoría no copia los datos nuevos").not.toContain(DATOS.car);
  });

  it("montos y datos nuevos en la misma edición: una sola versión con los dos", async () => {
    const { c, id } = await escenario();
    const r = await editar(c, id, 1, { biDg: "200.00", igvDg: "36.00", datosOficiales: { car: "ABC123", fechaVencimiento: "2026-12-01" } });
    expect(r.status, r.text).toBe(200);
    const vs = await versiones(id);
    expect(vs).toHaveLength(2);
    expect(vs[1]).toMatchObject({ bi_dg: "200.00", car: "ABC123", fecha_vencimiento: "2026-12-01", dam_anio: null, mod_tipo: null });
  });

  it("mezcla por dato: lo que no viene se queda, lo que viene cambia, `null` borra", async () => {
    const { c, id } = await escenario();
    expect((await editar(c, id, 1, { datosOficiales: DATOS })).status).toBe(200);
    expect((await editar(c, id, 2, { datosOficiales: { car: "NUEVO99" } })).status).toBe(200);
    expect((await editar(c, id, 3, { datosOficiales: { fechaVencimiento: null, damAnio: null } })).status).toBe(200);
    const vs = await versiones(id);
    expect(soloDatos(vs[2]!)).toEqual({ ...COLUMNAS, car: "NUEVO99" });
    expect(soloDatos(vs[3]!)).toEqual({ ...COLUMNAS, car: "NUEVO99", fecha_vencimiento: null, dam_anio: null });
  });

  it("`modificado` se reemplaza entero (sin `dam` si no viene) y `null` lo borra", async () => {
    const { c, id } = await escenario();
    expect((await editar(c, id, 1, { datosOficiales: DATOS })).status).toBe(200);
    const nuevo = { fecha: "2026-09-15", tipo: "01", serie: "F002", numero: "77" };
    expect((await editar(c, id, 2, { datosOficiales: { modificado: nuevo } })).status).toBe(200);
    expect((await editar(c, id, 3, { datosOficiales: { modificado: null } })).status).toBe(200);
    const vs = await versiones(id);
    expect(soloDatos(vs[2]!)).toMatchObject({ mod_fecha: "2026-09-15", mod_tipo: "01", mod_serie: "F002", mod_numero: "77", mod_dam: null, car: DATOS.car });
    expect(soloDatos(vs[3]!)).toMatchObject({ mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, mod_dam: null, car: DATOS.car });
  });
});

describe("CA-7 · ninguna versión nueva pierde los datos nuevos", () => {
  it("editar solo montos, clasificar, excluir y restaurar arrastran el CAR, el vencimiento, la DAM y el documento modificado", async () => {
    const { c, id } = await escenario();
    expect((await editar(c, id, 1, { datosOficiales: DATOS })).status).toBe(200);
    expect((await editar(c, id, 2, { biDg: "150.00", igvDg: "27.00" })).status).toBe(200);
    expect((await post(titular(), c, `/${id}/clasificar`, { versionBase: 3, destino: "DNG" })).status).toBe(200);
    expect((await post(titular(), c, `/${id}/excluir`, { versionBase: 4, motivo: "Prueba" })).status).toBe(200);
    expect((await post(titular(), c, `/${id}/restaurar`, { versionBase: 5 })).status).toBe(200);
    const vs = await versiones(id);
    expect(vs.map((x) => x.accion)).toEqual(["original", "editar", "editar", "clasificar", "excluir", "restaurar"]);
    for (const x of vs.slice(1)) expect(soloDatos(x), `versión ${x.n}`).toEqual(COLUMNAS);
  });

  it("deshacer vuelve a los datos de la versión anterior y rehacer los repone", async () => {
    const { c, id } = await escenario();
    expect((await editar(c, id, 1, { datosOficiales: DATOS })).status).toBe(200);
    expect((await editar(c, id, 2, { datosOficiales: { car: "CAMBIADO1" } })).status).toBe(200);
    expect((await post(titular(), c, "/deshacer")).status).toBe(200);
    expect(soloDatos((await versiones(id)).at(-1)!)).toEqual(COLUMNAS);
    expect((await post(titular(), c, "/rehacer")).status).toBe(200);
    expect(soloDatos((await versiones(id)).at(-1)!)).toEqual({ ...COLUMNAS, car: "CAMBIADO1" });
  });
});

describe("CA-12 · sin datos nuevos todo es como hoy", () => {
  it("editar solo montos en una compra sin datos nuevos no inventa ninguno y la respuesta no trae `datosOficiales`", async () => {
    const { c, id } = await escenario();
    const r = await editar(c, id, 1, { biDg: "200.00" });
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila).not.toHaveProperty("datosOficiales");
    const vs = await versiones(id);
    expect(soloDatos(vs[0]!)).toEqual(NULOS);
    expect(soloDatos(vs[1]!)).toEqual(NULOS);
  });

  it("`datosOficiales` vacío ({}) como único cambio: 400 solicitud_invalida (igual que «sin cambios»)", async () => {
    const { c, ids, id } = await escenario();
    await conControl(c, ids);
    const antes = await v.foto(c.id);
    const r = await editar(c, id, 1, { datosOficiales: {} });
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await v.foto(c.id)).toEqual(antes);
  });
});

describe("CA-7 · datos nuevos inválidos: 400 y no se escribe nada", () => {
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
    ["nombreContraparte (solo ventas)", { nombreContraparte: "NO VA" }],
    ["clave desconocida", { cualquiera: "x" }],
  ])("%s", async (_n, datos) => {
    const { c, ids, id } = await escenario();
    await conControl(c, ids);
    const antes = await v.foto(c.id);
    const r = await editar(c, id, 1, { datosOficiales: datos });
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("el lector no puede editar (403 permiso_denegado) y no escribe", async () => {
    const { c, id } = await escenario();
    const antes = await v.foto(c.id);
    const r = await post(lectura, c, `/${id}/editar`, { versionBase: 1, cambios: { datosOficiales: DATOS } });
    expect(r.status, r.text).toBe(403);
    expect(r.body).toEqual({ codigo: "permiso_denegado" });
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("versionBase obsoleta con datos nuevos: 409 version_obsoleta y no se escribe", async () => {
    const { c, id } = await escenario();
    expect((await editar(c, id, 1, { datosOficiales: { car: "UNO1" } })).status).toBe(200);
    const r = await editar(c, id, 1, { datosOficiales: { car: "DOS2" } });
    expect(r.status, r.text).toBe(409);
    expect(r.body).toMatchObject({ codigo: "version_obsoleta", versionVigente: 2 });
    expect((await versiones(id)).at(-1)!.car).toBe("UNO1");
  });
});
