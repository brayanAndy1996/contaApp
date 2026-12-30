// Spec 072, corte 2 · B2 (rojo). Avisos de los archivos de VENTAS generados antes de la marca (`montos_en_soles` vacío; plan-corte2
// «Datos existentes»; «con los mismos avisos que en compras», incluido H-072-6). Datos inventados.
//
// CONTRATO (lo implementa B4 en `packages/db/src/archivos/avisos-moneda.ts`): `avisosMonedaDeArchivos` también mira el libro de
// ventas, con la versión vigente al generar:
//   agregadasEnDolares  llevaba una agregada USD sin marca que hoy sigue sin confirmarse o cuyos montos cambiaron.
//   impactoInexacto     una del SIRE en USD con TC, excluida o puesta en 0.00 teniendo IGV; o una agregada con IGV confirmada
//                       después sin cambiar los montos.
// Una agregada ya quitada no deja rastro: sin aviso.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { datosArchivo, entradaVersion, EscenarioArchivos, PERIODO, type Libro } from "./archivos-soporte";
import { abrirAdmin, exportado } from "./auth-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import type { OpcionesVenta } from "./ventas-soporte";

interface Aviso {
  agregadasEnDolares: boolean;
  impactoInexacto: boolean;
}
const avisosMonedaDeArchivos = (tx: Tx, ids: string[]) =>
  exportado<(tx: Tx, ids: string[]) => Promise<Map<string, Aviso>>>("avisosMonedaDeArchivos")(tx, ids);
const insertarVersion = (tx: Tx, v: unknown) => exportado<(tx: Tx, v: unknown) => Promise<unknown>>("insertarVersion")(tx, v);

let admin: Pool;
let ec: EscenarioArchivos;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(8);
  ec = new EscenarioArchivos(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 6);
  worker = crearDb("contapp_worker", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([backend?.close(), worker?.close()].map((d) => d?.catch(() => undefined)));
  await admin?.end();
});

const NADA: Aviso = { agregadasEnDolares: false, impactoInexacto: false };
const AGREGADAS: Aviso = { agregadasEnDolares: true, impactoInexacto: false };
const IMPACTO: Aviso = { agregadasEnDolares: false, impactoInexacto: true };

const DOLARES = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const EN_SOLES = { baseGravada: "375.00", igv: "67.50", total: "442.50" };
const EXONERADA = { exonerada: "100.00", total: "100.00" };

let n = 900;
const venta = (c: ClientePrueba, o: OpcionesVenta = {}) =>
  ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++n), moneda: "USD", tipoCambio: "3.750", montos: DOLARES, ...o });
const agregada = (c: ClientePrueba, o: OpcionesVenta = {}) => venta(c, { origen: "manual", ...o });
const sire = (c: ClientePrueba, o: OpcionesVenta = {}) => venta(c, { origen: "sire", montos: EN_SOLES, ...o });

const excluir = (c: ClientePrueba, id: string) => ec.exclusion(X, c.id, id, { por: ux, motivo: "no es del giro" });
const version = (c: ClientePrueba, id: string, o: Parameters<EscenarioArchivos["versionVenta"]>[3]) =>
  ec.versionVenta(X, c.id, id, o);
/** Sin marca: así están los «cero» escritos antes de la 0117, los de los archivos antiguos. */
const aCero = (c: ClientePrueba, id: string) => version(c, id, { accion: "cero" });
const confirmar = (c: ClientePrueba, id: string, montos = DOLARES, n_ = 2) =>
  version(c, id, { n: n_, accion: "confirmar", monedaMontos: "PEN", montos });
const convertir = (c: ClientePrueba, id: string, montos = EN_SOLES) =>
  version(c, id, { accion: "convertir", monedaMontos: "PEN", montos });

const archivoDe = (c: ClientePrueba, libro: Libro = "ventas") =>
  ec.archivo(X, c, ux, {
    periodo: PERIODO,
    libro,
    ...(libro === "ventas" ? { impactoDg: null, impactoDgng: null, impactoDng: null, modificadas: 0 } : {}),
  });

/** Siembra con `antes`, genera el archivo (sin marca: anterior a la 072), aplica `despues` y devuelve su aviso. */
async function avisoDe(
  antes: (c: ClientePrueba) => Promise<string | string[] | void>,
  despues?: (c: ClientePrueba, ids: string[]) => Promise<unknown>,
  libro: Libro = "ventas",
): Promise<Aviso> {
  const c = await ec.cliente(X);
  const ids = [(await antes(c)) ?? []].flat() as string[];
  const d = await archivoDe(c, libro);
  await despues?.(c, ids);
  const m = await backend.withTenant({ tenantId: X }, (tx) => avisosMonedaDeArchivos(tx, [d.id]));
  return m.get(d.id) ?? NADA;
}

