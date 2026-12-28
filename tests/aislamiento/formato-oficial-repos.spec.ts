// Spec 043 (T4, rojo): los repositorios de `packages/db` guardan y devuelven los datos nuevos (CA-7, CA-12), contra la BD real.
// Hasta T5 fallan: la migración 0100 y los campos no existen. Solo datos sintéticos (R-7).
//
// CONTRATO que fija T4 (mismo nombre `datosOficiales` y mismo tipo `DatosOficiales` del plan en todas las capas):
//   type DatosOficiales = { car?: string; fechaVencimiento?: string /* AAAA-MM-DD */; damAnio?: string /* texto, "2026" */;
//     modificado?: { fecha: string; tipo: string; serie: string; numero: string; dam?: string }; nombreContraparte?: string }
//   Compras (`compra_version`): `CompraNueva` (insertarCompras), `DatosVersion` (crearVersion, lo que devuelve `transformar`) y
//     `CompraLeida` (leerFilasReemplazo, leerCompra…) llevan `datosOficiales?`. Ausente = las 8 columnas en NULL. La lectura NO trae la
//     propiedad si todas las columnas son NULL (la fila es la de hoy, CA-12). `dam_anio` smallint sale como texto; las fechas, AAAA-MM-DD.
//     Una versión es una foto completa: lo que `datos.datosOficiales` trae es lo que queda en esa versión (quien arma `datos`, el
//     `transformar` del backend, copia el valor actual si la acción no lo cambia: lo prueba el backend, `formato-oficial.int.spec.ts`).
//     deshacer / rehacer (por valor) y R-HIS (`aplicar_reglas_historial`, 0052) deben arrastrar los datos nuevos: no pueden perderlos.
//   Ventas (`venta`): `VentaNueva` (insertarVentas, crearVentaManual) y `VentaFila` (leerFilasVentas) llevan `datosOficiales?`
//     (vencimiento, modificado sin `dam`, nombreContraparte; nunca car ni damAnio). Misma regla de ausencia.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import { claveCompra, evaluadorFalso, sinHallazgos, type CompraLeida, type IdentidadCompra, type Montos } from "./compras-soporte";
import { consolidar, DESCARGA, EscenarioReglas, FACTURA_DG } from "./reglas-soporte";

type Datos = Record<string, unknown>;
type Nueva = IdentidadCompra & { montos: Montos; datosOficiales?: Datos };
type Ctx = { clienteId: string; periodo: string; propuestaId: string };
type Pila = { clienteId: string; periodo: string; usuarioId: string };

const insertarCompras = (tx: Tx, c: Ctx, n: Nueva[], f: unknown) =>
  exportado<(tx: Tx, c: Ctx, n: Nueva[], f: unknown) => Promise<string[]>>("insertarCompras")(tx, c, n, f);
const leerFilasReemplazo = <T>(tx: Tx, cliente: string, periodo: string, aFila: (c: CompraLeida) => T) =>
  exportado<(tx: Tx, c: string, p: string, a: (c: CompraLeida) => T) => Promise<{ original: T[]; vigente: T[] }>>("leerFilasReemplazo")(
    tx,
    cliente,
    periodo,
    aFila,
  );
const aplicarAccion = (tx: Tx, e: unknown, f: unknown) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<{ operacionId: string }>>("aplicarAccion")(tx, e, f);
const deshacer = (tx: Tx, e: Pila, f: unknown) => exportado<(tx: Tx, e: Pila, f: unknown) => Promise<unknown>>("deshacer")(tx, e, f);
const rehacer = (tx: Tx, e: Pila, f: unknown) => exportado<(tx: Tx, e: Pila, f: unknown) => Promise<unknown>>("rehacer")(tx, e, f);
const crearVersion = (tx: Tx, e: unknown, f: unknown) => exportado<(tx: Tx, e: unknown, f: unknown) => Promise<unknown>>("crearVersion")(tx, e, f);
const insertarVentas = (tx: Tx, c: Ctx, v: unknown[]) => exportado<(tx: Tx, c: Ctx, v: unknown[]) => Promise<void>>("insertarVentas")(tx, c, v);
const leerFilasVentas = (tx: Tx, c: string, p: string) =>
  exportado<(tx: Tx, c: string, p: string) => Promise<(Record<string, unknown> & { numero: string })[]>>("leerFilasVentas")(tx, c, p);
