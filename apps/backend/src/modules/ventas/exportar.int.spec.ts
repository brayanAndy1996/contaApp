// Spec 059a · T1 (R-6, R-11, R-12; CA-4, CA-5): GET /clientes/:clienteId/periodos/:periodo/ventas/exportar.xlsx.
// Contrato (plan 059a, «Backend» y «Excel»):
//  - 200 `.xlsx` (`clientes.ver` y alcance por cliente; también cliente archivado y periodo en cualquier estado), `no-store`,
//    `attachment; filename="ventas-AAAAMM.xlsx"`.
//  - El periodo ENTERO, sin filtros, en las hojas «Ventas» y «Excluidas», con las mismas 28 columnas (059b añade «Versión»; 060a, siete).
//  - Montos como celdas numéricas con lo guardado (sin convertir); textos neutralizados. Consumidor final (`-`, tipo `0`): documento vacío.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  centimosDeCelda,
  leerLibroXlsx,
  type Actor,
  type BancoCompras,
  type CeldaXlsx,
  type Estudio,
  type HojaXlsx,
} from "../../../test/soporte-compras.js";
import { base, fila, PERIODO, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const COLUMNAS = [
  "Fecha",
  "Tipo",
  "Serie",
  "Número",
  "Tipo doc. cliente",
  "N.º doc. cliente",
  "Nombre del cliente",
  "Moneda del comprobante",
  "Tipo de cambio",
  "Base gravada",
  "Dscto. base", // 060a
  "IGV",
  "Dscto. IGV",
  "Exportación",
  "Exonerada",
  "Inafecta",
  "ISC",
  "Base IVAP",
  "IVAP",
  "ICBPER",
  "Otros",
  "Total",
  "Valor FOB embarcado",
  "Operaciones gratuitas",
  "Moneda de los montos",
  "Origen",
  "Versión", // 059b (plan, «Worker y Excel»)
  "Motivo de exclusión",
];

let v: BancoCompras;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let lectura: Actor;
let contadorAjeno: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  lectura = await p.miembro(E.tenantId, "lectura");
  contadorAjeno = await p.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const u = (): string => E.titular.id;
const nuevoCliente = () => v.cliente(E, { responsable: contador.id, colaboradores: [lectura.id] });
const exportar = (a: Actor, c: { id: string }, periodo = PERIODO, consulta = "") =>
  v.bin(a, "GET", `${base(c.id, periodo)}/exportar.xlsx${consulta}`);
const sembrar = (c: Cliente, filas: FilaV[], o: { origen?: "sire" | "manual" } = {}) =>
  v.sembrarVentas(E.tenantId, c.id, filas, { usuarioId: u(), ...o });
const nombrar = (ventaId: string, nombre: string) => v.b.sql("update venta set nombre_contraparte = $2 where id = $1", [ventaId, nombre]);
const excluir = (c: Cliente, ventaId: string, motivo: string) =>
  v.b.sql(
    `insert into venta_exclusion (tenant_id, cliente_id, periodo, venta_id, motivo, excluida_por) values ($1, $2, $3, $4, $5, $6)`,
    [E.tenantId, c.id, PERIODO, ventaId, motivo, contador.id],
  );

async function libro(c: { id: string }, a: Actor = contador, consulta = ""): Promise<HojaXlsx[]> {
  const r = await exportar(a, c, PERIODO, consulta);
  expect(r.status, r.texto.slice(0, 200)).toBe(200);
  return leerLibroXlsx(new Uint8Array(r.bytes));
}
const hoja = (hojas: HojaXlsx[], nombre: "Ventas" | "Excluidas"): HojaXlsx => {
  const h = hojas.find((x) => x.nombre === nombre);
  expect(h, `hoja «${nombre}»`).toBeDefined();
  return h!;
};

type Valor = string | { c: bigint } | null;
const valor = (celda: CeldaXlsx | null | undefined): Valor => {
  if (celda === null || celda === undefined || (celda.tipo === "texto" && celda.valor === "")) return null;
  if (celda.tipo === "numero") return { c: centimosDeCelda(celda.valor) };
  return celda.tipo === "texto" ? celda.valor : `NO ES TEXTO NI NÚMERO (${celda.tipo}): ${celda.valor}`;
};
/** Las filas de datos de una hoja, cada una con sus 28 columnas. */
const datos = (h: HojaXlsx): Valor[][] => h.filas.slice(1).map((f) => COLUMNAS.map((_, i) => valor(f[i])));
/** La fila de un comprobante, como objeto por título de columna. */
function filaDe(h: HojaXlsx, serie: string, numero: string): Record<string, Valor> {
  const f = datos(h).find((x) => x[2] === serie && x[3] === numero);
  expect(f, `${serie}-${numero} en «${h.nombre}»`).toBeDefined();
  return Object.fromEntries(COLUMNAS.map((t, i) => [t, f![i]!]));
}
const comprobantes = (h: HojaXlsx): string[] => datos(h).map((f) => `${f[2] as string}-${f[3] as string}`).sort();
const c = (n: bigint) => ({ c: n });

describe("059 R-6 · el archivo: cabeceras, hojas y columnas", () => {
  it("200 con un .xlsx adjunto «ventas-202610.xlsx», sin caché", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [fila("B001", 1)]);
    const r = await exportar(contador, cli);
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    expect(String(r.headers["content-type"])).toMatch(/spreadsheetml\.sheet/);
    expect(String(r.headers["content-disposition"])).toBe('attachment; filename="ventas-202610.xlsx"');
    expect(String(r.headers["cache-control"])).toMatch(/no-store/);
    expect(r.bytes.subarray(0, 2).toString("latin1")).toBe("PK");
  });

  it("dos hojas, «Ventas» y «Excluidas», con las 28 columnas; un periodo vacío solo trae la cabecera", async () => {
    const hojas = await libro(await nuevoCliente());
    expect(hojas.map((h) => h.nombre)).toEqual(["Ventas", "Excluidas"]);
    for (const h of hojas) {
      expect(h.filas[0]!.map(valor)).toEqual(COLUMNAS);
      expect(h.filas).toHaveLength(1);
    }
  });

  it("una fila del SIRE sale con lo guardado: fecha, documento, nombre, montos numéricos, «Soles», «SIRE» y sin motivo", async () => {
    const cli = await nuevoCliente();
    const [id] = await sembrar(cli, [
      fila("F001", 10, {
        tipo: "01",
        tipoDocContraparte: "6",
        docContraparte: "20700000011",
        baseGravada: "1000.00",
        igv: "180.00",
        exonerada: "1.10",
        inafecta: "2.20",
        isc: "3.30",
        icbper: "0.50",
        otros: "4.40",
        total: "1191.50",
      }),
    ]);
    await nombrar(id!, "PRUEBA CLIENTE S.A.C.");
    expect(filaDe(hoja(await libro(cli), "Ventas"), "F001", "10")).toEqual({
      Fecha: "2026-10-05",
      Tipo: "01",
      Serie: "F001",
      "Número": "10",
      "Tipo doc. cliente": "6",
      "N.º doc. cliente": "20700000011",
      "Nombre del cliente": "PRUEBA CLIENTE S.A.C.",
      "Moneda del comprobante": "PEN",
      "Tipo de cambio": null,
      "Base gravada": c(100000n),
      "Dscto. base": c(0n),
      IGV: c(18000n),
      "Dscto. IGV": c(0n),
      "Exportación": c(0n),
      Exonerada: c(110n),
      Inafecta: c(220n),
      ISC: c(330n),
      "Base IVAP": c(0n),
      IVAP: c(0n),
      ICBPER: c(50n),
      Otros: c(440n),
      Total: c(119150n),
      "Valor FOB embarcado": null,
      "Operaciones gratuitas": null,
      "Moneda de los montos": "Soles",
      Origen: "SIRE",
      "Versión": c(100n), // entero 1, sin correcciones
      "Motivo de exclusión": null,
    });
  });

  it("consumidor final sin documento vacío; agregada a mano «Manual»; nota de crédito en negativo; el borde de NUMERIC(14,2) exacto", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [
      fila("B001", 1),
      fila("F001", 1, { tipo: "07", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" }),
      fila("B001", 2, { baseGravada: "999999999999.99", igv: "0.00", total: "999999999999.99" }),
    ]);
    await sembrar(cli, [fila("M001", 1)], { origen: "manual" });
    const h = hoja(await libro(cli), "Ventas");
    expect(filaDe(h, "B001", "1")).toMatchObject({ "Tipo doc. cliente": null, "N.º doc. cliente": null, "Nombre del cliente": null, Origen: "SIRE" });
    expect(filaDe(h, "M001", "1")).toMatchObject({ Origen: "Manual" });
    expect(filaDe(h, "F001", "1")).toMatchObject({ "Base gravada": c(-5000n), IGV: c(-900n), Total: c(-5900n) });
    expect(filaDe(h, "B001", "2")).toMatchObject({ Total: c(99999999999999n) });
  });
});

