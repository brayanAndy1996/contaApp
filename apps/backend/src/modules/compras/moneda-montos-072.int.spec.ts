/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072 (T6, rojo): montos en soles en compras, por HTTP (CA-1 a CA-5 y los casos reales). Contratos (plan «Contratos ·
// HTTP» y «Contratos · BD»):
//  - Todo monto guardado está en soles; `moneda` y TC son los del comprobante. Las altas convierten una sola vez y marcan `PEN`.
//  - `POST …/compras/vista-soles` `{ moneda: "USD", tipoCambio, montos }` → `{ montos }` en soles; no escribe.
//  - `POST …/compras/masivas/moneda-montos` `{ items, decision: "convertir" | "ya_en_soles" }` → `InformeMasiva`.
//  - `FilaCompraVista.estadoMontos`, filtro `?montos=`, `resumen.montosUsd` y el error `MONTOS_POR_CONFIRMAR` del previo.
//  - Toda acción conserva la marca; editar una fila del SIRE en dólares con TC escribe `PEN` (R-3).
// Datos sintéticos; cifras inventadas.
import {
  detalleCompraSchema,
  filaCompraVistaSchema,
  informeMasivaSchema,
  resumenComprasSchema,
  vistaSolesRespuestaSchema,
} from "@contapp/shared";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  hallazgoIscSinXml,
  hallazgoIscXml,
  hallazgoRedXml,
  leerLibroXlsx,
  montos,
  PERIODO,
  type Actor,
  type BancoCompras,
  type Estudio,
  type OpcionesCompra,
} from "../../../test/soporte-compras.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import {
  bytes,
  cambiar,
  pedirXml,
  prepararStorage,
  xmlDe,
  type StoragePrueba,
} from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;
let ajeno: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  ajeno = await p.miembro(E.tenantId, "asistente"); // sin ningún cliente asignado
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = () => v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id] });
const u = (): string => E.titular.id;

// --- Siembra --------------------------------------------------------------------------------------------------------

const RUC = "20700000061";
type Extra = Partial<OpcionesCompra>;
const sembrar = (c: Cliente, numero: string, o: Extra): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero, doc: RUC, usuarioId: u(), ...o });
/** Fila del SIRE de US$ 100.00 + 18.00 con TC 3.750: el SIRE la trae en soles (375.00 + 67.50). */
const sireUsd = (c: Cliente, numero = "1", o: Extra = {}): Promise<string> =>
  sembrar(c, numero, { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "375.00", igvDg: "67.50" }, ...o });