// =================================================================================================
describe("agregadas en dólares: el archivo pudo llevarlas en dólares", () => {
  it("una por confirmar al generar avisa", async () => {
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });

  it("ya en soles al generar (marca PEN, convertida o en 0.00), en soles de origen: sin aviso", async () => {
    expect(
      await avisoDe(async (c) => {
        await agregada(c, { montos: EN_SOLES, monedaMontos: "PEN" });
        const k = await agregada(c);
        await convertir(c, k);
        const z = await agregada(c);
        await version(c, z, { accion: "cero", monedaMontos: "PEN" });
        await agregada(c, { moneda: "PEN", tipoCambio: null });
      }),
    ).toEqual(NADA);
    // La misma siembra con una por confirmar sí avisa: el caso de arriba no está vacío.
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });

  it("un «cero» sin marca (versión anterior de la app) no avisa", async () => {
    expect(
      await avisoDe(async (c) => {
        const k = await agregada(c);
        await aCero(c, k);
      }),
    ).toEqual(NADA);
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });

  it("«Convertir» después de generar: el aviso sigue", async () => {
    expect(
      await avisoDe(
        (c) => agregada(c),
        (c, [id]) => convertir(c, id!),
      ),
    ).toEqual(AGREGADAS);
  });

  it("H-072-6: «Ya están en soles» después de generar, con IGV: queda el impacto inexacto", async () => {
    expect(
      await avisoDe(
        (c) => agregada(c),
        (c, [id]) => confirmar(c, id!),
      ),
    ).toEqual(IMPACTO);
  });

  it("«Ya están en soles» sin IGV: sin ningún aviso (antes de confirmar, sí)", async () => {
    const sinIgv = (c: ClientePrueba) => agregada(c, { montos: EXONERADA });
    expect(await avisoDe(sinIgv)).toEqual(AGREGADAS);
    expect(await avisoDe(sinIgv, (c, [id]) => confirmar(c, id!, EXONERADA as typeof DOLARES))).toEqual(NADA);
  });

  it("confirmada y vuelta al original: el aviso sigue", async () => {
    expect(
      await avisoDe(
        (c) => agregada(c),
        async (c, [id]) => {
          await confirmar(c, id!);
          await version(c, id!, { n: 3, accion: "original", montos: DOLARES });
        },
      ),
    ).toEqual(AGREGADAS);
  });

  it("con dos, basta que una siga sin confirmar", async () => {
    const r = await avisoDe(
      async (c) => [await agregada(c), await agregada(c)],
      (c, [a]) => confirmar(c, a!),
    );
    expect(r.agregadasEnDolares).toBe(true);
  });

  it("agregada después de generar o ya quitada: sin aviso", async () => {
    expect(await avisoDe(async () => undefined, (c) => agregada(c))).toEqual(NADA);
    expect(
      await avisoDe(
        (c) => agregada(c),
        (_c, [id]) => admin.query("delete from venta where id = $1", [id]),
      ),
    ).toEqual(NADA);
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });
});

// =================================================================================================
describe("del SIRE en dólares: el impacto en IGV se infló", () => {
  it("sin tocar: sin aviso; excluida con IGV: impacto", async () => {
    expect(await avisoDe((c) => sire(c))).toEqual(NADA);
    expect(
      await avisoDe(async (c) => {
        await excluir(c, await sire(c));
      }),
    ).toEqual(IMPACTO);
  });

  it("en 0.00 teniendo IGV: impacto", async () => {
    expect(
      await avisoDe(async (c) => {
        await aCero(c, await sire(c));
      }),
    ).toEqual(IMPACTO);
  });

  it("excluida o en 0.00 sin IGV, sin tipo de cambio, o en soles: sin aviso", async () => {
    expect(
      await avisoDe(async (c) => {
        await excluir(c, await sire(c, { montos: EXONERADA }));
        await aCero(c, await sire(c, { montos: EXONERADA }));
        await excluir(c, await sire(c, { tipoCambio: null }));
        await excluir(c, await sire(c, { moneda: "PEN", tipoCambio: null }));
      }),
    ).toEqual(NADA);
    // La misma exclusión con IGV y tipo de cambio sí avisa.
    expect(
      await avisoDe(async (c) => {
        await excluir(c, await sire(c));
      }),
    ).toEqual(IMPACTO);
  });

  it("excluida y restaurada antes de generar, o excluida después: sin aviso", async () => {
    expect(
      await avisoDe(async (c) => {
        const k = await sire(c);
        const e = await excluir(c, k);
        await admin.query("update venta_exclusion set restaurada_por = $2, restaurada_en = now() where id = $1", [e, ux]);
      }),
    ).toEqual(NADA);
    expect(
      await avisoDe(
        (c) => sire(c),
        (c, [id]) => excluir(c, id!),
      ),
    ).toEqual(NADA);
    expect(
      await avisoDe(async (c) => {
        await excluir(c, await sire(c));
      }),
    ).toEqual(IMPACTO);
  });
});

// =================================================================================================
describe("cada libro mira lo suyo", () => {
  it("una venta por confirmar no hace avisar al archivo de compras", async () => {
    expect(await avisoDe((c) => agregada(c), undefined, "compras")).toEqual(NADA);
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });

  it("un archivo generado desde la 072 (montos_en_soles = true) no avisa; otro estudio no ve nada", async () => {
    const c = await ec.cliente(X);
    await agregada(c);
    const viejo = await archivoDe(c);
    await ec.periodoDe("ventas", X, c, PERIODO, "generado", ux);
    const nuevo = datosArchivo(X, c, ux, await ec.trabajoArchivo(X, c), {
      periodo: PERIODO,
      libro: "ventas",
      version: 2,
      impactoDg: null,
      impactoDgng: null,
      impactoDng: null,
      modificadas: 0,
    });
    await worker.withTenant({ tenantId: X }, (tx) => insertarVersion(tx, { ...entradaVersion(nuevo), montosEnSoles: true }));
    const m = await backend.withTenant({ tenantId: X }, (tx) => avisosMonedaDeArchivos(tx, [viejo.id, nuevo.id]));
    expect([m.get(viejo.id) ?? NADA, m.get(nuevo.id) ?? NADA]).toEqual([AGREGADAS, NADA]);
    const ajeno = await backend.withTenant({ tenantId: Y }, (tx) => avisosMonedaDeArchivos(tx, [viejo.id]));
    expect(ajeno.get(viejo.id) ?? NADA).toEqual(NADA);
  });
});
