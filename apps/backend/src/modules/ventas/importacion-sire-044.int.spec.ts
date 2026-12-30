/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 044 (T2, rojo): «Importar propuesta» de ventas acepta el archivo REAL del SIRE (TXT con `|` y 40 columnas, o ese TXT dentro de
// un ZIP) además del layout provisional de 013 (RF-051; A2, A4, A5; CA-1, CA-3, CA-4, CA-5, CA-6, CA-7).
// Contrato (plan «Contratos»; las mismas dos rutas de 013, el formato sale del contenido con `detectarFormato`):
//  - Formato real: `mapearVentas(leerTxt(bytes), { ruc, periodo })` con el RUC del CLIENTE y el periodo de la RUTA; después el mismo
//    `validarFilaVenta` y la misma vista previa/confirmación de 013 (todo o nada, complemento de D16, `fuente = 'importacion'`).
//  - Errores del lector -> `VentasError`: respuesta_ajena -> 422 `archivo_ajeno`; encabezado -> 400 `columnas_faltantes`; fila ->
//    422 `filas_con_errores`; `Nro Final (Rango)` -> 422 `rango_no_soportado` (060a; antes `columna_sin_equivalente`); ZIP malo o TXT que no es UTF-8 ->
//    400 `archivo_invalido`. (Los estados 422/422/400 de los códigos NUEVOS los fija esta prueba; el implementador usa los mismos.)
//  - Gate de producción (A5): con `NODE_ENV=production` el real se acepta y el provisional da 422 `layout_no_oficial`.
// Rojo: hoy el TXT real responde `columnas_faltantes` (solo se lee el layout provisional).
import { randomUUID } from "node:crypto";
import { leerTxt, mapearVentas } from "@contapp/sire-archivo";
import { vistaPreviaVentasSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoVentas,
  base,
  claveDe,
  csvVentas,
  fila,
  type Actor,
  type BancoVentas,
  type Estudio,
} from "../../../test/soporte-ventas.js";
import {
  conCelda,
  enZip,
  filasDeDatos,
  fixtureSire,
  PERIODO_FIXTURE,
  RUC_FIXTURE,
  sinCeros,
  sinColumna,
  VENTAS_REAL,
} from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const TXT = fixtureSire(VENTAS_REAL);
const ZIP = enZip(TXT, "LE20700000002202610.txt");
const FILAS = filasDeDatos(TXT); // 8 (ver el título de la vista previa)

let v: BancoVentas;
/** Estudio de las pruebas que NO escriben: un cliente con el RUC del contribuyente de prueba (20700000002). */
let F: Estudio;
let real: { id: string; ruc: string };
let lectura: Actor;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoVentas();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(F.tenantId, "contador");
  lectura = await p.miembro(F.tenantId, "lectura");
  real = await v.cliente(F, { ruc: RUC_FIXTURE, responsable: contador.id, colaboradores: [lectura.id] });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await v?.cerrar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar", periodo = PERIODO_FIXTURE) =>
  `${base(clienteId, periodo)}/importar/${paso}`;
const previa = (a: Actor, clienteId: string, bytes: Uint8Array, periodo?: string) =>
  v.bin(a, "POST", ruta(clienteId, "vista-previa", periodo), bytes);
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array, periodo?: string) =>
  v.bin(a, "POST", ruta(clienteId, "confirmar", periodo), bytes);

/** Estudio y cliente nuevos con el RUC del contribuyente de prueba (un RUC es único por estudio): las pruebas que escriben. */
async function fresco(): Promise<{ F2: Estudio; c: { id: string; ruc: string }; a: Actor }> {
  const F2 = await v.estudio();
  const c = await v.cliente(F2, { ruc: RUC_FIXTURE });
  return { F2, c, a: F2.titular };
}
const vacio = async (clienteId: string) =>
  expect(await v.conteo(clienteId), "no se escribió nada").toEqual({ propuestas: 0, ventas: 0, diferencias: 0, saltos: 0 });