/** Agregada en dólares guardada antes de la 072: sus montos son dólares y no tiene marca. */
const agregadaAntigua = (c: Cliente, numero = "2", o: Extra = {}): Promise<string> =>
  sembrar(c, numero, { origen: "agregada", moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.00", igvDg: "18.00" }, ...o });

// --- Llamadas -------------------------------------------------------------------------------------------------------

const post = (a: Actor, c: Cliente, ruta: string, cuerpo?: unknown) => v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo);
const get = (a: Actor, c: Cliente, ruta = "") => v.llamar(a, "GET", `${base(c.id)}${ruta}`);
const previo = (c: Cliente) => v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`);
const lote = (a: Actor, c: Cliente, ids: string[], decision: string, versionBase = 1) =>
  post(a, c, "/masivas/moneda-montos", { items: ids.map((compraId) => ({ compraId, versionBase })), decision });

async function ok(r: Promise<{ status: number; text: string; body: any }>, estado = 200): Promise<any> {
  const x = await r;
  expect(x.status, x.text).toBe(estado);
  return x.body;
}
const fila = async (c: Cliente, id: string): Promise<any> => {
  const b = await ok(get(contador, c));
  const f = (b.filas as any[]).find((x) => x.id === id);
  expect(f, `la compra ${id} está en el listado`).toBeDefined();
  return f;
};
const resumen = async (c: Cliente): Promise<any> => {
  const b = await ok(get(contador, c, "/resumen"));
  expect(resumenComprasSchema.safeParse(b).success).toBe(true);
  return b;
};
/** Versiones guardadas con su acción y su marca, leídas de la BD. */
const marcas = async (compraId: string): Promise<Array<{ n: number; accion: string; marca: string | null; total: string }>> =>
  v.b.sql(
    "select n::int as n, accion, moneda_montos as marca, total::text as total from compra_version where compra_id = $1 order by n",
    [compraId],
  ) as Promise<Array<{ n: number; accion: string; marca: string | null; total: string }>>;
const ultima = async (compraId: string) => (await marcas(compraId)).at(-1)!;

const cuerpoAgregar = (numero: string, o: Record<string, unknown> = {}) => ({
  tipo: "01",
  serie: "F001",
  numero,
  proveedor: { tipo: "6", numero: RUC, razonSocial: "PRUEBA PROVEEDOR USD S.A.C." },
  fecha: "2026-10-05",
  moneda: "USD",
  tipoCambio: "3.750",
  montos: { biDg: "100.03", igvDg: "18.01" },
  ...o,
});

// --- CA-1 -----------------------------------------------------------------------------------------------------------

describe("CA-1 · la fila del SIRE en dólares ya viene en soles", () => {
  it("resumen 375.00, 67.50 y 442.50 (original y vigente), sin filas sin convertir y «en soles»", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    const r = await resumen(c);
    for (const vista of ["original", "vigente"] as const)
      expect(r.casilleros[vista]).toMatchObject({ biDg: "375.00", igvDg: "67.50", total: "442.50" });
    expect(r.filasSinConvertir).toEqual([]);
    expect(r.montosUsd).toEqual({ porConfirmar: 0, porRevisar: 0 });
    expect(await fila(c, id)).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.750",
      estadoMontos: "en_soles",
      montos: { biDg: "375.00", igvDg: "67.50", total: "442.50" },
    });
  });

  it("excluirla da impacto −67.50 en el previo y en el resumen", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await ok(post(contador, c, `/${id}/excluir`, { versionBase: 1, motivo: "gasto ajeno al giro" }));
    expect((await ok(previo(c))).resumen.impactoIgv.total).toBe("-67.50");
    expect((await resumen(c)).casilleros.diferencia).toMatchObject({ biDg: "-375.00", igvDg: "-67.50", total: "-442.50" });
  });
});

// --- CA-2 -----------------------------------------------------------------------------------------------------------

/** Lo que debe quedar tras dar de alta US$ 100.03 + 18.01 con TC 3.750. */
const EN_SOLES = { biDg: "375.11", igvDg: "67.54", total: "442.65" };

async function altaGuardada(c: Cliente, cuerpo: any): Promise<void> {
  expect(filaCompraVistaSchema.safeParse(cuerpo).success).toBe(true);
  expect(cuerpo).toMatchObject({ origen: "agregada", moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", montos: EN_SOLES });
  // Sin R-MIX por el redondeo (R-5).
  expect((cuerpo.hallazgos as any[]).map((h) => h.regla)).not.toContain("R-MIX");
  expect((await v.compras(c.id))[0]).toMatchObject({ moneda: "USD", tipo_cambio: "3.750" });
  expect(await marcas(cuerpo.id)).toEqual([{ n: 1, accion: "agregada", marca: "PEN", total: "442.65" }]);
  // No se convierte otra vez: resumen, previo e impacto en soles.
  expect((await resumen(c)).casilleros.vigente).toMatchObject(EN_SOLES);
  const p = await ok(previo(c));
  expect(p.errores).toEqual([]);
  expect(p.apto).toBe(true);
  expect(p.resumen.impactoIgv.total).toBe("67.54");
}

describe("CA-2 · agregar en dólares convierte una sola vez, al entrar", () => {
  it("a mano: US$ 100.03 + 18.01 con TC 3.750 guarda 375.11, 67.54 y 442.65, `USD` y `3.750`", async () => {
    const c = await nuevoCliente();
    const r = await ok(post(contador, c, "", cuerpoAgregar("9001")), 201);
    expect(r.cuadre.cuadra).toBe(true);
    await altaGuardada(c, r.fila);
  });

  it("desde XML: lo mismo, y la vista previa sigue mostrando los dólares del comprobante", async () => {
    const c = await nuevoCliente();
    let xml = xmlDe("4062", c.ruc);
    xml = cambiar(xml, ">0.15<", ">100.03<");
    xml = cambiar(xml, ">0.03<", ">18.01<");
    xml = cambiar(xml, ">0.18<", ">118.04<");
    const vista = await pedirXml(v, contador, "POST", `${base(c.id)}/desde-xml/vista-previa`, bytes(xml));
    expect(vista.status, vista.texto).toBe(200);
    expect(vista.json.montos).toMatchObject({ biDg: "100.03", igvDg: "18.01" });
    const r = await pedirXml(v, contador, "POST", `${base(c.id)}/desde-xml?destino=DG&tipoCambio=3.750`, bytes(xml));
    expect(r.status, r.texto).toBe(201);
    await altaGuardada(c, r.json);
  });
});

// --- CA-3 -----------------------------------------------------------------------------------------------------------

describe("CA-3 · tolerancia del IGV con comprobante en dólares (R-5)", () => {
  it("SIRE en dólares 375.11 / 67.54 cuadra al calcular, editar y en el previo; con 67.58 y 67.59 también; con 67.60, no", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, "1", { montos: { biDg: "375.11", igvDg: "67.54" } });
    expect((await ok(previo(c))).errores).toEqual([]);
    expect((await ok(post(contador, c, `/${id}/calcular`, { cambios: { igvDg: "67.54" } }))).cuadre.cuadra).toBe(true);
    for (const [igvDg, cuadra] of [["67.58", true], ["67.59", true], ["67.60", false]] as const)
      expect((await ok(post(contador, c, `/${id}/calcular`, { cambios: { igvDg } }))).cuadre.cuadra, igvDg).toBe(cuadra);
    const dentro = await ok(post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { igvDg: "67.59" } }));
    expect(dentro.cuadre.cuadra).toBe(true);
    expect((await ok(previo(c))).errores).toEqual([]);
    const fuera = await ok(post(contador, c, `/${id}/editar`, { versionBase: 2, cambios: { igvDg: "67.60" } }));
    expect(fuera.cuadre.cuadra).toBe(false);
    expect((await ok(previo(c))).errores.map((e: any) => [e.filaId, e.codigo])).toEqual([[id, "IGV"]]);
  });

  it("en soles sigue la tolerancia de 0.01: 375.11 / 67.54 no cuadra", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "1", { montos: { biDg: "375.11", igvDg: "67.52" } });
    expect((await ok(post(contador, c, `/${id}/calcular`, { cambios: { igvDg: "67.53" } }))).cuadre.cuadra).toBe(true);
    expect((await ok(post(contador, c, `/${id}/calcular`, { cambios: { igvDg: "67.54" } }))).cuadre.cuadra).toBe(false);
  });
});

// --- CA-4 -----------------------------------------------------------------------------------------------------------

describe("CA-4 · el XML en dólares no mueve montos de una fila en soles (R-4)", () => {
  const RUC_ISC = "20700000011";
  /** El XML de San Juan con ISC 50.00 en lugar de 770.00. */
  const isc50 = (c: Cliente) => cambiar(xmlDe("1040", c.ruc), ">770.00<", ">50.00<");
  const enUsd = (xml: string) => cambiar(cambiar(xml, 'currencyID="PEN"', 'currencyID="USD"'), ">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>");
  const subir = async (c: Cliente, id: string, xml: string) => {
    const r = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
    expect(r.status, r.texto).toBe(200);
  };
  const sanJuan = (c: Cliente, o: Extra) =>
    v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero: "1040", doc: RUC_ISC, usuarioId: u(), montos: { biDg: "1000.00" }, ...o });
  const montosSugeridos = async (c: Cliente, id: string): Promise<string[]> =>
    ((await fila(c, id)).hallazgos as any[]).map((h) => h.sugerencia?.monto).filter((m) => m !== undefined);

  it("control: en soles, el XML con ISC 50.00 sí sugiere mover 50.00", async () => {
    const c = await nuevoCliente();
    const id = await sanJuan(c, {});
    await subir(c, id, isc50(c));
    expect(await montosSugeridos(c, id)).toContain("50.00");
  });

  it("SIRE de 1000.00 en soles con XML de ISC US$ 50.00: nunca sugiere mover 50.00", async () => {
    const c = await nuevoCliente();
    const id = await sanJuan(c, { moneda: "USD", tipoCambio: "3.750" });
    await subir(c, id, enUsd(isc50(c)));
    expect(await montosSugeridos(c, id)).not.toContain("50.00");
  });

  it("zapatilla en dólares: R-GP sigue leyendo la glosa", async () => {
    const c = await nuevoCliente();
    const id = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F001",
      numero: "5070",
      doc: "20700000070",
      moneda: "USD",
      tipoCambio: "3.750",
      usuarioId: u(),
      montos: { biDg: "562.50", igvDg: "101.25" },
    });
    await subir(c, id, enUsd(xmlDe("5070", c.ruc)));
    expect(((await fila(c, id)).hallazgos as any[]).map((h) => h.regla)).toContain("R-GP");
  });
});

// --- CA-5 -----------------------------------------------------------------------------------------------------------

describe("CA-5 · agregada en dólares anterior: «por confirmar» (P-2)", () => {
  it("se lista y se filtra como «por confirmar», el resumen la convierte y la cuenta, y el previo no es apto", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    await sireUsd(c, "1");
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_confirmar", montos: { biDg: "100.00", igvDg: "18.00", total: "118.00" } });
    const filtradas = await ok(get(contador, c, "?montos=por_confirmar"));
    expect((filtradas.filas as any[]).map((f) => f.id)).toEqual([id]);
    const r = await resumen(c);
    expect(r.montosUsd).toEqual({ porConfirmar: 1, porRevisar: 0 });
    expect(r.casilleros.vigente).toMatchObject({ biDg: "750.00", igvDg: "135.00", total: "885.00" });
    const p = await ok(previo(c));
    expect(p).toMatchObject({ apto: false, generable: false });
    expect(p.errores.map((e: any) => [e.filaId, e.codigo])).toEqual([[id, "MONTOS_POR_CONFIRMAR"]]);
  });

  it("«Convertir a soles» da 375.00 + 67.50 en una versión nueva; la 1 sigue igual y deshacer la vuelve a marcar", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    const informe = await ok(lote(contador, c, [id], "convertir"));
    expect(informeMasivaSchema.safeParse(informe).success).toBe(true);
    expect(informe).toMatchObject({ aplicadas: 1, rechazadas: [] });

    const d = await ok(get(contador, c, `/${id}`));
    expect(detalleCompraSchema.safeParse(d).success).toBe(true);
    expect(d.vigente).toMatchObject({ estadoMontos: "en_soles", moneda: "USD", tipoCambio: "3.750", version: 2 });
    expect(d.vigente.montos).toMatchObject({ biDg: "375.00", igvDg: "67.50", total: "442.50" });
    expect(d.original.montos).toMatchObject({ biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(await marcas(id)).toEqual([
      { n: 1, accion: "agregada", marca: null, total: "118.00" },
      { n: 2, accion: "convertir_soles", marca: "PEN", total: "442.50" },
    ]);
    // Convertida: el resumen no la vuelve a convertir y el previo es apto.
    expect((await resumen(c)).casilleros.vigente).toMatchObject({ biDg: "375.00", igvDg: "67.50", total: "442.50" });
    const p = await ok(previo(c));
    expect(p.apto).toBe(true);
    expect(p.resumen.impactoIgv.total).toBe("67.50");

    await ok(post(contador, c, "/deshacer"));
    expect(await ultima(id)).toMatchObject({ n: 3, marca: null, total: "118.00" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_confirmar", montos: { total: "118.00" } });
    await ok(post(contador, c, "/rehacer"));
    expect(await ultima(id)).toMatchObject({ n: 4, marca: "PEN", total: "442.50" });
  });

  it("«Ya están en soles» no cambia los montos, marca `PEN` y se puede deshacer", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    expect(await ok(lote(contador, c, [id], "ya_en_soles"))).toMatchObject({ aplicadas: 1, rechazadas: [] });
    expect(await ultima(id)).toEqual({ n: 2, accion: "confirmar_soles", marca: "PEN", total: "118.00" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles", montos: { biDg: "100.00", igvDg: "18.00", total: "118.00" } });
    expect((await resumen(c)).casilleros.vigente).toMatchObject({ biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect((await ok(previo(c))).apto).toBe(true);
    await ok(post(contador, c, "/deshacer"));
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_confirmar" });
  });
});

// --- Lote -----------------------------------------------------------------------------------------------------------

describe("lote «moneda-montos»: parcial, con permiso, estado, versión y pertenencia", () => {
  it("aplica las que puede y rechaza la obsoleta, la que no lo admite y la de otro cliente", async () => {
    const c = await nuevoCliente();
    const otro = await nuevoCliente();
    const ajena = await agregadaAntigua(otro);
    const buena = await agregadaAntigua(c, "2");
    const obsoleta = await agregadaAntigua(c, "3", { versiones: [{ accion: "clasificar", clasificada: true }] });
    const enSoles = await sembrar(c, "4", {});
    const marcada = await agregadaAntigua(c, "5", { monedaMontos: "PEN" });
    const inexistente = randomUUID();
    const informe = await ok(lote(contador, c, [buena, obsoleta, enSoles, marcada, ajena, inexistente], "convertir"));
    expect(informe.aplicadas).toBe(1);
    const orden = (x: any[]) => [...x].sort((a, b) => a.compraId.localeCompare(b.compraId));
    expect(orden(informe.rechazadas)).toEqual(
      orden([
        { compraId: obsoleta, codigo: "version_obsoleta" },
        { compraId: enSoles, codigo: "montos_ya_confirmados" },
        { compraId: marcada, codigo: "montos_ya_confirmados" },
        { compraId: ajena, codigo: "no_encontrada" },
        { compraId: inexistente, codigo: "no_encontrada" },
      ]),
    );
    expect(await marcas(ajena)).toHaveLength(1);
    expect(await marcas(marcada)).toHaveLength(1);
  });

  it("«Convertir» vale solo por confirmar: una fila del SIRE por revisar se rechaza; «Ya están en soles» la saca de la lista", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, "1", { versiones: [{ montos: { biDg: "380.00" }, accion: "editar" }] });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_revisar" });
    expect(((await ok(get(contador, c, "?montos=por_revisar"))).filas as any[]).map((f) => f.id)).toEqual([id]);
    expect((await resumen(c)).montosUsd).toEqual({ porConfirmar: 0, porRevisar: 1 });

    const no = await ok(lote(contador, c, [id], "convertir", 2));
    expect(no).toMatchObject({ operacionId: null, aplicadas: 0, rechazadas: [{ compraId: id, codigo: "montos_ya_confirmados" }] });

    expect(await ok(lote(contador, c, [id], "ya_en_soles", 2))).toMatchObject({ aplicadas: 1 });
    expect(await ultima(id)).toEqual({ n: 3, accion: "confirmar_soles", marca: "PEN", total: "447.50" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles", montos: { biDg: "380.00", igvDg: "67.50" } });
    expect((await ok(get(contador, c, "?montos=por_revisar"))).filas).toEqual([]);
  });

  it("permiso: lectura 403, sin el cliente asignado 404 y no cambia nada", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    const antes = await v.foto(c.id);
    const sinPermiso = await lote(lectura, c, [id], "convertir");
    expect(sinPermiso.status, sinPermiso.text).toBe(403);
    expect(sinPermiso.body).toEqual({ codigo: "permiso_denegado" });
    const sinCliente = await lote(ajeno, c, [id], "convertir");
    expect(sinCliente.status, sinCliente.text).toBe(404);
    expect(sinCliente.body).toEqual({ codigo: "no_encontrado" });
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("estado del periodo: revisado solo lo pasa quien aprueba; generado nadie", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    await v.estadoPeriodo(E.tenantId, c.id, PERIODO, "revisado", contador.id);
    const bloqueado = await lote(asistente, c, [id], "ya_en_soles");
    expect(bloqueado.status, bloqueado.text).toBe(403);
    expect(bloqueado.body).toEqual({ codigo: "periodo_revisado" });
    await v.estadoPeriodo(E.tenantId, c.id, PERIODO, "generado", contador.id);
    const generado = await lote(contador, c, [id], "ya_en_soles");
    expect(generado.status, generado.text).toBe(409);
    expect(generado.body).toEqual({ codigo: "periodo_generado" });
    expect(await marcas(id)).toHaveLength(1);
  });

  it("cuerpo inválido (decisión desconocida, vacío, repetidos, 5.001 filas): 400 solicitud_invalida", async () => {
    const c = await nuevoCliente();
    const id = randomUUID();
    const item = { compraId: id, versionBase: 1 };
    const cuerpos = [
      { items: [item], decision: "otra" },
      { items: [item] },
      { items: [], decision: "convertir" },
      { items: [item, item], decision: "convertir" },
      { items: Array.from({ length: 5001 }, () => ({ compraId: randomUUID(), versionBase: 1 })), decision: "convertir" },
    ];
    for (const cuerpo of cuerpos) {
      const r = await post(contador, c, "/masivas/moneda-montos", cuerpo);
      expect(r.status, r.text.slice(0, 200)).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    }
  });
});

// --- vista-soles ----------------------------------------------------------------------------------------------------

describe("vista-soles: los soles antes de guardar (P-3)", () => {
  const cuerpo = { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.03", igvDg: "18.01" } };

  it("devuelve 375.11, 67.54 y 442.65 y no escribe nada", async () => {
    const c = await nuevoCliente();
    await sembrar(c, "1", {});
    const antes = await v.foto(c.id);
    const r = await ok(post(contador, c, "/vista-soles", cuerpo));
    expect(vistaSolesRespuestaSchema.safeParse(r).success).toBe(true);
    expect(r.montos).toMatchObject(EN_SOLES);
    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("lectura 403, sin el cliente asignado 404, y en PEN, sin TC o con TC cero 400", async () => {
    const c = await nuevoCliente();
    expect((await post(lectura, c, "/vista-soles", cuerpo)).status).toBe(403);
    expect((await post(ajeno, c, "/vista-soles", cuerpo)).status).toBe(404);
    for (const malo of [{ ...cuerpo, moneda: "PEN" }, { ...cuerpo, tipoCambio: undefined }, { ...cuerpo, tipoCambio: "0.000" }]) {
      const r = await post(contador, c, "/vista-soles", malo);
      expect(r.status, r.text).toBe(400);
    }
  });
});

// --- R-3: la marca en cada acción -----------------------------------------------------------------------------------

describe("R-3 · toda acción conserva la marca; editar una fila del SIRE en dólares escribe `PEN`", () => {
  it("editar una fila del SIRE sin marca escribe `PEN` y no sale «por revisar»", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "380.00" } }));
    expect(await ultima(id)).toMatchObject({ n: 2, marca: "PEN", total: "447.50" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles", montos: { biDg: "380.00", total: "447.50" } });
    expect((await resumen(c)).montosUsd).toEqual({ porConfirmar: 0, porRevisar: 0 });
  });

  it("también si la versión anterior es de `historial` (sin marca)", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, "1", { versiones: [{ montos: {}, accion: "historial" }] });
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 2, cambios: { biDg: "380.00" } }));
    expect(await ultima(id)).toMatchObject({ n: 3, marca: "PEN" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
  });

  it("una agregada «por confirmar» editada conserva la marca vacía y sus montos no se convierten", async () => {
    const c = await nuevoCliente();
    const id = await agregadaAntigua(c);
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "200.00", igvDg: "36.00" } }));
    expect(await ultima(id)).toMatchObject({ n: 2, marca: null, total: "236.00" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_confirmar", montos: { total: "236.00" } });
  });

  it("clasificar, excluir y restaurar no cambian la marca (vacía o `PEN`)", async () => {
    const c = await nuevoCliente();
    const sire = await sireUsd(c, "1", { versiones: [{ montos: { biDg: "380.00" }, accion: "editar" }] });
    const porConfirmar = await agregadaAntigua(c, "2");
    const marcada = await agregadaAntigua(c, "3", { monedaMontos: "PEN" });
    await ok(post(contador, c, `/${sire}/clasificar`, { versionBase: 2, destino: "DNG" }));
    await ok(post(contador, c, `/${sire}/excluir`, { versionBase: 3, motivo: "gasto ajeno al giro" }));
    await ok(post(contador, c, `/${sire}/restaurar`, { versionBase: 4 }));
    await ok(post(contador, c, `/${porConfirmar}/clasificar`, { versionBase: 1, destino: "DNG" }));
    await ok(post(contador, c, `/${marcada}/clasificar`, { versionBase: 1, destino: "DNG" }));
    expect((await marcas(sire)).map((x) => x.marca)).toEqual([null, null, null, null, null]);
    expect((await marcas(porConfirmar)).map((x) => x.marca)).toEqual([null, null]);
    expect((await marcas(marcada)).map((x) => x.marca)).toEqual(["PEN", "PEN"]);
    expect(await fila(c, sire)).toMatchObject({ estadoMontos: "por_revisar" });
    expect(await fila(c, porConfirmar)).toMatchObject({ estadoMontos: "por_confirmar", montos: { biDng: "100.00", total: "118.00" } });
  });
});

// --- R-3: qué saca de «por revisar» -----------------------------------------------------------------------------------

/** Una acción que crea versión sin tocar los montos a mano, con la siembra que necesita para poder ejecutarse. */
interface Accion {
  nombre: string;
  /** Montos de la versión 1 (IGV 0 donde la sugerencia mueve la base entera). */
  montos: { biDg: string; igvDg?: string; total?: string };
  hallazgo?: (m: ReturnType<typeof montos>) => ReturnType<typeof hallazgoRedXml>;
  /** `n` es la versión vigente al empezar. */
  ejecutar: (c: Cliente, id: string, n: number) => Promise<void>;
}

const BASE = { biDg: "500.00" };
const item = (compraId: string, versionBase: number) => ({ items: [{ compraId, versionBase }] });
const enLote = async (c: Cliente, ruta: string, cuerpo: Record<string, unknown>): Promise<void> => {
  expect(await ok(post(contador, c, `/masivas/${ruta}`, cuerpo))).toMatchObject({ aplicadas: 1, rechazadas: [] });
};
const editarDatos = (datosOficiales: Record<string, unknown>) => async (c: Cliente, id: string, n: number) => {
  await ok(post(contador, c, `/${id}/editar`, { versionBase: n, cambios: { datosOficiales } }));
};

const SOLO_DATOS: Accion[] = [
  { nombre: "editar solo el vencimiento", montos: BASE, ejecutar: editarDatos({ fechaVencimiento: "2026-11-05" }) },
  { nombre: "editar solo el CAR", montos: BASE, ejecutar: editarDatos({ car: "2070000006101F0010000000001" }) },
];

const OTRAS: Accion[] = [
  {
    nombre: "clasificar (mover de destino)",
    montos: BASE,
    ejecutar: async (c, id, n) => void (await ok(post(contador, c, `/${id}/clasificar`, { versionBase: n, destino: "DNG" }))),
  },
  { nombre: "clasificar en lote", montos: BASE, ejecutar: (c, id, n) => enLote(c, "clasificar", { ...item(id, n), destino: "DNG" }) },
  {
    nombre: "excluir y restaurar",
    montos: BASE,
    ejecutar: async (c, id, n) => {
      await ok(post(contador, c, `/${id}/excluir`, { versionBase: n, motivo: "gasto ajeno al giro" }));
      await ok(post(contador, c, `/${id}/restaurar`, { versionBase: n + 1 }));
    },
  },
  {
    nombre: "excluir y restaurar en lote",
    montos: BASE,
    ejecutar: async (c, id, n) => {
      await enLote(c, "excluir", { ...item(id, n), motivo: "gasto ajeno al giro" });
      await enLote(c, "restaurar", item(id, n + 1));
    },
  },
  {
    nombre: "aceptar una sugerencia en la fila",
    montos: BASE,
    hallazgo: (m) => hallazgoIscSinXml(m),
    ejecutar: async (c, id, n) =>
      void (await ok(post(contador, c, `/${id}/sugerencias/aceptar`, { versionBase: n, regla: "R-ISC", confirmar: true }))),
  },
  {
    nombre: "aceptar una sugerencia en lote",
    montos: BASE,
    hallazgo: (m) => hallazgoIscXml(m, m.biDg),
    ejecutar: (c, id, n) => enLote(c, "aceptar", { ...item(id, n), regla: "R-ISC" }),
  },
];

describe("R-3 · de «por revisar» solo se sale editando los montos o con «Ya están en soles»", () => {
  /** Fila del SIRE anterior a la 072 cuyo total se editó (sin marca): «por revisar». */
  const porRevisar = async (a: Accion): Promise<{ c: Cliente; id: string }> => {
    const c = await nuevoCliente();
    const editados = { ...a.montos, biDg: "510.00" };
    const id = await sireUsd(c, "1", {
      montos: a.montos,
      versiones: [{ montos: editados, accion: "editar" }],
      ...(a.hallazgo ? { hallazgos: [a.hallazgo(montos(editados))] } : {}),
    });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_revisar" });
    return { c, id };
  };

  it.each([...SOLO_DATOS, ...OTRAS])("$nombre: conserva la marca vacía y sigue «por revisar»", async (a) => {
    const { c, id } = await porRevisar(a);
    await a.ejecutar(c, id, 2);
    const v = await marcas(id);
    expect(v.length).toBeGreaterThan(2);
    expect(v.map((x) => x.marca)).toEqual(v.map(() => null));
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "por_revisar" });
    expect((await resumen(c)).montosUsd).toEqual({ porConfirmar: 0, porRevisar: 1 });
  });

  it("editar los montos (junto con un dato para SUNAT) la saca", async () => {
    const { c, id } = await porRevisar({ nombre: "editar", montos: BASE, ejecutar: async () => {} });
    const cambios = { biDg: "505.00", datosOficiales: { fechaVencimiento: "2026-11-05" } };
    await ok(post(contador, c, `/${id}/editar`, { versionBase: 2, cambios }));
    expect(await ultima(id)).toMatchObject({ n: 3, marca: "PEN", total: "505.00" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
  });
});

describe("R-3 · control: una fila del SIRE que no está «por revisar» no pasa a estarlo por esas acciones", () => {
  /** Total con un céntimo de más: aceptar R-RED lo cambia respecto de la versión 1. */
  const RED = { biDg: "375.00", igvDg: "67.50", total: "442.51" };
  const CAMBIAN_TOTAL: Accion[] = [
    {
      nombre: "aceptar R-RED en la fila (cambia el total)",
      montos: RED,
      hallazgo: (m) => hallazgoRedXml(m, "442.50"),
      ejecutar: async (c, id, n) =>
        void (await ok(post(contador, c, `/${id}/sugerencias/aceptar`, { versionBase: n, regla: "R-RED", confirmar: true }))),
    },
    {
      nombre: "aceptar R-RED en lote (cambia el total)",
      montos: RED,
      hallazgo: (m) => hallazgoRedXml(m, "442.50"),
      ejecutar: (c, id, n) => enLote(c, "aceptar", { ...item(id, n), regla: "R-RED" }),
    },
  ];
  const casos = [
    { origenMarca: "bajada con la 072 (`PEN`)", extra: { monedaMontos: "PEN" } as Extra },
    { origenMarca: "anterior a la 072 (sin marca)", extra: {} as Extra },
  ].flatMap((f) => [...SOLO_DATOS, ...OTRAS, ...CAMBIAN_TOTAL].map((a) => ({ ...f, ...a })));

  const sigueEnSoles = async (c: Cliente, id: string): Promise<void> => {
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
    expect((await resumen(c)).montosUsd).toEqual({ porConfirmar: 0, porRevisar: 0 });
  };

  it.each(casos)("$origenMarca, $nombre", async (a) => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, "1", {
      ...a.extra,
      montos: a.montos,
      ...(a.hallazgo ? { hallazgos: [a.hallazgo(montos(a.montos))] } : {}),
    });
    await a.ejecutar(c, id, 1);
    await sigueEnSoles(c, id);
  });

  it.each([
    { origenMarca: "bajada con la 072 (`PEN`)", extra: { monedaMontos: "PEN" } as Extra },
    { origenMarca: "anterior a la 072 (sin marca)", extra: {} as Extra },
  ])("$origenMarca, aceptar R-GP evaluada con el XML real en dólares", async ({ extra }) => {
    const c = await nuevoCliente();
    const id = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F001",
      numero: "5070",
      doc: "20700000070",
      moneda: "USD",
      tipoCambio: "3.750",
      usuarioId: u(),
      montos: { biDg: "562.50", igvDg: "101.25" },
      ...extra,
    });
    const xml = cambiar(
      cambiar(xmlDe("5070", c.ruc), 'currencyID="PEN"', 'currencyID="USD"'),
      ">PEN</cbc:DocumentCurrencyCode>",
      ">USD</cbc:DocumentCurrencyCode>",
    );
    const subida = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
    expect(subida.status, subida.texto).toBe(200);
    await ok(post(contador, c, `/${id}/sugerencias/aceptar`, { versionBase: 1, regla: "R-GP", confirmar: true }));
    expect(await ultima(id)).toMatchObject({ n: 2, accion: "sugerencia" });
    // R-GP la excluye: se restaura para verla (y contarla) en la lista principal.
    await ok(post(contador, c, `/${id}/restaurar`, { versionBase: 2 }));
    await sigueEnSoles(c, id);
  });
});

// --- CA-9: Excel ----------------------------------------------------------------------------------------------------

describe("CA-9 · el Excel dice que los montos están en soles", () => {
  it("cada título de monto lleva «(S/)», la moneda es «Moneda del comprobante» y la fila en dólares sale en soles", async () => {
    const c = await nuevoCliente();
    await sireUsd(c);
    const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    expect(r.status).toBe(200);
    const [hoja] = leerLibroXlsx(new Uint8Array(r.bytes));
    const textos = (f: (typeof hoja)["filas"][number]) => f.map((x) => (x === null ? "" : String(x.valor)));
    const titulos = textos(hoja!.filas[0]!);
    expect(titulos).toContain("Moneda del comprobante");
    const deMonto = titulos.filter((t) => /^(BI|IGV|No gravado|ISC|ICBPER|Otros tributos|Total)/.test(t));
    expect(deMonto).toHaveLength(11);
    for (const t of deMonto) expect(t).toContain("(S/)");
    const datos = textos(hoja!.filas[1]!);
    expect(datos[titulos.indexOf("Moneda del comprobante")]).toBe("USD");
    expect(datos.map(Number)).toContain(442.5);
  });
});
