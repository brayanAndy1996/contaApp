/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072 · T12 (ronda adversarial, HTTP + BD): doble conversión o falta de conversión de punta a punta, la marca vacía, lotes a la vez,
// aislamiento y avisos. Lo que está en rojo es un hallazgo (H-072-n, `docs/specs/ESTADO.md`). Datos sintéticos; cifras inventadas.
import { createDb, leerExistentesCompras } from "@contapp/db";
import { planificarComplemento } from "@contapp/domain";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import {
  abrirBancoCompras,
  base,
  leerLibroXlsx,
  montos,
  PERIODO,
  type Actor,
  type BancoCompras,
  type Estudio,
  type OpcionesCompra,
} from "../../../test/soporte-compras.js";
import { bytes, cambiar, pedirXml, prepararStorage, xmlDe, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let ar: SoporteArchivos;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let ajeno: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  ar = await abrirArchivos(v);
  E = await v.estudio();
  F = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  ajeno = await v.b.c.p.b.miembro(F.tenantId, "contador");
});
afterAll(async () => {
  await ar?.cerrar();
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
type Extra = Partial<OpcionesCompra>;
const RUC = "20700000061";
const nuevoCliente = (t: Estudio = E, a: Actor = contador): Promise<Cliente> => v.cliente(t, { responsable: a.id });
const sembrar = (c: Cliente, numero: string, o: Extra, t: Estudio = E): Promise<string> =>
  v.sembrarCompra(t.tenantId, c.id, { serie: "F001", numero, doc: RUC, usuarioId: t.titular.id, moneda: "USD", tipoCambio: "3.750", ...o });
/** Agregada de antes de la 072 (o creada durante el despliegue por la versión anterior): dólares y sin marca. */
const antigua = (c: Cliente, numero: string, o: Extra = {}, t: Estudio = E) =>
  sembrar(c, numero, { origen: "agregada", montos: { biDg: "100.00", igvDg: "18.00" }, ...o }, t);

const post = (a: Actor, c: Cliente, ruta: string, cuerpo?: unknown) => v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo);
const get = (a: Actor, c: Cliente, ruta = "") => v.llamar(a, "GET", `${base(c.id)}${ruta}`);
const previo = (c: Cliente) => v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`);
const lote = (a: Actor, c: Cliente, ids: string[], decision: string, versionBase = 1) =>
  post(a, c, "/masivas/moneda-montos", { items: ids.map((compraId) => ({ compraId, versionBase })), decision });
async function ok(r: Promise<{ status: number; text: string; body: any }>, estado = 200): Promise<any> {
  const x = await r;
  expect(x.status, x.text.slice(0, 400)).toBe(estado);
  return x.body;
}
const fila = async (c: Cliente, id: string): Promise<any> => {
  const f = ((await ok(get(contador, c))).filas as any[]).find((x) => x.id === id);
  expect(f, `la compra ${id} está en el listado`).toBeDefined();
  return f;
};
const versiones = (id: string): Promise<any[]> =>
  v.b.sql("select n::int as n, accion, moneda_montos as marca, total::text as total from compra_version where compra_id = $1 order by n", [id]) as Promise<any[]>;

const alta = (numero: string, o: Record<string, unknown> = {}) => ({
  tipo: "01",
  serie: "F001",
  numero,
  proveedor: { tipo: "6", numero: RUC, razonSocial: "PRUEBA PROVEEDOR USD S.A.C." },
  fecha: "2026-10-05",
  moneda: "USD",
  tipoCambio: "3.750",
  montos: { biDg: "100.00", igvDg: "18.00" },
  ...o,
});

/** Total en soles que ven el resumen, la grilla, el Excel y el previo; `apto` dice si el archivo podría salir. */
async function enTodasPartes(c: Cliente, id: string, guardado: string, soles: string, estadoMontos: string): Promise<void> {
  expect(await fila(c, id)).toMatchObject({ estadoMontos, montos: { total: guardado } });
  expect((await ok(get(contador, c, "/resumen"))).casilleros.vigente.total).toBe(soles);
  const p = await ok(previo(c));
  expect(p.apto).toBe(estadoMontos === "en_soles");
  const x = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
  const celdas = leerLibroXlsx(new Uint8Array(x.bytes))[0]!.filas[1]!.map((k) => (k === null ? "" : String(k.valor)));
  expect(celdas.map(Number)).toContain(Number(guardado));
  expect(celdas.some((t) => t.startsWith("En dólares"))).toBe(estadoMontos === "por_confirmar");
}

describe("R-2 · ninguna cadena de acciones convierte dos veces ni pierde la marca", () => {
  it("alta en dólares → editar → clasificar → deshacer y rehacer todo: los soles no se vuelven a multiplicar", async () => {
    const c = await nuevoCliente();
    const id = (await ok(post(contador, c, "", alta("1")), 201)).fila.id as string;
    await enTodasPartes(c, id, "442.50", "442.50", "en_soles");
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "380.00", igvDg: "68.40" } }));
    await ok(post(contador, c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG" }));
    for (const decision of ["convertir", "ya_en_soles"])
      expect(await ok(lote(contador, c, [id], decision, 3))).toMatchObject({ aplicadas: 0, rechazadas: [{ codigo: "montos_ya_confirmados" }] });
    for (const paso of ["/deshacer", "/deshacer", "/rehacer", "/rehacer"]) await ok(post(contador, c, paso));
    await enTodasPartes(c, id, "448.40", "448.40", "en_soles");
    expect((await versiones(id)).map((x) => [x.marca, x.total])).toEqual([
      ["PEN", "442.50"], ["PEN", "448.40"], ["PEN", "448.40"], ["PEN", "448.40"], ["PEN", "442.50"], ["PEN", "448.40"], ["PEN", "448.40"],
    ]);
    // Repetir el alta no crea ni convierte nada.
    expect((await post(contador, c, "", alta("1"))).status).toBe(409);
    expect(await versiones(id)).toHaveLength(7);
  });

  it("agregada antigua: editar en dólares → convertir → editar en soles → deshacer y rehacer: cada versión vuelve con su moneda", async () => {
    const c = await nuevoCliente();
    const id = await antigua(c, "1");
    await enTodasPartes(c, id, "118.00", "442.50", "por_confirmar");
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "200.00", igvDg: "36.00" } }));
    await enTodasPartes(c, id, "236.00", "885.00", "por_confirmar");
    expect(await ok(lote(contador, c, [id], "convertir", 2))).toMatchObject({ aplicadas: 1 });
    await enTodasPartes(c, id, "885.00", "885.00", "en_soles");
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 3, cambios: { biDg: "800.00", igvDg: "144.00" } }));
    await enTodasPartes(c, id, "944.00", "944.00", "en_soles");
    await ok(post(contador, c, "/deshacer"));
    await enTodasPartes(c, id, "885.00", "885.00", "en_soles");
    await ok(post(contador, c, "/deshacer"));
    await enTodasPartes(c, id, "236.00", "885.00", "por_confirmar");
    await ok(post(contador, c, "/rehacer"));
    await enTodasPartes(c, id, "885.00", "885.00", "en_soles");
  });

  it("vista-soles y el alta dan los mismos soles (medio céntimo, negativos, TC de 0.001 a 9999.999); fuera de rango, 400 en las dos y nada guardado", async () => {
    const c = await nuevoCliente();
    const casos: [string, Record<string, string>, string][] = [
      ["3.750", { biDg: "0.02", igvDg: "0.00", noGravado: "0.06" }, "0.31"],
      ["3.745", { biDg: "-100.10", igvDg: "-18.02" }, "-442.35"],
      ["0.001", { biDg: "100.00", igvDg: "18.00", isc: "4.99" }, "0.12"],
      ["1", { biDg: "100.00", igvDg: "18.00" }, "118.00"],
      ["9999.999", { biDg: "0.01", icbper: "0.01" }, "200.00"],
    ];
    for (const [i, [tipoCambio, m, total]] of casos.entries()) {
      const vista = (await ok(post(contador, c, "/vista-soles", { moneda: "USD", tipoCambio, montos: m }))).montos;
      expect(vista.total, tipoCambio).toBe(total);
      const r = await ok(post(contador, c, "", alta(String(i + 1), { tipoCambio, montos: m })), 201);
      expect(r.fila.montos).toEqual(vista);
      expect(r.fila.estadoMontos).toBe("en_soles");
    }
    for (const m of [{ biDg: "900000000000.00" }, { biDg: "200000000000.00", noGravado: "200000000000.00" }]) {
      expect((await post(contador, c, "/vista-soles", { moneda: "USD", tipoCambio: "3.750", montos: m })).status).toBe(400);
      expect((await post(contador, c, "", alta("99", { montos: m }))).status).toBe(400);
    }
    expect(await v.compras(c.id)).toHaveLength(casos.length);
  });
});

describe("«Convertir» y «Ya están en soles» en lote", () => {
  it("mezcla de PEN, SIRE en dólares, nota negativa, excluida y una que no cabe en soles: parcial, con código y sin 500", async () => {
    const c = await nuevoCliente();
    const nota = await antigua(c, "1", { tipoDoc: "07", montos: { biDg: "-100.03", igvDg: "-18.01" } });
    const enorme = await antigua(c, "2", { montos: { biDg: "900000000000.00" } });
    const excluida = await antigua(c, "3", { versiones: [{ excluida: true, accion: "sugerencia" }] });
    const pen = await sembrar(c, "4", { moneda: "PEN", tipoCambio: null, montos: { biDg: "100.00", igvDg: "18.00" } });
    const sire = await sembrar(c, "5", { montos: { biDg: "375.00", igvDg: "67.50" } });
    const cuerpo = { decision: "convertir", items: [nota, enorme, excluida, pen, sire].map((compraId) => ({ compraId, versionBase: compraId === excluida ? 2 : 1 })) };
    const r = await ok(post(contador, c, "/masivas/moneda-montos", cuerpo));
    expect(r.aplicadas).toBe(1);
    expect(Object.fromEntries((r.rechazadas as any[]).map((x) => [x.compraId, x.codigo]))).toEqual({
      [enorme]: "solicitud_invalida",
      [excluida]: "fila_excluida",
      [pen]: "montos_ya_confirmados",
      [sire]: "montos_ya_confirmados",
    });
    expect(await fila(c, nota)).toMatchObject({ estadoMontos: "en_soles", montos: { biDg: "-375.11", igvDg: "-67.54", total: "-442.65" } });
    for (const id of [enorme, pen, sire]) expect(await versiones(id)).toHaveLength(1);
  });

  it("dos lotes opuestos a la vez sobre las mismas 60 filas: cada fila se decide una sola vez y sin interbloqueo", async () => {
    const c = await nuevoCliente();
    const ids: string[] = [];
    for (let i = 1; i <= 60; i++) ids.push(await antigua(c, String(i)));
    const [a, b] = await Promise.all([ok(lote(contador, c, ids, "convertir")), ok(lote(contador, c, [...ids].reverse(), "ya_en_soles"))]);
    expect([a.aplicadas, b.aplicadas].sort((x, y) => x - y)).toEqual([0, 60]);
    const perdedor = a.aplicadas === 0 ? a : b;
    expect(new Set((perdedor.rechazadas as any[]).map((x) => x.codigo))).toEqual(new Set(["version_obsoleta"]));
    const total = a.aplicadas === 60 ? "442.50" : "118.00";
    const estados = await v.b.sql("select v.n::int as n, v.moneda_montos as marca, v.total::text as total from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente where c.cliente_id = $1", [c.id]);
    expect(new Set((estados as any[]).map((x) => JSON.stringify(x)))).toEqual(new Set([JSON.stringify({ n: 2, marca: "PEN", total })]));
  });
});

/** El XML sintético en dólares (documento y montos). */
const enUsd = (xml: string): string =>
  cambiar(cambiar(xml, 'currencyID="PEN"', 'currencyID="USD"'), ">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>");
const subir = async (c: Cliente, id: string, xml: string): Promise<void> => {
  const r = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
  expect(r.status, r.texto).toBe(200);
};

describe("sugerencias guardadas con el XML en dólares", () => {
  it("«mover 50.00» guardada antes de la 072 no se puede aceptar ya, ni en la fila ni en lote: no mueve dólares en soles", async () => {
    const c = await nuevoCliente();
    const m = montos({ biDg: "1000.00" });
    const id = await sembrar(c, "1040", { doc: "20700000011", montos: m });
    await subir(c, id, enUsd(cambiar(xmlDe("1040", c.ruc), ">770.00<", ">50.00<")));
    // Lo que dejó la versión anterior como última evaluación de la fila.
    await v.b.sql(
      `with e as (insert into compra_evaluacion (tenant_id, compra_id, version_n, n, documento_xml_id)
         select tenant_id, compra_id, version_n, n + 1, documento_xml_id from compra_evaluacion where compra_id = $1 order by n desc limit 1
         returning tenant_id, compra_id, version_n, n)
       insert into compra_hallazgo (tenant_id, compra_id, version_n, evaluacion_n, regla, sugerencia, lecturas, requiere_confirmacion)
         select tenant_id, compra_id, version_n, n, 'R-ISC', '{"tipo":"mover","origen":"biDg","destino":"isc","monto":"50.00"}',
                '{"biDg":"1000.00","igvDg":"0.00","isc":"0.00","biDgng":"0.00","biDng":"0.00"}', false from e`,
      [id],
    );
    expect((await fila(c, id)).hallazgos.map((h: any) => h.sugerencia?.monto)).toContain("50.00");
    const enFila = await post(contador, c, `/${id}/sugerencias/aceptar`, { versionBase: 1, regla: "R-ISC", confirmar: true });
    expect(enFila.status, enFila.text).toBe(409);
    const enLote = await ok(post(contador, c, "/masivas/aceptar", { items: [{ compraId: id, versionBase: 1 }], regla: "R-ISC" }));
    expect(enLote).toMatchObject({ aplicadas: 0, rechazadas: [{ codigo: "revisar_de_nuevo" }] });
    expect(await versiones(id)).toHaveLength(1);
  });

  it.each([
    ["anterior a la 072", {} as Extra, 1],
    ["bajada con la 072 y clasificada por una regla aprendida (versión `historial` sin marca)", { monedaMontos: "PEN", versiones: [{ accion: "historial", clasificada: true, monedaMontos: null }] } as Extra, 2],
  ])("H-072-1: aceptar R-GP con el XML real en dólares y deshacer no deja «por revisar» una fila cuyos montos nunca cambiaron: %s", async (_, extra, n) => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "5070", { doc: "20700000070", montos: { biDg: "562.50", igvDg: "101.25" }, ...extra });
    await subir(c, id, enUsd(xmlDe("5070", c.ruc)));
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
    await ok(post(contador, c, `/${id}/sugerencias/aceptar`, { versionBase: n, regla: "R-GP", confirmar: true }));
    await ok(post(contador, c, "/deshacer"));
    expect(new Set((await versiones(id)).map((x) => x.total))).toEqual(new Set(["663.75"]));
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
  });
});

describe("volver a descargar y archivos anteriores", () => {
  // Los montos de la fila son los del SIRE, pero la comparación de la descarga mira la versión 1, que sigue en dólares.
  it.each([
    ["agregada con la 072", undefined, 0],
    ["H-072-4: agregada antigua ya convertida a soles", "convertir", 0],
  ] as const)("el SIRE trae después la misma compra (375.00 + 67.50): sin diferencias: %s", async (_, decision, esperadas) => {
    const c = await nuevoCliente();
    const id = decision === undefined ? ((await ok(post(contador, c, "", alta("1")), 201)).fila.id as string) : await antigua(c, "1", { fecha: "2026-10-05" });
    if (decision !== undefined) await ok(lote(contador, c, [id], decision));
    expect(await fila(c, id)).toMatchObject({ montos: { biDg: "375.00", igvDg: "67.50", total: "442.50" } });
    const db = createDb({ rolApp: "contapp_backend", url: process.env.MIGRATIONS_DATABASE_URL!, poolMax: 1 });
    try {
      const existentes = await db.withTenant({ tenantId: E.tenantId, userId: contador.id }, (tx) => leerExistentesCompras(tx, c.id, PERIODO));
      expect(existentes).toHaveLength(1);
      const delSire = { ...existentes[0]!.campos, ...montos({ biDg: "375.00", igvDg: "67.50" }) };
      const plan = planificarComplemento(existentes, [{ clave: existentes[0]!.clave, campos: delSire }]);
      expect(plan.distintas.flatMap((d) => d.campos)).toHaveLength(esperadas);
    } finally {
      await db.close();
    }
  });

  it("avisosMoneda: solo en el archivo viejo que pudo llevar dólares o un impacto mal calculado; no en uno cuyas filas volvieron a su origen", async () => {
    const versionDe = async (c: Cliente): Promise<any> => {
      await ar.sembrarVersion({ tenantId: E.tenantId, clienteId: c.id, usuarioId: contador.id, libro: "compras" }, st);
      const lista: any[] = await ok(v.llamar(contador, "GET", rutaArchivos(c.id, PERIODO, "compras")));
      expect(lista).toHaveLength(1);
      return lista[0];
    };
    const lleva = await nuevoCliente();
    await antigua(lleva, "1");
    expect((await versionDe(lleva)).avisosMoneda).toEqual({ agregadasEnDolares: true, impactoInexacto: false });
    const limpio = await nuevoCliente();
    await antigua(limpio, "1", { versiones: [{ excluida: true, accion: "sugerencia" }] });
    const del = { biDg: "375.00", igvDg: "67.50" };
    await sembrar(limpio, "2", { montos: del, versiones: [{ montos: { biDg: "380.00", igvDg: "68.40" }, accion: "editar" }, { montos: del, accion: "deshacer" }] });
    await sembrar(limpio, "3", { moneda: "PEN", tipoCambio: null, montos: del, versiones: [{ excluida: true, accion: "excluir" }] });
    expect((await versionDe(limpio)).avisosMoneda).toBeUndefined();
  });
});

describe("aislamiento de las rutas nuevas", () => {
  it("otro estudio: 404 en la URL, `no_encontrada` si cuela ids ajenos en su propio cliente, y ni una versión ni un aviso", async () => {
    const mio = await nuevoCliente();
    const id = await antigua(mio, "1");
    await ar.sembrarVersion({ tenantId: E.tenantId, clienteId: mio.id, usuarioId: contador.id, libro: "compras" }, st);
    const suyo = await nuevoCliente(F, ajeno);
    const propia = await antigua(suyo, "1", {}, F);
    const vista = { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "1.00" } };
    for (const r of [
      await lote(ajeno, mio, [id], "ya_en_soles"),
      await post(ajeno, mio, "/vista-soles", vista),
      await post(ajeno, { id: randomUUID(), ruc: "" }, "/vista-soles", vista),
      await get(ajeno, mio, "?montos=por_confirmar"),
      await v.llamar(ajeno, "GET", rutaArchivos(mio.id, PERIODO, "compras")),
    ]) {
      expect(r.status, r.text).toBe(404);
      expect(r.body).toEqual({ codigo: "no_encontrado" });
    }
    const colado = await ok(post(ajeno, suyo, "/masivas/moneda-montos", { items: [propia, id.toUpperCase()].map((compraId) => ({ compraId, versionBase: 1 })), decision: "convertir", tenantId: E.tenantId, clienteId: mio.id }));
    expect(colado.aplicadas).toBe(1);
    expect(colado.rechazadas).toEqual([{ compraId: expect.stringMatching(new RegExp(id, "i")), codigo: "no_encontrada" }]);
    // Ni con un periodo distinto del mismo cliente.
    const otroPeriodo = await ok(v.llamar(contador, "POST", `${base(mio.id, "202609")}/masivas/moneda-montos`, { items: [{ compraId: id, versionBase: 1 }], decision: "convertir" }));
    expect(otroPeriodo).toMatchObject({ aplicadas: 0, rechazadas: [{ codigo: "no_encontrada" }] });
    expect(await versiones(id)).toEqual([{ n: 1, accion: "agregada", marca: null, total: "118.00" }]);
  });
});
