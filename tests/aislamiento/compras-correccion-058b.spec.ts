// Spec 058b · B3 (rojo). Corregir la fecha y el tipo de cambio en la BD real y en `packages/db` (R-5, R-8, R-10, R-11; CA-8, CA-11).
// Datos sintéticos; montos como cadenas.
//
// CONTRATO que fija (plan 058b «BD» y «packages/db/src»; lo implementa B4):
//   Migración `0114_compra_correccion` (la etiqueta contiene «compra_correccion»): `compra_version.fecha_corregida date` y
//     `tipo_cambio_corregido numeric(7,3)`, NULL y sin valor por defecto; un CHECK NOT VALID sobre el TC (1 a 9.999 y marca `PEN`;
//     con marca vacía no entra). `compra` no gana columnas.
//   `DatosVersion.fechaCorregida` y `tipoCambioCorregido` (`string | null`); un valor igual al de `compra` se guarda NULL (lo hace
//     `packages/db` al insertar, comparando por valor: «3.7» es «3.700»).
//   `CompraLeida.fecha` y `tipoCambio` son los VIGENTES; `fechaOriginal` y `tipoCambioOriginal`, los de `compra`. `evaluar` los recibe.
//   `VersionHistorial.fecha` y `tipoCambio`: los de esa versión. `CompraParaResumen.tipoCambio` vigente y `tipoCambioOriginal`.
//   Orden y cursor del listado, «corregida», deshacer/rehacer y la comparación de versiones usan lo vigente.
//   `leerFilasReemplazo`: `original` con la fecha y el TC de `compra`, `vigente` con los corregidos. `leerExistentesCompras`: originales.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import {
  claveCompra,
  EscenarioCompras,
  evaluadorFalso,
  PERIODO,
  sinHallazgos,
  transformarFalso,
  type CompraLeida,
  type Evaluar,
  type OpcionesCompra,
  type ParametrosFalsos,
} from "./compras-soporte";
import { enRollback, intentar, type ContappDb, type Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const de = <T = any>(nombre: string) => (...a: unknown[]) => exportado<(...a: unknown[]) => Promise<T>>(nombre)(...a);
type Leida = CompraLeida & { fechaOriginal: string; tipoCambioOriginal: string | null };
interface Cursor {
  fecha: string;
  id: string;
}
interface Pagina {
  filas: { compra: Leida }[];
  siguiente: Cursor | null;
}
const aplicarAccion = de("aplicarAccion");
const deshacer = de("deshacer");
const rehacer = de("rehacer");
const listarCompras = de<Pagina>("listarCompras");
const leerDetalleCompra = de<{ compra: Leida; versiones: { n: number; fecha: string; tipoCambio: string | null }[] } | null>(
  "leerDetalleCompra",
);
const leerExtrasGrilla = de<Map<string, { corregida: boolean }>>("leerExtrasGrilla");
const leerLoteParaResumen = de<{ id: string; tipoCambio: string | null; tipoCambioOriginal: string | null }[]>("leerLoteParaResumen");
const leerFilasReemplazo = de<{ original: Leida[]; vigente: Leida[] }>("leerFilasReemplazo");
const leerExistentesCompras = de<{ clave: string; campos: Record<string, string> }[]>("leerExistentesCompras");
const completarDatosCompras = de<number>("completarDatosCompras");

let admin: Pool;
let ec: EscenarioCompras;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;
let ux2: string;
let propX: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioCompras(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  ux2 = (await ec.miembro(X, "contador")).id;
  backend = crearDb("contapp_backend", 6);
  worker = crearDb("contapp_worker", 3);
  propX = await ec.propuesta(X, await ec.cliente(X), { libro: "compras", nuevas: 1 });
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: ux }, fn);

/** Del SIRE en dólares con TC 3.700: los soles 370.00 + 66.60. */
const sireUsd = (c: ClientePrueba, o: OpcionesCompra = {}) =>
  ec.compra(X, c, {
    propuestaId: propX,
    moneda: "USD",
    tipoCambio: "3.700",
    montos: { biDg: "370.00", igvDg: "66.60" },
    monedaMontos: "PEN",
    ...o,
  });

