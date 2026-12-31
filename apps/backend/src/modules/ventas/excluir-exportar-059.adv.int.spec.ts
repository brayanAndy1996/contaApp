/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 059a · T5, ronda adversarial (adversario). Excluir cualquier venta del SIRE y exportar: las cifras de resumen, previo, prorrata y
// Excel tienen que salir del MISMO conjunto de ventas; la huella cambia con lo excluido; una excluida no tapa un hueco ni vuelve con otra
// descarga; el motivo se lee igual en todas partes. Solo pruebas; las cifras esperadas están calculadas a mano. El TXT lo prueba el worker
// (`generar-archivo-059.adv.int.spec.ts`) con el mismo juego de ventas.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { centimosDeCelda, leerLibroXlsx, type HojaXlsx } from "../../../test/soporte-compras.js";
import { abrirBancoProrrata, M, rutaVista, VENTANA_M, type Actor, type BancoProrrata, type Estudio } from "../../../test/soporte-prorrata.js";
import { base, centavos, csvVentas, cuerpoVenta, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
let F: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  A = await abrirArchivos(v);
  E = await v.estudio();
  F = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const CON_RUC = { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011" };
const CERO = { baseGravada: "0.00", igv: "0.00", total: "0.00" };
const factura = (serie: string, numero: string | number, extra: Partial<FilaV> = {}): FilaV => fila(serie, numero, { ...CON_RUC, ...extra });

/** Cliente con las ventas dadas (las facturas y notas, con nombre) y los otros 11 meses de la ventana en 0.00. */
async function periodo(filas: FilaV[]): Promise<{ c: Cliente; ids: string[] }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const ids = await v.sembrarVentas(E.tenantId, c.id, filas, { usuarioId: E.titular.id });
  await v.b.sql("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and tipo_doc_contraparte = '6'", [c.id]);
  await v.b.sql(
    `update venta set mod_fecha = '2026-10-01', mod_tipo = '01', mod_serie = 'F001', mod_numero = '1' where cliente_id = $1 and tipo = '07'`,
    [c.id],
  );
  for (const p of VENTANA_M.filter((x) => x !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo: p, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  await v.sembrarPropuesta(E.tenantId, c.id, { libro: "compras", usuarioId: E.titular.id }); // el IGV estimado pide compras cargadas
  return { c, ids };
}

const pedir = (metodo: "GET" | "POST", ruta: string, cuerpo?: unknown) => v.llamar(contador, metodo, ruta, cuerpo);
async function leer(ruta: string): Promise<any> {
  const r = await pedir("GET", ruta);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
async function accion(c: Cliente, ventaId: string, que: "excluir" | "restaurar"): Promise<void> {
  const r = await pedir("POST", `${base(c.id)}/${ventaId}/${que}`, que === "excluir" ? { motivo: "Emitida por error" } : {});
  expect(r.status, r.text).toBe(200);
}
/** Una exclusión anterior a la 059a: por SQL, sin pasar por la regla del motivo. */
const excluirAntigua = (c: Cliente, ventaId: string, motivo: string) =>
  A.sembrarExclusion(E.tenantId, c.id, ventaId, { usuarioId: contador.id, motivo });
const previo = (c: Cliente) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const generar = (c: Cliente, huella: string) => pedir("POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella });

async function excel(c: Cliente): Promise<{ ventas: HojaXlsx; excluidas: HojaXlsx }> {
  const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
  expect(r.status, r.texto.slice(0, 200)).toBe(200);
  const hojas = leerLibroXlsx(new Uint8Array(r.bytes));
  expect(hojas.map((h) => h.nombre)).toEqual(["Ventas", "Excluidas"]);
  return { ventas: hojas[0]!, excluidas: hojas[1]! };
}
/** Texto de la celda de esa columna en cada fila de datos («» si está vacía). */
function columna(h: HojaXlsx, titulo: string): string[] {
  const i = h.filas[0]!.findIndex((x) => x?.valor === titulo);
  expect(i, titulo).toBeGreaterThanOrEqual(0);
  return h.filas.slice(1).map((f) => f[i]?.valor ?? "");
}
/** Suma en céntimos de una columna de montos, solo de las filas en `moneda`. */
function suma(h: HojaXlsx, titulo: string, moneda: "PEN" | "USD"): bigint {
  const monedas = columna(h, "Moneda del comprobante");
  return columna(h, titulo).reduce((s, x, i) => (monedas[i] === moneda ? s + centimosDeCelda(x) : s), 0n);
}

interface Esperado {
  resumen: Record<string, unknown>;
  impacto: string;
  gravadas: string;
  noGravadas: string;
  /** `null`: sin coeficiente (ventas en 0.00) no hay IGV estimado. */
  igvVentas: string | null;
  excluidas: string[];
}
/** Las cuatro superficies contra las mismas cifras. */
async function comprobar(c: Cliente, e: Esperado): Promise<void> {
  const r = await leer(`${base(c.id)}/resumen`);
  expect({ ...r.total, excluidas: r.excluidas, sinConvertir: r.sinConvertir.length }, "resumen").toMatchObject(e.resumen);
  const p = await previo(c);
  expect({ impacto: p.resumen.impactoIgv.total, n: p.resumen.excluidas, lista: p.excluidas.map((x: any) => x.comprobante) }, "previo").toEqual({
    impacto: e.impacto,
    n: e.excluidas.length,
    lista: e.excluidas,
  });
  const vista = await leer(rutaVista(c.id, M));
  const mes = vista.ventana.find((x: any) => x.periodo === M);
  expect({ gravadas: mes.gravadas, noGravadas: mes.noGravadas }, "prorrata").toEqual({ gravadas: e.gravadas, noGravadas: e.noGravadas });
  expect(vista.igvEstimado.igvVentas ?? null, "IGV estimado").toBe(e.igvVentas);
}

describe("ADV-059-1 · el mismo conjunto en resumen, previo, prorrata y Excel", () => {
  it("nota de crédito, USD con TC, 0.00, exonerada y una agregada a mano: excluir la nota y una USD mueve las cuatro igual, y restaurar lo revierte", async () => {
    const usd = { moneda: "USD", tipoCambio: "3.755" } as const;
    const { c, ids } = await periodo([
      factura("F001", 1, { baseGravada: "1000.00", igv: "180.00", total: "1180.00" }),
      factura("F001", 2, CERO),
      factura("FC01", 1, { tipo: "07", baseGravada: "-200.00", igv: "-36.00", total: "-236.00" }),
      // 072 (corte 2, R-6): las del SIRE ya vienen en soles (US$ 100.00 + 18.00 y 10.01 a 3.755): mismas cifras, sin convertir.
      factura("F002", 1, { ...usd, baseGravada: "375.50", igv: "67.59", total: "443.09" }),
      factura("F002", 2, { ...usd, ...CERO, exonerada: "37.59", total: "37.59" }),
      fila("B001", 1, { ...CERO, exonerada: "300.00", total: "300.00" }),
    ]);
    const manual = await pedir("POST", base(c.id), cuerpoVenta("F003", 1, { ...CON_RUC, baseGravada: "50.00", igv: "9.00", total: "59.00" }));
    expect(manual.status, manual.text).toBe(201);

    const completo: Esperado = {
      resumen: { cantidad: 7, baseGravada: "1225.50", igv: "220.59", exonerada: "337.59", total: "1783.68", excluidas: 0, sinConvertir: 0 },
      impacto: "9.00", // la agregada a mano
      gravadas: "1225.50",
      noGravadas: "337.59",
      igvVentas: "220.59",
      excluidas: [],
    };
    await comprobar(c, completo);
    await accion(c, ids[2]!, "excluir");
    await accion(c, ids[3]!, "excluir");
    await comprobar(c, {
      resumen: { cantidad: 5, baseGravada: "1050.00", igv: "189.00", exonerada: "337.59", total: "1576.59", excluidas: 2, sinConvertir: 0 },
      impacto: "-22.59", // +36.00 - 67.59 + 9.00
      gravadas: "1050.00",
      noGravadas: "337.59",
      igvVentas: "189.00",
      excluidas: ["F002-1", "FC01-1"],
    });
    const x = await excel(c);
    expect(x.ventas.filas).toHaveLength(6);
    expect([suma(x.ventas, "Base gravada", "PEN"), suma(x.ventas, "IGV", "PEN"), suma(x.ventas, "Total", "PEN")]).toEqual([105000n, 18900n, 153900n]);
    expect(suma(x.ventas, "Exonerada", "USD")).toBe(3759n);
    expect(columna(x.excluidas, "Serie").sort()).toEqual(["F002", "FC01"]);
    expect([suma(x.excluidas, "Total", "PEN"), suma(x.excluidas, "Total", "USD")]).toEqual([-23600n, 44309n]);

    await accion(c, ids[2]!, "restaurar");
    await accion(c, ids[3]!, "restaurar");
    await comprobar(c, completo);
  });

  it("USD sin TC excluida y luego todas excluidas: ceros en las cuatro, el mes sigue cargado y el previo avisa del archivo vacío", async () => {
    const { c, ids } = await periodo([
      factura("F001", 1),
      factura("F002", 1, { moneda: "USD" }),
      factura("FC01", 1, { tipo: "07", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" }),
    ]);
    const antes = await previo(c);
    expect(antes.apto).toBe(false);
    expect((await leer(`${base(c.id)}/resumen`)).sinConvertir).toHaveLength(1);
    await accion(c, ids[1]!, "excluir");
    await comprobar(c, {
      resumen: { cantidad: 2, baseGravada: "50.00", igv: "9.00", total: "59.00", excluidas: 1, sinConvertir: 0 },
      impacto: "0.00",
      gravadas: "50.00",
      noGravadas: "0.00",
      igvVentas: "9.00",
      excluidas: ["F002-1"],
    });
    expect((await previo(c)).apto).toBe(true);
    const vista = await leer(rutaVista(c.id, M));
    expect(JSON.stringify(vista), "una excluida no deja avisos de dólares en la prorrata").not.toMatch(/usd_sin/);

    await accion(c, ids[0]!, "excluir");
    await accion(c, ids[2]!, "excluir");
    await comprobar(c, {
      resumen: { cantidad: 0, baseGravada: "0.00", igv: "0.00", total: "0.00", excluidas: 3, sinConvertir: 0 },
      impacto: "-9.00",
      gravadas: "0.00",
      noGravadas: "0.00",
      igvVentas: null,
      excluidas: ["F001-1", "F002-1", "FC01-1"],
    });
    const p = await previo(c);
    expect(p.avisos.map((a: any) => a.codigo)).toContain("SIN_FILAS");
    expect((await leer(rutaVista(c.id, M))).ventana.at(-1)).toMatchObject({ origen: "sire", sireCargado: true, total: "0.00" });
    const x = await excel(c);
    expect([x.ventas.filas.length, x.excluidas.filas.length]).toEqual([1, 4]);
  });
});

describe("ADV-059-2 · entre el previo y el POST", () => {
  it("dos ventas de montos idénticos: excluir una u otra da huellas distintas, y la huella vieja se rechaza con 409 sin encolar", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2), factura("F001", 3)]);
    const h0 = (await previo(c)).huella as string;
    await accion(c, ids[0]!, "excluir");
    const h1 = (await previo(c)).huella as string;
    const r0 = await generar(c, h0);
    expect([r0.status, r0.body.codigo]).toEqual([409, "resumen_cambiado"]);
    // Cambia solo CUÁL falta: mismos conteos, mismo impacto y mismo total.
    await accion(c, ids[0]!, "restaurar");
    await accion(c, ids[1]!, "excluir");
    const p2 = await previo(c);
    expect(p2.resumen).toMatchObject({ excluidas: 1, impactoIgv: { total: "-18.00" } });
    expect(new Set([h0, h1, p2.huella]).size).toBe(3);
    const r1 = await generar(c, h1);
    expect([r1.status, r1.body.codigo]).toEqual([409, "resumen_cambiado"]);
    expect(await A.trabajosArchivo(E.tenantId)).toEqual([]);
    // Deshacerlo todo devuelve la huella original: es el mismo archivo.
    await accion(c, ids[1]!, "restaurar");
    expect((await previo(c)).huella).toBe(h0);
  });

  it("seis POST y una exclusión a la vez: cada trabajo encolado lleva la huella de antes, nunca la de un estado intermedio", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2), factura("F001", 3)]);
    const h0 = (await previo(c)).huella as string;
    const [ex, ...posts] = await Promise.all([
      pedir("POST", `${base(c.id)}/${ids[1]}/excluir`, { motivo: "Emitida por error" }),
      ...Array.from({ length: 6 }, () => generar(c, h0)),
    ]);
    expect(ex!.status, ex!.text).toBe(200);
    for (const p of posts) expect(p.status === 202 || p.body.codigo === "resumen_cambiado", p.text).toBe(true);
    expect((await previo(c)).huella).not.toBe(h0);
    // Lo encolado antes no puede sacar un archivo sin esta exclusión: el worker compara `h0` con lo que lee (spec del worker).
    for (const t of await A.trabajosArchivo(E.tenantId)) if (t.cliente_id === c.id) expect(t.parametros.huella).toBe(h0);
    expect((await generar(c, h0)).body.codigo).toBe("resumen_cambiado");
  });
});