const crearVentaManual = (tx: Tx, n: unknown) =>
  exportado<(tx: Tx, n: unknown) => Promise<Record<string, unknown>>>("crearVentaManual")(tx, n);

let admin: Pool;
let ec: EscenarioReglas;
let worker: ContappDb;
let backend: ContappDb;
let X: string;
let cx: ClientePrueba;
let ux: string;
let propX: string;
let propVentas: string;
let consecutivo = 0;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioReglas(admin);
  X = (await ec.estudio()).id;
  cx = await ec.cliente(X);
  ux = await ec.usuarioDe(X);
  worker = crearDb("contapp_worker", 4);
  backend = crearDb("contapp_backend", 4);
  propX = await ec.propuesta(X, cx, { libro: "compras", periodo: DESCARGA, nuevas: 40 });
  propVentas = await ec.propuesta(X, cx, { libro: "ventas", periodo: DESCARGA, nuevas: 40 });
}, 60_000);
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([worker?.close(), backend?.close(), ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await admin?.end();
});

const siguiente = () => String(5000 + ++consecutivo);
const docNuevo = () => `2${String(700000000 + ++consecutivo).padStart(10, "0")}`;

const DATOS_A = {
  car: "2070000004501F0010000000123",
  fechaVencimiento: "2026-11-05",
  damAnio: "2026",
  modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" },
};
const DATOS_B = { car: "ZZ9999", fechaVencimiento: "2026-12-01", damAnio: "2025", modificado: { fecha: "2026-09-30", tipo: "01", serie: "F002", numero: "77" } };
const COLS = "car, fecha_vencimiento::text as fecha_vencimiento, dam_anio::int as dam_anio, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero, mod_dam";
const COLUMNAS = (d: typeof DATOS_A | typeof DATOS_B) => ({
  car: d.car,
  fecha_vencimiento: d.fechaVencimiento,
  dam_anio: Number(d.damAnio),
  mod_fecha: d.modificado.fecha,
  mod_tipo: d.modificado.tipo,
  mod_serie: d.modificado.serie,
  mod_numero: d.modificado.numero,
  mod_dam: "dam" in d.modificado ? d.modificado.dam : null,
});
const NULOS = { car: null, fecha_vencimiento: null, dam_anio: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, mod_dam: null };
const versionesDe = async (compraId: string) =>
  (await admin.query(`select n::int as n, accion, ${COLS} from compra_version where compra_id = $1 order by n`, [compraId])).rows as Record<string, unknown>[];

const nueva = (doc: string, datos?: Datos): Nueva => {
  const numero = siguiente();
  return {
    clave: claveCompra("01", "F001", numero, "6", doc),
    tipoDoc: "01",
    serie: "F001",
    numero,
    docTipo: "6",
    docNumero: doc,
    razonSocial: "PROVEEDOR SINTETICO S.A.C.",
    fecha: "2026-10-05",
    moneda: "PEN",
    tipoCambio: null,
    montos: FACTURA_DG,
    ...(datos === undefined ? {} : { datosOficiales: datos }),
  };
};

/** `transformar` de prueba: deja todo igual y pone en `datosOficiales` lo que diga `parametros.datos` (como la edición del backend). */
const transformarDatos = (actual: CompraLeida, p: unknown) =>
  ({
    montos: actual.montos,
    excluida: actual.excluida,
    motivo: actual.motivo,
    clasificada: actual.clasificada,
    datosOficiales: (p as { datos?: Datos }).datos,
  }) as never;

const sembrar = async (...filas: Nueva[]): Promise<string[]> =>
  worker.withTenant({ tenantId: X }, (tx) =>
    insertarCompras(tx, { clienteId: cx.id, periodo: DESCARGA, propuestaId: propX }, filas, { evaluar: sinHallazgos().evaluar }),
  );