const accion = (compraId: string, versionBase: number, p: ParametrosFalsos, o: { usuario?: string; evaluar?: Evaluar } = {}) =>
  comoX((tx) =>
    aplicarAccion(
      tx,
      {
        compraId,
        versionBase,
        accion: p.tipo === "corregir" ? "corregir" : p.tipo,
        parametros: p,
        usuarioId: o.usuario ?? ux,
      },
      { transformar: transformarFalso, evaluar: o.evaluar ?? sinHallazgos().evaluar },
    ),
  );
const pila = (fn: typeof deshacer, c: ClientePrueba, usuarioId = ux) =>
  comoX((tx) => fn(tx, { clienteId: c.id, periodo: PERIODO, usuarioId }, { evaluar: sinHallazgos().evaluar }));

interface VersionBd {
  n: number;
  accion: string;
  fecha: string | null;
  tc: string | null;
  marca: string | null;
  total: string;
}
const versiones = async (compraId: string): Promise<VersionBd[]> =>
  (
    await admin.query(
      `select n::int as n, accion, fecha_corregida::text as fecha, tipo_cambio_corregido::text as tc, moneda_montos as marca,
              total::text as total from compra_version where compra_id = $1 order by n`,
      [compraId],
    )
  ).rows as VersionBd[];
const identidadBd = async (compraId: string) =>
  (await admin.query("select to_jsonb(c) - 'version_vigente' as f from compra c where id = $1", [compraId])).rows[0].f;
const filaV1 = async (compraId: string) =>
  (await admin.query("select * from compra_version where compra_id = $1 and n = 1", [compraId])).rows[0];
const detalle = async (c: ClientePrueba, id: string) => (await comoX((tx) => leerDetalleCompra(tx, c.id, PERIODO, id)))!;
const corregidaDe = async (id: string) => (await comoX((tx) => leerExtrasGrilla(tx, [id]))).get(id)?.corregida;

// =================================================================================================
describe("0114 · columnas, CHECK, RLS y sin UPDATE", () => {
  const columna = async (tabla: string, nombre: string) =>
    (
      await admin.query(
        `select data_type, numeric_precision as p, numeric_scale as s, is_nullable, column_default
           from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = $2`,
        [tabla, nombre],
      )
    ).rows[0];

  it("fecha_corregida es date y tipo_cambio_corregido numeric(7,3); admiten NULL y sin valor por defecto; `compra` no cambia", async () => {
    expect(await columna("compra_version", "fecha_corregida")).toMatchObject({
      data_type: "date",
      is_nullable: "YES",
      column_default: null,
    });
    expect(await columna("compra_version", "tipo_cambio_corregido")).toEqual({
      data_type: "numeric",
      p: 7,
      s: 3,
      is_nullable: "YES",
      column_default: null,
    });
    expect(await columna("compra", "fecha_corregida")).toBeUndefined();
    expect(await columna("compra", "tipo_cambio_corregido")).toBeUndefined();
  });

  it("el TC corregido va de 1.000 a 9.999 con la marca PEN; fuera de ese rango es 23514", async () => {
    const k = await sireUsd(await ec.cliente(X));
    let n = 2;
    for (const tc of ["1.000", "3.750", "9.999"]) await ec.version(X, k.id, n++, { monedaMontos: "PEN", tipoCambioCorregido: tc });
    for (const tc of ["0.999", "0", "-3.750", "10.000"]) {
      await expect(ec.version(X, k.id, n++, { monedaMontos: "PEN", tipoCambioCorregido: tc }), tc).rejects.toMatchObject({
        code: "23514",
      });
    }
  });

  it("con la marca VACÍA un TC corregido no entra (23514), ni en el SIRE ni en una agregada; la fecha corregida sí", async () => {
    const c = await ec.cliente(X);
    const sire = await sireUsd(c);
    const agregada = await ec.compra(X, c, { origen: "agregada", moneda: "USD", tipoCambio: "3.750", serie: "E001", numero: "1" });
    for (const k of [sire, agregada]) {
      await expect(ec.version(X, k.id, 2, { monedaMontos: null, tipoCambioCorregido: "3.750" })).rejects.toMatchObject({
        code: "23514",
      });
      await ec.version(X, k.id, 2, { monedaMontos: null, fechaCorregida: "2026-10-06" });
    }
  });

  it("el CHECK del TC se creó NOT VALID", async () => {
    const r = (
      await admin.query(
        `select convalidated from pg_constraint where conrelid = to_regclass('public.compra_version') and contype = 'c'
            and pg_get_constraintdef(oid) like '%tipo_cambio_corregido%'`,
      )
    ).rows;
    expect(r).toEqual([{ convalidated: false }]);
  });

  it("nadie las actualiza (backend y worker: 42501; el superusuario, frenado por el trigger) y otro estudio no las ve", async () => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c);
    await ec.version(X, k.id, 2, { monedaMontos: "PEN", fechaCorregida: "2026-10-06", tipoCambioCorregido: "3.750" });
    for (const db of [backend, worker]) {
      for (const set of ["fecha_corregida = date '2026-10-07'", "tipo_cambio_corregido = 3.8", "tipo_cambio_corregido = null"]) {
        const r = await intentar(db, { tenantId: X }, `update compra_version set ${set} where compra_id = $1 and n = 2`, [k.id]);
        expect(r, set).toMatchObject({ ok: false, code: "42501" });
      }
    }
    await expect(admin.query("update compra_version set fecha_corregida = date '2026-10-07' where compra_id = $1 and n = 2", [k.id])).rejects
      .toMatchObject({ code: "42501" });
    const leer = (tenantId: string) =>
      enRollback(
        backend,
        { tenantId },
        async (tx) =>
          (await tx.query("select tipo_cambio_corregido::text as tc from compra_version where compra_id = $1 and n = 2", [k.id])).rows,
      );
    expect(await leer(X)).toEqual([{ tc: "3.750" }]);
    expect(await leer(Y)).toEqual([]);
    expect((await versiones(k.id))[1]).toMatchObject({ fecha: "2026-10-06", tc: "3.750" });
  });
});

