/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072 · segunda ronda adversarial (HTTP + BD): «por revisar» acotado a sugerencias sin marca y con qué versión se compara la descarga
// repetida de una agregada convertida. Lo que está en rojo es un hallazgo (H-072-n, `docs/specs/ESTADO.md`). Datos sintéticos.
import { createDb, leerExistentesCompras } from "@contapp/db";
import { planificarComplemento } from "@contapp/domain";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, montos, PERIODO, type Actor, type BancoCompras, type Estudio, type OpcionesCompra } from "../../../test/soporte-compras.js";
import { bytes, cambiar, pedirXml, prepararStorage, xmlDe, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let contador: Actor;
let otro: Actor;
beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  otro = await v.b.c.p.b.miembro(E.tenantId, "dueno");
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
const sembrar = (c: Cliente, numero: string, o: Partial<OpcionesCompra>): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero, doc: "20700000061", usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.750", ...o });
async function ok(r: Promise<{ status: number; text: string; body: any }>): Promise<any> {
  const x = await r;
  expect(x.status, x.text.slice(0, 400)).toBe(200);
  return x.body;
}
const post = (a: Actor, c: Cliente, ruta: string, cuerpo?: unknown) => ok(v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo));
const get = (c: Cliente, ruta = "") => ok(v.llamar(contador, "GET", `${base(c.id)}${ruta}`));
const vigente = async (id: string): Promise<any> =>
  (await v.b.sql("select n::int as n, moneda_montos as marca, total::text as total, excluida from compra_version where compra_id = $1 order by n desc limit 1", [id]))[0];
const decidir = async (a: Actor, c: Cliente, compraId: string, decision: "convertir" | "ya_en_soles"): Promise<void> => {
  const { n } = await vigente(compraId);
  expect(await post(a, c, "/masivas/moneda-montos", { items: [{ compraId, versionBase: n }], decision })).toMatchObject({ aplicadas: 1 });
};

describe("«por revisar» · una fila que mezcló dólares antes de la 072 no desaparece de la lista sola", () => {
  it.each([
    ["aceptada sobre la versión 1", []],
    ["aceptada sobre una versión `historial`", [{ accion: "historial", clasificada: true }]],
    ["aceptada, deshecha y rehecha antes de la 072", [], [{ montos: { biDg: "1000.00", isc: "0.00" }, accion: "deshacer" }, { montos: { biDg: "950.00", isc: "50.00" }, accion: "rehacer" }]],
  ] as [string, NonNullable<OpcionesCompra["versiones"]>, NonNullable<OpcionesCompra["versiones"]>?][])("sugerencia con el XML real en dólares, %s", async (_n, antes, despues = []) => {
    const c = await nuevoCliente();
    // US$ 50.00 de ISC movidos en una fila en soles: el total no cambió, así que solo la delata la sugerencia.
    const id = await sembrar(c, "1040", {
      doc: "20700000011",
      montos: { biDg: "1000.00" },
      versiones: [...antes, { montos: { biDg: "950.00", isc: "50.00" }, accion: "sugerencia" }, ...despues],
    });
    let xml = cambiar(xmlDe("1040", c.ruc), 'currencyID="PEN"', 'currencyID="USD"');
    xml = cambiar(xml, ">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>");
    const subida = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
    expect(subida.status, subida.texto).toBe(200);
    // La evaluación con ese XML de la versión sobre la que se aceptó.
    await v.b.sql(
      `insert into compra_evaluacion (tenant_id, compra_id, version_n, n, documento_xml_id)
         select tenant_id, compra_id, $2::int, 1, documento_xml_id from compra_evaluacion where compra_id = $1 and documento_xml_id is not null limit 1`,
      [id, 1 + antes.length],
    );
    const enLista = async (paso: string): Promise<void> => {
      const { marca, excluida } = await vigente(id);
      expect(marca, paso).toBeNull();
      const filas = [...(await get(c, "?montos=por_revisar")).filas, ...(excluida ? (await get(c, "?vista=excluidas")).filas : [])] as any[];
      expect(filas.map((f) => [f.id, f.estadoMontos]), paso).toContainEqual([id, "por_revisar"]);
      if (!excluida) expect((await get(c, "/resumen")).montosUsd, paso).toEqual({ porConfirmar: 0, porRevisar: 1 });
    };
    await enLista("al empezar");
    const n = async (): Promise<number> => (await vigente(id)).n;
    const lote = async () => ({ items: [{ compraId: id, versionBase: await n() }] });
    const pasos: [string, () => Promise<unknown>][] = [
      ["clasificar", async () => post(contador, c, `/${id}/clasificar`, { versionBase: await n(), destino: "DNG" })],
      ["deshacer clasificar", () => post(contador, c, "/deshacer")],
      ["rehacer clasificar", () => post(contador, c, "/rehacer")],
      ["excluir", async () => post(contador, c, `/${id}/excluir`, { versionBase: await n(), motivo: "gasto ajeno al giro" })],
      ["deshacer excluir", () => post(contador, c, "/deshacer")],
      ["rehacer excluir", () => post(contador, c, "/rehacer")],
      ["restaurar", async () => post(contador, c, `/${id}/restaurar`, { versionBase: await n() })],
      // La descarga repetida no crea versiones: a lo más vuelve a evaluar la vigente (aquí, todas y sin XML).
      ["volver a descargar", () => v.b.sql("insert into compra_evaluacion (tenant_id, compra_id, version_n, n) select tenant_id, compra_id, version_n, max(n) + 1 from compra_evaluacion where compra_id = $1 group by 1, 2, 3", [id])],
      ["clasificar en lote", async () => post(otro, c, "/masivas/clasificar", { ...(await lote()), destino: "DG" })],
      ["excluir en lote", async () => post(otro, c, "/masivas/excluir", { ...(await lote()), motivo: "gasto ajeno al giro" })],
      ["restaurar en lote", async () => post(contador, c, "/masivas/restaurar", await lote())],
      ["editar solo el vencimiento", async () => post(contador, c, `/${id}/editar`, { versionBase: await n(), cambios: { datosOficiales: { fechaVencimiento: "2026-11-05" } } })],
      ["editar un monto dejándolo igual", async () => post(contador, c, `/${id}/editar`, { versionBase: await n(), cambios: { biDg: "950.00" } })],
    ];
    for (const [paso, hacer] of pasos) {
      await hacer();
      await enLista(paso);
    }
    // Las dos salidas que da la spec, y deshacerlas la devuelve.
    await decidir(contador, c, id, "ya_en_soles");
    expect((await get(c, "?montos=por_revisar")).filas).toEqual([]);
    await post(contador, c, "/deshacer");
    await enLista("deshacer «Ya están en soles»");
    await post(contador, c, `/${id}/editar`, { versionBase: await n(), cambios: { biDg: "812.50", isc: "187.50" } });
    expect((await get(c, "?montos=por_revisar")).filas).toEqual([]);
    await post(contador, c, "/deshacer");
    await enLista("deshacer la edición");
  });
});