// =================================================================================================
describe("compras · insertarCompras guarda los datos nuevos en la versión 1 (CA-7)", () => {
  it("con datos: las 8 columnas; sin datos: NULL (CA-12); parciales: solo lo que viene", async () => {
    const [conTodo, sinNada, soloCar] = await sembrar(nueva(docNuevo(), DATOS_A), nueva(docNuevo()), nueva(docNuevo(), { car: "SOLOCAR1" }));
    expect(await versionesDe(conTodo!)).toEqual([{ n: 1, accion: "original", ...COLUMNAS(DATOS_A) }]);
    expect(await versionesDe(sinNada!)).toEqual([{ n: 1, accion: "original", ...NULOS }]);
    expect(await versionesDe(soloCar!)).toEqual([{ n: 1, accion: "original", ...NULOS, car: "SOLOCAR1" }]);
  });

  it("un CAR fuera de ^[0-9A-Z]{1,27}$ hace fallar la descarga entera (CHECK 23514) y no deja nada", async () => {
    const doc = docNuevo();
    const r = await worker
      .withTenant({ tenantId: X }, (tx) =>
        insertarCompras(tx, { clienteId: cx.id, periodo: DESCARGA, propuestaId: propX }, [nueva(doc), nueva(docNuevo(), { car: "minuscula" })], {
          evaluar: sinHallazgos().evaluar,
        }),
      )
      .catch((e: { code?: string; codigo?: string }) => e);
    expect(r).toBeInstanceOf(Error);
    expect(String((r as { code?: string; codigo?: string }).code ?? (r as { codigo?: string }).codigo)).toBe("23514");
    // Acotado al cliente: `docNuevo()` es determinista y puede coincidir con un RUC sintético de fixtures de otras suites (BD compartida).
    expect((await admin.query("select count(*)::int as n from compra where cliente_id = $1 and doc_numero = $2", [cx.id, doc])).rows[0].n).toBe(0);
  });
});

describe("compras · lectura para el generador (leerFilasReemplazo): `datosOficiales` en la compra leída (CA-7)", () => {
  it("original (versión 1) y vigente traen los datos de SU versión; sin datos no hay propiedad", async () => {
    const [id, sinDatos] = await sembrar(nueva(docNuevo(), DATOS_A), nueva(docNuevo()));
    await backend.withTenant({ tenantId: X }, (tx) =>
      aplicarAccion(
        tx,
        { compraId: id, versionBase: 1, accion: "editar", parametros: { datos: DATOS_B }, usuarioId: ux },
        { transformar: transformarDatos, evaluar: sinHallazgos().evaluar },
      ),
    );
    const filas = await backend.withTenant({ tenantId: X }, (tx) => leerFilasReemplazo(tx, cx.id, DESCARGA, (c) => c));
    const porId = (xs: CompraLeida[], i: string) => xs.find((c) => c.id === i) as (CompraLeida & { datosOficiales?: unknown }) | undefined;
    expect(porId(filas.original, id!)!.datosOficiales).toEqual(DATOS_A);
    expect(porId(filas.vigente, id!)!.datosOficiales).toEqual(DATOS_B);
    expect(porId(filas.original, sinDatos!)).not.toHaveProperty("datosOficiales");
    expect(porId(filas.vigente, sinDatos!)).not.toHaveProperty("datosOficiales");
    // El año de la DAM es texto y las fechas AAAA-MM-DD.
    expect(typeof (porId(filas.vigente, id!)!.datosOficiales as { damAnio: unknown }).damAnio).toBe("string");
  });
});

