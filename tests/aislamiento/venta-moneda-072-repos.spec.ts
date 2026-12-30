// Spec 072, corte 2 · B2 (rojo hasta 0117 y B4). Qué marca escribe y qué marca lee `packages/db` en ventas, «Convertir a soles» y
// «Ya están en soles», y la prorrata con origen y marca (R-6 a R-9; CA-12, CA-13, CA-17; redondeo USD y boleta 291). Contrato en
// `venta-version-soporte.ts`. Datos inventados; montos como cadenas.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codigoRepo } from "./archivos-soporte";
import { abrirAdmin } from "./auth-soporte";
import { barrera } from "./compras-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import {
  confirmarVentaEnSoles,
  convertirVentaASoles,
  corregirVenta,
  crearVentaManual,
  insertarVentas,
  leerExistentes,
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerFilaVenta,
  leerTotalesVentasProrrata,
  leerVersionesVenta,
  listarVentas,
  ponerVentaEnCero,
  quitarVentaManual,
  volverVentaAlOriginal,
  type DatosVersionVenta,
  type Montos,
  type VentaLeida,
} from "./venta-version-soporte";
import { claveDe, contar, EscenarioVentas, MONTOS_CERO, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const RECHAZADA = ["23505", "23514"];

let admin: Pool;
let ec: EscenarioVentas;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioVentas(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 6);
  worker = crearDb("contapp_worker", 2);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: ux }, fn);
const comoY = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: Y }, fn);

const montos = (m: Partial<Montos>): Montos => ({ ...MONTOS_CERO, ...m });
const DOLARES = montos({ baseGravada: "100.00", igv: "18.00", total: "118.00" });
const SOLES = montos({ baseGravada: "375.00", igv: "67.50", total: "442.50" });
const CORREGIDA = montos({ baseGravada: "370.00", igv: "66.60", total: "436.60" });
const CERO = montos({});
const USD = { moneda: "USD", tipoCambio: "3.750" } as const;

const datos = (c: ClientePrueba, ventaId: string, versionBase = 1): DatosVersionVenta => ({
  clienteId: c.id,
  periodo: PERIODO,
  ventaId,
  versionBase,
  usuarioId: ux,
});
const convertir = (c: ClientePrueba, id: string, base = 1, m = SOLES) =>
  comoX((tx) => convertirVentaASoles(tx, { ...datos(c, id, base), montos: m }));
const confirmar = (c: ClientePrueba, id: string, base = 1) => comoX((tx) => confirmarVentaEnSoles(tx, datos(c, id, base)));
const corregir = (c: ClientePrueba, id: string, base = 1, m = CORREGIDA) =>
  comoX((tx) => corregirVenta(tx, { ...datos(c, id, base), montos: m }));
const aCero = (c: ClientePrueba, id: string, base = 1) => comoX((tx) => ponerVentaEnCero(tx, datos(c, id, base)));
const volver = (c: ClientePrueba, id: string, base: number) => comoX((tx) => volverVentaAlOriginal(tx, datos(c, id, base)));
const leer = async (c: ClientePrueba, id: string): Promise<VentaLeida> =>
  (await comoX((tx) => leerFilaVenta(tx, c.id, PERIODO, id)))!;
const historial = (c: ClientePrueba, id: string) => comoX((tx) => leerVersionesVenta(tx, c.id, PERIODO, id));

let n = 500;
const venta = (c: ClientePrueba, o: OpcionesVenta = {}) =>
  ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++n), montos: DOLARES, ...USD, ...o });
/** Agregada en dólares antes de la 072: por confirmar. */
const antigua = (c: ClientePrueba, o: OpcionesVenta = {}) => venta(c, { origen: "manual", ...o });

/** La marca guardada: la de `venta` y la de cada versión, por `n`. */
const marcas = async (ventaId: string): Promise<(string | null)[]> =>
  (
    await admin.query(
      `select moneda_montos as m, 1 as n from venta where id = $1
       union all select moneda_montos, n from venta_version where venta_id = $1 order by n`,
      [ventaId],
    )
  ).rows.map((r) => r.m as string | null);
const versiones = (ventaId: string) => contar(admin, "venta_version", "venta_id = $1", [ventaId]);
const soloMontos = (v: VentaLeida | Montos): Montos =>
  Object.fromEntries(Object.keys(MONTOS_CERO).map((k) => [k, v[k as keyof Montos]])) as Montos;

