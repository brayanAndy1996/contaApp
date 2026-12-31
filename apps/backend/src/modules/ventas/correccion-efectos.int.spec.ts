/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 059b · C5 (rojo): dónde se ven los montos vigentes (R-10): grilla y filtro por monto, lupa, resumen, previo y huella,
// prorrata, Excel («Versión») y las notas de una venta (P-8). CA-6, CA-8, CA-11. 202610: F001-10 1000.00 + 180.00; F001-11 200.00 +
// 36.00; F001-12 500.00 + 90.00; B001-20 exonerada 300.00; los otros 11 meses, 0.00. Formato oficial. Datos inventados.
import { detalleVentaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { centimosDeCelda, leerLibroXlsx, type HojaXlsx } from "../../../test/soporte-compras.js";
import {
  componentes,
  F001_10,
  F001_11,
  F001_12,
  F001_12_CORREGIDA,
  montos8,
  rutaCero,
  rutaCorregir,
  rutaOriginal,
  sembrarConNombre,
  soloComponentes,
  type Componentes,
  type Montos8,
} from "../../../test/soporte-correccion.js";
import { abrirBancoProrrata, M, rutaVista, VENTANA_M, type Actor, type BancoProrrata, type Estudio } from "../../../test/soporte-prorrata.js";
import { base, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const factura = (numero: number, m: Montos8, extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011", ...m, ...extra });
const notaCredito = (numero: number): FilaV =>
  factura(numero, montos8("-236.00", { baseGravada: "-200.00", igv: "-36.00" }), { tipo: "07", serie: "FC01" });

async function periodoCA(extra: FilaV[] = []): Promise<{ c: Cliente; ids: string[] }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const ids = await sembrarConNombre(
    v,
    E.tenantId,
    c.id,
    [
      factura(10, F001_10),
      factura(11, F001_11),
      factura(12, F001_12),
      fila("B001", 20, montos8("300.00", { exonerada: "300.00" })),
      ...extra,
    ],
    { usuarioId: E.titular.id },
  );
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  return { c, ids };
}

const ok = async <T extends { status: number; text: string }>(r: Promise<T>): Promise<T> => {
  const x = await r;
  expect(x.status, x.text).toBe(200);
  return x;
};
const leer = async (ruta: string): Promise<any> => (await ok(v.llamar(contador, "GET", ruta))).body;
const resumen = (c: Cliente) => leer(`${base(c.id)}/resumen`);
const previo = (c: Cliente) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const prorrata = (c: Cliente) => leer(rutaVista(c.id, M));
const grilla = async (c: Cliente, consulta = "?tamano=todas") => leer(`${base(c.id)}${consulta}`);
const corregir = (c: Cliente, id: string, m: Componentes, versionBase = 1) =>
  ok(v.llamar(contador, "POST", rutaCorregir(c.id, id), { versionBase, montos: m }));
const cero = (c: Cliente, id: string, versionBase = 1) => ok(v.llamar(contador, "POST", rutaCero(c.id, id), { versionBase }));
const original = (c: Cliente, id: string, versionBase: number) => ok(v.llamar(contador, "POST", rutaOriginal(c.id, id), { versionBase }));
const generar = (c: Cliente, huella: string) => v.llamar(contador, "POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella });
const CA6 = soloComponentes(F001_12_CORREGIDA);

describe("059 CA-6 · corregir F001-12 cambia resumen, previo y prorrata", () => {
  it("antes 1700.00 / 306.00 / 2306.00 y 85.00 %; después 1750.00 / 315.00 / 2365.00, 1 modificada, impacto +9.00 y 85.37 %", async () => {
    const { c, ids } = await periodoCA();
    expect((await resumen(c)).total).toMatchObject({ cantidad: 4, baseGravada: "1700.00", igv: "306.00", total: "2306.00" });
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 0, impactoIgv: { total: "0.00" } });
    expect((await prorrata(c)).coeficiente).toMatchObject({ estado: "calculado", porcentaje: "85.00" });

    await corregir(c, ids[2]!, CA6);

    expect((await resumen(c)).total).toMatchObject({ cantidad: 4, baseGravada: "1750.00", igv: "315.00", total: "2365.00" });
    expect(await previo(c)).toMatchObject({ apto: true, generable: true, errores: [], resumen: { modificadas: 1, excluidas: 0, agregadas: 0, impactoIgv: { total: "9.00" } } });
    const p = await prorrata(c);
    expect(p.coeficiente).toMatchObject({ estado: "calculado", porcentaje: "85.37" });
    expect((p.ventana as any[]).find((m) => m.periodo === M)).toMatchObject({ gravadas: "1750.00" });
  });

  it("la grilla da lo vigente con version y corregida en todas las filas, y el filtro por monto usa el total vigente", async () => {
    const { c, ids } = await periodoCA();
    await corregir(c, ids[2]!, CA6);
    const g = await grilla(c);
    for (const f of g.filas) {
      const esperada = f.id === ids[2] ? { version: 2, corregida: true } : { version: 1, corregida: false };
      expect(f, f.numero).toMatchObject(esperada);
      expect(f).not.toHaveProperty("igvNoCuadra");
    }
    expect((g.filas as any[]).find((f) => f.id === ids[2])).toMatchObject(F001_12_CORREGIDA);
    const solo = await grilla(c, "?min=649.00&max=649.00&tamano=todas");
    expect(solo.total).toBe(1);
    expect(solo.filas.map((f: any) => f.id)).toEqual([ids[2]]);
    expect((await grilla(c, "?min=590.00&max=590.00")).total).toBe(0);
  });

  it("la lupa compara con lo vigente y marca `cabecera.corregida`; devuelta al original, ya no", async () => {
    const { c, ids } = await periodoCA();
    const detalle = (id: string) => leer(`${base(c.id)}/${id}/detalle`);
    expect((await detalle(ids[2]!)).cabecera.corregida ?? false).toBe(false);
    await corregir(c, ids[2]!, CA6);
    const d = await detalle(ids[2]!);
    expect(detalleVentaSchema.safeParse(d).success).toBe(true);
    expect(d.cabecera).toMatchObject({ corregida: true, noCuadra: false });
    const valores = (d.comparacion as any[]).map((x) => x.sire);
    expect(valores).toContain("550.00");
    expect(valores).toContain("99.00");
    expect(valores).not.toContain("500.00");
    await original(c, ids[2]!, 2);
    expect((await detalle(ids[2]!)).cabecera.corregida ?? false).toBe(false);
  });

  it("una agregada a mano corregida cuenta como agregada, no como modificada", async () => {
    const { c } = await periodoCA();
    const [manual] = await sembrarConNombre(v, E.tenantId, c.id, [fila("B001", 291)], { usuarioId: E.titular.id, origen: "manual" });
    await corregir(c, manual!, componentes({ baseGravada: "50.00", igv: "9.00" }));
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 0, agregadas: 1, impactoIgv: { total: "9.00" } });
  });
});

