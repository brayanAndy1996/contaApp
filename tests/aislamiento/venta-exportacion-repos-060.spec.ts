// Spec 060a · T6 (rojo hasta T7). Cada monto en su columna al insertar, agregar, corregir, volver, listar, reemplazar y sumar en
// la prorrata, desde `packages/db` (R-1, R-6, R-7; CA-1, CA-3, CA-7; plan 060a). Datos inventados; montos como cadenas.
//
// CONTRATO que fijan:
//   VentaNueva y VentaFila suman `descuentoBase`, `descuentoIgv`, `exportacion`, `baseIvap`, `ivap` (cadenas, obligatorios) y
//   `valorFob`, `opGratuitas` (cadena o sin dato). `datos` de las versiones (`montos`) lleva los 12 componentes y el total.
//   leerExistentes: los 5 van en `campos` solo si no son 0.00; FOB y gratuitas, nunca; `modFecha` (AAAA-MM-DD) va fuera de `campos`.
//   aplicarComplemento: `modFecha` de cada fila llega a `planificar`.
//   leerTotalesVentasProrrata: `pen` y cada entrada de `usd` suman `descuentoBase` y `descuentoIgv`, aparte; ni exportación ni IVAP.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import {
  corregirVenta,
  crearVentaManual,
  excluirVenta,
  leerExistentes,
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerFilaVenta,
  leerTotalesVentasProrrata,
  leerVersionesVenta,
  listarVentas,
  ponerVentaEnCero,
  volverVentaAlOriginal,
  type Montos,
} from "./venta-version-soporte";
import { claveDe, EscenarioVentas, MONTOS_CERO, PERIODO } from "./ventas-soporte";

/** Doce componentes distintos: si uno cae en la columna de otro, se nota. */
const DOCE: Montos = {
  baseGravada: "1000.00",
  igv: "180.00",
  descuentoBase: "-100.00",
  descuentoIgv: "-18.00",
  exportacion: "2000.00",
  exonerada: "300.00",
  inafecta: "40.00",
  isc: "5.00",
  baseIvap: "500.00",
  ivap: "20.00",
  icbper: "0.50",
  otros: "3.00",
  total: "3930.50",
};
const OTROS: Montos = {
  baseGravada: "1100.00",
  igv: "198.00",
  descuentoBase: "-110.00",
  descuentoIgv: "-19.80",
  exportacion: "2500.00",
  exonerada: "310.00",
  inafecta: "41.00",
  isc: "6.00",
  baseIvap: "600.00",
  ivap: "24.00",
  icbper: "1.00",
  otros: "4.00",
  total: "4654.20",
};
const CERO: Montos = { ...MONTOS_CERO };
const montos = (m: Partial<Montos>): Montos => ({ ...CERO, ...m });
const INFORMATIVOS = { valorFob: "1950.25", opGratuitas: "75.10" };
const NUEVOS_NOMBRES = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"] as const;

const COLUMNAS: [keyof Montos, string][] = [
  ["baseGravada", "base_gravada"],
  ["igv", "igv"],
  ["descuentoBase", "descuento_base"],
  ["descuentoIgv", "descuento_igv"],
  ["exportacion", "exportacion"],
  ["exonerada", "exonerada"],
  ["inafecta", "inafecta"],
  ["isc", "isc"],
  ["baseIvap", "base_ivap"],
  ["ivap", "ivap"],
  ["icbper", "icbper"],
  ["otros", "otros"],
  ["total", "total"],
];
const SELECT = COLUMNAS.map(([api, bd]) => `${bd}::text as "${api}"`).join(", ");

type Fila = Montos & {
  id: string;
  numero: string;
  version: number;
  corregida: boolean;
  valorFob?: string | null;
  opGratuitas?: string | null;
};
const soloMontos = (f: unknown): Montos =>
  Object.fromEntries(COLUMNAS.map(([api]) => [api, (f as Record<string, string>)[api]])) as Montos;
const informativos = (f: Fila) => ({ valorFob: f.valorFob ?? null, opGratuitas: f.opGratuitas ?? null });

type Campos = Record<string, string>;
/** Lo que ve `planificar`: lo guardado y lo recibido. */
interface Comparada {
  clave: string;
  campos: Campos;
  modFecha?: string;
}
interface Complementable {
  clave: string;
  campos: Campos;
  modFecha?: string;
  datos: unknown;
}
const prepararFilaVenta = (f: Record<string, unknown>, clave: string) =>
  exportado<(f: unknown, clave: string) => Complementable>("prepararFilaVenta")(f, clave);