describe("ADV-059-3 · numeración: ni la excluida tapa un hueco ni un hueco sale como excluida", () => {
  it("ceros, minúsculas, dos tipos con la misma serie, números no evaluables y un hueco pegado a la excluida", async () => {
    const { c, ids } = await periodo([
      factura("f001", "0010"),
      factura("F001", "00011"),
      factura("F001", "13"),
      fila("F001", "11"), // boleta con la misma serie y número: otro grupo
      fila("F001", "12"),
      factura("F009", "A11"),
      factura("F009", "123456789"),
      factura("F009", "5"),
    ]);
    for (const i of [1, 5, 6]) await accion(c, ids[i]!, "excluir");
    const { series } = await leer(`${base(c.id)}/correlatividad`);
    expect(series).toEqual([
      {
        tipo: "01",
        serie: "F001",
        estado: "con_faltantes",
        faltantes: [{ desde: 12, hasta: 12, estado: "pendiente" }],
        noEvaluables: 0,
        excluidas: { total: 1, numeros: ["11"] },
      },
      { tipo: "01", serie: "F009", estado: "completa", faltantes: [], noEvaluables: 2, excluidas: { total: 2, numeros: ["A11", "123456789"] } },
      { tipo: "03", serie: "F001", estado: "completa", faltantes: [], noEvaluables: 0 },
    ]);
    // El previo avisa del hueco real (F001-12) y no de la excluida.
    const saltos = (await previo(c)).avisos.filter((a: any) => a.codigo === "SALTO_CORRELATIVIDAD").map((a: any) => a.explicacion);
    expect(saltos).toEqual(["Falta F001-12"]);
    // Y no se puede «justificar» una excluida como si faltara, solo el hueco real.
    const justificar = (n: number) =>
      pedir("POST", `${base(c.id)}/saltos-justificados`, { tipo: "01", serie: "F001", desde: n, hasta: n, comentario: "Anulada en caja" });
    expect((await justificar(11)).status).toBe(400);
  });
});