const esperadas = (bytes: Uint8Array, ruc = RUC_FIXTURE, periodo = PERIODO_FIXTURE) =>
  mapearVentas(leerTxt(bytes), { ruc, periodo });

const montos060 = async (clienteId: string, ventaId: string): Promise<Record<string, string>> =>
  (
    await v.b.sql(
      `select exportacion::text as exportacion, descuento_base::text as descuento_base, descuento_igv::text as descuento_igv,
              base_ivap::text as base_ivap, ivap::text as ivap from venta where cliente_id = $1 and id = $2`,
      [clienteId, ventaId],
    )
  )[0] as Record<string, string>;

/** CA-1: lo guardado es, fila por fila y monto por monto, lo que produce el mapeo de 041 con ese archivo. */
async function igualAlMapeo(clienteId: string, bytes: Uint8Array): Promise<void> {
  const esp = esperadas(bytes === ZIP ? TXT : bytes); // el ZIP lleva el mismo TXT: el lector de TXT no lee un ZIP
  const bd = await v.ventas(clienteId);
  expect(bd).toHaveLength(esp.length);
  for (const f of esp) {
    const x = bd.find((r) => r.clave === claveDe(f.tipo, f.serie, f.numero));
    expect(x, `${f.tipo}-${f.serie}-${f.numero}`).toBeDefined();
    expect({
      tipo_doc_contraparte: x!.tipo_doc_contraparte,
      doc_contraparte: x!.doc_contraparte,
      fecha: x!.fecha,
      moneda: x!.moneda,
      tipo_cambio: sinCeros(x!.tipo_cambio),
      base_gravada: x!.base_gravada,
      igv: x!.igv,
      exonerada: x!.exonerada,
      inafecta: x!.inafecta,
      isc: x!.isc,
      icbper: x!.icbper,
      otros: x!.otros,
      ...(await montos060(clienteId, x!.id)), // 060a
      total: x!.total,
    }).toEqual({
      tipo_doc_contraparte: f.tipoDocContraparte ?? "0", // la columna es NOT NULL: sin tipo, 013 guarda "0" (TIPO_DOC_AUSENTE)
      doc_contraparte: f.docContraparte,
      fecha: f.fechaEmision,
      moneda: f.moneda,
      tipo_cambio: sinCeros(f.tipoCambio),
      base_gravada: f.baseGravada,
      igv: f.igv,
      exonerada: f.exonerada,
      inafecta: f.inafecta,
      isc: f.isc,
      icbper: f.icbper,
      otros: f.otros,
      exportacion: f.exportacion,
      descuento_base: f.descuentoBase,
      descuento_igv: f.descuentoIgv,
      base_ivap: f.baseIvap,
      ivap: f.ivap,
      total: f.total,
    });
  }
}

describe("CA-1 · vista previa del archivo real: mismas filas válidas que el mapeo de 041 y no escribe nada", () => {
  it.each([
    ["TXT", TXT],
    ["ZIP con el TXT", ZIP],
  ] as const)("%s: 200, las 8 filas de datos válidas (n desde 2), sin contenido de celdas", async (_n, bytes) => {
    const r = await previa(contador, real.id, bytes);
    expect(r.status, r.texto).toBe(200);
    expect(vistaPreviaVentasSchema.safeParse(r.json).success, r.texto).toBe(true);
    expect(r.json).toMatchObject({ validas: FILAS, conError: 0 });
    expect(r.json.filas.map((x: any) => [x.n, x.estado])).toEqual(
      Array.from({ length: FILAS }, (_, i) => [i + 2, "valida"]),
    );
    expect(esperadas(TXT)).toHaveLength(FILAS);
    for (const prohibido of ["PRUEBA PROVEEDOR", "20700000096", "B001", "590"]) expect(r.texto).not.toContain(prohibido);
    await vacio(real.id);
  });

  it("una fila con un monto ilegible: el lector rechaza el archivo entero con 422 filas_con_errores y no guarda nada", async () => {
    const malo = conCelda(TXT, 3, "BI Gravada", "12,5x");
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, malo);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "filas_con_errores" });
    }
    await vacio(real.id);
  });
});

