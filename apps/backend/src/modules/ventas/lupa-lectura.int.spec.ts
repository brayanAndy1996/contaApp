/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 034 (T3): lupa de ventas, lectura por HTTP: `GET …/ventas/:ventaId/detalle` y `GET …/ventas/:ventaId/xml`
// (D-1, D-2, D-5, D-8; CA-1, CA-2, CA-5, CA-7, CA-8). El XML se siembra por SQL (la subida es T4) con el `detalle` ya parseado.
//  - `detalle` (permiso `clientes.ver`) -> 200 `DetalleVentaDto` | 404 (venta de otro cliente, periodo o estudio, inexistente o mal formada).
//  - `xml` -> 200 con los bytes guardados, `application/xml`, adjunto `{ruc}-{tipo}-{serie}-{numero}.xml` y `nosniff` | 404 sin XML.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { leerUbl, type DetalleXml } from "@contapp/domain";
import { detalleVentaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { capturarLogs } from "../../../test/soporte.js";
import { base, boletas290y292, fila, type FilaV } from "../../../test/soporte-ventas.js";
import {
  bytes,
  cambiar,
  pedirXml,
  prepararStorage,
  sha256Hex,
  xmlDe,
  type StoragePrueba,
} from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;
let asistenteAjeno: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  asistenteAjeno = await p.miembro(E.tenantId, "asistente"); // sin ningún cliente asignado
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };

async function escenario(filas: FilaV[], e: Estudio = E): Promise<{ c: Cliente; ids: string[] }> {
  const c = await v.cliente(e, e === E ? { responsable: contador.id, colaboradores: [asistente.id, lectura.id] } : {});
  const ids = await v.sembrarVentas(e.tenantId, c.id, filas, { usuarioId: e.titular.id });
  return { c, ids };
}
const ruta = (c: Cliente, id: string, resto: string) => `${base(c.id)}/${id}${resto}`;
const detalle = (a: Actor, c: Cliente, id: string) => v.llamar(a, "GET", ruta(c, id, "/detalle"));
const bajar = (a: Actor, c: Cliente, id: string) => pedirXml(v, a, "GET", ruta(c, id, "/xml"));

/** XML de la factura F001-2056 con el cliente como EMISOR (en una venta el emisor es el cliente) y un receptor cualquiera. */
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

/** Siembra el XML vigente de una venta (la subida real es T4): fila `documento_xml` y archivo en storage. */
async function sembrarXml(
  c: Cliente,
  id: { tipo: string; serie: string; numero: string },
  detalleXml: DetalleXml,
  o: { cuerpo?: Uint8Array; origen?: "subido" | "real"; subidoPor?: string } = {},
): Promise<string> {
  const cuerpo = o.cuerpo ?? bytes("<x/>");
  const rutaXml = `xml/${E.tenantId}/${c.id}/${randomUUID()}.xml`;
  mkdirSync(dirname(join(st.dir, rutaXml)), { recursive: true });
  writeFileSync(join(st.dir, rutaXml), cuerpo);
  const origen = o.origen ?? "subido";
  await v.b.sql(
    `insert into documento_xml (tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, n, origen, ruta, sha256, tamano, detalle, subido_por)
     values ($1, $2, $3, $4, $5, $6, 1, $7, $8, decode($9, 'hex'), $10, $11::jsonb, $12)`,
    [
      E.tenantId,
      c.id,
      c.ruc,
      id.tipo,
      id.serie.toUpperCase(),
      id.numero.replace(/^0+(?=.)/, ""),
      origen,
      rutaXml,
      sha256Hex(cuerpo),
      cuerpo.length,
      JSON.stringify(detalleXml),
      origen === "subido" ? (o.subidoPor ?? contador.id) : null,
    ],
  );
  return rutaXml;
}