describe("ADV-059-4 · otra descarga de la propuesta sobre una excluida", () => {
  it("igual, con ceros y minúsculas o con otros montos: 0 nuevas, sigue excluida una sola vez y las cifras no cambian", async () => {
    const { c, ids } = await periodo([factura("F001", 10), factura("F001", 11, { baseGravada: "200.00", igv: "36.00", total: "236.00" })]);
    await accion(c, ids[1]!, "excluir");
    const h = (await previo(c)).huella;
    const once = { baseGravada: "200.00", igv: "36.00", total: "236.00" };
    const llegadas: Array<[FilaV, { filasIguales: number; filasDistintas: number }]> = [
      [factura("F001", 11, once), { filasIguales: 2, filasDistintas: 0 }],
      [factura("f001", "00011", once), { filasIguales: 2, filasDistintas: 0 }],
      [factura("F001", 11, { baseGravada: "300.00", igv: "54.00", total: "354.00" }), { filasIguales: 1, filasDistintas: 1 }],
    ];
    for (const [f, conteo] of llegadas) {
      const r = await v.bin(contador, "POST", `${base(c.id)}/importar/confirmar`, csvVentas([factura("F001", 10), f]));
      expect(r.status, r.texto).toBe(201);
      expect(JSON.parse(r.texto).propuesta).toMatchObject({ filasNuevas: 0, ...conteo });
      expect(await v.ventas(c.id)).toHaveLength(2);
      const res = await leer(`${base(c.id)}/resumen`);
      expect([res.total.total, res.excluidas]).toEqual(["118.00", 1]);
      expect((await previo(c)).huella).toBe(h);
    }
    // Tampoco vuelve por «Agregar»: la clave sigue ocupada.
    const a = await pedir("POST", base(c.id), cuerpoVenta("f001", "0011", { ...CON_RUC, ...once }));
    expect([a.status, a.body.codigo]).toEqual([409, "duplicado"]);
    await accion(c, ids[1]!, "restaurar");
    expect((await leer(`${base(c.id)}/resumen`)).total).toMatchObject({ cantidad: 2, total: "354.00" });
  });
});