describe("CA-1 · confirmar el archivo real: se guarda como importacion, igual que el mapeo de 041", () => {
  it.each([
    ["TXT", TXT],
    ["ZIP con el TXT", ZIP],
  ] as const)("%s: 201, fuente importacion, filas origen sire y los mismos montos que mapearVentas", async (_n, bytes) => {
    const { c, a } = await fresco();
    const r = await confirmar(a, c.id, bytes);
    expect(r.status, r.texto).toBe(201);
    expect(Object.keys(r.json)).toEqual(["propuesta"]);
    expect(r.json.propuesta).toMatchObject({
      fuente: "importacion",
      filasRecibidas: FILAS,
      filasNuevas: FILAS,
      filasIguales: 0,
      filasDistintas: 0,
    });
    const [pb] = await v.propuestas(c.id);
    expect(pb).toMatchObject({
      id: r.json.propuesta.id,
      libro: "ventas",
      fuente: "importacion",
      periodo: PERIODO_FIXTURE,
      usuario_id: a.id,
      trabajo_id: null,
    });
    const ventas = await v.ventas(c.id);
    expect(ventas.every((x) => x.origen === "sire" && x.propuesta_id === pb.id && x.creada_por === null)).toBe(true);
    await igualAlMapeo(c.id, bytes);
  });

  it("casos reales: nota de crédito negativa, factura en USD con tipo de cambio, boletas sin documento (la 291 falta)", async () => {
    const { c, a } = await fresco();
    expect((await confirmar(a, c.id, TXT)).status).toBe(201);
    const ventas = await v.ventas(c.id);
    const por = (clave: string) => ventas.find((x) => x.clave === clave);
    expect(por("07|F001|1")).toMatchObject({ total: "-59.00", base_gravada: "-50.00", igv: "-9.00" });
    // 072 (corte 2): el SIRE trae la F002-1 en soles (US$ 236.00 a 3.300).
    expect(por("01|F002|1")).toMatchObject({ moneda: "USD", total: "778.80" });
    expect(sinCeros(por("01|F002|1")!.tipo_cambio)).toBe("3.3");
    expect(por("03|B001|290")).toMatchObject({ doc_contraparte: "-", tipo_doc_contraparte: "0", total: "118.00" });
    expect(por("03|B001|292")).toBeDefined();
    expect(por("03|B001|291")).toBeUndefined();
  });

  it("columnas permutadas (mismos nombres, otro orden) o con una columna extra: mismo resultado que el archivo base", async () => {
    for (const nombre of ["ventas-propuesta-202610-permutado.txt", "ventas-propuesta-202610-columna-extra.txt"]) {
      const { c, a } = await fresco();
      const r = await confirmar(a, c.id, fixtureSire(nombre));
      expect(r.status, `${nombre}: ${r.texto}`).toBe(201);
      await igualAlMapeo(c.id, TXT);
    }
  });

  it("el mismo archivo en TXT y luego en ZIP: la segunda importación no agrega nada (todas iguales, 013 D16)", async () => {
    const { c, a } = await fresco();
    expect((await confirmar(a, c.id, TXT)).status).toBe(201);
    const r = await confirmar(a, c.id, ZIP);
    expect(r.status, r.texto).toBe(201);
    expect(r.json.propuesta).toMatchObject({ filasRecibidas: FILAS, filasNuevas: 0, filasIguales: FILAS, filasDistintas: 0 });
    expect(await v.ventas(c.id)).toHaveLength(FILAS);
  });

  it("el layout provisional de 013 sigue funcionando igual (CSV)", async () => {
    const { c, a } = await fresco();
    const r = await confirmar(a, c.id, csvVentas([fila("B001", 290)]));
    expect(r.status, r.texto).toBe(201);
    expect(r.json.propuesta).toMatchObject({ fuente: "importacion", filasNuevas: 1 });
  });
});

