// Spec 059b · C3 (rojo). Corregir, poner en 0.00 y volver al original desde `packages/db`, y qué montos ve cada lectura
// (R-7 a R-11; CA-6, CA-8 a CA-10; casos boleta 291, mixta 21.48/1.61, redondeo USD y venta con ISC). Contrato en
// `venta-version-soporte.ts`. Datos sintéticos; montos como cadenas.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codigoRepo } from "./archivos-soporte";
import { abrirAdmin } from "./auth-soporte";
import { barrera } from "./compras-soporte";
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
  quitarVentaManual,
  restaurarVenta,
  volverVentaAlOriginal,
  type DatosVersionVenta,
  type Montos,
  type VentaLeida,
} from "./venta-version-soporte";
import { claveDe, contar, EscenarioVentas, MONTOS_CERO, NUEVOS, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const RECHAZADA = ["23505", "23514"];

let admin: Pool;
let ec: EscenarioVentas;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;
let ux2: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioVentas(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  ux2 = (await ec.miembro(X, "contador")).id;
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

/** Los 13 montos (060a) a partir de los que no son 0.00. */
const montos = (m: Partial<Montos>): Montos => ({ ...MONTOS_CERO, ...m });
const F10 = montos({ baseGravada: "1000.00", igv: "180.00", total: "1180.00" });
const F11 = montos({ baseGravada: "200.00", igv: "36.00", total: "236.00" });
const F12 = montos({ baseGravada: "500.00", igv: "90.00", total: "590.00" });
const B20 = montos({ exonerada: "300.00", total: "300.00" });
const F12_CORREGIDA = montos({ baseGravada: "550.00", igv: "99.00", total: "649.00" });
const CERO = montos({});

const soloMontos = (v: VentaLeida | Montos): Montos =>
  Object.fromEntries(Object.keys(MONTOS_CERO).map((k) => [k, v[k as keyof Montos]])) as Montos;

const datos = (c: ClientePrueba, ventaId: string, versionBase = 1, usuarioId = ux): DatosVersionVenta => ({
  clienteId: c.id,
  periodo: PERIODO,
  ventaId,
  versionBase,
  usuarioId,
});
const corregir = (c: ClientePrueba, id: string, m: Montos, base = 1, usuarioId = ux) =>
  comoX((tx) => corregirVenta(tx, { ...datos(c, id, base, usuarioId), montos: m }));
const aCero = (c: ClientePrueba, id: string, base = 1) => comoX((tx) => ponerVentaEnCero(tx, datos(c, id, base)));
const volver = (c: ClientePrueba, id: string, base: number) => comoX((tx) => volverVentaAlOriginal(tx, datos(c, id, base)));
const leer = async (c: ClientePrueba, id: string) => (await comoX((tx) => leerFilaVenta(tx, c.id, PERIODO, id)))!;
const historial = (c: ClientePrueba, id: string) => comoX((tx) => leerVersionesVenta(tx, c.id, PERIODO, id));
const excluir = (c: ClientePrueba, ventaId: string) =>
  comoX((tx) => excluirVenta(tx, { clienteId: c.id, periodo: PERIODO, ventaId, motivo: "Prueba", usuarioId: ux }));

const versiones = (ventaId: string) => contar(admin, "venta_version", "venta_id = $1", [ventaId]);
const filaVenta = async (id: string) => (await admin.query("select to_jsonb(v) as f from venta v where id = $1", [id])).rows[0]?.f;

let n = 100;
const venta = (c: ClientePrueba, m: Montos, o: OpcionesVenta = {}) =>
  ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++n), montos: m, ...o });

/** El periodo 202610 de la spec. */
async function periodoSpec() {
  const c = await ec.cliente(X);
  const f10 = await ec.venta(X, c, { tipo: "01", serie: "F001", numero: "10", montos: F10 });
  const f11 = await ec.venta(X, c, { tipo: "01", serie: "F001", numero: "11", montos: F11 });
  const f12 = await ec.venta(X, c, { tipo: "01", serie: "F001", numero: "12", montos: F12 });
  const b20 = await ec.venta(X, c, { tipo: "03", serie: "B001", numero: "20", montos: B20 });
  return { c, f10, f11, f12, b20 };
}