describe("compras · versiones nuevas llevan los datos nuevos (CA-7)", () => {
  it("la edición (aplicarAccion) crea la versión 2 con los datos nuevos y deja intacta la 1", async () => {
    const [id] = await sembrar(nueva(docNuevo(), DATOS_A));
    await backend.withTenant({ tenantId: X }, (tx) =>
      aplicarAccion(
        tx,
        { compraId: id, versionBase: 1, accion: "editar", parametros: { datos: DATOS_B }, usuarioId: ux },
        { transformar: transformarDatos, evaluar: sinHallazgos().evaluar },
      ),
    );
    expect(await versionesDe(id!)).toEqual([
      { n: 1, accion: "original", ...COLUMNAS(DATOS_A) },
      { n: 2, accion: "editar", ...COLUMNAS(DATOS_B) },
    ]);
  });

  it("crearVersion escribe los datos de `datos.datosOficiales` en la versión nueva", async () => {
    const [id] = await sembrar(nueva(docNuevo()));
    await backend.withTenant({ tenantId: X }, (tx) =>
      crearVersion(
        tx,
        {
          compraId: id,
          versionBase: 1,
          datos: { montos: FACTURA_DG, excluida: false, motivo: null, clasificada: false, datosOficiales: DATOS_A },
          accion: "editar",
          usuarioId: ux,
        },
        { evaluar: sinHallazgos().evaluar },
      ),
    );
    expect(await versionesDe(id!)).toEqual([
      { n: 1, accion: "original", ...NULOS },
      { n: 2, accion: "editar", ...COLUMNAS(DATOS_A) },
    ]);
  });

  it("deshacer restaura los datos nuevos de la versión anterior y rehacer los repone (aunque solo cambien ellos, no los montos)", async () => {
    const [id] = await sembrar(nueva(docNuevo(), DATOS_A));
    const pila = { clienteId: cx.id, periodo: DESCARGA, usuarioId: ux };
    await backend.withTenant({ tenantId: X }, (tx) =>
      aplicarAccion(
        tx,
        { compraId: id, versionBase: 1, accion: "editar", parametros: { datos: DATOS_B }, usuarioId: ux },
        { transformar: transformarDatos, evaluar: sinHallazgos().evaluar },
      ),
    );
    await backend.withTenant({ tenantId: X }, (tx) => deshacer(tx, pila, { evaluar: sinHallazgos().evaluar }));
    expect((await versionesDe(id!)).map((v) => [v.n, v.accion, v.car])).toEqual([
      [1, "original", DATOS_A.car],
      [2, "editar", DATOS_B.car],
      [3, "deshacer", DATOS_A.car],
    ]);
    expect((await versionesDe(id!))[2]).toMatchObject(COLUMNAS(DATOS_A));
    await backend.withTenant({ tenantId: X }, (tx) => rehacer(tx, pila, { evaluar: sinHallazgos().evaluar }));
    const vs = await versionesDe(id!);
    expect(vs[3]).toMatchObject({ n: 4, accion: "rehacer", ...COLUMNAS(DATOS_B) });
  });
});

describe("compras · R-HIS conserva los datos nuevos de la versión 1 en la versión 2 `historial` (CA-7, CA-12)", () => {
  it("la versión 2 consolidada trae los mismos datos nuevos que la 1; una compra sin datos sigue en NULL", async () => {
    const doc = docNuevo();
    const regla = await ec.regla(X, cx, { docNumero: doc, destino: "DNG" });
    const conDatos = nueva(doc, DATOS_A);
    const sinDatos = nueva(doc);
    const e = evaluadorFalso();
    const ids = await worker.withTenant({ tenantId: X }, (tx) =>
      insertarCompras(tx, { clienteId: cx.id, periodo: DESCARGA, propuestaId: propX }, [conDatos, sinDatos], {
        evaluar: e.evaluar,
        historial: (f: CompraLeida) => ({ reglaId: regla, datos: consolidar(f.montos, "DNG") }),
      }),
    );
    expect(await versionesDe(ids[0]!)).toEqual([
      { n: 1, accion: "original", ...COLUMNAS(DATOS_A) },
      { n: 2, accion: "historial", ...COLUMNAS(DATOS_A) },
    ]);
    expect(await versionesDe(ids[1]!)).toEqual([
      { n: 1, accion: "original", ...NULOS },
      { n: 2, accion: "historial", ...NULOS },
    ]);
  });
});

// =================================================================================================
const SQL_VENTA = `select fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero,
  nombre_contraparte from venta where cliente_id = $1 and numero = $2`;