describe("CA-3 · RUC o periodo ajeno: 422 archivo_ajeno y no se guarda nada", () => {
  const AJENOS: Array<[string, Uint8Array]> = [
    ["una fila de otro RUC (fixture)", fixtureSire("ventas-propuesta-202610-ruc-ajeno.txt")],
    ["una fila de otro periodo (fixture)", fixtureSire("ventas-propuesta-202610-periodo-ajeno.txt")],
    ["una sola fila con otro RUC", conCelda(TXT, 5, "Ruc", "20700000011")],
    ["una sola fila con otro periodo", conCelda(TXT, 5, "Periodo", "202609")],
    ["el TXT ajeno dentro de un ZIP", enZip(fixtureSire("ventas-propuesta-202610-ruc-ajeno.txt"))],
  ];

  it.each(AJENOS)("%s: vista previa y confirmar", async (_n, bytes) => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, bytes);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await vacio(real.id);
  });

  it("el archivo de 202610 subido al periodo 202609 de la ruta es ajeno", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, TXT, "202609");
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await vacio(real.id);
  });

  it("el archivo del contribuyente de prueba subido a OTRO cliente (otro RUC) es ajeno", async () => {
    const otro = await v.cliente(F, { responsable: contador.id });
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, otro.id, TXT);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await vacio(otro.id);
  });

  it("la respuesta no lleva el RUC del archivo ni el del cliente", async () => {
    const r = await confirmar(contador, real.id, fixtureSire("ventas-propuesta-202610-ruc-ajeno.txt"));
    expect(r.status).toBe(422);
    expect(r.texto).not.toMatch(/\d{11}/);
  });
});

describe("CA-3 · encabezado: columna faltante, encabezado de otro libro o archivo malo -> sin guardar nada", () => {
  it("falta una columna requerida (fixture): 400 columnas_faltantes", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, fixtureSire("ventas-propuesta-202610-columna-faltante.txt"));
      expect(r.status, r.texto).toBe(400);
      expect(r.json).toEqual({ codigo: "columnas_faltantes" });
    }
    await vacio(real.id);
  });

  it("falta otra columna requerida (Serie del CDP): 400 columnas_faltantes y no se guarda nada", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, sinColumna(TXT, "Serie del CDP"));
      expect(r.status, r.texto).toBe(400);
      expect(r.json).toEqual({ codigo: "columnas_faltantes" });
    }
    await vacio(real.id);
  });

  it("el TXT de COMPRAS subido en ventas se rechaza entero (400 columnas_faltantes)", async () => {
    const compras = fixtureSire("compras-propuesta-202610.txt");
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, compras);
      expect(r.status, r.texto).toBe(400);
      expect(r.json).toEqual({ codigo: "columnas_faltantes" });
    }
    await vacio(real.id);
  });

  it("un ZIP truncado o un ZIP cuyo TXT no es UTF-8 (latin1): 400 archivo_invalido, nunca 500", async () => {
    const latin1 = new Uint8Array(Buffer.from(Buffer.from(TXT).toString("utf8").replace("﻿", ""), "latin1"));
    const casos: Array<[string, Uint8Array]> = [
      ["ZIP truncado", ZIP.slice(0, Math.floor(ZIP.length / 2))],
      ["ZIP con un TXT en latin1", enZip(latin1)],
    ];
    for (const [nombre, bytes] of casos) {
      for (const paso of [previa, confirmar]) {
        const r = await paso(contador, real.id, bytes);
        expect(r.status, `${nombre}: ${r.texto}`).toBe(400);
        expect(typeof r.json?.codigo, nombre).toBe("string");
        expect(r.json.codigo, nombre).toBe("archivo_invalido");
      }
    }
    await vacio(real.id);
  });
});