describe("CA-1 · la lupa de B001-290 sin XML (RF-090, RF-091)", () => {
  it("cabecera con «Consumidor final», origen y marcas, «sin_xml» y las 10 columnas sin XML; descargar da 404", async () => {
    const { c, ids } = await escenario(boletas290y292());
    const r = await detalle(lectura, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(detalleVentaSchema.safeParse(r.body).success, r.text).toBe(true);
    expect(r.body.cabecera).toMatchObject({
      ruc: c.ruc,
      contraparte: { docNumero: "-", consumidorFinal: true },
      tipo: "03",
      serie: "B001",
      numero: "290",
      origen: "sire",
      noCuadra: false,
      excluida: false,
    });
    expect(r.body.xml).toEqual({ estado: "sin_xml" });
    expect(r.body.items).toEqual([]);
    expect(r.body.comparacion).toHaveLength(10); // 060a R-8
    expect(r.body.comparacion.every((f: any) => f.xml === null && f.difiere === false)).toBe(true);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect((await bajar(lectura, c, ids[0]!)).status).toBe(404);
  });

  it("error: una venta que no cuadra lleva su marca «No cuadra»", async () => {
    const { c, ids } = await escenario([fila("B001", 1, { total: "120.00" })]);
    const r = await detalle(contador, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(r.body.cabecera.noCuadra).toBe(true);
  });
});

describe("CA-2 · con XML guardado la lupa trae ítems y 10 columnas, y se descarga como adjunto", () => {
  it("XML igual a la venta: 2 ítems, ninguna diferencia, autor y cuándo; descarga con nosniff y los mismos bytes", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const cuerpo = bytes(xmlVenta2056(c));
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "2056" }, leerUbl(cuerpo), { cuerpo });

    const r = await detalle(lectura, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(detalleVentaSchema.safeParse(r.body).success, r.text).toBe(true);
    expect(r.body.xml).toMatchObject({ estado: "disponible", origen: "subido", subidoPor: contador.id });
    expect(r.body.xml.subidoEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.comparacion.map((f: any) => f.columna)).toEqual(["bi", "igv", "exportacion", "noGravado", "isc", "baseIvap", "ivap", "icbper", "otrosTributos", "total"]);
    expect(r.body.comparacion.every((f: any) => (f.xml !== null || f.sinComparar === true) && f.difiere === false)).toBe(true);
    // Ni la ruta de storage, ni el hash, ni el estudio salen.
    expect(JSON.stringify(r.body)).not.toMatch(/xml\/[0-9a-f-]{36}|sha256|tenant/i);

    const b = await bajar(lectura, c, ids[0]!);
    expect(b.status).toBe(200);
    expect(b.headers["content-type"]).toMatch(/^application\/xml/);
    expect(b.headers["content-disposition"]).toBe(`attachment; filename="${c.ruc}-01-F001-2056.xml"`);
    expect(b.headers["x-content-type-options"]).toBe("nosniff");
    expect(new Uint8Array(b.bytes)).toEqual(cuerpo);
  });

  it("error: una venta que difiere del XML marca solo sus columnas", async () => {
    const { c, ids } = await escenario([FILA_2056({ exonerada: "10.00", total: "20.58" })]);
    const cuerpo = bytes(xmlVenta2056(c));
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "2056" }, leerUbl(cuerpo), { cuerpo });
    const r = await detalle(contador, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(r.body.comparacion.filter((f: any) => f.difiere).map((f: any) => f.columna)).toEqual(["noGravado", "total"]);
  });
});

