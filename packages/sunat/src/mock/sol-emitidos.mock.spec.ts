import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, expectTypeOf, it, vi } from "vitest";
import { ErrorCredencial, ErrorDatos, ErrorTransitorio } from "../errores.js";
import type { ComprobanteEmitidoSol, CredencialSol, SolEmitidos, TokenSire } from "../puertos.js";
import { MockSireApiClient } from "./sire-api-client.mock.js";
import { MockSolEmitidos } from "./sol-emitidos.mock.js";
import { MockSolPortal } from "./sol-portal.mock.js";

// Spec 035 · T1 (rojo). Puerto `SolEmitidos` y `MockSolEmitidos` (spec 035 D-1, D-2; plan 035, Contratos: Puerto; CA-1..CA-5, CA-8).
// Contrato fijado por estas pruebas (packages/sunat/src/puertos.ts y mock/sol-emitidos.mock.ts, `SOL_PORTAL=mock`):
//  - `SolEmitidos.listarComprobantesEmitidos(credencial, {periodo}) → ComprobanteEmitidoSol[]`: los emitidos por FECHA DE EMISIÓN en ese
//    periodo. Montos como cadenas decimales con el signo del SIRE (la 07 en negativo) o `null` (SOL no lo da); `total` siempre cadena;
//    `tipoCambio` de 3 decimales o `null`; `estado` vigente|anulado; `fuente` portal|sistema_propio. Puerto SEPARADO de `SolPortal`
//    (no se le agrega el método: rompería los dobles ajenos).
//  - `new MockSolEmitidos({dirFixtures?})`: `dirFixtures` es la carpeta que contiene `{ruc}/{periodo}.json` (por defecto `fixtures/sol/emitidos`
//    del repo, resuelta desde el archivo). Forma del fixture: `{filas: ComprobanteEmitidoSol[]}`.
//  - Origen, en este orden: `inyectar({ruc, periodo, filas} | {ruc, periodo, error})` -> `{dirFixtures}/{ruc}/{periodo}.json` -> GENERADO determinista
//    (sin reloj ni azar) = las ventas de `MockSireApiClient` de ese RUC y periodo + B001-291 (la boleta que el SIRE no trae), una nota 07 en
//    negativo, una factura USD con tipo de cambio 3.752, un anulado, un número con ceros a la izquierda y un comprobante de cada `fuente`.
//  - Errores de 023 D-1: clave `clave-errada` -> ErrorCredencial; RUC o periodo mal formados, fixture o filas inyectadas defectuosas
//    -> ErrorDatos; `inyectar({error})` hace fallar esa llamada con ese error. Mensajes fijos: nunca RUC, usuario, clave ni ruta.
//  - Devuelve copias (mutar el resultado no cambia la siguiente llamada) y no conserva la credencial.
const CANARIO_USUARIO = "CANARIO-USUARIO-sol";
const CANARIO_CLAVE = "CANARIO-SOL-clave";
const RUC_A = "20100000001";
const RUC_B = "20100000002";
const RUC_FIXTURE = "20700000002";
const PERIODO = "202610";
const TOKEN: TokenSire = { token: "token-de-prueba", expiraEn: new Date("2026-10-27T16:00:00Z") };
const cred = (ruc: string, extra: Partial<CredencialSol> = {}): CredencialSol => ({ ruc, usuarioSol: CANARIO_USUARIO, claveSol: CANARIO_CLAVE, ...extra });