describe("059 CA-8 · F001-10 en 0.00", () => {
  it("sigue en el periodo y en el archivo (cuenta 4), resta su IGV y la prorrata usa lo vigente; volver lo revierte", async () => {
    const { c, ids } = await periodoCA();
    const sin = await previo(c);
    await cero(c, ids[0]!);
    expect((await resumen(c)).total).toMatchObject({ cantidad: 4, baseGravada: "700.00", igv: "126.00", total: "1126.00" });
    expect(await previo(c)).toMatchObject({ apto: true, generable: true, errores: [], resumen: { modificadas: 1, excluidas: 0, impactoIgv: { total: "-180.00" } } });
    expect((await prorrata(c)).coeficiente).toMatchObject({ porcentaje: "70.00" });
    const series = (await leer(`${base(c.id)}/correlatividad`)).series as any[];
    expect(series.find((s) => s.serie === "F001")).toMatchObject({ estado: "completa", faltantes: [] });

    await original(c, ids[0]!, 2);
    const vuelta = await previo(c);
    expect(vuelta.resumen).toMatchObject({ modificadas: 0, impactoIgv: { total: "0.00" } });
    expect(vuelta.huella).toBe(sin.huella);
  });
});

describe("059 CA-11 · huella y periodo generado", () => {
  it("corregir cambia la huella: la vieja da 409 resumen_cambiado y la nueva genera (202)", async () => {
    const { c, ids } = await periodoCA();
    const sin = (await previo(c)).huella as string;
    await corregir(c, ids[2]!, CA6);
    const con = (await previo(c)).huella as string;
    expect(con).not.toBe(sin);
    const viejo = await generar(c, sin);
    expect(viejo.status, viejo.text).toBe(409);
    expect(viejo.body).toMatchObject({ codigo: "resumen_cambiado" });
    const nuevo = await generar(c, con);
    expect(nuevo.status, nuevo.text).toBe(202);
  });

  it("generado: corregir es 409; tras reabrir se corrige", async () => {
    const { c, ids } = await periodoCA();
    await A.estadoVentas(E.tenantId, c.id, M, "generado", contador.id);
    const r = await v.llamar(contador, "POST", rutaCorregir(c.id, ids[2]!), { versionBase: 1, montos: CA6 });
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "periodo_generado" });
    await ok(v.llamar(contador, "POST", `${base(c.id)}/estado/reabrir`, { estadoVisto: "generado" }));
    await corregir(c, ids[2]!, CA6);
  });
});

