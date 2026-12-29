/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 034 (T4): lupa de ventas, escritura por HTTP: `POST …/ventas/:ventaId/xml` (D-1, D-3, D-4, D-8; CA-2, CA-3, CA-4, CA-7).
//  - Cuerpo crudo ≤ 1 MiB; permiso `sire.clasificar`; cualquier estado del periodo.
//  - 200 `DetalleVentaDto` | 413 | 422 `xml_invalido` | `xml_incompleto` | `xml_ajeno {campos}` | 409 `xml_existente` | 409 `cliente_archivado`
//    | 403 sin permiso | 404 (venta ajena, inexistente o mal formada). No re-evalúa compras.
import { randomUUID } from "node:crypto";
import { detalleVentaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { capturarLogs } from "../../../test/soporte.js";
import { base, boletas290y292, fila, type FilaV } from "../../../test/soporte-ventas.js";
import {
  archivosDe,
  bytes,
  cambiar,
  conTamano,
  documentosXml,
  pedirXml,
  prepararStorage,
  xmlDe,
  type StoragePrueba,
} from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const MIB = 1024 * 1024;
let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let lectura: Actor;
let asistenteAjeno: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  lectura = await p.miembro(E.tenantId, "lectura");
  asistenteAjeno = await p.miembro(E.tenantId, "asistente"); // sin ningún cliente asignado
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };

async function escenario(
  filas: FilaV[],
  o: { estudio?: Estudio; archivado?: boolean } = {},
): Promise<{ c: Cliente; ids: string[] }> {
  const e = o.estudio ?? E;
  const c = await v.cliente(
    e,
    e === E ? { responsable: contador.id, colaboradores: [lectura.id], archivado: o.archivado } : { archivado: o.archivado },
  );
  const ids = await v.sembrarVentas(e.tenantId, c.id, filas, { usuarioId: e.titular.id });
  return { c, ids };
}
const ruta = (c: Cliente, id: string) => `${base(c.id)}/${id}/xml`;
const subir = (a: Actor, c: Cliente, id: string, xml: string | Uint8Array, tipo = "application/xml") =>
  pedirXml(v, a, "POST", ruta(c, id), typeof xml === "string" ? bytes(xml) : xml, tipo);
const bajar = (a: Actor, c: Cliente, id: string) => pedirXml(v, a, "GET", ruta(c, id));
const detalle = (a: Actor, c: Cliente, id: string) => v.llamar(a, "GET", `${base(c.id)}/${id}/detalle`);
const evaluaciones = async (): Promise<number> =>
  (await v.b.sql("select count(*)::int as n from compra_evaluacion where tenant_id = $1", [E.tenantId]))[0]!.n;
async function nadaGuardado(c: Cliente): Promise<void> {
  expect(await documentosXml(v, c.id)).toEqual([]);
  expect(archivosDe(st.dir, E.tenantId, c.id)).toEqual([]);
}

/** XML de la factura F001-2056 con el cliente como EMISOR y el receptor 20700000099 (en una venta el emisor es el cliente). */
const xmlVenta2056 = (c: Cliente): string => cambiar(xmlDe("2056", "20700000099"), "20700000045", c.ruc);
/** Factura F001-2056 del fixture: gravado 8.97, IGV 1.61, no gravado 12.51 y total 23.09. */
const FILA_2056 = (extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", 2056, {
    tipo: "01",
    tipoDocContraparte: "6",
    docContraparte: "20700000099",
    baseGravada: "8.97",
    igv: "1.61",
    exonerada: "12.51",
    total: "23.09",
    ...extra,
  });

describe("CA-2 · subir el XML del mismo comprobante (HU-22, D-4)", () => {
  it("200 con ítems y las 7 columnas ya comparadas, fila y archivo guardados, descarga con los mismos bytes y sin evaluar compras", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const antes = await evaluaciones();
    const cuerpo = bytes(xmlVenta2056(c));
    const r = await subir(contador, c, ids[0]!, cuerpo);
    expect(r.status, r.texto).toBe(200);
    expect(detalleVentaSchema.safeParse(r.json).success, r.texto).toBe(true);
    expect(r.json.xml).toMatchObject({ estado: "disponible", origen: "subido", subidoPor: contador.id });
    expect(r.json.items).toHaveLength(2);
    expect(r.json.comparacion).toHaveLength(10); // 060a R-8
    expect(r.json.comparacion.every((f: any) => (f.xml !== null || f.sinComparar === true) && f.difiere === false)).toBe(true);
    // El detalle posterior trae lo mismo, y ni la ruta de storage ni el hash salen.
    const d = await detalle(lectura, c, ids[0]!);
    expect(d.body.items).toHaveLength(2);
    expect(JSON.stringify(r.json)).not.toMatch(/xml\/[0-9a-f-]{36}|sha256|tenant/i);

    const docs = await documentosXml(v, c.id);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ origen: "subido", ruc_emisor: c.ruc, tipo: "01", serie: "F001", numero: "2056", subido_por: contador.id });
    expect(archivosDe(st.dir, E.tenantId, c.id)).toEqual([docs[0]!.ruta]);
    expect(await evaluaciones()).toBe(antes);

    const b = await bajar(lectura, c, ids[0]!);
    expect(b.status).toBe(200);
    expect(b.headers["x-content-type-options"]).toBe("nosniff");
    expect(new Uint8Array(b.bytes)).toEqual(cuerpo);
  });

  it("error: un XML que difiere de la venta se guarda y marca solo sus columnas", async () => {
    const { c, ids } = await escenario([FILA_2056({ exonerada: "10.00", total: "20.58" })]);
    const r = await subir(contador, c, ids[0]!, xmlVenta2056(c));
    expect(r.status, r.texto).toBe(200);
    expect(r.json.comparacion.filter((f: any) => f.difiere).map((f: any) => f.columna)).toEqual(["noGravado", "total"]);
  });
});