const hashContenido = (libro: string, periodo: string, filas: unknown[]) =>
  exportado<(libro: string, periodo: string, filas: unknown[]) => string>("hashContenido")(libro, periodo, filas);
const insertarVentas = (tx: Tx, ctx: Record<string, string>, v: unknown[]) =>
  exportado<(tx: Tx, ctx: unknown, v: unknown[]) => Promise<void>>("insertarVentas")(tx, ctx, v);
const aplicarComplemento = (tx: Tx, e: Record<string, unknown>) =>
  exportado<(tx: Tx, e: unknown) => Promise<unknown>>("aplicarComplemento")(tx, e);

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
  backend = crearDb("contapp_backend", 4);
  worker = crearDb("contapp_worker", 2);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: ux }, fn);
const comoWorker = <T>(fn: (tx: Tx) => Promise<T>) => worker.withTenant({ tenantId: X }, fn);

const nueva = (numero: string, m: Montos, o: Record<string, unknown> = {}) => ({
  clave: claveDe("01", "F001", numero),
  tipo: "01",
  serie: "F001",
  numero,
  fecha: "2026-10-05",
  tipoDocContraparte: "6",
  docContraparte: "20700000096",
  moneda: "PEN",
  tipoCambio: null,
  valorFob: null,
  opGratuitas: null,
  ...m,
  ...o,
});

/** Inserta como el worker y devuelve el id de cada número. */
async function insertar(c: ClientePrueba, filas: ReturnType<typeof nueva>[]): Promise<string[]> {
  const propuestaId = await ec.propuesta(X, c, { nuevas: filas.length });
  await comoWorker((tx) => insertarVentas(tx, { clienteId: c.id, periodo: PERIODO, propuestaId }, filas));
  const r = await admin.query("select id, numero from venta where cliente_id = $1", [c.id]);
  return filas.map((f) => r.rows.find((x) => x.numero === f.numero)!.id as string);
}

const enVenta = async (id: string) =>
  (await admin.query(`select ${SELECT}, valor_fob::text as "valorFob", op_gratuitas::text as "opGratuitas" from venta where id = $1`, [id]))
    .rows[0];
const enVersiones = async (id: string) =>
  (await admin.query(`select n, ${SELECT} from venta_version where venta_id = $1 order by n`, [id])).rows;

const datosDe = (c: ClientePrueba, ventaId: string, versionBase = 1) => ({
  clienteId: c.id,
  periodo: PERIODO,
  ventaId,
  versionBase,
  usuarioId: ux,
});
const leer = async (c: ClientePrueba, id: string) => (await comoX((tx) => leerFilaVenta(tx, c.id, PERIODO, id))) as unknown as Fila;

// =================================================================================================
describe("insertar y leer: cada monto en su columna", () => {
  it("insertarVentas (worker) guarda los 13 y los dos informativos; sin ellos, NULL", async () => {
    const c = await ec.cliente(X);
    const [con, sin] = await insertar(c, [nueva("1", DOCE, INFORMATIVOS), nueva("2", montos({ exonerada: "300.00", total: "300.00" }))]);
    expect(await enVenta(con!)).toEqual({ ...DOCE, ...INFORMATIVOS });
    expect(await enVenta(sin!)).toEqual({ ...montos({ exonerada: "300.00", total: "300.00" }), valorFob: null, opGratuitas: null });
  });

  it("grilla, lista entera, por id y archivo devuelven los 13 y los informativos", async () => {
    const c = await ec.cliente(X);
    const [id] = await insertar(c, [nueva("1", DOCE, INFORMATIVOS)]);
    const porId = await leer(c, id!);
    const lista = await comoX((tx) => listarVentas(tx, c.id, PERIODO, { pagina: 1, tamano: 50 }));
    const todas = await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO));
    const archivo = await comoWorker((tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
    for (const f of [porId, lista.filas[0], todas[0], archivo.original[0], archivo.vigente[0]] as unknown as Fila[]) {
      expect(soloMontos(f)).toEqual(DOCE);
      expect(informativos(f)).toEqual(INFORMATIVOS);
    }
  });

  it("sin dato, FOB y gratuitas no se leen como 0.00", async () => {
    const c = await ec.cliente(X);
    const [id] = await insertar(c, [nueva("1", DOCE)]);
    const f = await leer(c, id!);
    expect(soloMontos(f)).toEqual(DOCE);
    expect(informativos(f)).toEqual({ valorFob: null, opGratuitas: null });
  });

  it("crearVentaManual guarda y devuelve los 13", async () => {
    const c = await ec.cliente(X);
    const f = (await comoX((tx) =>
      crearVentaManual(tx, { ...nueva("7", DOCE), clienteId: c.id, periodo: PERIODO, creadaPor: ux }),
    )) as unknown as Fila;
    expect(soloMontos(f)).toEqual(DOCE);
    expect(await enVenta(f.id)).toEqual({ ...DOCE, valorFob: null, opGratuitas: null });
  });
});