describe("volver a descargar · la comparación no oculta una diferencia real con la agregada convertida", () => {
  /** Campos distintos si el SIRE trae la compra de `id` con esos montos (y esos cambios en lo demás). */
  async function distintas(c: Cliente, delSire: { biDg: string; igvDg: string }, extra: Record<string, string> = {}): Promise<string[]> {
    const db = createDb({ rolApp: "contapp_worker", url: process.env.MIGRATIONS_DATABASE_URL!, poolMax: 1 });
    try {
      const existentes = await db.withTenant({ tenantId: E.tenantId }, (tx) => leerExistentesCompras(tx, c.id, PERIODO));
      expect(existentes).toHaveLength(1);
      const campos = { ...existentes[0]!.campos, ...montos(delSire), ...extra };
      return planificarComplemento(existentes, [{ clave: existentes[0]!.clave, campos }]).distintas.flatMap((d) => d.campos).sort();
    } finally {
      await db.close();
    }
  }
  const DOLARES = { biDg: "100.00", igvDg: "18.00" };
  const SOLES = { biDg: "375.00", igvDg: "67.50" };
  const antigua = (c: Cliente) => sembrar(c, "1", { origen: "agregada", montos: DOLARES, fecha: "2026-10-05" });

  it("editada en dólares y luego convertida: se compara lo convertido, y un céntimo, el tipo de cambio o la fecha siguen saliendo", async () => {
    const c = await nuevoCliente();
    const id = await antigua(c);
    await post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "200.00", igvDg: "36.00" } });
    await decidir(contador, c, id, "convertir");
    expect(await distintas(c, { biDg: "750.00", igvDg: "135.00" })).toEqual([]);
    expect(await distintas(c, SOLES)).toEqual(["biDg", "igvDg", "total"]);
    expect(await distintas(c, DOLARES)).toEqual(["biDg", "igvDg", "total"]);
    expect(await distintas(c, { biDg: "750.01", igvDg: "134.99" })).toEqual(["biDg", "igvDg"]);
    expect(await distintas(c, { biDg: "750.00", igvDg: "135.00" }, { tipoCambio: "3.751", fecha: "2026-10-06" })).toEqual(["fecha", "tipoCambio"]);
  });

  // Cada persona tiene su propia pila: se puede rehacer una decisión anterior a la última. La consulta toma la de `n` más alto, no la vigente.
  it.each([
    ["queda en 118.00 («Ya están en soles») y el SIRE trae 442.50: hay diferencia", "ya_en_soles", "convertir", "118.00", ["biDg", "igvDg", "total"]],
    ["queda en 442.50 (convertida) y el SIRE trae 442.50: no hay diferencia", "convertir", "ya_en_soles", "442.50", []],
  ] as const)("H-072-5: dos personas deciden y deshacen, y la primera rehace: %s", async (_n, primera, segunda, total, esperadas) => {
    const c = await nuevoCliente();
    const id = await antigua(c);
    await decidir(contador, c, id, primera);
    await post(contador, c, "/deshacer");
    await decidir(otro, c, id, segunda);
    await post(otro, c, "/deshacer");
    await post(contador, c, "/rehacer");
    expect(await vigente(id)).toMatchObject({ n: 6, marca: "PEN", total });
    expect(await distintas(c, SOLES)).toEqual(esperadas);
  });
});