describe("CA-3 · identidad del XML (D-3)", () => {
  it("un XML de otro emisor, tipo, serie, número o receptor da 422 xml_ajeno con el campo y no guarda nada", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const base2056 = xmlVenta2056(c);
    const casos: [string, string, string][] = [
      ["ruc", cambiar(base2056, c.ruc, "20700000118"), "ruc"],
      ["serie", cambiar(base2056, "F001-2056", "F002-2056"), "serie"],
      ["numero", cambiar(base2056, "F001-2056", "F001-2057"), "numero"],
      ["receptor", cambiar(base2056, "20700000099", "20700000126"), "receptor"],
      ["tipo", cambiar(base2056, /<cbc:InvoiceTypeCode([^>]*)>01</g, "<cbc:InvoiceTypeCode$1>03<"), "tipo"],
    ];
    for (const [nombre, xml, campo] of casos) {
      const r = await subir(contador, c, ids[0]!, xml);
      expect(r.status, `${nombre}: ${r.texto}`).toBe(422);
      expect(r.json.codigo, nombre).toBe("xml_ajeno");
      expect(r.json.campos, nombre).toContain(campo);
    }
    await nadaGuardado(c);
  });

  it("con consumidor final no se compara el receptor; con otra contraparte, sí", async () => {
    const cf = await escenario([FILA_2056({ tipoDocContraparte: "0", docContraparte: "-" })]);
    const ok = await subir(contador, cf.c, cf.ids[0]!, cambiar(xmlVenta2056(cf.c), "20700000099", "20700000126"));
    expect(ok.status, ok.texto).toBe(200);
    const otro = await escenario([FILA_2056()]);
    const mal = await subir(contador, otro.c, otro.ids[0]!, cambiar(xmlVenta2056(otro.c), "20700000099", "20700000126"));
    expect(mal.status).toBe(422);
    expect(mal.json).toEqual({ codigo: "xml_ajeno", campos: ["receptor"] });
  });

  it("B001-292 contra el XML de B001-290: número ajeno; el emisor siempre es el cliente", async () => {
    const { c, ids } = await escenario(boletas290y292());
    const xml = cambiar(xmlVenta2056(c), "F001-2056", "B001-290");
    const r = await subir(contador, c, ids[1]!, xml);
    expect(r.status, r.texto).toBe(422);
    expect(r.json.codigo).toBe("xml_ajeno");
    expect(r.json.campos).toContain("numero");
  });

  it.each([
    ["texto que no es XML", "esto no es un xml"],
    ["un XML que no es UBL", '<?xml version="1.0"?><Order><ID>1</ID></Order>'],
    ["con DOCTYPE", '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Invoice>&xxe;</Invoice>'],
  ])("%s: 422 xml_invalido, sin eco, sin fila ni archivo", async (_n, cuerpo) => {
    const { c, ids } = await escenario([FILA_2056()]);
    const r = await subir(contador, c, ids[0]!, cuerpo);
    expect(r.status, r.texto).toBe(422);
    expect(r.json).toEqual({ codigo: "xml_invalido" });
    expect(r.texto).not.toMatch(/passwd|esto no es/);
    await nadaGuardado(c);
  });

  it("un UBL sin total da 422 xml_incompleto; con más de 1 MiB, 413; con exactamente 1 MiB se acepta", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const sinTotal = xmlVenta2056(c).replace(/<cac:LegalMonetaryTotal>[\s\S]*?<\/cac:LegalMonetaryTotal>/, "");
    const inc = await subir(contador, c, ids[0]!, sinTotal);
    expect(inc.status, inc.texto).toBe(422);
    expect(inc.json).toEqual({ codigo: "xml_incompleto" });
    const grande = await subir(contador, c, ids[0]!, conTamano(xmlVenta2056(c), MIB + 1));
    expect(grande.status).toBe(413);
    await nadaGuardado(c);
    const justo = await subir(contador, c, ids[0]!, conTamano(xmlVenta2056(c), MIB));
    expect(justo.status, justo.texto).toBe(200);
  });
});