const nueva = (serie: string, numero: string, o: Record<string, unknown> = {}) => ({
  ...DOLARES,
  clave: claveDe("01", serie, numero),
  tipo: "01",
  serie,
  numero,
  fecha: "2026-10-05",
  tipoDocContraparte: "0",
  docContraparte: "-",
  moneda: "PEN",
  tipoCambio: null,
  ...o,
});

// =================================================================================================
describe("quién escribe la marca", () => {
  it("una fila del SIRE (descarga o importación) entra sin marca, también en dólares", async () => {
    const c = await ec.cliente(X);
    const propuestaId = await ec.propuesta(X, c, { nuevas: 2 });
    await comoX((tx) =>
      insertarVentas(tx, { clienteId: c.id, periodo: PERIODO, propuestaId }, [
        nueva("F001", "1", { ...SOLES, ...USD }),
        nueva("F001", "2"),
      ]),
    );
    const filas_ = await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO));
    expect(filas_.map((f) => f.monedaMontos)).toEqual([null, null]);
    for (const f of filas_) expect(await marcas(f.id)).toEqual([null]);
  });

  it.each([USD, { moneda: "PEN", tipoCambio: null }])("el alta a mano en $moneda escribe PEN", async (documento) => {
    const c = await ec.cliente(X);
    const v = await comoX((tx) =>
      crearVentaManual(tx, { ...nueva("B001", "291", { ...SOLES, ...documento }), clienteId: c.id, periodo: PERIODO, creadaPor: ux }),
    );
    expect(v.monedaMontos).toBe("PEN");
    expect((await leer(c, v.id)).monedaMontos).toBe("PEN");
    expect(await marcas(v.id)).toEqual(["PEN"]);
  });

  it("corregir y poner en 0.00 escriben PEN; volver al original copia la de `venta`", async () => {
    const c = await ec.cliente(X);
    const sire = await venta(c, { montos: SOLES });
    await corregir(c, sire);
    await aCero(c, sire, 2);
    await volver(c, sire, 3);
    expect(await marcas(sire)).toEqual([null, "PEN", "PEN", null]);

    const agregada = await antigua(c, { montos: SOLES, monedaMontos: "PEN" });
    await corregir(c, agregada);
    await volver(c, agregada, 2);
    expect(await marcas(agregada)).toEqual(["PEN", "PEN", "PEN"]);
    expect(await leer(c, agregada)).toMatchObject({ ...SOLES, monedaMontos: "PEN", corregida: false, version: 3 });
  });
});

