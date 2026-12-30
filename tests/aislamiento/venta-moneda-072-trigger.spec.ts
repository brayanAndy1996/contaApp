// Spec 072, corte 2 · B4. Lo que B2 dejó sin fijar del trigger `venta_version_valida` (0117):
//   · «En 0.00 no hay nada que confirmar» (R-8): una agregada en dólares sin marca con sus 13 montos en 0.00 se corrige (con TC y marca PEN)
//     y no se convierte ni se confirma. Con uno solo distinto de 0.00, sea cual sea, está por confirmar.
//   · El trigger y `ventaPorConfirmar` del dominio dicen lo mismo de la misma fila.
//   · «Convertir» exige tipo de cambio y «confirmar» no cambia ningún monto, también por SQL directo.
//   · Los avisos de los archivos antiguos con ventas en 0.00 y con descuento de IGV.
// Datos inventados; montos como cadenas.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ventaPorConfirmar } from "../../packages/domain/src/ventas/moneda-montos";
import { codigoRepo, EscenarioArchivos } from "./archivos-soporte";
import { abrirAdmin, exportado } from "./auth-soporte";
import { intentar, type ContappDb, type Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import {
  confirmarVentaEnSoles,
  convertirVentaASoles,
  corregirVenta,
  leerFilaVenta,
  volverVentaAlOriginal,
  type DatosVersionVenta,
  type Montos,
  type VentaLeida,
} from "./venta-version-soporte";
import { MONTOS_CERO, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const COLUMNAS = Object.keys(MONTOS_CERO) as (keyof Montos)[];
const enBd = (c: string) => c.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`);
const SOLES: Montos = { ...MONTOS_CERO, baseGravada: "375.00", igv: "67.50", total: "442.50" };
const DOLARES: Montos = { ...MONTOS_CERO, baseGravada: "100.00", igv: "18.00", total: "118.00" };

let admin: Pool;
let ec: EscenarioArchivos;
let backend: ContappDb;
let X: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioArchivos(admin);
  X = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: ux }, fn);
let numero = 0;
/** Agregada en dólares sin marca, con TC 3.750 y en 0.00 salvo lo que se indique. */
const agregada = (c: ClientePrueba, montos: Partial<Montos> = {}, o: OpcionesVenta = {}) =>
  ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++numero), origen: "manual", moneda: "USD", tipoCambio: "3.750", montos, ...o });
const datos = (c: ClientePrueba, ventaId: string, versionBase = 1): DatosVersionVenta => ({
  clienteId: c.id,
  periodo: PERIODO,
  ventaId,
  versionBase,
  usuarioId: ux,
});
const leer = async (c: ClientePrueba, id: string): Promise<VentaLeida> =>
  (await comoX((tx) => leerFilaVenta(tx, c.id, PERIODO, id)))!;
const porConfirmar = async (c: ClientePrueba, id: string): Promise<boolean> =>
  ventaPorConfirmar((await leer(c, id)) as unknown as Parameters<typeof ventaPorConfirmar>[0]);

/** El mensaje del rechazo de un INSERT directo como backend (la versión `n`), o «ok». Siempre se revierte. */
async function directo(c: ClientePrueba, id: string, accion: string, montos: Montos, marca: string | null = "PEN", n = 2): Promise<string> {
  const r = await intentar(
    backend,
    { tenantId: X },
    `insert into venta_version (cliente_id, periodo, venta_id, n, accion, usuario_id, moneda_montos, ${COLUMNAS.map(enBd).join(", ")})
     values ($1, $2, $3, $4, $5, $6, $7, ${COLUMNAS.map((_, i) => `$${i + 8}`).join(", ")})`,
    [c.id, PERIODO, id, n, accion, ux, marca, ...COLUMNAS.map((k) => montos[k])],
  );
  if (r.ok) return "ok";
  expect(r.code).toBe("23514");
  return r.message;
}
const POR_CONFIRMAR = "venta_version: la venta esta por confirmar";
const NO_POR_CONFIRMAR = "venta_version: la venta no esta por confirmar";

describe("0117 · una agregada en dólares sin marca en 0.00 (R-8)", () => {
  it("se corrige con TC y marca PEN; volver al original y corregir de nuevo también entra", async () => {
    const c = await ec.cliente(X);
    const id = await agregada(c);
    expect(await porConfirmar(c, id)).toBe(false);
    await comoX((tx) => corregirVenta(tx, { ...datos(c, id), montos: SOLES }));
    expect(await leer(c, id)).toMatchObject({ ...SOLES, moneda: "USD", monedaMontos: "PEN", version: 2 });
    await comoX((tx) => volverVentaAlOriginal(tx, datos(c, id, 2)));
    expect(await leer(c, id)).toMatchObject({ ...MONTOS_CERO, monedaMontos: null, version: 3 });
    await comoX((tx) => corregirVenta(tx, { ...datos(c, id, 3), montos: SOLES }));
    expect((await leer(c, id)).version).toBe(4);
  });

  it("no se convierte ni se confirma", async () => {
    const c = await ec.cliente(X);
    const id = await agregada(c);
    expect(await codigoRepo(comoX((tx) => convertirVentaASoles(tx, { ...datos(c, id), montos: SOLES })))).toBe("23514");
    expect(await codigoRepo(comoX((tx) => confirmarVentaEnSoles(tx, datos(c, id))))).toBe("23514");
    expect(await directo(c, id, "convertir", SOLES)).toBe(NO_POR_CONFIRMAR);
    expect(await directo(c, id, "confirmar", { ...MONTOS_CERO })).toBe(NO_POR_CONFIRMAR);
    expect((await leer(c, id)).version).toBe(1);
  });

  it("sin marca o sin tipo de cambio no se corrige", async () => {
    const c = await ec.cliente(X);
    expect(await directo(c, await agregada(c), "corregir", SOLES, null)).toMatch(/faltan los montos en soles/);
    expect(await directo(c, await agregada(c, {}, { tipoCambio: null }), "corregir", SOLES)).toMatch(/tipo de cambio/);
  });
});

describe("0117 · el trigger y `ventaPorConfirmar` coinciden", () => {
  it.each(COLUMNAS)("basta que %s no sea 0.00, positivo o negativo", async (columna) => {
    const c = await ec.cliente(X);
    for (const valor of ["0.01", "-0.01"]) {
      const id = await agregada(c, { [columna]: valor });
      expect(await porConfirmar(c, id), valor).toBe(true);
      expect(await directo(c, id, "corregir", SOLES), valor).toBe(POR_CONFIRMAR);
      expect(await directo(c, id, "convertir", SOLES), valor).toBe("ok");
    }
  });

  it.each<[string, OpcionesVenta, boolean]>([
    ["agregada en dólares", {}, true],
    ["agregada en dólares sin tipo de cambio", { tipoCambio: null }, true],
    ["agregada en dólares con marca", { monedaMontos: "PEN" }, false],
    ["agregada en soles", { moneda: "PEN", tipoCambio: null }, false],
    ["del SIRE en dólares", { origen: "sire" }, false],
    ["del SIRE en dólares sin tipo de cambio", { origen: "sire", tipoCambio: null }, false],
  ])("%s", async (_nombre, o, esperado) => {
    const c = await ec.cliente(X);
    const id = await agregada(c, DOLARES, o);
    expect(await porConfirmar(c, id)).toBe(esperado);
    expect(await directo(c, id, "confirmar", DOLARES)).toBe(esperado ? "ok" : NO_POR_CONFIRMAR);
    expect((await directo(c, id, "corregir", SOLES)) === POR_CONFIRMAR).toBe(esperado);
  });

  it.each<[string, Parameters<EscenarioArchivos["versionVenta"]>[3], boolean]>([
    ["cero sin marca", { accion: "cero" }, false],
    ["original", { accion: "original", montos: DOLARES }, true],
    ["confirmar", { accion: "confirmar", montos: DOLARES, monedaMontos: "PEN" }, false],
    ["convertir", { accion: "convertir", montos: SOLES, monedaMontos: "PEN" }, false],
  ])("manda la vigente, no la primera: tras «%s»", async (_nombre, version, esperado) => {
    const c = await ec.cliente(X);
    const id = await agregada(c, DOLARES);
    await ec.versionVenta(X, c.id, id, version);
    expect(await porConfirmar(c, id)).toBe(esperado);
    const vigentes = (await leer(c, id)) as Montos;
    expect(await directo(c, id, "confirmar", vigentes, "PEN", 3)).toBe(esperado ? "ok" : NO_POR_CONFIRMAR);
    expect(await directo(c, id, "corregir", SOLES, "PEN", 3)).toBe(esperado ? POR_CONFIRMAR : "ok");
  });
});

describe("0117 · «convertir» y «confirmar» por SQL directo", () => {
  it("sin tipo de cambio no se convierte", async () => {
    const c = await ec.cliente(X);
    expect(await directo(c, await agregada(c, DOLARES, { tipoCambio: null }), "convertir", SOLES)).toMatch(/tipo de cambio/);
  });

  it("«confirmar» con otros montos se rechaza", async () => {
    const c = await ec.cliente(X);
    const id = await agregada(c, DOLARES);
    expect(await directo(c, id, "confirmar", SOLES)).toMatch(/no son los vigentes/);
    expect(await directo(c, id, "confirmar", DOLARES)).toBe("ok");
  });

  it("con la versión base vieja, el motivo es la versión (23505), aunque ya no esté por confirmar", async () => {
    const c = await ec.cliente(X);
    const id = await agregada(c, DOLARES);
    await comoX((tx) => confirmarVentaEnSoles(tx, datos(c, id)));
    expect(await codigoRepo(comoX((tx) => confirmarVentaEnSoles(tx, datos(c, id))))).toBe("23505");
    expect(await codigoRepo(comoX((tx) => convertirVentaASoles(tx, { ...datos(c, id), montos: SOLES })))).toBe("23505");
  });
});

describe("avisos de los archivos antiguos de ventas", () => {
  const avisoDe = async (sembrar: (c: ClientePrueba) => Promise<unknown>) => {
    const c = await ec.cliente(X);
    await sembrar(c);
    const d = await ec.archivo(X, c, ux, {
      periodo: PERIODO,
      libro: "ventas",
      impactoDg: null,
      impactoDgng: null,
      impactoDng: null,
      modificadas: 0,
    });
    const avisos = exportado<(tx: Tx, ids: string[]) => Promise<Map<string, unknown>>>("avisosMonedaDeArchivos");
    return (await comoX((tx) => avisos(tx, [d.id]))).get(d.id) ?? null;
  };

  it("una agregada en 0.00 no avisa: no había dólares que declarar", async () => {
    expect(await avisoDe((c) => agregada(c))).toBeNull();
    expect(await avisoDe((c) => agregada(c, { otros: "0.01" }))).toEqual({ agregadasEnDolares: true, impactoInexacto: false });
  });

  it("del SIRE excluida: cuenta también el IGV de los descuentos", async () => {
    const aviso = await avisoDe(async (c) => {
      const id = await agregada(c, { descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }, { origen: "sire" });
      await ec.exclusion(X, c.id, id, { por: ux, motivo: "no es del giro" });
    });
    expect(aviso).toEqual({ agregadasEnDolares: false, impactoInexacto: true });
  });
});