const DATOS_V = {
  fechaVencimiento: "2026-11-05",
  modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" },
  nombreContraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};
const COLUMNAS_V = {
  fecha_vencimiento: "2026-11-05",
  mod_fecha: "2026-10-01",
  mod_tipo: "01",
  mod_serie: "F001",
  mod_numero: "9",
  nombre_contraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};
const NULOS_V = { fecha_vencimiento: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, nombre_contraparte: null };

const ventaNueva = (numero: string, datos?: Datos) => ({
  clave: `01|F001|${numero}`,
  tipo: "01",
  serie: "F001",
  numero,
  fecha: "2026-10-05",
  tipoDocContraparte: "6",
  docContraparte: "20700000096",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  // 060a: los componentes son obligatorios en `VentaNueva`.
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  exportacion: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
  ...(datos === undefined ? {} : { datosOficiales: datos }),
});

describe("ventas · insertarVentas y alta manual guardan y leen los datos nuevos (CA-7)", () => {
  it("insertarVentas (worker): con datos, sin datos (NULL) y parciales", async () => {
    const [a, b, c] = [siguiente(), siguiente(), siguiente()];
    await worker.withTenant({ tenantId: X }, (tx) =>
      insertarVentas(tx, { clienteId: cx.id, periodo: DESCARGA, propuestaId: propVentas }, [
        ventaNueva(a, DATOS_V),
        ventaNueva(b),
        ventaNueva(c, { nombreContraparte: "SOLO NOMBRE" }),
      ]),
    );
    expect((await admin.query(SQL_VENTA, [cx.id, a])).rows).toEqual([COLUMNAS_V]);
    expect((await admin.query(SQL_VENTA, [cx.id, b])).rows).toEqual([NULOS_V]);
    expect((await admin.query(SQL_VENTA, [cx.id, c])).rows).toEqual([{ ...NULOS_V, nombre_contraparte: "SOLO NOMBRE" }]);
  });

  it("leerFilasVentas devuelve `datosOficiales` (y no la propiedad si todo es NULL)", async () => {
    const [a, b] = [siguiente(), siguiente()];
    await worker.withTenant({ tenantId: X }, (tx) =>
      insertarVentas(tx, { clienteId: cx.id, periodo: DESCARGA, propuestaId: propVentas }, [ventaNueva(a, DATOS_V), ventaNueva(b)]),
    );
    const filas = await backend.withTenant({ tenantId: X }, (tx) => leerFilasVentas(tx, cx.id, DESCARGA));
    const fa = filas.find((f) => f.numero === a)!;
    const fb = filas.find((f) => f.numero === b)!;
    expect(fa.datosOficiales).toEqual(DATOS_V);
    expect(fa.datosOficiales).not.toHaveProperty("car");
    expect(fa.datosOficiales).not.toHaveProperty("damAnio");
    expect(fb).not.toHaveProperty("datosOficiales");
  });

  it("crearVentaManual (backend) guarda los datos nuevos del alta y los devuelve", async () => {
    const n = siguiente();
    const v = await backend.withTenant({ tenantId: X }, (tx) =>
      crearVentaManual(tx, { clienteId: cx.id, periodo: DESCARGA, creadaPor: ux, ...ventaNueva(n, DATOS_V) }),
    );
    expect(v.datosOficiales).toEqual(DATOS_V);
    expect((await admin.query(SQL_VENTA, [cx.id, n])).rows).toEqual([COLUMNAS_V]);
  });

  it("crearVentaManual sin datos nuevos: NULL y sin propiedad (CA-12)", async () => {
    const n = siguiente();
    const v = await backend.withTenant({ tenantId: X }, (tx) =>
      crearVentaManual(tx, { clienteId: cx.id, periodo: DESCARGA, creadaPor: ux, ...ventaNueva(n) }),
    );
    expect(v).not.toHaveProperty("datosOficiales");
    expect((await admin.query(SQL_VENTA, [cx.id, n])).rows).toEqual([NULOS_V]);
  });
});