const sumas = (filas: VentaLeida[]) => {
  // En céntimos; solo sumas positivas.
  const suma = (k: keyof Montos) => {
    const c = filas.reduce((a, f) => a + BigInt(f[k].replace(".", "")), 0n);
    return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
  };
  return { baseGravada: suma("baseGravada"), igv: suma("igv"), exonerada: suma("exonerada"), total: suma("total") };
};

// =================================================================================================
describe("sin versiones, todo sale como hoy", () => {
  it("versión 1 y no corregida en todas las lecturas, también en la que devuelve agregar a mano", async () => {
    const { c, f12 } = await periodoSpec();
    const esperada = { ...F12, version: 1, corregida: false };
    expect(await leer(c, f12)).toMatchObject(esperada);
    const lista = await comoX((tx) => listarVentas(tx, c.id, PERIODO, { pagina: 1, tamano: 50 }));
    expect(lista.filas.map((f) => [f.version, f.corregida])).toEqual(Array(4).fill([1, false]));
    expect((await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO))).find((f) => f.id === f12)).toMatchObject(esperada);

    const manual = await comoX((tx) =>
      crearVentaManual(tx, {
        ...F12,
        clienteId: c.id,
        periodo: PERIODO,
        creadaPor: ux,
        clave: claveDe("03", "B001", "900"),
        tipo: "03",
        serie: "B001",
        numero: "900",
        fecha: "2026-10-05",
        tipoDocContraparte: "0",
        docContraparte: "-",
        moneda: "PEN",
        tipoCambio: null,
      }),
    );
    expect(manual).toMatchObject(esperada);
  });
});