// =================================================================================================
describe("corregir, poner en 0.00 y volver (CA-3)", () => {
  it("la versión 2 guarda los 13 en sus columnas; `venta` no cambia y las lecturas dan lo vigente", async () => {
    const c = await ec.cliente(X);
    const [id] = await insertar(c, [nueva("1", DOCE, INFORMATIVOS)]);
    await comoX((tx) => corregirVenta(tx, { ...datosDe(c, id!), montos: OTROS }));
    expect(await enVenta(id!)).toEqual({ ...DOCE, ...INFORMATIVOS });
    expect(await enVersiones(id!)).toEqual([{ n: 2, ...OTROS }]);
    const f = await leer(c, id!);
    expect(soloMontos(f)).toEqual(OTROS);
    expect(informativos(f)).toEqual(INFORMATIVOS);
    expect([f.version, f.corregida]).toEqual([2, true]);
    const archivo = await comoWorker((tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
    expect(soloMontos(archivo.original[0])).toEqual(DOCE);
    expect(soloMontos(archivo.vigente[0])).toEqual(OTROS);
    expect(soloMontos((await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO)))[0])).toEqual(OTROS);
  });

  it.each(NUEVOS_NOMBRES)("cambiar solo %s ya cuenta como corregida", async (campo) => {
    const c = await ec.cliente(X);
    const m: Montos = { ...DOCE, [campo]: "7.00" };
    const suma = COLUMNAS.filter(([api]) => api !== "total").reduce((a, [api]) => a + BigInt(m[api].replace(".", "")), 0n);
    m.total = `${suma / 100n}.${String(suma % 100n).padStart(2, "0")}`;
    // La original ya trae ese total (una del SIRE puede no cuadrar): la única columna que difiere es `campo`.
    const [id] = await insertar(c, [nueva("1", { ...DOCE, total: m.total })]);
    await comoX((tx) => corregirVenta(tx, { ...datosDe(c, id!), montos: m }));
    const f = await leer(c, id!);
    expect(soloMontos(f)).toEqual(m);
    expect(f.corregida).toBe(true);
  });

  it("CA-3: F001-2 de exportación 2000.00 a 2500.00 y de vuelta", async () => {
    const c = await ec.cliente(X);
    const original = montos({ exportacion: "2000.00", total: "2000.00" });
    const [id] = await insertar(c, [nueva("2", original)]);
    await comoX((tx) => corregirVenta(tx, { ...datosDe(c, id!), montos: montos({ exportacion: "2500.00", total: "2500.00" }) }));
    expect(await leer(c, id!)).toMatchObject({ exportacion: "2500.00", total: "2500.00", inafecta: "0.00", corregida: true });
    await comoX((tx) => volverVentaAlOriginal(tx, datosDe(c, id!, 2)));
    expect(await leer(c, id!)).toMatchObject({ ...original, version: 3, corregida: false });
  });

  it("en 0.00 caen los 13; volver al original los repone y el historial los trae completos", async () => {
    const c = await ec.cliente(X);
    const [id] = await insertar(c, [nueva("1", DOCE, INFORMATIVOS)]);
    await comoX((tx) => ponerVentaEnCero(tx, datosDe(c, id!)));
    const enCero = await leer(c, id!);
    expect(soloMontos(enCero)).toEqual(CERO);
    expect(informativos(enCero)).toEqual(INFORMATIVOS);
    await comoX((tx) => volverVentaAlOriginal(tx, datosDe(c, id!, 2)));
    expect(await enVersiones(id!)).toEqual([
      { n: 2, ...CERO },
      { n: 3, ...DOCE },
    ]);
    const h = await comoX((tx) => leerVersionesVenta(tx, c.id, PERIODO, id!));
    expect(h.map((v) => soloMontos(v.montos))).toEqual([DOCE, CERO, DOCE]);
  });
});