describe("059 CA-4 · periodo entero, fórmulas y dólares", () => {
  it("con filtros y paginado en la consulta salen todas las ventas del periodo, y no las de otro periodo ni otro cliente", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [fila("F001", 1, { tipo: "01" }), fila("B001", 290), fila("B001", 292)]);
    await v.sembrarVentas(E.tenantId, cli.id, [fila("Z202", 9)], { usuarioId: u(), periodo: "202609" });
    const otro = await nuevoCliente();
    await sembrar(otro, [fila("Z888", 1)]);
    const h = hoja(await libro(cli, contador, "?serie=F001&tipo=01&pagina=2&tamano=25"), "Ventas");
    expect(comprobantes(h)).toEqual(["B001-290", "B001-292", "F001-1"]);
  });

  it("el nombre `=1+1` (y -, +, @) sale como texto con comilla y el libro no tiene fórmulas; el motivo también", async () => {
    const cli = await nuevoCliente();
    const nombres = ["=1+1", "-2+3", "+cmd|' /C calc'!A0", "@SUM(1+1)"];
    const ids = await sembrar(cli, nombres.map((_, i) => fila("F001", i + 1, { tipo: "01" })));
    for (const [i, n] of nombres.entries()) await nombrar(ids[i]!, n);
    await excluir(cli, ids[3]!, '=HYPERLINK("http://x")');
    const hojas = await libro(cli);
    for (const [i, n] of nombres.slice(0, 3).entries()) {
      expect(filaDe(hoja(hojas, "Ventas"), "F001", String(i + 1))["Nombre del cliente"]).toBe(`'${n}`);
    }
    expect(filaDe(hoja(hojas, "Excluidas"), "F001", "4")).toMatchObject({
      "Nombre del cliente": "'@SUM(1+1)",
      "Motivo de exclusión": `'=HYPERLINK("http://x")`,
    });
    for (const celda of hojas.flatMap((h) => h.filas.flat())) {
      if (celda === null) continue;
      expect(celda.tipo, celda.valor).not.toBe("formula");
      if (celda.tipo === "texto") expect(celda.valor).not.toMatch(/^[=+\-@\t\r]/);
    }
  });

  // 072 (corte 2): la del SIRE con tipo de cambio ya está en soles (antes «Sin comprobar»).
  it("una USD del SIRE de 118.00 sale igual (sin convertir), con su tipo de cambio y «Soles»", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [fila("F001", 1, { tipo: "01", moneda: "USD", tipoCambio: "3.750" })]);
    expect(filaDe(hoja(await libro(cli), "Ventas"), "F001", "1")).toMatchObject({
      "Moneda del comprobante": "USD",
      "Tipo de cambio": "3.750",
      "Base gravada": c(10000n),
      IGV: c(1800n),
      Total: c(11800n),
      "Moneda de los montos": "Soles",
    });
  });
});