// =================================================================================================
describe("«Convertir a soles» y «Ya están en soles» (R-8, CA-12)", () => {
  it("por confirmar se lee sin marca", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    expect(await leer(c, id)).toMatchObject({ ...DOLARES, moneda: "USD", tipoCambio: "3.750", monedaMontos: null, version: 1 });
  });

  it("«convertir» guarda los soles con marca PEN sin tocar `venta`; moneda y tipo de cambio no cambian", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    await convertir(c, id);
    expect(await leer(c, id)).toMatchObject({ ...SOLES, moneda: "USD", tipoCambio: "3.750", monedaMontos: "PEN", version: 2 });
    expect(await marcas(id)).toEqual([null, "PEN"]);
    expect((await admin.query("select total::text as t from venta where id = $1", [id])).rows).toEqual([{ t: "118.00" }]);
    expect((await historial(c, id)).map((v) => [v.n, v.accion, v.monedaMontos, v.montos.total])).toEqual([
      [1, "original", null, "118.00"],
      [2, "convertir", "PEN", "442.50"],
    ]);
  });

  it("«confirmar» no cambia ningún monto, también si el total del original no cuadra", async () => {
    const c = await ec.cliente(X);
    const descuadrada = montos({ baseGravada: "100.00", igv: "18.00", total: "118.00", inafecta: "0.00" });
    const id = await antigua(c, { montos: descuadrada });
    await confirmar(c, id);
    const v = await leer(c, id);
    expect(soloMontos(v)).toEqual(descuadrada);
    expect([v.monedaMontos, v.version, v.corregida]).toEqual(["PEN", 2, false]);
    expect((await historial(c, id)).map((h) => [h.accion, h.monedaMontos])).toEqual([
      ["original", null],
      ["confirmar", "PEN"],
    ]);
  });

  it.each(["convertir", "confirmar"])("«volver al original» tras «%s» la deja por confirmar y se puede repetir", async (accion) => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    const una = (base: number) => (accion === "convertir" ? convertir(c, id, base) : confirmar(c, id, base));
    await una(1);
    await volver(c, id, 2);
    expect(await leer(c, id)).toMatchObject({ ...DOLARES, monedaMontos: null, version: 3, corregida: false });
    await una(3);
    expect((await leer(c, id)).monedaMontos).toBe("PEN");
  });

  it("lo que no está por confirmar se rechaza y no se escribe nada (23514)", async () => {
    const c = await ec.cliente(X);
    const delSire = await venta(c, { montos: SOLES });
    const enSoles = await antigua(c, { montos: SOLES, monedaMontos: "PEN" });
    for (const id of [delSire, enSoles]) {
      expect(await codigoRepo(convertir(c, id))).toBe("23514");
      expect(await codigoRepo(confirmar(c, id))).toBe("23514");
      expect(await versiones(id)).toBe(0);
    }
  });

  it("con la versión base vieja no se escribe nada", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    await convertir(c, id);
    await volver(c, id, 2);
    expect(RECHAZADA).toContain(await codigoRepo(convertir(c, id, 1)));
    expect(RECHAZADA).toContain(await codigoRepo(confirmar(c, id, 2)));
    expect(await versiones(id)).toBe(2);
  });

  it("dos a la vez sobre la misma versión: una entra y la otra se rechaza (5 rondas)", async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      const c = await ec.cliente(X);
      const id = await antigua(c);
      const llegar = barrera(2);
      const una = (fn: (tx: Tx) => Promise<void>) =>
        codigoRepo(
          comoX(async (tx) => {
            await llegar();
            await fn(tx);
          }),
        );
      const r = await Promise.all([
        una((tx) => convertirVentaASoles(tx, { ...datos(c, id), montos: SOLES })),
        una((tx) => confirmarVentaEnSoles(tx, datos(c, id))),
      ]);
      expect(r.filter((x) => x === "ok"), `ronda ${ronda}: ${r.join()}`).toHaveLength(1);
      expect(RECHAZADA, `ronda ${ronda}`).toContain(r.find((x) => x !== "ok"));
      expect(await versiones(id)).toBe(1);
    }
  });

  it("otro estudio, cliente o periodo no convierte ni confirma", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    const id = await antigua(c);
    await Promise.allSettled([
      comoY((tx) => convertirVentaASoles(tx, { ...datos(c, id), montos: SOLES })),
      comoY((tx) => confirmarVentaEnSoles(tx, datos(c, id))),
      comoX((tx) => confirmarVentaEnSoles(tx, datos(otro, id))),
      comoX((tx) => confirmarVentaEnSoles(tx, { ...datos(c, id), periodo: "202609" })),
    ]);
    expect(await versiones(id)).toBe(0);
    // Y con los datos correctos sí entra: el rechazo de arriba no era porque la función faltara.
    await confirmar(c, id);
    expect(await versiones(id)).toBe(1);
  });

  it("una agregada convertida se quita con sus versiones", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    await convertir(c, id);
    expect(await comoX((tx) => quitarVentaManual(tx, id))).toBe(true);
    expect([await versiones(id), await contar(admin, "venta", "id = $1", [id])]).toEqual([0, 0]);
  });
});

// =================================================================================================
describe("corregir en dólares (R-9, CA-13, redondeo)", () => {
  it("375.00 + 67.50 a 370.00 + 66.60: 436.60, sigue USD 3.750; volver al original da 375.00 + 67.50", async () => {
    const c = await ec.cliente(X);
    const id = await venta(c, { montos: SOLES });
    await corregir(c, id);
    expect(await leer(c, id)).toMatchObject({
      ...CORREGIDA,
      moneda: "USD",
      tipoCambio: "3.750",
      monedaMontos: "PEN",
      version: 2,
      corregida: true,
    });
    await volver(c, id, 2);
    expect(await leer(c, id)).toMatchObject({ ...SOLES, monedaMontos: null, version: 3, corregida: false });
  });

  it("por confirmar o sin tipo de cambio: 23514 y nada escrito", async () => {
    const c = await ec.cliente(X);
    const pendiente = await antigua(c);
    const sinTc = await venta(c, { tipoCambio: null });
    for (const id of [pendiente, sinTc]) {
      expect(await codigoRepo(corregir(c, id))).toBe("23514");
      expect(await versiones(id)).toBe(0);
    }
  });

  it("boleta B001-291 en dólares: convertida y luego corregida, el historial dice en qué moneda está cada versión", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c, { tipo: "03", serie: "B001", numero: "291" });
    await convertir(c, id);
    await corregir(c, id, 2);
    expect((await historial(c, id)).map((v) => [v.accion, v.monedaMontos])).toEqual([
      ["original", null],
      ["convertir", "PEN"],
      ["corregir", "PEN"],
    ]);
  });
});