// =================================================================================================
describe("corregir (CA-6, CA-9)", () => {
  it("guarda la versión 2 sin tocar `venta`; las lecturas dan lo vigente", async () => {
    const { c, f10, f12 } = await periodoSpec();
    const antes = await filaVenta(f12);

    await corregir(c, f12, F12_CORREGIDA);

    expect(await filaVenta(f12)).toEqual(antes);
    expect(await versiones(f12)).toBe(1);
    expect(await leer(c, f12)).toMatchObject({ ...F12_CORREGIDA, version: 2, corregida: true });
    expect(await leer(c, f10)).toMatchObject({ ...F10, version: 1, corregida: false });
    const todas = await comoX((tx) => leerFilasVentas(tx, c.id, PERIODO));
    expect(todas).toHaveLength(4);
    expect(sumas(todas)).toEqual({ baseGravada: "1750.00", igv: "315.00", exonerada: "300.00", total: "2365.00" });
  });

  it("la grilla pagina, filtra por monto y cuenta con el total vigente", async () => {
    const { c, f12 } = await periodoSpec();
    await corregir(c, f12, F12_CORREGIDA);
    const listar = (f: Record<string, unknown>) =>
      comoX((tx) => listarVentas(tx, c.id, PERIODO, { pagina: 1, tamano: 50, ...f }));

    const dentro = await listar({ min: "600", max: "700" });
    expect([dentro.total, dentro.filas.map((f) => f.id)]).toEqual([1, [f12]]);
    expect(dentro.filas[0]).toMatchObject({ ...F12_CORREGIDA, version: 2, corregida: true });
    const fuera = await listar({ min: "590", max: "590" });
    expect([fuera.total, fuera.filas]).toEqual([0, []]);
    const hasta = await listar({ max: "600" });
    expect([hasta.total, hasta.filas.map((f) => f.numero).sort()]).toEqual([2, ["11", "20"]]);
    const porPagina = await listar({ tamano: 10, pagina: 1 });
    expect(porPagina.total).toBe(4);
    expect(porPagina.filas).toHaveLength(4);
  });

  it("el archivo: `original` con lo de `venta` y `vigente` con lo corregido, también para el worker", async () => {
    const { c, f12 } = await periodoSpec();
    await corregir(c, f12, F12_CORREGIDA);
    for (const db of [backend, worker]) {
      const r = await db.withTenant({ tenantId: X }, (tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
      expect(r.original.find((v) => v.id === f12)).toMatchObject({ ...F12, version: 1, corregida: false, exclusion: null });
      expect(r.vigente.find((v) => v.id === f12)).toMatchObject({ ...F12_CORREGIDA, version: 2, corregida: true });
      expect([r.original.length, r.vigente.length]).toEqual([4, 4]);
    }
  });

  it("descargar de nuevo compara con el original (CA-9)", async () => {
    const { c, f12 } = await periodoSpec();
    await corregir(c, f12, F12_CORREGIDA);
    const existentes = await comoX((tx) => leerExistentes(tx, c.id, PERIODO));
    // 060a: en `campos` no viaja un componente nuevo en 0.00 (CA-7), así que se quitan de lo esperado.
    const deSiempre = Object.fromEntries(Object.entries(F12).filter(([k]) => !NUEVOS.some(([api]) => api === k)));
    expect(existentes.find((e) => e.clave === claveDe("01", "F001", "12"))!.campos).toMatchObject(deSiempre);
  });

  it("la prorrata suma lo vigente; una corregida y excluida no suma, y restaurada vuelve corregida", async () => {
    const { c, f12 } = await periodoSpec();
    const totales = async () => (await comoX((tx) => leerTotalesVentasProrrata(tx, c.id, [PERIODO])))[0]!.pen;
    await corregir(c, f12, F12_CORREGIDA);
    expect(await totales()).toMatchObject({ baseGravada: "1750.00", igv: "315.00", exonerada: "300.00", inafecta: "0.00" });

    await excluir(c, f12);
    expect(await totales()).toMatchObject({ baseGravada: "1200.00", igv: "216.00" });
    expect(await leer(c, f12)).toMatchObject({ ...F12_CORREGIDA, version: 2, corregida: true });
    const excluida = await comoX((tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
    expect(excluida.vigente.find((v) => v.id === f12)).toMatchObject({ ...F12_CORREGIDA, corregida: true });
    expect(excluida.vigente.find((v) => v.id === f12)!.exclusion).not.toBeNull();

    await comoX((tx) => restaurarVenta(tx, f12, ux));
    expect(await totales()).toMatchObject({ baseGravada: "1750.00", igv: "315.00" });
  });

  it("otro estudio no ve la corrección ni el historial", async () => {
    const { c, f12 } = await periodoSpec();
    await corregir(c, f12, F12_CORREGIDA);
    expect(await comoY((tx) => leerFilaVenta(tx, c.id, PERIODO, f12))).toBeNull();
    expect(await comoY((tx) => leerFilasVentas(tx, c.id, PERIODO))).toEqual([]);
    expect(await comoY((tx) => leerVersionesVenta(tx, c.id, PERIODO, f12))).toEqual([]);
  });
});

// =================================================================================================
describe("poner en 0.00, volver al original e historial (R-9, CA-8)", () => {
  it("F001-10: en 0.00 sigue en el periodo y en el archivo; volver da 1180.00 y 3 versiones", async () => {
    const { c, f10 } = await periodoSpec();
    await aCero(c, f10);
    expect(await leer(c, f10)).toMatchObject({ ...CERO, version: 2, corregida: true });
    const archivo = await comoX((tx) => leerFilasReemplazoVentas(tx, c.id, PERIODO, (v) => v));
    expect(archivo.vigente).toHaveLength(4);
    expect(archivo.vigente.find((v) => v.id === f10)).toMatchObject({ ...CERO, exclusion: null });

    await comoX((tx) => volverVentaAlOriginal(tx, datos(c, f10, 2, ux2)));
    expect(await leer(c, f10)).toMatchObject({ ...F10, version: 3, corregida: false });

    const h = await historial(c, f10);
    expect(h.map((v) => [v.n, v.accion, v.usuarioId])).toEqual([
      [1, "original", null],
      [2, "cero", ux],
      [3, "original", ux2],
    ]);
    expect(h.map((v) => soloMontos(v.montos))).toEqual([F10, CERO, F10]);
    for (const v of h) expect(v.creadaEn).toBeInstanceOf(Date);
  });

  it("sin versiones, el historial es la 1; en una agregada a mano, con quién la agregó", async () => {
    const c = await ec.cliente(X);
    const sire = await venta(c, F12);
    const manual = await venta(c, F12, { origen: "manual" });
    expect(await historial(c, sire)).toMatchObject([{ n: 1, accion: "original", usuarioId: null, montos: F12 }]);
    expect(await historial(c, manual)).toMatchObject([{ n: 1, accion: "original", usuarioId: ux, montos: F12 }]);
  });

  it("volver al original es exacto aunque su total no cuadre", async () => {
    const c = await ec.cliente(X);
    const descuadrada = montos({ baseGravada: "100.00", igv: "18.00", total: "119.00" });
    const v = await venta(c, descuadrada);
    await corregir(c, v, montos({ baseGravada: "100.00", igv: "18.00", total: "118.00" }));
    expect(await leer(c, v)).toMatchObject({ total: "118.00", corregida: true });
    await volver(c, v, 2);
    expect(await leer(c, v)).toMatchObject({ ...descuadrada, version: 3, corregida: false });
  });

  it("«corregida» compara los montos, no cuenta versiones: a mano hasta el original, o 0.00 sobre una ya en 0.00", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12);
    await corregir(c, v, F12_CORREGIDA);
    await corregir(c, v, F12, 2);
    expect(await leer(c, v)).toMatchObject({ ...F12, version: 3, corregida: false });
    const nula = await venta(c, CERO);
    await aCero(c, nula);
    expect(await leer(c, nula)).toMatchObject({ version: 2, corregida: false });
  });

  it("vigente es la de mayor n (también pasada la décima)", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12);
    for (let base = 1; base <= 10; base++) {
      await corregir(c, v, montos({ baseGravada: `${base}.00`, total: `${base}.00` }), base);
    }
    expect(await leer(c, v)).toMatchObject({ baseGravada: "10.00", total: "10.00", version: 11 });
    expect((await historial(c, v)).map((x) => x.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("historial de una venta de otro cliente o periodo: vacío", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    const v = await venta(c, F12);
    expect(await comoX((tx) => leerVersionesVenta(tx, otro.id, PERIODO, v))).toEqual([]);
    expect(await comoX((tx) => leerVersionesVenta(tx, c.id, "202609", v))).toEqual([]);
  });
});

// =================================================================================================
describe("rechazos (R-11, CA-10)", () => {
  it("con la versión base vieja o adelantada no se escribe nada", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12);
    await corregir(c, v, F12_CORREGIDA);
    for (const base of [1, 5]) {
      expect(RECHAZADA, `corregir ${base}`).toContain(await codigoRepo(corregir(c, v, F11, base)));
      expect(RECHAZADA, `cero ${base}`).toContain(await codigoRepo(aCero(c, v, base)));
      expect(RECHAZADA, `original ${base}`).toContain(await codigoRepo(volver(c, v, base)));
    }
    expect(await versiones(v)).toBe(1);
    expect(await leer(c, v)).toMatchObject({ ...F12_CORREGIDA, version: 2 });
  });

  it("5 rondas: dos correcciones a la vez desde la misma versión; una entra y la otra se rechaza", async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      const c = await ec.cliente(X);
      const v = await venta(c, F12);
      const llegar = barrera(2);
      const una = (m: Montos, usuarioId: string) =>
        codigoRepo(
          comoX(async (tx) => {
            await llegar();
            await corregirVenta(tx, { ...datos(c, v, 1, usuarioId), montos: m });
          }),
        );
      const r = await Promise.all([una(F12_CORREGIDA, ux), una(F11, ux2)]);
      expect(r.filter((x) => x === "ok"), `ronda ${ronda}: ${r.join()}`).toHaveLength(1);
      expect(RECHAZADA, `ronda ${ronda}`).toContain(r.find((x) => x !== "ok"));
      expect(await versiones(v)).toBe(1);
    }
  });

  it("una excluida no se corrige, ni se pone en 0.00, ni vuelve al original", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12);
    await corregir(c, v, F12_CORREGIDA);
    await excluir(c, v);
    expect(await codigoRepo(corregir(c, v, F11, 2))).toBe("23514");
    expect(await codigoRepo(aCero(c, v, 2))).toBe("23514");
    expect(await codigoRepo(volver(c, v, 2))).toBe("23514");
    expect(await versiones(v)).toBe(1);
  });

  it("una venta de otro cliente, periodo o estudio no se escribe", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    const v = await venta(c, F12);
    const intentos = [
      comoX((tx) => corregirVenta(tx, { ...datos(otro, v), montos: F11 })),
      comoX((tx) => ponerVentaEnCero(tx, datos(otro, v))),
      comoX((tx) => volverVentaAlOriginal(tx, datos(otro, v))),
      comoX((tx) => ponerVentaEnCero(tx, { ...datos(c, v), periodo: "202609" })),
      comoY((tx) => ponerVentaEnCero(tx, datos(c, v))),
      comoY((tx) => volverVentaAlOriginal(tx, datos(c, v))),
    ];
    // Puede rechazar o no insertar nada; nunca escribir.
    await Promise.allSettled(intentos);
    expect(await versiones(v)).toBe(0);
  });

  // 072 corte 2 (R-9, CA-14): antes «en dólares no se corrige» (059b R-11). Los montos guardados están en soles y ya se corrigen; una
  // sin confirmar o sin tipo de cambio sigue rechazada (`venta-moneda-072-repos.spec.ts`).
  it("redondeo USD: 0.50 + 0.10 con total 0.59 se corrige a 0.60; se pone en 0.00 y vuelve al original", async () => {
    const c = await ec.cliente(X);
    const original = montos({ baseGravada: "0.50", igv: "0.10", total: "0.59" });
    const v = await venta(c, original, { moneda: "USD", tipoCambio: "3.300" });
    await corregir(c, v, montos({ baseGravada: "0.50", igv: "0.10", total: "0.60" }));
    expect(await leer(c, v)).toMatchObject({ total: "0.60", moneda: "USD", tipoCambio: "3.300", version: 2, corregida: true });

    await aCero(c, v, 2);
    const [t] = await comoX((tx) => leerTotalesVentasProrrata(tx, c.id, [PERIODO]));
    // 060a: la prorrata devuelve además los dos descuentos, aparte.
    const usd = { baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00" };
    // 072 corte 2: cada fila USD lleva además su origen y su marca (`moneda` es opcional: estas filas son siempre USD).
    expect(t!.usd.map((f) => ({ ...f, moneda: undefined }))).toEqual([{ ...usd, tipoCambio: "3.300", origen: "sire", monedaMontos: "PEN" }]);
    await volver(c, v, 3);
    expect(await leer(c, v)).toMatchObject({ ...original, version: 4, corregida: false });
  });
});