describe("CA-5 · moneda sin convertir y nota de crédito en negativo", () => {
  const detalleBase = (o: Partial<DetalleXml>, totales: Partial<DetalleXml["totales"]>): DetalleXml => ({
    raiz: "Invoice",
    identidad: { tipo: "01", serie: "F001", numero: "4062", emisor: { ruc: "x", razonSocial: "x" }, receptor: { tipoDoc: "6", numero: "20700000099" } },
    fecha: "2026-10-05",
    moneda: "USD",
    monedaUnica: true,
    totales: { gravado: "0.15", igv: "0.03", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.18", ...totales },
    items: [],
    ...o,
  });

  // 072 (corte 2, R-11): la venta está en soles (0.52 + 0.10 = 0.62) y el XML en dólares se convierte con su tipo de cambio.
  it("USD con XML USD se compara en soles y sin aviso (redondeo USD)", async () => {
    const { c, ids } = await escenario([
      fila("F001", 4062, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000099", moneda: "USD", tipoCambio: "3.456", baseGravada: "0.52", igv: "0.10", total: "0.62" }),
    ]);
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "4062" }, detalleBase({}, {}));
    const r = await detalle(contador, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(r.body.cabecera).toMatchObject({ moneda: "USD", tipoCambio: "3.456" });
    expect(r.body.xml).not.toHaveProperty("avisoMoneda");
    expect(r.body.comparacion.some((f: any) => f.difiere)).toBe(false);
    expect(r.body.comparacion.find((f: any) => f.columna === "total")).toMatchObject({ xml: "0.62", xmlOriginal: "0.18" });
  });

  it("PEN con XML USD muestra el aviso y compara los números tal cual", async () => {
    const { c, ids } = await escenario([FILA_2056({ serie: "F001", numero: "4063", baseGravada: "0.15", igv: "0.03", exonerada: "0.00", total: "0.18" })]);
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "4063" }, detalleBase({}, {}));
    const r = await detalle(contador, c, ids[0]!);
    expect(r.body.xml).toMatchObject({ estado: "disponible", avisoMoneda: { monedaXml: "USD", monedaFila: "PEN" } });
    expect(r.body.comparacion.some((f: any) => f.difiere)).toBe(false);
  });

  it("una nota de crédito se compara en negativo; con el XML en positivo difiere", async () => {
    const nc = (numero: string): FilaV =>
      fila("F001", numero, { tipo: "07", tipoDocContraparte: "6", docContraparte: "20700000099", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" });
    const { c, ids } = await escenario([nc("1"), nc("2")]);
    const base07 = (numero: string, signo: "" | "-"): DetalleXml =>
      detalleBase(
        { raiz: "CreditNote", moneda: "PEN", identidad: { tipo: "07", serie: "F001", numero, emisor: { ruc: c.ruc, razonSocial: "x" }, receptor: { tipoDoc: "6", numero: "20700000099" } } },
        { gravado: `${signo}50.00`, igv: `${signo}9.00`, total: `${signo}59.00` },
      );
    await sembrarXml(c, { tipo: "07", serie: "F001", numero: "1" }, base07("1", "-"));
    await sembrarXml(c, { tipo: "07", serie: "F001", numero: "2" }, base07("2", ""));
    const bien = await detalle(contador, c, ids[0]!);
    expect(bien.body.comparacion.some((f: any) => f.difiere)).toBe(false);
    const mal = await detalle(contador, c, ids[1]!);
    expect(mal.body.comparacion.filter((f: any) => f.difiere).map((f: any) => f.columna)).toEqual(["bi", "igv", "total"]);
  });
});

describe("CA-8 · tipo fuera de 01/03/07/08", () => {
  it("«no_aplica» y no hay XML que descargar", async () => {
    const { c, ids } = await escenario([fila("E001", 7, { tipo: "02", tipoDocContraparte: "6", docContraparte: "20700000099" })]);
    const r = await detalle(contador, c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(r.body.xml).toEqual({ estado: "no_aplica" });
    expect(r.body.cabecera.origenSerie).toBe("E");
    expect((await bajar(contador, c, ids[0]!)).status).toBe(404);
  });
});

describe("CA-7 · aislamiento y trazas (D-1, D-8)", () => {
  it("una venta de otro cliente, de otro estudio, sin alcance, inexistente o mal formada da 404 en las dos rutas", async () => {
    const { c, ids } = await escenario(boletas290y292());
    const otro = await escenario(boletas290y292());
    const ajeno = await escenario(boletas290y292(), F);
    const inexistente = randomUUID();
    const casos: [Actor, Cliente, string][] = [
      [contador, c, otro.ids[0]!], // venta de otro cliente del mismo estudio
      [contador, c, inexistente],
      [contador, c, "no-es-un-uuid"],
      [contador, ajeno.c, ajeno.ids[0]!], // cliente de otro estudio
      [contador, c, ajeno.ids[0]!], // venta de otro estudio con un cliente propio
      [asistenteAjeno, c, ids[0]!], // sin el cliente asignado
    ];
    for (const [actor, cliente, id] of casos) {
      const d = await detalle(actor, cliente, id);
      expect(d.status, `detalle ${id}`).toBe(404);
      expect(d.body).toMatchObject({ codigo: "no_encontrado" });
      const x = await bajar(actor, cliente, id);
      expect(x.status, `xml ${id}`).toBe(404);
    }
    // La venta de otro periodo del mismo cliente tampoco se ve con este periodo en la URL.
    const d = await v.llamar(contador, "GET", `${base(c.id, "202611")}/${ids[0]!}/detalle`);
    expect(d.status).toBe(404);
  });

  it("con canarios en la glosa, la razón social y el XML, leer y descargar no los dejan en logs ni en errores", async () => {
    const { c, ids } = await escenario([FILA_2056(), fila("B001", 1)]);
    const marcado = cambiar(
      cambiar(xmlVenta2056(c), "Producto gravado de prueba (PRUEBA)", "CANARIO-GLOSA-034"),
      "PRUEBA PROVEEDOR MIXTO S.A.C.",
      "CANARIO-RAZON-034 SAC",
    );
    const cuerpo = bytes(marcado);
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "2056" }, leerUbl(cuerpo), { cuerpo });
    const { resultado, logs } = await capturarLogs(async () => ({
      d: await detalle(contador, c, ids[0]!),
      b: await bajar(contador, c, ids[0]!),
      sin: await bajar(contador, c, ids[1]!),
      ajena: await detalle(contador, c, randomUUID()),
    }));
    expect(resultado.d.status, resultado.d.text).toBe(200);
    expect(resultado.b.status).toBe(200);
    expect(resultado.sin.status).toBe(404);
    expect(resultado.ajena.status).toBe(404);
    // El detalle sí lleva la glosa (como texto): lo que no puede estar es en los logs ni en los errores.
    expect(JSON.stringify(resultado.d.body)).toContain("CANARIO-GLOSA-034");
    for (const secreto of ["CANARIO-GLOSA-034", "CANARIO-RAZON-034", "<cbc:", "PayableAmount", "8.97", "12.51", "23.09"]) {
      expect(logs, secreto).not.toContain(secreto);
      expect(resultado.sin.texto, secreto).not.toContain(secreto);
      expect(resultado.ajena.text, secreto).not.toContain(secreto);
    }
    expect(logs).not.toMatch(/xml\/[0-9a-f-]{36}\/[0-9a-f-]{36}\//);
  });

  it("una fila con una ruta de otro estudio o cliente no se sirve (404)", async () => {
    const { c, ids } = await escenario([FILA_2056()]);
    const cuerpo = bytes(xmlVenta2056(c));
    await sembrarXml(c, { tipo: "01", serie: "F001", numero: "2056" }, leerUbl(cuerpo), { cuerpo });
    await v.b.sql("update documento_xml set ruta = $2 where cliente_id = $1", [
      c.id,
      `xml/${E.tenantId}/${randomUUID()}/${randomUUID()}.xml`,
    ]);
    expect((await bajar(contador, c, ids[0]!)).status).toBe(404);
  });
});