// 060a (R-1, R-9) cambia la CA-6 de 044: exportación, IVAP, descuentos, FOB y gratuitas ya se aceptan (ver `exportacion-060.int.spec.ts`);
// lo único que sigue rechazando el archivo entero es `Nro Final (Rango)`, con su propio código.
describe("CA-6 · comprobantes por rango: 422 rango_no_soportado (060a R-9)", () => {
  it.each(["5", "A", "0009"])("Nro Final (Rango) = %s: se rechaza el archivo entero, también dentro de un ZIP", async (valor) => {
    const malo = conCelda(TXT, 2, "Nro Final (Rango)", valor);
    for (const bytes of [malo, enZip(malo)]) {
      for (const paso of [previa, confirmar]) {
        const r = await paso(contador, real.id, bytes);
        expect(r.status, r.texto).toBe(422);
        expect(r.json).toEqual({ codigo: "rango_no_soportado" });
      }
    }
    await vacio(real.id);
  });

  it("con cero en esa columna el archivo se acepta", async () => {
    const r = await previa(contador, real.id, conCelda(TXT, 2, "Nro Final (Rango)", "0"));
    expect(r.status, r.texto).toBe(200);
  });
});

describe("CA-4 · con NODE_ENV=production el formato real se acepta y el provisional da layout_no_oficial", () => {
  const enProduccion = async <T>(fn: () => Promise<T>): Promise<T> => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      return await fn();
    } finally {
      vi.unstubAllEnvs();
    }
  };

  it.each([
    ["TXT", TXT],
    ["ZIP con el TXT", ZIP],
  ] as const)("%s real: vista previa 200 y confirmar 201", async (_n, bytes) => {
    const { c, a } = await fresco();
    const p = await enProduccion(() => previa(a, c.id, bytes));
    expect(p.status, p.texto).toBe(200);
    expect(p.json).toMatchObject({ validas: FILAS, conError: 0 });
    await vacio(c.id);
    const r = await enProduccion(() => confirmar(a, c.id, bytes));
    expect(r.status, r.texto).toBe(201);
    expect(r.json.propuesta).toMatchObject({ fuente: "importacion", filasNuevas: FILAS });
  });

  it("el provisional (CSV) responde 422 layout_no_oficial en las dos rutas y no escribe; el real del mismo cliente sí pasa", async () => {
    const { c, a } = await fresco();
    const csv = csvVentas([fila("B001", 290)]);
    for (const paso of [previa, confirmar]) {
      const r = await enProduccion(() => paso(a, c.id, csv));
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "layout_no_oficial" });
    }
    await vacio(c.id);
    expect((await enProduccion(() => previa(a, c.id, TXT))).status).toBe(200);
  });

  it("en producción el real ajeno sigue siendo archivo_ajeno (no layout_no_oficial)", async () => {
    const r = await enProduccion(() => previa(contador, real.id, fixtureSire("ventas-propuesta-202610-ruc-ajeno.txt")));
    expect(r.status, r.texto).toBe(422);
    expect(r.json).toEqual({ codigo: "archivo_ajeno" });
  });
});

describe("CA-7 · permisos y aislamiento: los mismos que la importación de 013, con el archivo real", () => {
  it("lectura: 403 permiso_denegado en las dos rutas", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(lectura, real.id, TXT);
      expect(r.status).toBe(403);
      expect(r.json).toEqual({ codigo: "permiso_denegado" });
    }
    await vacio(real.id);
  });

  it("cliente inexistente o de otro estudio: 404 y no se lee el archivo", async () => {
    const G = await v.estudio();
    for (const paso of [previa, confirmar]) {
      const inexistente = await paso(contador, randomUUID(), TXT);
      expect(inexistente.status).toBe(404);
      const ajeno = await paso(G.titular, real.id, TXT);
      expect(ajeno.status).toBe(404);
      expect(ajeno.json).toEqual({ codigo: "no_encontrado" });
    }
    await vacio(real.id);
  });

  it("periodo generado: confirmar responde 409 periodo_generado y no guarda nada", async () => {
    const { F2, c, a } = await fresco();
    await v.b.sql(
      `insert into venta_periodo (tenant_id, cliente_id, periodo, estado, marcado_por, marcado_en)
       values ($1, $2, $3, 'generado', $4, now())`,
      [F2.tenantId, c.id, PERIODO_FIXTURE, a.id],
    );
    const r = await confirmar(a, c.id, TXT);
    expect(r.status, r.texto).toBe(409);
    expect(r.json).toEqual({ codigo: "periodo_generado" });
    await vacio(c.id);
  });
});