describe("059 R-6 · excluidas en su hoja", () => {
  it("la excluida va solo en «Excluidas» con su motivo; la restaurada vuelve a «Ventas» sin motivo", async () => {
    const cli = await nuevoCliente();
    const ids = await sembrar(cli, [fila("B001", 290), fila("B001", 291), fila("B001", 292)]);
    await excluir(cli, ids[1]!, "Emitida por error");
    await excluir(cli, ids[2]!, "Se restaura");
    await v.b.sql("update venta_exclusion set restaurada_por = $2, restaurada_en = now() where venta_id = $1", [ids[2], contador.id]);
    const hojas = await libro(cli);
    expect(comprobantes(hoja(hojas, "Ventas"))).toEqual(["B001-290", "B001-292"]);
    expect(comprobantes(hoja(hojas, "Excluidas"))).toEqual(["B001-291"]);
    expect(filaDe(hoja(hojas, "Excluidas"), "B001", "291")).toMatchObject({ "Motivo de exclusión": "Emitida por error", Total: c(11800n) });
    expect(filaDe(hoja(hojas, "Ventas"), "B001", "292")["Motivo de exclusión"]).toBeNull();
  });

  it("un motivo antiguo sin nada visible dice «Sin motivo registrado»", async () => {
    const cli = await nuevoCliente();
    const [id] = await sembrar(cli, [fila("B001", 1)]);
    await excluir(cli, id!, "\u200b\u200b");
    expect(filaDe(hoja(await libro(cli), "Excluidas"), "B001", "1")["Motivo de exclusión"]).toBe("Sin motivo registrado");
  });
});