// =================================================================================================
describe("0114 · migrar con datos previos no cambia ninguna versión", () => {
  const CARPETA = resolve(__dirname, "../../packages/db/migrations");
  const tags = (): string[] =>
    (JSON.parse(readFileSync(`${CARPETA}/meta/_journal.json`, "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const aplicar = async (c: Client, lista: string[]) => {
    for (const tag of lista) {
      await c.query("BEGIN");
      for (const s of readFileSync(`${CARPETA}/${tag}.sql`, "utf8").split("--> statement-breakpoint"))
        if (s.trim() !== "") await c.query(s);
      await c.query("COMMIT");
    }
  };

  it("las filas quedan idénticas, las columnas nuevas en NULL, sin reescribir la tabla, y lo que escriba la app anterior entra", async () => {
    const todas = tags();
    const i = todas.findIndex((t) => /compra_correccion/.test(t));
    expect(i, "falta la migración compra_correccion (0114) en el diario").toBeGreaterThanOrEqual(0);
    const base = process.env.MIGRATIONS_DATABASE_URL;
    if (!base) throw new Error("falta MIGRATIONS_DATABASE_URL");
    const nombre = `contapp_t58b_${randomBytes(5).toString("hex")}`;
    const raiz = new Client({ connectionString: base });
    await raiz.connect();
    let c: Client | undefined;
    try {
      await raiz.query(`create database ${nombre}`);
      const u = new URL(base);
      u.pathname = `/${nombre}`;
      c = new Client({ connectionString: u.toString() });
      await c.connect();
      await aplicar(c, todas.slice(0, i));

      const T = randomUUID();
      const CL = randomUUID();
      const sql = `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado,
          isc, icbper, otros_tributos, total, excluida, motivo, clasificada, accion)
        values ($1, $2, $3, 370, 66.6, 0, 0, 0, 0, 0, 0, 0, 0, 436.6, false, null, false, 'original')`;
      // `replica` salta triggers y FK de la siembra; los CHECK y NOT NULL siguen.
      await c.query("SET session_replication_role = replica");
      const r = await c.query(
        `insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero, doc_tipo, doc_numero,
                             fecha, moneda, tipo_cambio, origen, version_vigente)
         values ($1, $2, $3, $4, $5, '01', 'F001', '1', '6', '20100070970', '2026-10-05', 'USD', '3.700', 'sire', 1) returning id`,
        [T, CL, PERIODO, randomUUID(), claveCompra("01", "F001", "1", "6", "20100070970")],
      );
      const id = r.rows[0].id as string;
      await c.query(sql, [T, id, 1]);
      await c.query("SET session_replication_role = origin");
      const foto = async () => ({
        versiones: (
          await c!.query("select to_jsonb(v) - 'fecha_corregida' - 'tipo_cambio_corregido' as f from compra_version v order by n")
        ).rows,
        nodo: (await c!.query("select pg_relation_filenode('compra_version') as v")).rows[0],
      });
      const antes = await foto();
      expect(antes.versiones).toHaveLength(1);

      await aplicar(c, todas.slice(i));

      expect(await foto()).toEqual(antes);
      await c.query("SET session_replication_role = replica");
      await c.query(sql, [T, id, 2]);
      expect(
        (
          await c.query(
            "select count(*)::int as n from compra_version where fecha_corregida is not null or tipo_cambio_corregido is not null",
          )
        ).rows[0],
      ).toEqual({ n: 0 });
    } finally {
      await c?.end().catch(() => undefined);
      await raiz.query(`drop database if exists ${nombre} with (force)`).catch(() => undefined);
      await raiz.end().catch(() => undefined);
    }
  }, 120_000);
});

// =================================================================================================
describe("guardar la corrección (R-5, CA-11)", () => {
  it("la versión 2 lleva fecha y TC; `compra` y la versión 1 no cambian; evaluar y las lecturas reciben lo vigente y el original", async () => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c, { numero: "501" });
    const [identidad, v1] = [await identidadBd(k.id), await filaV1(k.id)];
    const ev = evaluadorFalso();

    await accion(k.id, 1, { tipo: "corregir", fecha: "2026-10-20", tipoCambio: "3.750", bi: "375.00", igv: "67.50" }, ev);

    expect(await versiones(k.id)).toMatchObject([
      { n: 1, fecha: null, tc: null },
      { n: 2, accion: "corregir", fecha: "2026-10-20", tc: "3.750", marca: "PEN", total: "442.50" },
    ]);
    expect(await identidadBd(k.id)).toEqual(identidad);
    expect(await filaV1(k.id)).toEqual(v1);
    const esperada = { fecha: "2026-10-20", tipoCambio: "3.750", fechaOriginal: "2026-10-05", tipoCambioOriginal: "3.700" };
    expect(ev.llamadas.at(-1)).toMatchObject(esperada);
    const d = await detalle(c, k.id);
    expect(d.compra).toMatchObject(esperada);
    expect(d.versiones.map((v) => [v.n, v.fecha, v.tipoCambio])).toEqual([
      [1, "2026-10-05", "3.700"],
      [2, "2026-10-20", "3.750"],
    ]);
  });

  it("volver a mano a la fecha y al TC originales los guarda vacíos («3.7» es «3.700»)", async () => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c, { numero: "502" });
    await accion(k.id, 1, { tipo: "corregir", fecha: "2026-10-20", tipoCambio: "3.750" });
    await accion(k.id, 2, { tipo: "corregir", fecha: "2026-10-05", tipoCambio: "3.7" });
    expect((await versiones(k.id))[2]).toMatchObject({ fecha: null, tc: null, marca: "PEN" });
    expect((await detalle(c, k.id)).compra).toMatchObject({ fecha: "2026-10-05", tipoCambio: "3.700" });
    expect(await corregidaDe(k.id)).toBe(false);
  });

  it("completar los datos para SUNAT sobre la versión corregida no toca la corrección (014 D-18)", async () => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c, { numero: "503" });
    await accion(k.id, 1, { tipo: "corregir", fecha: "2026-10-06", tipoCambio: "3.750" });
    const n = await worker.withTenant({ tenantId: X }, (tx) =>
      completarDatosCompras(tx, { clienteId: c.id, periodo: PERIODO }, [{ clave: k.clave, datosOficiales: { car: "ABC1" } }]),
    );
    expect(n).toBe(1);
    expect(await versiones(k.id)).toMatchObject([{ n: 1 }, { n: 2, fecha: "2026-10-06", tc: "3.750" }]);
  });
});

