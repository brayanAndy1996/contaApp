// Spec 043 (T4, rojo): ventas y los datos nuevos del formato oficial (CA-7, CA-12) por HTTP. Dos entradas del backend: la importación de
// la propuesta (044, `importar/confirmar`) y el alta a mano (013, `POST …/ventas`).
//
// CONTRATO que fija T4 (plan 043: «DTO zod en packages/shared para el alta de ventas; endpoints existentes sin rutas nuevas»):
//  - `POST …/ventas` acepta `datosOficiales?` con la forma de `DatosOficiales` del plan: `fechaVencimiento` AAAA-MM-DD, `modificado`
//    `{ fecha, tipo (2), serie (≤20), numero (≤20) }` completo o ausente, `nombreContraparte` (≤200). En ventas NO se aceptan `car`,
//    `damAnio` ni `modificado.dam` (400 `solicitud_invalida`, igual que cualquier clave desconocida dentro de `datosOficiales`).
//  - El `VentaDto` de la respuesta trae `datosOficiales` SOLO si hay alguno; sin datos nuevos las claves son exactamente las de hoy.
//  - La importación confirma el archivo real (041/044) y guarda, además de lo de hoy, nombre del cliente, vencimiento y documento
//    modificado de cada fila; el layout provisional (sin esas columnas) deja todo en NULL. La auditoría `venta.agregada` no lleva los
//    datos nuevos (solo el periodo).
import { createDb, type ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, csvVentas, cuerpoVenta, fila, type Actor, type BancoVentas } from "../../../test/soporte-ventas.js";
import { conCelda, fixtureSire, sinColumna, VENTAS_REAL, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const TXT = fixtureSire(VENTAS_REAL);
const NUEVAS = ["CAR SUNAT", "Fecha Vcto/Pago", "Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "Nro CP Modificado", "Apellidos Nombres/ Razón Social"];
// Las claves del `VentaDto` de hoy (agregar.int.spec.ts): sin datos nuevos no cambian.
const COLUMNAS_DTO = [
  "baseGravada", "baseIvap", "corregida", "cuadra", "descuentoBase", "descuentoIgv", "docContraparte", "estadoMontos", "exclusion", "exonerada", "exportacion", "fechaEmision", "icbper", "id", "igv", "inafecta", "isc", "ivap", "moneda",
  "numero", "origen", "otros", "puedeVolverAlOriginal", "serie", "tipo", "tipoCambio", "tipoDocContraparte", "total", "version",
];
const DATOS = {
  fechaVencimiento: "2026-11-05",
  modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" },
  nombreContraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};
const COLUMNAS_BD = {
  fecha_vencimiento: "2026-11-05",
  mod_fecha: "2026-10-01",
  mod_tipo: "01",
  mod_serie: "F001",
  mod_numero: "9",
  nombre_contraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};
const NULOS = { fecha_vencimiento: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, nombre_contraparte: null };

let v: BancoVentas;
let admin: ContappDb;

beforeAll(async () => {
  v = await abrirBancoVentas();
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url) throw new Error("falta MIGRATIONS_DATABASE_URL para las pruebas de formato oficial");
  admin = createDb({ rolApp: "contapp_backend", url, poolMax: 2 });
});
afterAll(async () => {
  await admin?.close();
  await v?.cerrar();
});

/** Estudio y cliente nuevos con el RUC del contribuyente de prueba (el RUC es único por estudio). */
async function fresco(): Promise<{ c: { id: string; ruc: string }; a: Actor }> {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  return { c, a: F.titular };
}
const datosBd = async (clienteId: string): Promise<Record<string, Record<string, unknown>>> => {
  const r = await admin.pool.query(
    `select clave, fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero,
            nombre_contraparte from venta where cliente_id = $1`,
    [clienteId],
  );
  return Object.fromEntries(r.rows.map(({ clave, ...resto }) => [clave as string, resto as Record<string, unknown>]));
};
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array) =>
  v.bin(a, "POST", `${base(clienteId)}/importar/confirmar`, bytes);