// =================================================================================================
describe("lectura de la marca", () => {
  it("una versión «cero» sin marca (versión anterior de la app) se lee PEN", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    await ec.versionVenta(X, c.id, id, { accion: "cero" });
    expect(await marcas(id)).toEqual([null, null]);
    expect(await leer(c, id)).toMatchObject({ ...CERO, monedaMontos: "PEN", version: 2 });
    expect((await historial(c, id)).map((v) => v.monedaMontos)).toEqual([null, "PEN"]);
  });

  it("todas las lecturas dan la marca vigente; `original` del archivo, la de `venta`", async () => {
    const c = await ec.cliente(X);
    const pendiente = await antigua(c);
    const convertida = await antigua(c);
    await convertir(c, convertida);
    const esperada = { [pendiente]: null, [convertida]: "PEN" };
    const porId = (vs: VentaLeida[]) => Object.fromEntries(vs.map((v) => [v.id, v.monedaMontos]));

    expect(porId(await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO)))).toEqual(esperada);
    const lista = await comoX((tx) => listarVentas(tx, c.id, PERIODO, { pagina: 1, tamano: 50 }));
    expect(porId(lista.filas)).toEqual(esperada);
    for (const db of [backend, worker]) {
      const r = await db.withTenant({ tenantId: X }, (tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
      expect(porId(r.vigente)).toEqual(esperada);
      expect(porId(r.original)).toEqual({});
    }
  });

  it("volver a descargar compara con `venta`: convertir no cambia lo existente (CA-17)", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    const antes = await comoX((tx) => leerExistentes(tx, c.id, PERIODO));
    await convertir(c, id);
    expect(await comoX((tx) => leerExistentes(tx, c.id, PERIODO))).toEqual(antes);
  });

  it("listar 5.000 ventas con su marca tarda menos de 2 s", async () => {
    const c = await ec.cliente(X);
    const propuestaId = await ec.propuesta(X, c, { nuevas: 5000 });
    await comoX((tx) =>
      insertarVentas(
        tx,
        { clienteId: c.id, periodo: PERIODO, propuestaId },
        Array.from({ length: 5000 }, (_, i) => nueva("F001", String(i + 1), { ...SOLES, ...USD })),
      ),
    );
    const t0 = performance.now();
    const r = await comoX((tx) => listarVentas(tx, c.id, PERIODO, { pagina: 1, tamano: "todas" }));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.filas).toHaveLength(5000);
    expect(r.filas.every((f) => f.monedaMontos === null)).toBe(true);
  }, 60_000);
});

// =================================================================================================
describe("prorrata: las USD salen una a una con origen y marca (el dominio decide la moneda)", () => {
  it("SIRE, por confirmar, convertida y excluida", async () => {
    const c = await ec.cliente(X);
    await venta(c, { montos: SOLES });
    await antigua(c, { montos: DOLARES });
    const convertida = await antigua(c, { montos: DOLARES, tipoCambio: "3.800" });
    await convertir(c, convertida, 1, montos({ baseGravada: "380.00", igv: "68.40", total: "448.40" }));
    const [t] = await comoX((tx) => leerTotalesVentasProrrata(tx, c.id, [PERIODO]));
    const usd = t!.usd
      .map((f) => [f.origen, f.monedaMontos, f.tipoCambio, f.baseGravada, f.igv])
      .sort((a, b) => String(a[3]).localeCompare(String(b[3])));
    expect(usd).toEqual([
      ["manual", null, "3.750", "100.00", "18.00"],
      ["sire", null, "3.750", "375.00", "67.50"],
      ["manual", "PEN", "3.800", "380.00", "68.40"],
    ]);
    expect(t!.pen.baseGravada).toBe("0.00");
  });

  it("un «cero» sin marca de la versión anterior sale con marca PEN", async () => {
    const c = await ec.cliente(X);
    const id = await antigua(c);
    await ec.versionVenta(X, c.id, id, { accion: "cero" });
    const [t] = await comoX((tx) => leerTotalesVentasProrrata(tx, c.id, [PERIODO]));
    expect(t!.usd.map((f) => [f.origen, f.monedaMontos, f.igv])).toEqual([["manual", "PEN", "0.00"]]);
  });
});