describe("059 R-12, CA-5 · permisos y alcance del Excel", () => {
  it("lectura (clientes.ver) lo descarga, también con el periodo generado y con el cliente archivado", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [fila("B001", 1)]);
    await v.b.sql(
      `insert into venta_periodo (tenant_id, cliente_id, periodo, estado, marcado_por, marcado_en) values ($1, $2, $3, 'generado', $4, now())`,
      [E.tenantId, cli.id, PERIODO, contador.id],
    );
    expect(comprobantes(hoja(await libro(cli, lectura), "Ventas"))).toEqual(["B001-1"]);
    await v.b.sql("update cliente set archivado_at = now() where id = $1", [cli.id]);
    expect((await exportar(lectura, cli)).status).toBe(200);
  });

  it("no asignado, inexistente y de otro estudio: el mismo 404; sin sesión 401", async () => {
    const cli = await nuevoCliente();
    await sembrar(cli, [fila("B001", 1)]);
    expect((await exportar(contador, cli)).status).toBe(200); // control: la ruta existe
    for (const r of [
      await exportar(contadorAjeno, cli),
      await exportar(F.titular, cli),
      await exportar(contador, { id: "00000000-0000-7000-8000-000000000000" }),
    ]) {
      expect(r.status, r.texto.slice(0, 200)).toBe(404);
      expect(JSON.parse(r.texto)).toEqual({ codigo: "no_encontrado" });
    }
    expect((await v.sinSesion("GET", `${base(cli.id)}/exportar.xlsx`)).status).toBe(401);
  });

  it("un periodo mal formado es 400", async () => {
    const cli = await nuevoCliente();
    for (const periodo of ["202613", "2026-10", "abc"]) {
      expect((await exportar(contador, cli, periodo)).status, periodo).toBe(400);
    }
  });
});

describe("059 · 5.000 filas", () => {
  it("salen las 5.000 (más una excluida) en menos de 2 s", async () => {
    const cli = await nuevoCliente();
    await v.sembrarMuchas(E.tenantId, cli.id, 5000, { usuarioId: u() });
    const [id] = await sembrar(cli, [fila("B001", 1)]);
    await excluir(cli, id!, "Emitida por error");
    const t0 = Date.now();
    const r = await exportar(contador, cli);
    const ms = Date.now() - t0;
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    expect(ms, `exportar 5.000 filas tardó ${ms} ms`).toBeLessThan(2000);
    const hojas = leerLibroXlsx(new Uint8Array(r.bytes));
    expect(hoja(hojas, "Ventas").filas).toHaveLength(5001);
    expect(hoja(hojas, "Excluidas").filas).toHaveLength(2);
  });
});