// =================================================================================================
describe("lo recibido y lo ya guardado (CA-7)", () => {
  const legible = (numero: string, o: Record<string, unknown> = {}) => ({
    tipo: "01",
    serie: "F001",
    numero,
    tipoDocContraparte: "6",
    docContraparte: "20700000096",
    fechaEmision: "2026-10-05",
    moneda: "PEN",
    ...DOCE,
    ...INFORMATIVOS,
    ...o,
  });
  const modificado = { fecha: "2026-09-10", tipo: "01", serie: "F001", numero: "90" };

  it("aplicarComplemento: cada monto de lo recibido llega a su columna y `modFecha` llega a la comparación", async () => {
    const c = await ec.cliente(X);
    const filas = [
      prepararFilaVenta(legible("1"), claveDe("01", "F001", "1")),
      prepararFilaVenta(legible("2", { tipo: "07", datosOficiales: { modificado } }), claveDe("07", "F001", "2")),
    ];
    const correr = async () => {
      const vistas: { existentes: Comparada[]; recibidas: Comparada[] } = { existentes: [], recibidas: [] };
      await comoX((tx) =>
        aplicarComplemento(tx, {
          clienteId: c.id,
          periodo: PERIODO,
          libro: "ventas",
          fuente: "api",
          hash: "b".repeat(64),
          usuarioId: ux,
          trabajoId: null,
          filas,
          leerExistentes: (t: Tx) => leerExistentes(t, c.id, PERIODO),
          planificar: (existentes: Comparada[], recibidas: Comparada[]) => {
            vistas.existentes = existentes;
            vistas.recibidas = recibidas;
            const ya = new Set(existentes.map((e) => e.clave));
            return { nuevas: recibidas.map((r) => r.clave).filter((k) => !ya.has(k)), iguales: ya.size, distintas: [] };
          },
          insertar: (t: Tx, propuestaId: string, nuevas: Complementable[]) =>
            insertarVentas(t, { clienteId: c.id, periodo: PERIODO, propuestaId }, nuevas.map((f) => f.datos)),
        }),
      );
      return vistas;
    };

    const primera = await correr();
    expect(primera.recibidas.map((r) => r.modFecha ?? null)).toEqual([null, "2026-09-10"]);
    expect(primera.recibidas.every((r) => !("modFecha" in r.campos))).toBe(true);
    const ids = (await admin.query("select id from venta where cliente_id = $1 order by numero", [c.id])).rows.map((r) => r.id);
    for (const id of ids) expect(await enVenta(id)).toEqual({ ...DOCE, ...INFORMATIVOS });

    const segunda = await correr();
    expect(segunda.existentes.map((e) => [e.clave, e.modFecha ?? null])).toEqual([
      [claveDe("01", "F001", "1"), null],
      [claveDe("07", "F001", "2"), "2026-09-10"],
    ]);
  });

  it("leerExistentes: los 5 en `campos` solo si no son 0.00; FOB y gratuitas, nunca", async () => {
    const c = await ec.cliente(X);
    await insertar(c, [nueva("1", DOCE, INFORMATIVOS), nueva("2", montos({ baseGravada: "100.00", igv: "18.00", total: "118.00" }))]);
    const [conNuevos, sinNuevos] = await comoX((tx) => leerExistentes(tx, c.id, PERIODO));
    expect(conNuevos!.campos).toMatchObject(DOCE);
    expect(sinNuevos!.campos).toMatchObject({ baseGravada: "100.00", exonerada: "0.00", total: "118.00" });
    for (const k of NUEVOS_NOMBRES) expect(sinNuevos!.campos, k).not.toHaveProperty(k);
    for (const e of [conNuevos!, sinNuevos!]) {
      for (const k of ["valorFob", "opGratuitas", "modFecha"]) expect(e.campos, k).not.toHaveProperty(k);
    }
  });

  it("volver a recibir lo mismo da los mismos `campos` que lo guardado, también con celdas en 0.00", async () => {
    const c = await ec.cliente(X);
    const exportada = montos({ exportacion: "2000.00", total: "2000.00" });
    const fila = legible("2", { ...exportada });
    const recibida = prepararFilaVenta(fila, claveDe("01", "F001", "2"));
    await insertar(c, [recibida.datos as ReturnType<typeof nueva>]);
    const [e] = await comoX((tx) => leerExistentes(tx, c.id, PERIODO));
    const { fecha, ...campos } = e!.campos as Campos;
    expect({ fechaEmision: fecha, ...campos }).toEqual(recibida.campos);
    expect(recibida.campos).toHaveProperty("exportacion", "2000.00");
    expect(recibida.campos).not.toHaveProperty("ivap");
  });

  it("`propuesta.hash` de un periodo sin columnas nuevas, igual que antes de 0116", () => {
    // Calculado con el código anterior a la 060a: no se recalcula.
    const CONGELADO = "2b5eb51a891d698687e75e728719956b235485860d906b671d3916cd9676259d";
    const viejo = {
      docContraparte: "20700000096",
      tipoDocContraparte: "6",
      fechaEmision: "2026-10-05",
      moneda: "PEN",
      ...CERO,
    };
    const filas = [
      { ...viejo, tipo: "01", serie: "F001", numero: "1", baseGravada: "1000.00", igv: "180.00", total: "1180.00" },
      { ...viejo, tipo: "03", serie: "B001", numero: "1", exonerada: "300.00", total: "300.00" },
      { ...viejo, tipo: "07", serie: "FC01", numero: "1", baseGravada: "-100.00", igv: "-18.00", total: "-118.00" },
      { ...viejo, tipo: "01", serie: "F001", numero: "4", moneda: "USD", tipoCambio: "3.3", baseGravada: "0.15", igv: "0.03", total: "0.18" },
    ];
    const paraHash = filas.map((f) => ({
      tipo: f.tipo,
      serie: f.serie,
      numero: f.numero,
      campos: prepararFilaVenta(f, claveDe(f.tipo, f.serie, f.numero)).campos,
    }));
    expect(hashContenido("ventas", PERIODO, paraHash)).toBe(CONGELADO);
  });
});