describe("ADV-059-5 · motivo", () => {
  it("medio emoji, controles, saltos, solo invisible y 201 (letras o emojis): 400 y nada escrito; 200 emojis entran enteros en grilla, previo y Excel", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2)]);
    const E1 = "\u{1F600}";
    for (const motivo of ["ok \ud83d", "\ude00 ok", "a\u0000b", "a\tb", "a\u2028b", "listo\n", "\u200b\u2060\ufeff", "\u3164", "\u{e0041}", "a".repeat(201), E1.repeat(201)]) {
      const r = await pedir("POST", `${base(c.id)}/${ids[0]}/excluir`, { motivo });
      expect(r.status, JSON.stringify(motivo).slice(0, 40)).toBe(400);
    }
    expect(await A.exclusiones(c.id)).toEqual([]);
    const motivo = E1.repeat(200);
    const r = await pedir("POST", `${base(c.id)}/${ids[0]}/excluir`, { motivo: `  ${motivo} ` });
    expect(r.status, r.text).toBe(200);
    expect((await leer(base(c.id))).filas[0].exclusion.motivo).toBe(motivo);
    expect((await previo(c)).excluidas[0].motivo).toBe(motivo);
    expect(columna((await excel(c)).excluidas, "Motivo de exclusión")).toEqual([motivo]);
  });

  it("H-059-2: un motivo hecho solo de no-caracteres (U+FFFF) no deja una exclusión sin motivo legible en el Excel", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2)]);
    const r = await pedir("POST", `${base(c.id)}/${ids[0]}/excluir`, { motivo: "\uffff\ufffe" });
    // Vale rechazarlo (R-2) o decir «Sin motivo registrado»; hoy da 200 y la celda sale vacía (XML 1.0 no admite esos códigos).
    if (r.status !== 400) expect(columna((await excel(c)).excluidas, "Motivo de exclusión")).toEqual(["Sin motivo registrado"]);
  });

  it("motivos antiguos (saltos, controles, solo invisibles): la grilla, el previo y el Excel dicen lo mismo y el registro no se reescribe", async () => {
    const antiguos: Array<[string, string]> = [
      ["\u0001\u0002", "Sin motivo registrado"],
      [" \u00a0\u200b ", "Sin motivo registrado"],
      ["Línea 1\nLínea 2", "Línea 1\nLínea 2"],
    ];
    const { c, ids } = await periodo(antiguos.map((_, i) => factura("F001", i + 1)));
    for (const [i, [motivo]] of antiguos.entries()) await excluirAntigua(c, ids[i]!, motivo);
    const legibles = antiguos.map(([, l]) => l);
    expect((await leer(base(c.id))).filas.map((f: any) => f.exclusion.motivo)).toEqual(legibles);
    expect((await previo(c)).excluidas.map((x: any) => x.motivo)).toEqual(legibles);
    expect(columna((await excel(c)).excluidas, "Motivo de exclusión")).toEqual(legibles);
    expect((await A.exclusiones(c.id)).map((x) => x.motivo).sort()).toEqual(antiguos.map(([m]) => m).sort());
  });
});