// =================================================================================================
describe("importar el archivo real (044): guarda los datos nuevos (CA-7) sin cambiar lo de hoy (CA-12)", () => {
  it("fixture base: nombre del cliente y documento modificado de la nota de crédito; el resto NULL", async () => {
    const { c, a } = await fresco();
    const r = await confirmar(a, c.id, TXT);
    expect(r.status, r.texto).toBe(201);
    const bd = await datosBd(c.id);
    expect(Object.keys(bd)).toHaveLength(8);
    expect(bd["01|F001|10"]).toEqual({ ...NULOS, nombre_contraparte: "PRUEBA PROVEEDOR GENERICO S.A.C." });
    expect(bd["07|F001|1"]).toEqual({
      ...NULOS,
      nombre_contraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.",
      mod_fecha: "2026-10-05",
      mod_tipo: "01",
      mod_serie: "F001",
      mod_numero: "10",
    });
    expect(bd["03|B001|290"], "boleta a consumidor final: sin nombre").toEqual(NULOS);
    // Y lo de hoy sigue igual: las mismas 8 claves, con sus montos.
    const ventas = await v.ventas(c.id);
    expect(ventas.map((x) => x.clave).sort()).toEqual(Object.keys(bd).sort());
    expect(ventas.find((x) => x.clave === "01|F001|11")).toMatchObject({ base_gravada: "1837.50", igv: "330.75", total: "2168.25" });
  });

  it("con fecha de vencimiento en el archivo: AAAA-MM-DD en la BD", async () => {
    const { c, a } = await fresco();
    const r = await confirmar(a, c.id, conCelda(TXT, 1, "Fecha Vcto/Pago", "15/11/2026"));
    expect(r.status, r.texto).toBe(201);
    expect((await datosBd(c.id))["01|F001|10"]!.fecha_vencimiento).toBe("2026-11-15");
  });

  it("un archivo SIN ninguna de las columnas nuevas: 201, las mismas 8 ventas y todo NULL", async () => {
    const { c, a } = await fresco();
    const sin = NUEVAS.reduce((acc, col) => sinColumna(acc, col), TXT);
    const r = await confirmar(a, c.id, sin);
    expect(r.status, r.texto).toBe(201);
    const bd = await datosBd(c.id);
    expect(Object.keys(bd)).toHaveLength(8);
    for (const [clave, d] of Object.entries(bd)) expect(d, clave).toEqual(NULOS);
  });

  it("el layout provisional de 013 (sin esas columnas): 201 y todo NULL", async () => {
    const { c, a } = await fresco();
    const r = await confirmar(a, c.id, csvVentas([fila("F001", 1), fila("F001", 2)]));
    expect(r.status, r.texto).toBe(201);
    for (const [clave, d] of Object.entries(await datosBd(c.id))) expect(d, clave).toEqual(NULOS);
  });
});

// =================================================================================================
describe("alta a mano de una venta (013): pide y guarda los datos nuevos (CA-7)", () => {
  async function conCliente() {
    const { c, a } = await fresco();
    return { c, a, agregar: (cuerpo: unknown) => v.llamar(a, "POST", base(c.id), cuerpo) };
  }

  it("201 con `datosOficiales`: se guardan, el DTO los devuelve y la auditoría venta.agregada no los lleva", async () => {
    const { c, agregar } = await conCliente();
    const r = await agregar(cuerpoVenta("F001", 77, { fechaEmision: "2026-10-04", datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(201);
    expect(r.body.datosOficiales).toEqual(DATOS);
    expect((await datosBd(c.id))["03|F001|77"]).toEqual(COLUMNAS_BD);
    const aud = await admin.pool.query("select datos from auditoria where accion = 'venta.agregada' and cliente_id = $1", [c.id]);
    expect(aud.rows).toHaveLength(1);
    expect(JSON.stringify(aud.rows[0].datos)).not.toContain("SINTETICO");
  });

  it("201 con solo parte de los datos (nombre del cliente): el resto NULL", async () => {
    const { c, agregar } = await conCliente();
    const r = await agregar(cuerpoVenta("F001", 78, { datosOficiales: { nombreContraparte: "SOLO NOMBRE" } }));
    expect(r.status, r.text).toBe(201);
    expect((await datosBd(c.id))["03|F001|78"]).toEqual({ ...NULOS, nombre_contraparte: "SOLO NOMBRE" });
  });

  it("CA-12: sin `datosOficiales` el DTO tiene exactamente las claves de hoy y las columnas quedan NULL", async () => {
    const { c, agregar } = await conCliente();
    const r = await agregar(cuerpoVenta("F001", 79));
    expect(r.status, r.text).toBe(201);
    expect(Object.keys(r.body).sort()).toEqual(COLUMNAS_DTO);
    expect(r.body).toMatchObject({ estadoMontos: "en_soles", puedeVolverAlOriginal: false });
    expect((await datosBd(c.id))["03|F001|79"]).toEqual(NULOS);
  });

  it.each([
    ["fecha de vencimiento imposible", { fechaVencimiento: "2026-02-30" }],
    ["fecha de vencimiento en otro formato", { fechaVencimiento: "05/11/2026" }],
    ["modificado incompleto (sin número)", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001" } }],
    ["modificado con tipo de 3 caracteres", { modificado: { fecha: "2026-10-01", tipo: "010", serie: "F001", numero: "9" } }],
    ["modificado con número de 21 caracteres", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9".repeat(21) } }],
    ["nombre del cliente de 201 caracteres", { nombreContraparte: "N".repeat(201) }],
    ["nombre del cliente que no es texto", { nombreContraparte: 5 }],
    ["car (solo compras)", { car: "ABC123" }],
    ["damAnio (solo compras)", { damAnio: "2026" }],
    ["modificado.dam (solo compras)", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9", dam: "118" } }],
    ["clave desconocida", { cualquiera: "x" }],
    ["datosOficiales no es un objeto", "texto"],
  ])("400 solicitud_invalida y no escribe: %s", async (_n, datos) => {
    const { c, agregar } = await conCliente();
    const antes = await v.conteo(c.id);
    const r = await agregar(cuerpoVenta("F001", 80, { datosOficiales: datos }));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await v.conteo(c.id)).toEqual(antes);
  });

  it("los datos nuevos no cambian la clave de repetición: la misma venta con y sin datos sigue siendo 409 duplicado", async () => {
    const { agregar } = await conCliente();
    expect((await agregar(cuerpoVenta("F001", 81))).status).toBe(201);
    const r = await agregar(cuerpoVenta("F001", 81, { datosOficiales: DATOS }));
    expect(r.status, r.text).toBe(409);
    expect(r.body).toMatchObject({ codigo: "duplicado" });
  });
});