describe("CA-4 · ya hay un XML (D-4, RF-099)", () => {
  it("con uno subido, otra subida da 409 xml_existente y no cambia nada; ninguna compra_evaluacion", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const antes = await evaluaciones();
    expect((await subir(contador, c, ids[0]!, xmlVenta2056(c))).status).toBe(200);
    const docs = await documentosXml(v, c.id);
    const otra = await subir(contador, c, ids[0]!, cambiar(xmlVenta2056(c), "Producto gravado de prueba (PRUEBA)", "Otro"));
    expect(otra.status, otra.texto).toBe(409);
    expect(otra.json).toEqual({ codigo: "xml_existente" });
    expect(await documentosXml(v, c.id)).toEqual(docs);
    expect(archivosDe(st.dir, E.tenantId, c.id)).toEqual([docs[0]!.ruta]);
    expect(await evaluaciones()).toBe(antes);
  });

  it("con uno real guardado también da 409 xml_existente", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    expect((await subir(contador, c, ids[0]!, xmlVenta2056(c))).status).toBe(200);
    await v.b.sql("update documento_xml set origen = 'real', subido_por = null where cliente_id = $1", [c.id]);
    const r = await subir(contador, c, ids[0]!, xmlVenta2056(c));
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ codigo: "xml_existente" });
    expect(await documentosXml(v, c.id)).toHaveLength(1);
  });
});

describe("CA-7 · permisos, aislamiento, archivado y trazas (D-1, D-8)", () => {
  it("sin sire.clasificar: 403 y nada guardado", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const r = await subir(lectura, c, ids[0]!, xmlVenta2056(c));
    expect(r.status, r.texto).toBe(403);
    await nadaGuardado(c);
  });

  it("una venta de otro cliente, de otro estudio, sin alcance, inexistente o mal formada da 404 y no guarda nada", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const otro = await escenario([FILA_2056()]);
    const ajeno = await escenario([FILA_2056()], { estudio: F });
    const casos: [Actor, Cliente, string][] = [
      [contador, c, otro.ids[0]!],
      [contador, c, randomUUID()],
      [contador, c, "no-es-un-uuid"],
      [contador, ajeno.c, ajeno.ids[0]!],
      [contador, c, ajeno.ids[0]!],
      [asistenteAjeno, c, ids[0]!],
    ];
    for (const [actor, cliente, id] of casos) {
      const r = await subir(actor, cliente, id, xmlVenta2056(cliente));
      expect(r.status, id).toBe(404);
      expect(r.json).toMatchObject({ codigo: "no_encontrado" });
    }
    for (const x of [c, otro.c]) await nadaGuardado(x);
    expect(archivosDe(st.dir, F.tenantId, ajeno.c.id)).toEqual([]);
  });

  it("cliente archivado: 409 cliente_archivado y nada guardado", async () => {
    const { c, ids } = await escenario([FILA_2056()], { archivado: true });
    const r = await subir(contador, c, ids[0]!, xmlVenta2056(c));
    expect(r.status, r.texto).toBe(409);
    expect(r.json).toEqual({ codigo: "cliente_archivado" });
    await nadaGuardado(c);
  });

  it("con canarios en la glosa y la razón social, subir (bien y mal) no deja nada en logs ni en errores", async () => {
    const { c, ids } = await escenario([FILA_2056(), fila("B001", 1)]);
    const marcado = cambiar(
      cambiar(xmlVenta2056(c), "Producto gravado de prueba (PRUEBA)", "CANARIO-GLOSA-034"),
      "PRUEBA PROVEEDOR MIXTO S.A.C.",
      "CANARIO-RAZON-034 SAC",
    );
    const { resultado, logs } = await capturarLogs(async () => ({
      ok: await subir(contador, c, ids[0]!, marcado),
      repetida: await subir(contador, c, ids[0]!, marcado),
      ajena: await subir(contador, c, ids[1]!, marcado),
      invalido: await subir(contador, c, ids[1]!, "CANARIO-BASURA-034"),
    }));
    expect(resultado.ok.status, resultado.ok.texto).toBe(200);
    expect(resultado.repetida.status).toBe(409);
    expect(resultado.ajena.status).toBe(422);
    expect(resultado.invalido.status).toBe(422);
    for (const secreto of ["CANARIO-GLOSA-034", "CANARIO-RAZON-034", "CANARIO-BASURA-034", "<cbc:", "PayableAmount", "8.97", "12.51", "23.09"]) {
      expect(logs, secreto).not.toContain(secreto);
      for (const r of [resultado.repetida, resultado.ajena, resultado.invalido]) expect(r.texto, secreto).not.toContain(secreto);
    }
    expect(logs).not.toMatch(/xml\/[0-9a-f-]{36}\/[0-9a-f-]{36}\//);
  });
});