describe("ADV-059-6 · Excel hostil", () => {
  it("fórmulas en serie, número, documento, nombre y motivo, también tras espacios raros: ni una celda es fórmula y las columnas no se corren", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2)]);
    const malo = `\u00a0=HYPERLINK("http://x.test","</t></is></c>")`;
    for (const id of ids) {
      await v.sqlReplica("update venta set serie = '=1+1', numero = '@A' || numero, numero_n = null, doc_contraparte = '+51', nombre_contraparte = $2 where id = $1", [id, malo]);
    }
    await excluirAntigua(c, ids[0]!, `\r\n${malo}`);
    const x = await excel(c);
    for (const h of [x.ventas, x.excluidas]) {
      expect(h.filas).toHaveLength(2);
      for (const celda of h.filas.flat()) expect(celda?.tipo ?? "texto").toMatch(/^(texto|numero)$/);
      expect(columna(h, "Serie")).toEqual(["'=1+1"]);
      expect(columna(h, "Número")[0]).toMatch(/^'@A[12]$/);
      expect(columna(h, "N.º doc. cliente")).toEqual(["'+51"]);
      expect(columna(h, "Nombre del cliente")).toEqual([`'${malo}`]);
      expect(suma(h, "Total", "PEN")).toBe(11800n);
    }
    expect(columna(x.excluidas, "Motivo de exclusión")[0]).toMatch(/^'/);
  });
});