// =================================================================================================
describe("casos reales", () => {
  it("boleta B001-291 agregada a mano: de 47.20 a 59.00", async () => {
    const c = await ec.cliente(X);
    const antes = montos({ baseGravada: "40.00", igv: "7.20", total: "47.20" });
    const despues = montos({ baseGravada: "50.00", igv: "9.00", total: "59.00" });
    const v = await ec.venta(X, c, { origen: "manual", serie: "B001", numero: "291", montos: antes });
    await corregir(c, v, despues);
    expect(await leer(c, v)).toMatchObject({ ...despues, origen: "manual", version: 2, corregida: true });
  });

  it("mixta 21.48 / 1.61: el mismo total repartido de otra forma es una corrección", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, montos({ baseGravada: "21.48", igv: "1.61", total: "23.09" }));
    const despues = montos({ baseGravada: "8.97", igv: "1.61", inafecta: "12.51", total: "23.09" });
    await corregir(c, v, despues);
    expect(await leer(c, v)).toMatchObject({ ...despues, corregida: true });
  });

  it("venta con ISC (San Juan): cambia el ISC y el total, no el IGV", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, montos({ baseGravada: "100.00", igv: "18.00", isc: "5.00", total: "123.00" }));
    const despues = montos({ baseGravada: "100.00", igv: "18.00", isc: "6.50", total: "124.50" });
    await corregir(c, v, despues);
    expect(await leer(c, v)).toMatchObject({ ...despues, corregida: true });
  });
});

// =================================================================================================
describe("quitar una venta", () => {
  it("una agregada a mano con versiones se quita con ellas", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12, { origen: "manual" });
    await corregir(c, v, F12_CORREGIDA);
    await aCero(c, v, 2);
    expect(await comoX((tx) => quitarVentaManual(tx, v))).toBe(true);
    expect([await versiones(v), await contar(admin, "venta", "id = $1", [v])]).toEqual([0, 0]);
  });

  it("una del SIRE no se quita ni pierde sus versiones", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12);
    await corregir(c, v, F12_CORREGIDA);
    expect(await comoX((tx) => quitarVentaManual(tx, v))).toBe(false);
    expect([await versiones(v), await contar(admin, "venta", "id = $1", [v])]).toEqual([1, 1]);
  });

  it("otro estudio no quita la agregada a mano ni sus versiones", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, F12, { origen: "manual" });
    await corregir(c, v, F12_CORREGIDA);
    expect(await comoY((tx) => quitarVentaManual(tx, v))).toBe(false);
    expect([await versiones(v), await contar(admin, "venta", "id = $1", [v])]).toEqual([1, 1]);
  });
});