const fila = (o: Partial<ComprobanteEmitidoSol> = {}): ComprobanteEmitidoSol => ({
  tipo: "03",
  serie: "B001",
  numero: "291",
  fechaEmision: "2026-10-04",
  tipoDocReceptor: "1",
  docReceptor: "12345678",
  nombreReceptor: "CLIENTE DE PRUEBA",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: null,
  inafecta: null,
  isc: null,
  icbper: null,
  otros: null,
  total: "118.00",
  estado: "vigente",
  fuente: "portal",
  ...o,
});
const norm = (f: { tipo: string; serie: string; numero: string }) => `${f.tipo}|${f.serie.toUpperCase()}|${f.numero.replace(/^0+(?=.)/, "")}`;
async function listar(m: MockSolEmitidos, c: CredencialSol, periodo: string): Promise<ComprobanteEmitidoSol[]> {
  return m.listarComprobantesEmitidos(c, { periodo });
}
async function atrapar(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("se esperaba un error");
}
const textoDe = (e: unknown) => `${(e as Error).message} ${String(e)} ${JSON.stringify(e)} ${(e as Error).stack}`;
const RE_MONTO = /^-?\d{1,12}\.\d{2}$/;
const MONTOS = ["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros"] as const;

describe("tipos del puerto (D-1): se verifican con typecheck", () => {
  it("ComprobanteEmitidoSol: montos como cadena o null, total siempre cadena, uniones cerradas", () => {
    expectTypeOf<ComprobanteEmitidoSol["total"]>().toEqualTypeOf<string>();
    expectTypeOf<ComprobanteEmitidoSol["baseGravada"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ComprobanteEmitidoSol["tipoCambio"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ComprobanteEmitidoSol["moneda"]>().toEqualTypeOf<"PEN" | "USD">();
    expectTypeOf<ComprobanteEmitidoSol["estado"]>().toEqualTypeOf<"vigente" | "anulado">();
    expectTypeOf<ComprobanteEmitidoSol["fuente"]>().toEqualTypeOf<"portal" | "sistema_propio">();
    expectTypeOf<ComprobanteEmitidoSol["tipoDocReceptor"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ComprobanteEmitidoSol["nombreReceptor"]>().toEqualTypeOf<string | null>();
    // @ts-expect-error el monto es una cadena decimal, nunca `number`
    const numerico: ComprobanteEmitidoSol = { ...fila(), total: 118 };
    expect(numerico).toBeDefined();
  });
  it("MockSolEmitidos implementa SolEmitidos", () => {
    const puerto: SolEmitidos = new MockSolEmitidos();
    expect(typeof puerto.listarComprobantesEmitidos).toBe("function");
  });
  it("SolPortal queda sin el método nuevo (puerto aparte: no rompe los dobles ajenos)", () => {
    expect("listarComprobantesEmitidos" in new MockSolPortal()).toBe(false);
  });
});

describe("MockSolEmitidos · generado y determinista (D-2, CA-1, CA-2, CA-3, CA-5)", () => {
  it("devuelve una lista de filas con la forma del puerto", async () => {
    const r = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    expect(r.length).toBeGreaterThan(5);
    for (const f of r) {
      expect(Object.keys(f).sort()).toEqual(Object.keys(fila()).sort());
      expect(f.tipo).toMatch(/^\d{2}$/);
      expect(f.serie).toMatch(/^[A-Za-z0-9]{4}$/);
      expect(f.numero).toMatch(/^\d{1,8}$/);
      expect(f.fechaEmision).toMatch(/^2026-10-\d{2}$/);
      expect(["PEN", "USD"]).toContain(f.moneda);
      expect(f.total).toMatch(RE_MONTO);
      for (const c of MONTOS) expect(f[c] === null || RE_MONTO.test(f[c] as string), `${c} de ${f.serie}-${f.numero}`).toBe(true);
      expect(f.tipoCambio === null || /^\d{1,4}\.\d{3}$/.test(f.tipoCambio)).toBe(true);
      expect(["vigente", "anulado"]).toContain(f.estado);
      expect(["portal", "sistema_propio"]).toContain(f.fuente);
    }
  });

  it("incluye las ventas del SIRE mock del mismo RUC y periodo, vigentes y con el mismo total", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const sire = await new MockSireApiClient().descargarPropuesta(TOKEN, { ruc: RUC_A, periodo: PERIODO, libro: "ventas" });
    if (sire.libro !== "ventas") throw new Error("se esperaba ventas");
    expect(sire.filas.length).toBeGreaterThan(0);
    for (const v of sire.filas) {
      const e = emitidos.find((x) => norm(x) === norm(v));
      expect(e, `falta ${v.tipo}-${v.serie}-${v.numero}`).toBeDefined();
      expect(e!.total).toBe(v.total);
      expect(e!.estado).toBe("vigente");
    }
  });

  it("incluye B001-291, la boleta que el SIRE no trae, con B001-290 y B001-292 vecinas (CA-1)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const claves = emitidos.filter((f) => f.estado === "vigente").map(norm);
    expect(claves).toContain("03|B001|290");
    expect(claves).toContain("03|B001|291");
    expect(claves).toContain("03|B001|292");
    const sire = await new MockSireApiClient().descargarPropuesta(TOKEN, { ruc: RUC_A, periodo: PERIODO, libro: "ventas" });
    expect(sire.filas.map((f) => norm(f))).not.toContain("03|B001|291");
  });

  it("incluye una nota de crédito 07 en negativo que el SIRE no trae (CA-2)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const sire = await new MockSireApiClient().descargarPropuesta(TOKEN, { ruc: RUC_A, periodo: PERIODO, libro: "ventas" });
    const enSire = new Set(sire.filas.map((f) => norm(f)));
    const notas = emitidos.filter((f) => f.tipo === "07" && f.estado === "vigente" && !enSire.has(norm(f)));
    expect(notas.length).toBeGreaterThanOrEqual(1);
    for (const n of notas) {
      expect(n.total.startsWith("-")).toBe(true);
      expect(n.baseGravada === null || n.baseGravada.startsWith("-")).toBe(true);
    }
  });

  it("incluye una factura USD con tipo de cambio 3.752 y sin pérdida de decimales (CA-5)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const usd = emitidos.filter((f) => f.moneda === "USD" && f.tipoCambio === "3.752");
    expect(usd.length).toBeGreaterThanOrEqual(1);
    expect(usd[0]!.tipo).toBe("01");
  });

  it("incluye un anulado y comprobantes de ambas fuentes (portal y sistema_propio)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    expect(emitidos.some((f) => f.estado === "anulado")).toBe(true);
    expect(emitidos.some((f) => f.estado === "vigente")).toBe(true);
    expect(new Set(emitidos.map((f) => f.fuente))).toEqual(new Set(["portal", "sistema_propio"]));
  });

  it("incluye un número con ceros a la izquierda cuya clave normalizada es la de B001-291 (CA-3)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const conCeros = emitidos.filter((f) => /^0\d+$/.test(f.numero));
    expect(conCeros.length).toBeGreaterThanOrEqual(1);
    expect(conCeros.map(norm)).toContain("03|B001|291");
  });

  it("no repite la misma identidad exacta (tipo, serie, número escritos igual)", async () => {
    const emitidos = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    const ids = emitidos.map((f) => `${f.tipo}|${f.serie}|${f.numero}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("es determinista: dos instancias, y dos llamadas de la misma, dan lo mismo", async () => {
    const m = new MockSolEmitidos();
    const uno = await listar(m, cred(RUC_A), PERIODO);
    expect(JSON.stringify(await listar(m, cred(RUC_A), PERIODO))).toBe(JSON.stringify(uno));
    expect(JSON.stringify(await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO))).toBe(JSON.stringify(uno));
  });

  it("no depende del reloj: es lo mismo con otra fecha del sistema", async () => {
    const antes = await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2031-01-01T00:00:00Z"));
      expect(JSON.stringify(await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO))).toBe(JSON.stringify(antes));
    } finally {
      vi.useRealTimers();
    }
  });

  it("otro periodo trae sus propias fechas y otro RUC conserva los mismos casos", async () => {
    const sep = await listar(new MockSolEmitidos(), cred(RUC_A), "202609");
    expect(sep.length).toBeGreaterThan(5);
    for (const f of sep) expect(f.fechaEmision).toMatch(/^2026-09-\d{2}$/);
    const otro = await listar(new MockSolEmitidos(), cred(RUC_B), PERIODO);
    expect(otro.map(norm)).toContain("03|B001|291");
    expect(otro.some((f) => f.estado === "anulado")).toBe(true);
  });

  it("devuelve copias: mutar el resultado no cambia la siguiente llamada", async () => {
    const m = new MockSolEmitidos();
    const a = await listar(m, cred(RUC_A), PERIODO);
    const antes = JSON.stringify(a);
    a[0]!.total = "999999.99";
    a.pop();
    a.length = 0;
    expect(JSON.stringify(await listar(m, cred(RUC_A), PERIODO))).toBe(antes);
  });

  it("el resultado no lleva usuario ni clave SOL", async () => {
    const r = JSON.stringify(await listar(new MockSolEmitidos(), cred(RUC_A), PERIODO));
    expect(r).not.toContain(CANARIO_USUARIO);
    expect(r).not.toContain(CANARIO_CLAVE);
  });
});

describe("MockSolEmitidos · fixture del repositorio (D-2)", () => {
  it("el RUC de prueba 20700000002 trae `fixtures/sol/emitidos/20700000002/202610.json` tal cual, con B001-291", async () => {
    const ruta = resolve(__dirname, "../../../../fixtures/sol/emitidos", RUC_FIXTURE, `${PERIODO}.json`);
    const delArchivo = JSON.parse(readFileSync(ruta, "utf8")) as { filas: ComprobanteEmitidoSol[] };
    const r = await listar(new MockSolEmitidos(), cred(RUC_FIXTURE), PERIODO);
    expect(r).toEqual(delArchivo.filas);
    expect(r.map(norm)).toContain("03|B001|291");
    expect(r.map(norm)).toContain("03|B001|290");
    expect(r.map(norm)).toContain("03|B001|292");
    expect(r.some((f) => f.tipo === "07" && f.total.startsWith("-"))).toBe(true);
    expect(r.some((f) => f.moneda === "USD" && f.tipoCambio === "3.752")).toBe(true);
    expect(r.some((f) => f.estado === "anulado")).toBe(true);
  });
  it("cubre las ventas del SIRE mock de ese RUC (la propuesta del contribuyente de prueba)", async () => {
    const r = await listar(new MockSolEmitidos(), cred(RUC_FIXTURE), PERIODO);
    const sire = await new MockSireApiClient().descargarPropuesta(TOKEN, { ruc: RUC_FIXTURE, periodo: PERIODO, libro: "ventas" });
    if (sire.libro !== "ventas") throw new Error("se esperaba ventas");
    for (const v of sire.filas) expect(r.map(norm), `falta ${v.tipo}-${v.serie}-${v.numero}`).toContain(norm(v));
  });
});

describe("MockSolEmitidos · orden de origen: inyectar -> fixture en disco -> generado (D-2)", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "sol-emitidos-"));
    mkdirSync(join(dir, RUC_A));
    writeFileSync(join(dir, RUC_A, `${PERIODO}.json`), JSON.stringify({ filas: [fila({ serie: "B777", numero: "1" })] }));
    writeFileSync(join(dir, RUC_A, "202609.json"), JSON.stringify({ filas: [] }));
    writeFileSync(join(dir, RUC_A, "202608.json"), JSON.stringify({ filas: [{ ...fila(), total: 118 }] }));
    writeFileSync(join(dir, RUC_A, "202607.json"), "{no es json");
    writeFileSync(join(dir, RUC_A, "202606.json"), JSON.stringify({ filas: [fila()], relleno: "x".repeat(1_048_577) }));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("el fixture en disco manda sobre el generado", async () => {
    const r = await listar(new MockSolEmitidos({ dirFixtures: dir }), cred(RUC_A), PERIODO);
    expect(r).toEqual([fila({ serie: "B777", numero: "1" })]);
  });
  it("un fixture con lista vacía es «no emitió nada» (no cae al generado)", async () => {
    expect(await listar(new MockSolEmitidos({ dirFixtures: dir }), cred(RUC_A), "202609")).toEqual([]);
  });
  it("lo inyectado manda sobre el fixture en disco", async () => {
    const m = new MockSolEmitidos({ dirFixtures: dir });
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: [fila({ serie: "B888", numero: "2" })] });
    expect(await listar(m, cred(RUC_A), PERIODO)).toEqual([fila({ serie: "B888", numero: "2" })]);
  });
  it("sin archivo para ese RUC y periodo cae al generado", async () => {
    const r = await listar(new MockSolEmitidos({ dirFixtures: dir }), cred(RUC_B), PERIODO);
    expect(r.map(norm)).toContain("03|B001|291");
  });
  it.each([
    ["montos number", "202608"],
    ["JSON ilegible", "202607"],
    ["más de 1 MiB", "202606"],
  ])("fixture defectuoso (%s) -> ErrorDatos de mensaje fijo, sin RUC ni ruta", async (_c, periodo) => {
    const e = await atrapar(listar(new MockSolEmitidos({ dirFixtures: dir }), cred(RUC_A), periodo));
    expect(e).toBeInstanceOf(ErrorDatos);
    const t = textoDe(e);
    expect(t).not.toContain(RUC_A);
    expect(t).not.toContain(dir);
    expect(t).not.toContain(CANARIO_CLAVE);
  });
});

describe("MockSolEmitidos · inyectar (D-2)", () => {
  it("sustituye solo ese RUC y periodo; los demás siguen generados", async () => {
    const m = new MockSolEmitidos();
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: [fila()] });
    expect(await listar(m, cred(RUC_A), PERIODO)).toEqual([fila()]);
    expect((await listar(m, cred(RUC_A), "202609")).length).toBeGreaterThan(5);
    expect((await listar(m, cred(RUC_B), PERIODO)).length).toBeGreaterThan(5);
  });
  it("una lista vacía es «sin emitidos»", async () => {
    const m = new MockSolEmitidos();
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: [] });
    expect(await listar(m, cred(RUC_A), PERIODO)).toEqual([]);
  });
  it("un <script> en el nombre del receptor llega tal cual (el mock no lo toca; la UI lo muestra como texto)", async () => {
    const nombre = "<script>alert('x')</script> & \"Cía\"";
    const m = new MockSolEmitidos();
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: [fila({ nombreReceptor: nombre })] });
    expect((await listar(m, cred(RUC_A), PERIODO))[0]!.nombreReceptor).toBe(nombre);
  });
  it("inyectar guarda una copia: mutar el arreglo original no cambia lo devuelto", async () => {
    const m = new MockSolEmitidos();
    const original = [fila()];
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: original });
    original[0]!.total = "1.00";
    original.push(fila({ numero: "999" }));
    expect(await listar(m, cred(RUC_A), PERIODO)).toEqual([fila()]);
  });
  it.each([
    ["total number", { total: 118 }],
    ["moneda fuera de catálogo", { moneda: "EUR" }],
    ["estado fuera de catálogo", { estado: "pendiente" }],
    ["fuente fuera de catálogo", { fuente: "otra" }],
    ["fecha inexistente", { fechaEmision: "2026-02-30" }],
    ["total vacío", { total: "" }],
    ["total con 3 decimales", { total: "1.234" }],
    ["tipo de cambio number", { tipoCambio: 3.752 }],
    ["serie vacía", { serie: "" }],
    ["número no numérico", { numero: "A1" }],
  ])("rechaza al inyectar una fila con %s (ErrorDatos)", (_c, defecto) => {
    const m = new MockSolEmitidos();
    expect(() => m.inyectar({ ruc: RUC_A, periodo: PERIODO, filas: [{ ...fila(), ...defecto } as unknown as ComprobanteEmitidoSol] })).toThrow(ErrorDatos);
  });
  it.each([["RUC corto", "123"], ["RUC con letras", "2010000000A"]])("rechaza al inyectar con %s", (_c, ruc) => {
    expect(() => new MockSolEmitidos().inyectar({ ruc, periodo: PERIODO, filas: [] })).toThrow(ErrorDatos);
  });
  it("rechaza al inyectar un periodo mal formado", () => {
    expect(() => new MockSolEmitidos().inyectar({ ruc: RUC_A, periodo: "2026-10", filas: [] })).toThrow(ErrorDatos);
  });
});

describe("MockSolEmitidos · errores de 023 D-1 (CA-4, CA-8)", () => {
  it("la clave `clave-errada` da ErrorCredencial de mensaje fijo", async () => {
    const e = await atrapar(listar(new MockSolEmitidos(), cred(RUC_A, { claveSol: "clave-errada" }), PERIODO));
    expect(e).toBeInstanceOf(ErrorCredencial);
    const t = textoDe(e);
    expect(t).not.toContain(RUC_A);
    expect(t).not.toContain(CANARIO_USUARIO);
  });
  it("inyectar un ErrorTransitorio hace fallar esa llamada con ese error", async () => {
    const m = new MockSolEmitidos();
    const error = new ErrorTransitorio();
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, error });
    expect(await atrapar(listar(m, cred(RUC_A), PERIODO))).toBe(error);
    expect((await listar(m, cred(RUC_A), "202609")).length).toBeGreaterThan(5);
  });
  it("inyectar un ErrorCredencial o un ErrorDatos los propaga tal cual", async () => {
    const m = new MockSolEmitidos();
    m.inyectar({ ruc: RUC_A, periodo: "202609", error: new ErrorCredencial() });
    m.inyectar({ ruc: RUC_A, periodo: "202608", error: new ErrorDatos() });
    expect(await atrapar(listar(m, cred(RUC_A), "202609"))).toBeInstanceOf(ErrorCredencial);
    expect(await atrapar(listar(m, cred(RUC_A), "202608"))).toBeInstanceOf(ErrorDatos);
  });
  it.each(["2026-10", "202613", "202600", "20261", "2026100", "", " 202610", "202610\n", "octubre"])("el periodo %j da ErrorDatos", async (periodo) => {
    const e = await atrapar(listar(new MockSolEmitidos(), cred(RUC_A), periodo));
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(textoDe(e)).not.toContain(RUC_A);
  });
  it.each([null, 202610, undefined, {}, ["202610"]])("el periodo no textual %j da ErrorDatos", async (periodo) => {
    const e = await atrapar(listar(new MockSolEmitidos(), cred(RUC_A), periodo as unknown as string));
    expect(e).toBeInstanceOf(ErrorDatos);
  });
  it.each(["", "123", "2010000000A", "201000000011", "../../passwd-canario"])("el RUC %j da ErrorDatos sin tocar el disco ni filtrarlo", async (ruc) => {
    const e = await atrapar(listar(new MockSolEmitidos(), cred(ruc), PERIODO));
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(textoDe(e)).not.toContain(CANARIO_CLAVE);
    expect(textoDe(e)).not.toContain("passwd-canario");
  });
  it("ningún error lleva usuario ni clave SOL", async () => {
    const m = new MockSolEmitidos();
    m.inyectar({ ruc: RUC_A, periodo: PERIODO, error: new ErrorTransitorio() });
    for (const p of [listar(m, cred(RUC_A), PERIODO), listar(m, cred(RUC_A), "202613"), listar(m, cred(RUC_A, { claveSol: "clave-errada" }), "202609")]) {
      const t = textoDe(await atrapar(p));
      expect(t).not.toContain(CANARIO_USUARIO);
      expect(t).not.toContain(CANARIO_CLAVE);
    }
  });
});