// =================================================================================================
describe("lecturas por lo vigente (R-10)", () => {
  let c: ClientePrueba;
  const id: Record<"a" | "b" | "c" | "d" | "e", string> = { a: "", b: "", c: "", d: "", e: "" };
  let nombre: Map<string, string>;

  beforeAll(async () => {
    c = await ec.cliente(X);
    const poner = async (k: keyof typeof id, numero: string, o: OpcionesCompra) =>
      (id[k] = (await sireUsd(c, { serie: "F001", numero, ...o })).id);
    await poner("a", "1", { fecha: "2026-10-01" });
    await poner("b", "2", { fecha: "2026-10-05", tipoCambio: "3.750", montos: { biDg: "375.00", igvDg: "67.50" } });
    await poner("c", "3", { fecha: "2026-10-10", tipoCambio: "3.650", montos: { biDg: "365.00", igvDg: "65.70" } });
    await poner("d", "4", { fecha: "2026-10-15", moneda: "PEN", tipoCambio: null, montos: { biDg: "100.00", igvDg: "18.00" } });
    await poner("e", "5", { fecha: "2026-10-18", tipoCambio: "3.800", montos: { biDg: "380.00", igvDg: "68.40" } });
    // a pasa del 01 al 20; b, de TC 3.750 a 3.600; d, del 15 al 02.
    await accion(id.a, 1, { tipo: "corregir", fecha: "2026-10-20" });
    await accion(id.b, 1, { tipo: "corregir", tipoCambio: "3.600", bi: "360.00", igv: "64.80" });
    await accion(id.d, 1, { tipo: "corregir", fecha: "2026-10-02" });
    nombre = new Map(Object.entries(id).map(([k, v]) => [v, k]));
  });

  const paginas = async (limite: number, extra: Record<string, unknown>): Promise<string> => {
    let cursor: Cursor | null = null;
    let salida = "";
    for (let i = 0; i < 10; i++) {
      const p: Pagina = await comoX((tx) =>
        listarCompras(tx, c.id, PERIODO, { limite, ...extra, ...(cursor === null ? {} : { cursor }) }),
      );
      salida += p.filas.map((f) => nombre.get(f.compra.id)).join("");
      if (p.siguiente === null) return salida;
      cursor = p.siguiente;
    }
    throw new Error("la paginación no termina");
  };

  it.each([
    ["por defecto (fecha)", {}, "dbcea"],
    ["fecha descendente", { orden: "fecha", sentido: "desc" }, "aecbd"],
    ["TC ascendente", { orden: "tipoCambio", sentido: "asc" }, "bcaed"],
    ["TC descendente", { orden: "tipoCambio", sentido: "desc" }, "eacbd"],
    ["origen ascendente: las corregidas al final", { orden: "origen", sentido: "asc" }, "cedba"],
    ["origen descendente", { orden: "origen", sentido: "desc" }, "dbace"],
  ] as const)("%s: completo y por páginas de 1 y 2, sin repetir ni saltar", async (_n, orden, esperado) => {
    for (const limite of [50, 1, 2]) expect(await paginas(limite, orden), `limite ${limite}`).toBe(esperado);
  });

  it("el listado entrega la fecha y el TC vigentes", async () => {
    const p = await comoX((tx) => listarCompras(tx, c.id, PERIODO, { limite: 50 }));
    const por = new Map(p.filas.map((f) => [nombre.get(f.compra.id), f.compra]));
    expect(por.get("a")).toMatchObject({ fecha: "2026-10-20", fechaOriginal: "2026-10-01", tipoCambio: "3.700" });
    expect(por.get("b")).toMatchObject({ tipoCambio: "3.600", tipoCambioOriginal: "3.750" });
    expect(por.get("d")).toMatchObject({ fecha: "2026-10-02", tipoCambio: null });
    expect(por.get("c")).toMatchObject({ fecha: "2026-10-10", fechaOriginal: "2026-10-10", tipoCambio: "3.650" });
  });

  it("«corregida»: solo la fecha o solo el TC bastan; las intactas y una agregada, no", async () => {
    const m = await comoX((tx) => leerExtrasGrilla(tx, Object.values(id)));
    expect(Object.fromEntries(Object.entries(id).map(([k, v]) => [k, m.get(v)?.corregida]))).toEqual({
      a: true,
      b: true,
      c: false,
      d: true,
      e: false,
    });
    const otra = await ec.cliente(X);
    const agregada = await ec.compra(X, otra, { origen: "agregada", serie: "E001", numero: "1", monedaMontos: "PEN" });
    await accion(agregada.id, 1, { tipo: "corregir", fecha: "2026-10-06" });
    expect(await corregidaDe(agregada.id)).toBe(false);
  });

  it("el resumen recibe el TC vigente y el original", async () => {
    const lote = await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 100));
    const por = new Map(lote.map((f) => [nombre.get(f.id), [f.tipoCambio, f.tipoCambioOriginal]]));
    expect(por.get("b")).toEqual(["3.600", "3.750"]);
    expect(por.get("a")).toEqual(["3.700", "3.700"]);
    expect(por.get("d")).toEqual([null, null]);
  });

  it("el archivo: `original` con lo de `compra` y `vigente` con lo corregido; la re-descarga compara con el original (CA-11)", async () => {
    const f = await comoX((tx) => leerFilasReemplazo(tx, c.id, PERIODO, (x: Leida) => x));
    const de_ = (lista: Leida[], k: keyof typeof id) => lista.find((x) => x.id === id[k]);
    expect(de_(f.original, "a")).toMatchObject({ fecha: "2026-10-01" });
    expect(de_(f.original, "b")).toMatchObject({ tipoCambio: "3.750" });
    expect(de_(f.vigente, "a")).toMatchObject({ fecha: "2026-10-20" });
    expect(de_(f.vigente, "b")).toMatchObject({ tipoCambio: "3.600" });

    const existentes = await comoX((tx) => leerExistentesCompras(tx, c.id, PERIODO));
    const campos = (numero: string) => existentes.find((e) => e.clave.startsWith(`01|F001|${numero}|`))!.campos;
    expect(campos("1")).toMatchObject({ fecha: "2026-10-01", tipoCambio: "3.700", total: "436.60" });
    expect(campos("2")).toMatchObject({ fecha: "2026-10-05", tipoCambio: "3.750", total: "442.50" });
  });
});