// =================================================================================================
describe("prorrata: los descuentos aparte, sin exportación ni IVAP (R-7)", () => {
  const CEROS = { baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00" };
  const totales = async (c: ClientePrueba, tenantId = X) =>
    (await backend.withTenant({ tenantId }, (tx) => leerTotalesVentasProrrata(tx, c.id, [PERIODO])))[0] as unknown as {
      pen: Record<string, string>;
      usd: Record<string, string | null>[];
    };

  it("suma cada columna en la suya; la excluida no suma y lo corregido sí", async () => {
    const c = await ec.cliente(X);
    const [doce, excluida] = await insertar(c, [
      nueva("1", DOCE),
      nueva("2", OTROS),
      nueva("3", DOCE, { moneda: "USD", tipoCambio: "3.750" }),
    ]).then(([a, b]) => [a!, b!]);
    await comoX((tx) => excluirVenta(tx, { clienteId: c.id, periodo: PERIODO, ventaId: excluida!, motivo: "Prueba", usuarioId: ux }));

    const PEN = { baseGravada: "1000.00", igv: "180.00", exonerada: "300.00", inafecta: "40.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" };
    const antes = await totales(c);
    expect(antes.pen).toEqual(PEN);
    // 072 corte 2: cada fila USD lleva además su origen y su marca (`moneda` es opcional: estas filas son siempre USD).
    expect(antes.usd.map((f) => ({ ...f, moneda: undefined }))).toEqual([
      { ...PEN, tipoCambio: "3.750", origen: "sire", monedaMontos: null },
    ]);

    await comoX((tx) => corregirVenta(tx, { ...datosDe(c, doce!), montos: OTROS }));
    expect((await totales(c)).pen).toEqual({
      baseGravada: "1100.00",
      igv: "198.00",
      exonerada: "310.00",
      inafecta: "41.00",
      descuentoBase: "-110.00",
      descuentoIgv: "-19.80",
    });
  });

  it("los descuentos de varias ventas se suman, con centavos exactos; otro estudio ve ceros", async () => {
    const c = await ec.cliente(X);
    await insertar(c, [
      nueva("1", montos({ descuentoBase: "-0.10", descuentoIgv: "-0.01", total: "-0.11" })),
      nueva("2", montos({ descuentoBase: "-0.20", descuentoIgv: "-0.02", total: "-0.22" })),
    ]);
    expect((await totales(c)).pen).toEqual({ ...CEROS, descuentoBase: "-0.30", descuentoIgv: "-0.03" });
    expect((await totales(c, Y)).pen).toEqual(CEROS);
  });
});