describe("ADV-059-7 · aislamiento y permisos con ids cruzados", () => {
  it("id de otro estudio, otro cliente, otro periodo y de una manual: nada se excluye, se restaura ni se exporta; archivado solo exporta", async () => {
    const { c, ids } = await periodo([factura("F001", 1), factura("F001", 2)]);
    const { c: otro, ids: ajenos } = await periodo([factura("F001", 1)]);
    const deF = await v.cliente(F);
    const [ventaF] = await v.sembrarVentas(F.tenantId, deF.id, [factura("F001", 1)], { usuarioId: F.titular.id });
    const manual = await pedir("POST", base(c.id), cuerpoVenta("F003", 1, CON_RUC));
    const excluir = (a: Actor, cliente: string, id: string, p = M) => v.llamar(a, "POST", `${base(cliente, p)}/${id}/excluir`, { motivo: "x" });
    const vistos = [
      await excluir(contador, c.id, ajenos[0]!),
      await excluir(contador, c.id, ventaF!),
      await excluir(contador, deF.id, ventaF!),
      await excluir(F.titular, c.id, ids[0]!),
      await excluir(contador, c.id, ids[0]!, "202609"),
      await excluir(contador, c.id, manual.body.id),
    ].map((r) => [r.status, r.body.codigo]);
    expect(vistos).toEqual([...Array.from({ length: 5 }, () => [404, "no_encontrado"]), [409, "no_excluible"]]);
    expect((await v.bin(F.titular, "GET", `${base(c.id)}/exportar.xlsx`)).status).toBe(404);
    for (const x of [c, otro, deF]) expect(await A.exclusiones(x.id)).toEqual([]);

    await accion(c, ids[0]!, "excluir");
    const ajena = await v.llamar(F.titular, "POST", `${base(deF.id)}/${ids[0]}/restaurar`, {});
    expect(ajena.status).toBe(404);
    await v.archivar(c.id);
    const r = await pedir("POST", `${base(c.id)}/${ids[0]}/restaurar`, {});
    expect([r.status, r.body.codigo]).toEqual([409, "cliente_archivado"]);
    const x = await excel(c);
    expect(columna(x.excluidas, "Número")).toEqual(["1"]);
    expect(columna(x.ventas, "Origen").sort()).toEqual(["Manual", "SIRE"]);
    expect(suma(x.ventas, "Total", "PEN")).toBe(centavos("236.00"));
  });
});