// =================================================================================================
describe("deshacer, rehacer y dos personas (R-5)", () => {
  it("deshacer devuelve fecha, TC, montos y marca; rehacer los repone; dos niveles se deshacen de uno en uno", async () => {
    const c = await ec.cliente(X);
    const k = await ec.compra(X, c, {
      propuestaId: propX,
      moneda: "USD",
      tipoCambio: "3.700",
      montos: { biDg: "370.00", igvDg: "66.60" },
      numero: "601",
    });
    const v1 = await filaV1(k.id);
    await accion(k.id, 1, { tipo: "corregir", fecha: "2026-10-06" });
    await accion(k.id, 2, { tipo: "corregir", tipoCambio: "3.750", bi: "375.00", igv: "67.50" });

    await pila(deshacer, c);
    expect((await detalle(c, k.id)).compra).toMatchObject({ fecha: "2026-10-06", tipoCambio: "3.700", monedaMontos: null });
    await pila(deshacer, c);
    expect((await detalle(c, k.id)).compra).toMatchObject({ fecha: "2026-10-05", tipoCambio: "3.700", monedaMontos: null });
    expect(await corregidaDe(k.id)).toBe(false);
    expect((await versiones(k.id)).at(-1)).toMatchObject({ fecha: null, tc: null, marca: null, total: "436.60" });

    await pila(rehacer, c);
    await pila(rehacer, c);
    expect((await versiones(k.id)).at(-1)).toMatchObject({ fecha: "2026-10-06", tc: "3.750", marca: "PEN", total: "442.50" });
    expect(await corregidaDe(k.id)).toBe(true);
    expect(await filaV1(k.id)).toEqual(v1);
  });

  it.each([
    ["solo la fecha", { tipo: "corregir", fecha: "2026-10-06" }],
    ["solo el TC, con los mismos montos", { tipo: "corregir", tipoCambio: "3.750" }],
  ] as const)("si otra persona corrige %s, deshacer lo anterior es fila_cambiada y no escribe", async (_n, correccion) => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c, { numero: "602" });
    await accion(k.id, 1, { tipo: "excluir", motivo: "gasto personal" });
    await accion(k.id, 2, { tipo: "restaurar" });
    await accion(k.id, 3, correccion, { usuario: ux2 });
    const antes = await versiones(k.id);
    await expect(pila(deshacer, c)).rejects.toMatchObject({ codigo: "fila_cambiada" });
    expect(await versiones(k.id)).toEqual(antes);
  });

  it("con la versión base vieja no se escribe nada", async () => {
    const c = await ec.cliente(X);
    const k = await sireUsd(c, { numero: "603" });
    await accion(k.id, 1, { tipo: "corregir", fecha: "2026-10-06" });
    await expect(accion(k.id, 1, { tipo: "corregir", tipoCambio: "3.750" }, { usuario: ux2 })).rejects.toMatchObject({
      codigo: "version_obsoleta",
    });
    expect(await versiones(k.id)).toMatchObject([{ n: 1 }, { n: 2, fecha: "2026-10-06", tc: null }]);
  });
});