describe("059 · Excel con lo vigente y «Versión»", () => {
  const celda = (h: HojaXlsx, serie: string, numero: string): Record<string, unknown> => {
    const titulos = h.filas[0]!.map((c) => c?.valor ?? "");
    const f = h.filas.slice(1).find((x) => x[2]?.valor === serie && x[3]?.valor === numero);
    expect(f, `${serie}-${numero} en ${h.nombre}`).toBeDefined();
    return Object.fromEntries(
      titulos.map((t, i) => {
        const c = f![i];
        return [t, c === null || c === undefined ? null : c.tipo === "numero" ? centimosDeCelda(c.valor) : c.valor];
      }),
    );
  };

  it("montos vigentes, versión como entero y la excluida corregida en su hoja; la USD del SIRE dice «Soles»", async () => {
    const usd = factura(1, montos8("118.00", { baseGravada: "100.00", igv: "18.00" }), { serie: "U001", moneda: "USD", tipoCambio: "3.750" });
    const { c, ids } = await periodoCA([usd]);
    await corregir(c, ids[2]!, CA6);
    await cero(c, ids[4]!);
    await cero(c, ids[1]!);
    await original(c, ids[1]!, 2);
    await cero(c, ids[1]!, 3);
    await ok(v.llamar(contador, "POST", `${base(c.id)}/${ids[1]}/excluir`, { motivo: "Emitida por error" }));

    const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    const hojas = leerLibroXlsx(new Uint8Array(r.bytes));
    const ventas = hojas.find((h) => h.nombre === "Ventas")!;
    const titulos = ventas.filas[0]!.map((x) => x?.valor);
    expect(titulos.slice(-3)).toEqual(["Origen", "Versión", "Motivo de exclusión"]);
    expect(celda(ventas, "F001", "12")).toMatchObject({ "Base gravada": 55000n, IGV: 9900n, Total: 64900n, "Versión": 200n });
    expect(celda(ventas, "F001", "10")).toMatchObject({ Total: 118000n, "Versión": 100n });
    expect(celda(ventas, "U001", "1")).toMatchObject({ Total: 0n, "Versión": 200n, "Moneda de los montos": "Soles" }); // 072 (corte 2): antes «Sin comprobar»
    expect(celda(hojas.find((h) => h.nombre === "Excluidas")!, "F001", "11")).toMatchObject({ Total: 0n, "Versión": 400n });
  });
});

describe("059 P-8 · notas de una venta en 0.00 o agregada a mano", () => {
  const comprobantes = async (c: Cliente): Promise<any> => (await leer(`${base(c.id)}/correlatividad`)).notas;
  const avisoNota = async (c: Cliente) => ((await previo(c)).avisos as any[]).filter((a) => a.codigo === "NOTA_DE_EXCLUIDA");

  /** La nota FC01-1 modifica a F001-11; `origen` de ambas, el pedido. */
  async function conNota(origen: "sire" | "manual" = "sire") {
    const c = await v.cliente(E, { responsable: contador.id });
    const [venta] = await sembrarConNombre(v, E.tenantId, c.id, [factura(11, F001_11)], { usuarioId: E.titular.id, origen });
    const [nota] = await sembrarConNombre(v, E.tenantId, c.id, [notaCredito(1)], { usuarioId: E.titular.id });
    await v.b.sql(
      "update venta set mod_fecha = '2026-10-03', mod_tipo = '01', mod_serie = 'F001', mod_numero = '11' where id = $1",
      [nota],
    );
    return { c, venta: venta!, nota: nota! };
  }
  const esperado = (ventaId: string) => [{ ventaId, total: 1, notas: [{ comprobante: "FC01-1", manual: false }] }];

  it.each(["sire", "manual"] as const)("venta %s puesta en 0.00: la correlatividad sigue nombrando su nota vigente", async (origen) => {
    const { c, venta } = await conNota(origen);
    expect(await comprobantes(c)).toEqual(esperado(venta));
    await cero(c, venta);
    expect(await comprobantes(c)).toEqual(esperado(venta));
  });

  it("la nota en 0.00 ya no avisa (ni con total compensado, sí); al volver al original, vuelve", async () => {
    const { c, venta, nota } = await conNota();
    await cero(c, nota);
    expect(await comprobantes(c)).toBeUndefined();
    await original(c, nota, 2);
    expect(await comprobantes(c)).toEqual(esperado(venta));
    // Total 0.00 pero con montos: sigue avisando.
    await corregir(c, nota, componentes({ baseGravada: "-200.00", exonerada: "200.00" }), 3);
    expect(await comprobantes(c)).toEqual(esperado(venta));
  });

  it("el previo sigue la misma regla: excluida la venta, la nota en 0.00 no avisa", async () => {
    const { c, venta, nota } = await conNota();
    await ok(v.llamar(contador, "POST", `${base(c.id)}/${venta}/excluir`, { motivo: "Emitida por error" }));
    expect(await avisoNota(c)).toHaveLength(1);
    await cero(c, nota);
    expect(await avisoNota(c)).toEqual([]);
  });
});
