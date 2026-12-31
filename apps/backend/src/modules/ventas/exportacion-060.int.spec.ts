/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 060a · T8 (rojo): exportaciones, IVAP y descuentos en ventas por HTTP (R-1 a R-9; CA-1 a CA-8). Datos inventados; RUC de
// `fixtures/rucs-prueba.json`. Contratos (plan «HTTP» y «Consumidores»):
//  - Importar lee las cinco columnas, guarda FOB y gratuitas (sin dato = NULL) y no marca distinta la nota de periodo anterior (R-3).
//  - `resumen.columnasEnUso` mira todas las ventas del periodo, excluidas incluidas; `diferencias` escribe «0.00» en la nueva ausente.
//  - Excel: 28 columnas; las siete nuevas llamadas «Exportación», «Dscto. base», «Dscto. IGV», «Base IVAP», «IVAP»,
//    «Valor FOB embarcado» y «Operaciones gratuitas» (las etiquetas de la pantalla); sin dato, celda vacía.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CERO_13,
  completarDatos,
  DISTINTOS,
  DOCE,
  filasCA1,
  montosDe,
  trece,
  VENTAS_060,
  ventasBd,
  versionesBd,
  type Componente,
  type Trece,
} from "../../../test/soporte-060.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import {
  abrirBancoCompras,
  centimosDeCelda,
  leerLibroXlsx,
  type Actor,
  type BancoCompras,
  type CeldaXlsx,
  type Estudio,
} from "../../../test/soporte-compras.js";
import { conCelda, enZip, fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { base, centavos, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const TXT = fixtureSire(VENTAS_060);
const OPCIONALES = ["exportacion", "descuentoBase", "descuentoIgv", "baseIvap", "ivap"] as const;

let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };

/** Un estudio nuevo por cliente con el RUC del archivo (un RUC es único por estudio). */
async function fresco(): Promise<{ c: Cliente; a: Actor; tenantId: string }> {
  const e = await v.estudio();
  const c = await v.cliente(e, { ruc: RUC_FIXTURE });
  return { c, a: e.titular, tenantId: e.tenantId };
}
const nuevo = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
const sembrar = (c: Cliente, filas: FilaV[], o: { origen?: "sire" | "manual" } = {}) =>
  v.sembrarVentas(E.tenantId, c.id, filas, { usuarioId: E.titular.id, ...o });

/** Las cinco ventas de CA-1 sembradas; devuelve sus ids por comprobante. */
async function conCA1(): Promise<{ c: Cliente; ids: { f1: string; f2: string; f3: string; b1: string; nc: string } }> {
  const c = await nuevo();
  const { f1, f2, f3, b1, nc } = filasCA1();
  const r = await sembrar(c, [f1, f2, f3, b1, nc]);
  await completarDatos(v, c.id);
  return { c, ids: { f1: r[0]!, f2: r[1]!, f3: r[2]!, b1: r[3]!, nc: r[4]! } };
}

const importar = (paso: "vista-previa" | "confirmar", a: Actor, c: Cliente, bytes: Uint8Array) =>
  v.bin(a, "POST", `${base(c.id)}/importar/${paso}`, bytes);
async function confirmado(a: Actor, c: Cliente, bytes: Uint8Array): Promise<any> {
  const r = await importar("confirmar", a, c, bytes);
  expect(r.status, r.texto).toBe(201);
  return r.json.propuesta;
}
async function get(c: Cliente, resto: string, a: Actor = contador): Promise<any> {
  const r = await v.llamar(a, "GET", `${base(c.id)}${resto}`);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
const post = (c: Cliente, resto: string, cuerpo: unknown, a: Actor = contador) => v.llamar(a, "POST", `${base(c.id)}${resto}`, cuerpo);
async function previo(c: Cliente, a: Actor = contador): Promise<any> {
  const r = await v.llamar(a, "GET", `${rutaArchivos(c.id, "202610", "ventas")}/previo`);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
const componentes = (o: Partial<Trece> = {}): Record<Componente, string> => {
  const t = trece(o) as Record<string, string>;
  delete t["total"];
  return t as Record<Componente, string>;
};

/** Lo que CA-1 debe dejar en la BD, por clave. */
const ESPERADAS: Readonly<Record<string, Trece>> = {
  "01|F001|1": trece({ baseGravada: "1000.00", igv: "180.00", total: "1180.00" }),
  "01|F001|2": trece({ exportacion: "2000.00", total: "2000.00" }),
  "01|F001|3": trece({ baseIvap: "500.00", ivap: "20.00", total: "520.00" }),
  "03|B001|1": trece({ exonerada: "300.00", total: "300.00" }),
  "07|FC01|1": trece({ descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }),
};

async function comprobarCA1(clienteId: string): Promise<void> {
  const bd = await ventasBd(v, clienteId);
  expect([...bd.keys()].sort()).toEqual(Object.keys(ESPERADAS).sort());
  for (const [clave, montos] of Object.entries(ESPERADAS)) expect(montosDe(bd.get(clave)!), clave).toEqual(montos);
  const informativos = [...bd.values()].map((f) => [f.clave, f.valor_fob, f.op_gratuitas]);
  expect(informativos).toEqual([
    ["01|F001|1", null, null],
    ["01|F001|2", "1950.00", null],
    ["01|F001|3", null, null],
    ["03|B001|1", null, "25.50"],
    ["07|FC01|1", null, null],
  ]);
  expect(bd.get("07|FC01|1")!.mod_fecha).toBe("2026-09-15");
}

// ---------------------------------------------------------------------------------------------------------------------
describe("060 CA-1 · importar el archivo con exportación, IVAP y descuentos", () => {
  it("vista previa: 5 filas válidas y sin advertencias (todas cuadran)", async () => {
    const { c, a } = await fresco();
    const r = await importar("vista-previa", a, c, TXT);
    expect(r.status, r.texto).toBe(200);
    expect(r.json).toMatchObject({ validas: 5, conError: 0, conAdvertencia: 0 });
  });

  it.each([
    ["TXT", TXT],
    ["ZIP", enZip(TXT)],
  ] as const)("confirmar (%s): cada monto en su columna; FOB y gratuitas guardados, sin dato = NULL", async (_n, bytes) => {
    const { c, a } = await fresco();
    expect(await confirmado(a, c, bytes)).toMatchObject({ filasNuevas: 5, filasDistintas: 0 });
    await comprobarCA1(c.id);
  });

  it("FOB y gratuitas llegan del archivo a la lupa; el total no cambia (CA-6)", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const bd = await ventasBd(v, c.id);
    const lupa = async (clave: string) => get(c, `/${bd.get(clave)!.id}/detalle`, a);
    const f2 = await lupa("01|F001|2");
    expect(f2.informativos).toEqual({ valorFob: "1950.00", opGratuitas: null });
    expect(f2.comparacion.find((x: any) => x.columna === "total").sire).toBe("2000.00");
    const b1 = await lupa("03|B001|1");
    expect(b1.informativos).toEqual({ valorFob: null, opGratuitas: "25.50" });
    expect(b1.comparacion.find((x: any) => x.columna === "total").sire).toBe("300.00");
    expect((await lupa("01|F001|1")).informativos).toEqual({ valorFob: null, opGratuitas: null });
  });

  it("resumen: base 1000.00 y −100.00, IGV 180.00 y −18.00, exportación 2000.00, IVAP 500.00 y 20.00, total 3882.00", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const r = await get(c, "/resumen", a);
    expect(r.total).toEqual({
      cantidad: 5,
      ...trece({
        baseGravada: "1000.00", descuentoBase: "-100.00", igv: "180.00", descuentoIgv: "-18.00", exportacion: "2000.00",
        exonerada: "300.00", baseIvap: "500.00", ivap: "20.00", total: "3882.00",
      }),
    });
    expect(r.porTipo).toEqual([
      { tipo: "01", cantidad: 3, ...trece({ baseGravada: "1000.00", igv: "180.00", exportacion: "2000.00", baseIvap: "500.00", ivap: "20.00", total: "3700.00" }) },
      { tipo: "03", cantidad: 1, ...ESPERADAS["03|B001|1"] },
      { tipo: "07", cantidad: 1, ...ESPERADAS["07|FC01|1"] },
    ]);
    expect(r.columnasEnUso).toEqual([...OPCIONALES]);
  });

  it("la grilla devuelve los trece montos de cada venta y ninguna sale descuadrada", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const r = await get(c, "?tamano=todas", a);
    const porClave = new Map<string, any>(r.filas.map((f: any) => [`${f.tipo}|${f.serie}|${f.numero}`, f]));
    for (const [clave, montos] of Object.entries(ESPERADAS)) expect(porClave.get(clave), clave).toMatchObject({ ...montos, cuadra: true });
  });

  it("previo: generable sin errores ni avisos; F001-2 sin cliente se acepta (CA-2, CA-5)", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const p = await previo(c, a);
    expect(p.errores).toEqual([]);
    expect(p).toMatchObject({ apto: true, generable: true, avisos: [] });
    expect(p.resumen).toMatchObject({ modificadas: 0, excluidas: 0, agregadas: 0 });
  });

  it("CA-7: volver a importar el mismo archivo da 0 nuevas y 0 distintas y no cambia nada", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const antes = await ventasBd(v, c.id);
    for (const bytes of [TXT, enZip(TXT)]) {
      expect(await confirmado(a, c, bytes)).toMatchObject({ filasRecibidas: 5, filasNuevas: 0, filasIguales: 5, filasDistintas: 0 });
    }
    expect(await ventasBd(v, c.id)).toEqual(antes);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 R-3 · importar una nota de periodo anterior guardada en base e IGV", () => {
  /** La FC01-1 de CA-1 escrita en base e IGV (no en descuentos), con lo demás igual que en el archivo. */
  async function notaEnBase(o: { modFecha?: string | null; baseGravada?: string; total?: string } = {}) {
    const { c, a, tenantId } = await fresco();
    const nc = {
      ...filasCA1().nc, descuentoBase: "0.00", descuentoIgv: "0.00",
      baseGravada: o.baseGravada ?? "-100.00", igv: "-18.00", total: o.total ?? "-118.00",
    };
    await v.sembrarVentas(tenantId, c.id, [nc], { usuarioId: a.id });
    await completarDatos(v, c.id, { modFecha: o.modFecha });
    const propuesta = await confirmado(a, c, TXT);
    const diferencias = await get(c, `/propuestas/${propuesta.id}/diferencias`, a);
    return { c, propuesta, diferencias, guardada: (await ventasBd(v, c.id)).get("07|FC01|1")! };
  }

  it("con la fecha del modificado guardada: igual (0 distintas) y la guardada no cambia", async () => {
    const { propuesta, diferencias, guardada } = await notaEnBase();
    expect(propuesta).toMatchObject({ filasNuevas: 4, filasIguales: 1, filasDistintas: 0 });
    expect(diferencias).toEqual([]);
    expect(montosDe(guardada)).toEqual(trece({ baseGravada: "-100.00", igv: "-18.00", total: "-118.00" }));
  });

  it("sin fecha guardada manda la del archivo: igual, y la fecha se completa", async () => {
    const { propuesta, guardada } = await notaEnBase({ modFecha: null });
    expect(propuesta).toMatchObject({ filasIguales: 1, filasDistintas: 0 });
    expect(guardada.mod_fecha).toBe("2026-09-15");
  });

  it("del periodo en curso (la guardada manda): distinta, y cada componente nuevo ausente se muestra «0.00»", async () => {
    const { propuesta, diferencias } = await notaEnBase({ modFecha: "2026-10-01" });
    expect(propuesta).toMatchObject({ filasIguales: 0, filasDistintas: 1 });
    expect(diferencias).toHaveLength(1);
    expect([...diferencias[0].campos].sort()).toEqual(["baseGravada", "descuentoBase", "descuentoIgv", "igv"]);
    expect(diferencias[0].valoresSire).toEqual({ baseGravada: "0.00", descuentoBase: "-100.00", descuentoIgv: "-18.00", igv: "0.00" });
  });

  it("si la base no suma lo mismo, difiere solo la base y su descuento; el IGV no", async () => {
    const { diferencias } = await notaEnBase({ baseGravada: "-90.00", total: "-108.00" });
    expect(diferencias).toHaveLength(1);
    expect([...diferencias[0].campos].sort()).toEqual(["baseGravada", "descuentoBase", "total"]);
    expect(diferencias[0].valoresSire).toEqual({ baseGravada: "0.00", descuentoBase: "-100.00", total: "-118.00" });
  });

  it("una exportación guardada que llega como inafecta sale distinta, con «0.00» en la exportación (no se duplica)", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, TXT);
    const otro = conCelda(conCelda(TXT, 2, "Valor Facturado Exportación", "0"), 2, "Mto Inafecto", "2000");
    const propuesta = await confirmado(a, c, otro);
    expect(propuesta).toMatchObject({ filasNuevas: 0, filasIguales: 4, filasDistintas: 1 });
    const [d] = await get(c, `/propuestas/${propuesta.id}/diferencias`, a);
    expect([...d.campos].sort()).toEqual(["exportacion", "inafecta"]);
    expect(d.valoresSire).toEqual({ exportacion: "0.00", inafecta: "2000.00" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 R-6 · columnasEnUso: todo el periodo, fila por fila, excluidas incluidas", () => {
  const factura = (numero: number, extra: Partial<FilaV>): FilaV =>
    fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000096", baseGravada: "0.00", igv: "0.00", ...extra });

  it("dos exportaciones que se anulan y un IVAP solo en una excluida: las tres salen, aunque la suma sea 0.00", async () => {
    const c = await nuevo();
    const [, , excluida] = await sembrar(c, [
      factura(1, { exportacion: "100.00", total: "100.00" }),
      factura(2, { tipo: "07", exportacion: "-100.00", total: "-100.00" }),
      factura(3, { baseIvap: "500.00", ivap: "20.00", total: "520.00" }),
    ]);
    const r = await post(c, `/${excluida}/excluir`, { motivo: "Venta duplicada" });
    expect(r.status, r.text).toBeLessThan(300);
    const res = await get(c, "/resumen");
    expect(res).toMatchObject({ excluidas: 1, columnasEnUso: ["exportacion", "baseIvap", "ivap"] });
    expect(res.total).toMatchObject({ exportacion: "0.00", baseIvap: "0.00", ivap: "0.00", total: "0.00" });
  });

  // 072 (corte 2, R-6): la del SIRE con tipo de cambio ya viene en soles (US$ 100.00 a 3.700).
  it("USD: la del SIRE suma en soles; la que no tiene tipo de cambio no suma pero marca su columna en uso", async () => {
    const c = await nuevo();
    await sembrar(c, [
      factura(1, { moneda: "USD", tipoCambio: "3.700", exportacion: "370.00", total: "370.00" }),
      factura(2, { moneda: "USD", descuentoBase: "-10.00", descuentoIgv: "-1.80", total: "-11.80" }),
    ]);
    const res = await get(c, "/resumen");
    expect(res.total).toMatchObject({ exportacion: "370.00", descuentoBase: "0.00", total: "370.00" });
    expect(res.columnasEnUso).toEqual(["exportacion", "descuentoBase", "descuentoIgv"]);
  });

  it("sin ninguna de las cinco (o sin ventas): lista vacía", async () => {
    const c = await nuevo();
    expect((await get(c, "/resumen")).columnasEnUso).toEqual([]);
    await sembrar(c, [fila("B001", 291, { exonerada: "12.51", baseGravada: "0.00", igv: "0.00", total: "12.51" })]);
    expect((await get(c, "/resumen")).columnasEnUso).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 CA-3 · corregir F001-2 y volver al original", () => {
  it("2500.00: 1 modificada, impacto en IGV 0.00; volver al original deja 2000.00", async () => {
    const { c, ids } = await conCA1();
    const r = await post(c, `/${ids.f2}/corregir`, { versionBase: 1, montos: componentes({ exportacion: "2500.00" }) });
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ exportacion: "2500.00", total: "2500.00", version: 2, corregida: true, cuadra: true });
    const p = await previo(c);
    expect(p.resumen).toMatchObject({ modificadas: 1, excluidas: 0, agregadas: 0 });
    expect(p.resumen.impactoIgv.total).toBe("0.00");
    expect((await get(c, "/resumen")).total).toMatchObject({ exportacion: "2500.00", total: "4382.00" });

    const o = await post(c, `/${ids.f2}/original`, { versionBase: 2 });
    expect(o.status, o.text).toBe(200);
    expect(o.body).toMatchObject({ exportacion: "2000.00", total: "2000.00", version: 3, corregida: false });
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 0 });
  });

  it.each(DOCE)("sin «%s»: 400 solicitud_invalida al corregir y en la vista, y nada escrito (R-6)", async (falta) => {
    const { c, ids } = await conCA1();
    const montos = componentes({ exportacion: "2500.00" }) as Partial<Record<Componente, string>>;
    delete montos[falta];
    for (const [ruta, cuerpo] of [
      ["corregir", { versionBase: 1, montos }],
      ["corregir/vista", { montos }],
    ] as const) {
      const r = await post(c, `/${ids.f2}/${ruta}`, cuerpo);
      expect(r.status, r.text).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    }
    expect(await versionesBd(v, c.id)).toEqual([]);
  });

  it("con los 7 montos de antes: 400 y ninguna versión", async () => {
    const { c, ids } = await conCA1();
    const siete = { baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00" };
    const r = await post(c, `/${ids.f2}/corregir`, { versionBase: 1, montos: siete });
    expect(r.status, r.text).toBe(400);
    expect(await versionesBd(v, c.id)).toEqual([]);
  });

  it("doce valores distintos: cada uno llega a su columna en la vista, la versión, la respuesta, el historial y el resumen", async () => {
    const c = await nuevo();
    const [id] = await sembrar(c, [filasCA1().f1]);
    await completarDatos(v, c.id);
    const montos = componentes(DISTINTOS);
    const antes = ESPERADAS["01|F001|1"]!;

    const vista = await post(c, `/${id}/corregir/vista`, { montos });
    expect(vista.status, vista.text).toBe(200);
    expect(vista.body.antes).toEqual(antes);
    expect(vista.body.despues).toEqual(DISTINTOS);

    const r = await post(c, `/${id}/corregir`, { versionBase: 1, montos });
    expect(r.status, r.text).toBe(200);
    expect(montosDe(r.body)).toEqual(DISTINTOS);
    expect(await versionesBd(v, c.id)).toEqual([{ n: 2, accion: "corregir", ...DISTINTOS }]);

    const h = await get(c, `/${id}/versiones`);
    expect(h.versiones.map((x: any) => x.montos)).toEqual([antes, DISTINTOS]);

    const res = await get(c, "/resumen");
    expect(res.total).toEqual({ cantidad: 1, ...DISTINTOS });

    const cero = await post(c, `/${id}/cero`, { versionBase: 2 });
    expect(cero.status, cero.text).toBe(200);
    expect(montosDe(cero.body)).toEqual(CERO_13);
    expect((await versionesBd(v, c.id))[1]).toEqual({ n: 3, accion: "cero", ...CERO_13 });
  });

  it("una venta que solo tiene exportación se puede poner en 0.00 (no es «sin cambios»)", async () => {
    const { c, ids } = await conCA1();
    const r = await post(c, `/${ids.f2}/cero`, { versionBase: 1 });
    expect(r.status, r.text).toBe(200);
    expect(montosDe(r.body)).toEqual(CERO_13);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 CA-4 y CA-5 · qué bloquea", () => {
  const bloqueosDe = async (o: Partial<Trece>): Promise<string[]> => {
    const { c, ids } = await conCA1();
    const r = await post(c, `/${ids.f1}/corregir/vista`, { montos: componentes({ baseGravada: "1000.00", igv: "180.00", ...o }) });
    expect(r.status, r.text).toBe(200);
    return (r.body.bloqueos as any[]).map((b) => `${b.codigo}:${b.campo}`).sort();
  };

  it("un descuento positivo de base o de IGV bloquea (PATRON)", async () => {
    expect(await bloqueosDe({ descuentoBase: "100.00", descuentoIgv: "18.00" })).toEqual(["PATRON:descuentoBase", "PATRON:descuentoIgv"]);
  });

  it.each([
    ["-18.01", [] as string[]],
    ["-18.02", ["IGV:descuentoIgv"]],
  ])("descuento de IGV %s sobre −100.00", async (descuentoIgv, esperado) => {
    expect(await bloqueosDe({ descuentoBase: "-100.00", descuentoIgv })).toEqual(esperado);
  });

  it.each([
    ["20.01", [] as string[]],
    ["20.02", ["ivap_no_cuadra"]],
  ])("IVAP %s sobre 500.00: la vista avisa sin bloquear (P-5)", async (ivap, avisos) => {
    const { c, ids } = await conCA1();
    const r = await post(c, `/${ids.f3}/corregir/vista`, { montos: componentes({ baseIvap: "500.00", ivap }) });
    expect(r.status, r.text).toBe(200);
    expect(r.body.avisos).toEqual(avisos);
    expect(r.body.bloqueos).toEqual([]);
  });

  it("previo: IVAP que no es el 4 % avisa (IVAP_NO_CUADRA) y no bloquea; un total que difiere en 0.01 bloquea", async () => {
    const c = await nuevo();
    const { f2, f3 } = filasCA1();
    const [id2, id3] = await sembrar(c, [{ ...f2, total: "2000.01" }, { ...f3, ivap: "20.02", total: "520.02" }]);
    await completarDatos(v, c.id);
    const p = await previo(c);
    expect((p.errores as any[]).map((e) => [e.codigo, e.filaId])).toEqual([["CUADRE", id2]]);
    expect((p.avisos as any[]).filter((a) => a.codigo === "IVAP_NO_CUADRA").map((a) => a.filaId)).toEqual([id3]);
    expect(p.generable).toBe(false);
  });

  it("CA-5: F001-1 sin cliente no se genera; F001-2 (exportación), sí", async () => {
    const c = await nuevo();
    const { f1, f2 } = filasCA1();
    const [id1] = await sembrar(c, [{ ...f1, docContraparte: "-", tipoDocContraparte: "0" }, f2]);
    const p = await previo(c);
    expect(p.generable).toBe(false);
    expect([...new Set((p.errores as any[]).map((e) => e.filaId))]).toEqual([id1]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 R-6 · agregar a mano", () => {
  const cuerpo = (extra: Record<string, unknown>) => ({
    tipo: "01", serie: "F009", numero: "1", fechaEmision: "2026-10-05", moneda: "PEN", docContraparte: "-",
    baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00",
    ...extra,
  });
  const agregar = (c: Cliente, extra: Record<string, unknown>) => v.llamar(contador, "POST", base(c.id), cuerpo(extra));

  it("una exportación sin cliente: 201, guardada en su columna, con FOB y gratuitas sin dato aunque se envíen", async () => {
    const c = await nuevo();
    const r = await agregar(c, { exportacion: "2000.00", total: "2000.00", valorFob: "1950.00", opGratuitas: "1.00" });
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({ origen: "manual", cuadra: true, ...trece({ exportacion: "2000.00", total: "2000.00" }) });
    const [guardada] = [...(await ventasBd(v, c.id)).values()];
    expect(montosDe(guardada!)).toEqual(trece({ exportacion: "2000.00", total: "2000.00" }));
    expect([guardada!.valor_fob, guardada!.op_gratuitas]).toEqual([null, null]);
  });

  it("doce valores distintos: cada uno en su columna y en el DTO", async () => {
    const c = await nuevo();
    const r = await agregar(c, { tipoDocContraparte: "6", docContraparte: "20700000096", ...DISTINTOS });
    expect(r.status, r.text).toBe(201);
    expect(montosDe(r.body)).toEqual(DISTINTOS);
    expect(montosDe([...(await ventasBd(v, c.id)).values()][0]!)).toEqual(DISTINTOS);
  });

  it("sin las cinco: 0.00 en todas", async () => {
    const c = await nuevo();
    const r = await agregar(c, { baseGravada: "21.48", igv: "1.61", total: "23.09" });
    expect(r.status, r.text).toBe(201);
    expect(montosDe(r.body)).toEqual(trece({ baseGravada: "21.48", igv: "1.61", total: "23.09" }));
  });

  it("el total debe incluir las cinco: 0.01 de diferencia es venta_descuadrada y nada escrito", async () => {
    const c = await nuevo();
    const r = await agregar(c, { exportacion: "2000.00", baseIvap: "500.00", ivap: "20.00", total: "2520.01" });
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "venta_descuadrada" });
    expect((await ventasBd(v, c.id)).size).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 R-8 · lupa: base e IGV con su descuento; exportación e IVAP sin comparar", () => {
  it.each([
    ["f2", { bi: "0.00", igv: "0.00", exportacion: "2000.00", baseIvap: "0.00", ivap: "0.00", total: "2000.00" }],
    ["f3", { bi: "0.00", igv: "0.00", exportacion: "0.00", baseIvap: "500.00", ivap: "20.00", total: "520.00" }],
    ["nc", { bi: "-100.00", igv: "-18.00", exportacion: "0.00", baseIvap: "0.00", ivap: "0.00", total: "-118.00" }],
  ] as const)("%s", async (cual, esperado) => {
    const { c, ids } = await conCA1();
    const r = await get(c, `/${ids[cual]}/detalle`);
    const sire = Object.fromEntries((r.comparacion as any[]).map((x) => [x.columna, x.sire]));
    expect(sire).toMatchObject(esperado);
    const sinComparar = (r.comparacion as any[]).filter((x) => x.sinComparar === true);
    expect(sinComparar.map((x) => [x.columna, x.xml, x.difiere])).toEqual([
      ["exportacion", null, false],
      ["baseIvap", null, false],
      ["ivap", null, false],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 CA-8 · Excel y otro estudio", () => {
  const celdaValor = (x: CeldaXlsx | null | undefined): string | bigint | null => {
    if (x === null || x === undefined || (x.tipo === "texto" && x.valor === "")) return null;
    return x.tipo === "numero" ? centimosDeCelda(x.valor) : x.valor;
  };

  async function excel(c: Cliente): Promise<Map<string, Record<string, string | bigint | null>>> {
    const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    const [hoja] = leerLibroXlsx(new Uint8Array(r.bytes));
    const titulos = hoja!.filas[0]!.map((x) => celdaValor(x) as string);
    return new Map(
      hoja!.filas.slice(1).map((f) => {
        const o = Object.fromEntries(titulos.map((t, i) => [t, celdaValor(f[i])]));
        return [`${o["Serie"] as string}-${o["Número"] as string}`, o];
      }),
    );
  }
  const TITULOS = {
    exportacion: "Exportación", descuentoBase: "Dscto. base", descuentoIgv: "Dscto. IGV", baseIvap: "Base IVAP", ivap: "IVAP",
    valorFob: "Valor FOB embarcado", opGratuitas: "Operaciones gratuitas",
  } as const;
  const siete = (f: Record<string, string | bigint | null>) =>
    Object.fromEntries(Object.entries(TITULOS).map(([k, t]) => [k, f[t]]));
  const ceros = { exportacion: 0n, descuentoBase: 0n, descuentoIgv: 0n, baseIvap: 0n, ivap: 0n, valorFob: null, opGratuitas: null };

  it("las siete columnas de las cinco ventas, celda por celda", async () => {
    const { c } = await conCA1();
    const filas = await excel(c);
    expect(siete(filas.get("F001-1")!)).toEqual(ceros);
    expect(siete(filas.get("F001-2")!)).toEqual({ ...ceros, exportacion: 200000n, valorFob: 195000n });
    expect(siete(filas.get("F001-3")!)).toEqual({ ...ceros, baseIvap: 50000n, ivap: 2000n });
    expect(siete(filas.get("B001-1")!)).toEqual({ ...ceros, opGratuitas: 2550n });
    expect(siete(filas.get("FC01-1")!)).toEqual({ ...ceros, descuentoBase: -10000n, descuentoIgv: -1800n });
    for (const [clave, f] of filas) {
      const esperada = [...Object.values(filasCA1())].find((x) => `${x.serie}-${x.numero}` === clave)!;
      expect(f["Total"], clave).toBe(centavos(esperada.total));
    }
  });

  it("doce valores distintos: cada uno bajo su título", async () => {
    const c = await nuevo();
    await sembrar(c, [{ ...filasCA1().f1, ...DISTINTOS }]);
    const f = (await excel(c)).get("F001-1")!;
    const titulos: Record<Componente | "total", string> = {
      baseGravada: "Base gravada", descuentoBase: "Dscto. base", igv: "IGV", descuentoIgv: "Dscto. IGV", exportacion: "Exportación",
      exonerada: "Exonerada", inafecta: "Inafecta", isc: "ISC", baseIvap: "Base IVAP", ivap: "IVAP", icbper: "ICBPER", otros: "Otros",
      total: "Total",
    };
    for (const [k, t] of Object.entries(titulos)) expect(f[t], t).toBe(centavos(DISTINTOS[k as keyof Trece]));
  });

  it("otro estudio: 404 en Excel, resumen, lupa y corregir, sin escribir", async () => {
    const { c, ids } = await conCA1();
    const otro = (await v.estudio()).titular;
    for (const ruta of ["/exportar.xlsx", "/resumen", `/${ids.f2}/detalle`]) {
      const r = await v.llamar(otro, "GET", `${base(c.id)}${ruta}`);
      expect(r.status, ruta).toBe(404);
    }
    const r = await post(c, `/${ids.f2}/corregir`, { versionBase: 1, montos: componentes({ exportacion: "1.00" }) }, otro);
    expect(r.status, r.text).toBe(404);
    expect(await versionesBd(v, c.id)).toEqual([]);
  });
});
