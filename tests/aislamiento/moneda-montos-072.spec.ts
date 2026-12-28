// Spec 072 (T3, rojo): la marca `compra_version.moneda_montos` y `archivo_generado.montos_en_soles` (migración 0113) y los
// repositorios de compras contra la BD real (R-3, R-7; CA-5, CA-6). Datos sintéticos; montos como cadenas.
//
// CONTRATO que fija (plan 072, «Contratos: BD»; lo implementa T4):
//   compra_version.moneda_montos text NULL, sin valor por defecto, CHECK (IS NULL OR = 'PEN') NOT VALID.
//   archivo_generado.montos_en_soles boolean NULL, sin valor por defecto.
//   CompraLeida, DatosVersion, VersionFila y CompraParaResumen llevan `monedaMontos: "PEN" | null` (entra en `mismosDatos`).
//   insertarCompras escribe 'PEN' salvo USD sin tipo de cambio (NULL); agregarCompra escribe 'PEN'.
//   listarCompras acepta `montos: "por_confirmar" | "por_revisar"`; contarMontosUsd(tx, clienteId, periodo) → { porConfirmar, porRevisar }.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rutaDeArchivo } from "./archivos-soporte";
import { abrirAdmin, exportado } from "./auth-soporte";
import {
  claveCompra,
  MONTOS_DG,
  montos,
  PERIODO,
  sinHallazgos,
  transformarFalso,
  type CompraLeida,
  type DatosVersion,
  type Evaluar,
  type IdentidadCompra,
  type MarcaMoneda,
  type Montos,
  type OpcionesCompra,
  type ParametrosFalsos,
} from "./compras-soporte";
import { EscenarioXml } from "./compras-xml-soporte";
import { enRollback, intentar, type ContappDb, type Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";

const agregarCompra = (tx: Tx, e: unknown, f: { evaluar: Evaluar }) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<{ id: string; version: { monedaMontos: MarcaMoneda } }>>("agregarCompra")(
    tx,
    e,
    f,
  );
const insertarCompras = (tx: Tx, c: unknown, n: unknown, f: { evaluar: Evaluar }) =>
  exportado<(tx: Tx, c: unknown, n: unknown, f: unknown) => Promise<string[]>>("insertarCompras")(tx, c, n, f);
const crearVersion = (tx: Tx, e: unknown, f: { evaluar: Evaluar }) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<{ monedaMontos: MarcaMoneda }>>("crearVersion")(tx, e, f);
const aplicarAccion = (tx: Tx, e: unknown, f: unknown) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<{ version: { monedaMontos: MarcaMoneda } }>>("aplicarAccion")(tx, e, f);
const deshacer = (tx: Tx, e: unknown, f: unknown) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<unknown>>("deshacer")(tx, e, f);
const rehacer = (tx: Tx, e: unknown, f: unknown) =>
  exportado<(tx: Tx, e: unknown, f: unknown) => Promise<unknown>>("rehacer")(tx, e, f);
const leerDetalleCompra = (tx: Tx, c: string, p: string, id: string) =>
  exportado<(tx: Tx, c: string, p: string, id: string) => Promise<{ compra: CompraLeida } | null>>("leerDetalleCompra")(
    tx,
    c,
    p,
    id,
  );
const listarCompras = (tx: Tx, c: string, p: string, f: unknown) =>
  exportado<(tx: Tx, c: string, p: string, f: unknown) => Promise<{ filas: { compra: CompraLeida }[] }>>("listarCompras")(
    tx,
    c,
    p,
    f,
  );
const leerLoteParaResumen = (tx: Tx, c: string, p: string, d: string | null, n: number) =>
  exportado<
    (tx: Tx, c: string, p: string, d: string | null, n: number) => Promise<{ id: string; monedaMontos: MarcaMoneda }[]>
  >("leerLoteParaResumen")(tx, c, p, d, n);
const leerFilasReemplazo = (tx: Tx, c: string, p: string) =>
  exportado<
    <T>(tx: Tx, c: string, p: string, f: (x: CompraLeida) => T) => Promise<{ original: T[]; vigente: T[] }>
  >("leerFilasReemplazo")<CompraLeida>(tx, c, p, (x) => x);
const contarMontosUsd = (tx: Tx, c: string, p: string) =>
  exportado<(tx: Tx, c: string, p: string) => Promise<{ porConfirmar: number; porRevisar: number }>>("contarMontosUsd")(tx, c, p);

let admin: Pool;
let ec: EscenarioXml;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;
let ux2: string;

beforeAll(async () => {
  admin = abrirAdmin(8);
  ec = new EscenarioXml(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  ux2 = (await ec.miembro(X, "contador")).id;
  backend = crearDb("contapp_backend", 8);
  worker = crearDb("contapp_worker", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([backend?.close(), worker?.close()].map((p) => p?.catch(() => undefined)));
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X }, fn);

const USD: Partial<OpcionesCompra> = { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.00", igvDg: "18.00" } };
/** SIRE en dólares: el SIRE ya trae los montos en soles. */
const sire = (c: ClientePrueba, o: Partial<OpcionesCompra> = {}) => ec.compra(X, c, { ...USD, ...o });
const agregada = (c: ClientePrueba, o: Partial<OpcionesCompra> = {}) => ec.compra(X, c, { ...USD, origen: "agregada", ...o });

const marcas = async (compraId: string): Promise<MarcaMoneda[]> =>
  (await admin.query("select moneda_montos from compra_version where compra_id = $1 order by n", [compraId])).rows.map(
    (r) => r.moneda_montos,
  );

const identidad = (serie: string, numero: string, o: Partial<IdentidadCompra> = {}): IdentidadCompra => ({
  clave: claveCompra("01", serie, numero, "6", "20701000260"),
  tipoDoc: "01",
  serie,
  numero,
  docTipo: "6",
  docNumero: "20701000260",
  razonSocial: "PROVEEDOR SINTETICO SAC",
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null,
  ...o,
});

const accion = (compraId: string, versionBase: number, nombre: string, parametros: ParametrosFalsos, usuarioId = ux) =>
  comoX((tx) =>
    aplicarAccion(
      tx,
      { compraId, versionBase, accion: nombre, parametros, usuarioId },
      { transformar: transformarFalso, evaluar: sinHallazgos().evaluar },
    ),
  );
const pila = (fn: typeof deshacer, c: ClientePrueba, usuarioId = ux) =>
  comoX((tx) => fn(tx, { clienteId: c.id, periodo: PERIODO, usuarioId }, { evaluar: sinHallazgos().evaluar }));

// =================================================================================================
describe("0113 · columnas, CHECK, RLS y sin UPDATE", () => {
  const columna = async (tabla: string, nombre: string) =>
    (
      await admin.query(
        `select data_type, is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = $1 and column_name = $2`,
        [tabla, nombre],
      )
    ).rows[0];

  it("compra_version.moneda_montos es text, admite NULL y no tiene valor por defecto", async () => {
    expect(await columna("compra_version", "moneda_montos")).toEqual({
      data_type: "text",
      is_nullable: "YES",
      column_default: null,
    });
  });

  it("archivo_generado.montos_en_soles es boolean, admite NULL y no tiene valor por defecto", async () => {
    expect(await columna("archivo_generado", "montos_en_soles")).toEqual({
      data_type: "boolean",
      is_nullable: "YES",
      column_default: null,
    });
  });

  it("el CHECK admite NULL y 'PEN', rechaza 'USD', 'pen' y vacío (23514) y se creó NOT VALID", async () => {
    const c = await ec.cliente(X);
    const k = await sire(c);
    await ec.version(X, k.id, 2, { monedaMontos: null });
    await ec.version(X, k.id, 3, { monedaMontos: "PEN" });
    let n = 4;
    for (const mala of ["USD", "pen", ""]) {
      await expect(ec.version(X, k.id, n++, { monedaMontos: mala as MarcaMoneda }), JSON.stringify(mala)).rejects.toMatchObject({
        code: "23514",
      });
    }
    const def = (
      await admin.query(
        `select conname, convalidated from pg_constraint
          where conrelid = to_regclass('public.compra_version') and contype = 'c' and pg_get_constraintdef(oid) like '%moneda_montos%'
          order by conname`,
      )
    ).rows;
    // El de la marca (0113) y el de la 0114, que exige la marca PEN para un tipo de cambio corregido.
    expect(def).toEqual([
      { conname: "compra_version_moneda_montos_valida", convalidated: false },
      { conname: "compra_version_tipo_cambio_corregido_valido", convalidated: false },
    ]);
  });

  it("RLS ENABLE + FORCE intacto en las dos tablas", async () => {
    const r = await admin.query(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
        where oid in (to_regclass('public.compra_version'), to_regclass('public.archivo_generado')) order by relname`,
    );
    expect(r.rows).toEqual([
      { relname: "archivo_generado", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "compra_version", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("otro estudio no ve la marca (RLS)", async () => {
    const c = await ec.cliente(X);
    const k = await sire(c, { monedaMontos: "PEN" });
    const leer = (tenantId: string) =>
      enRollback(
        backend,
        { tenantId },
        async (tx) => (await tx.query("select moneda_montos from compra_version where compra_id = $1", [k.id])).rows,
      );
    expect(await leer(X)).toEqual([{ moneda_montos: "PEN" }]);
    expect(await leer(Y)).toEqual([]);
  });

  it("nadie actualiza la marca: backend y worker reciben 42501 y el trigger frena al superusuario", async () => {
    const c = await ec.cliente(X);
    const k = await agregada(c);
    for (const db of [backend, worker]) {
      const r = await intentar(db, { tenantId: X }, "update compra_version set moneda_montos = 'PEN' where compra_id = $1", [k.id]);
      expect(r).toMatchObject({ ok: false, code: "42501" });
      const a = await intentar(db, { tenantId: X }, "update archivo_generado set montos_en_soles = true where cliente_id = $1", [c.id]);
      expect(a).toMatchObject({ ok: false, code: "42501" });
    }
    await expect(admin.query("update compra_version set moneda_montos = 'PEN' where compra_id = $1", [k.id])).rejects.toBeDefined();
    expect(await marcas(k.id)).toEqual([null]);
  });
});

// =================================================================================================
describe("0113 · migrar con datos previos no cambia versiones ni archivos (CA-6)", () => {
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

  it("las filas de compra_version y archivo_generado (SHA-256 incluidos) son idénticas y la marca queda en NULL", async () => {
    const todas = tags();
    const i = todas.findIndex((t) => /moneda_montos/.test(t));
    expect(i, "falta la migración moneda_montos (0113) en el diario").toBeGreaterThanOrEqual(0);
    const base = process.env.MIGRATIONS_DATABASE_URL;
    if (!base) throw new Error("falta MIGRATIONS_DATABASE_URL");
    const nombre = `contapp_t3_${randomBytes(5).toString("hex")}`;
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
      // `replica` salta triggers y FK de la siembra (no hay cliente real); los CHECK y NOT NULL siguen.
      await c.query("SET session_replication_role = replica");
      for (const [numero, moneda, tc, origen] of [
        ["1", "USD", "3.750", "sire"],
        ["2", "USD", "3.750", "agregada"],
        ["3", "PEN", null, "sire"],
      ] as const) {
        const r = await c.query(
          `insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero, doc_tipo, doc_numero,
                               fecha, moneda, tipo_cambio, origen, version_vigente)
           values ($1, $2, $3, $4, $5, '01', 'F001', $6, '6', '20701000260', '2026-10-05', $7, $8, $9, 1) returning id`,
          [T, CL, PERIODO, origen === "sire" ? randomUUID() : null, claveCompra("01", "F001", numero, "6", "20701000260"), numero, moneda, tc, origen],
        );
        await c.query(
          `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc,
                                       icbper, otros_tributos, total, excluida, motivo, clasificada, accion)
           values ($1, $2, 1, 100, 18, 0, 0, 0, 0, 0, 0, 0, 0, 118, false, null, false, 'original')`,
          [T, r.rows[0].id],
        );
      }
      const archivoId = randomUUID();
      await c.query(
        `insert into archivo_generado (id, tenant_id, cliente_id, periodo, libro, version, formato_id, formato_version, provisional,
           nombre_txt, nombre_zip, sha256_txt, sha256_zip, bytes_zip, lineas, huella, modificadas, excluidas, agregadas,
           impacto_igv_dg, impacto_igv_dgng, impacto_igv_dng, impacto_igv_total, avisos, ruta, trabajo_id, generado_por)
         values ($1, $2, $3, $4, 'compras', 1, 'RCE-REEMPLAZO', '0-provisional', true, 'a.txt', 'a.zip', $5, $6, 10, 3, $7, 1, 0, 1,
           1.00, 0.00, 0.00, 1.00, '{}', $8, $9, $10)`,
        [
          archivoId,
          T,
          CL,
          PERIODO,
          Buffer.alloc(32, 1),
          Buffer.alloc(32, 2),
          "c".repeat(64),
          rutaDeArchivo(T, CL, archivoId),
          randomUUID(),
          randomUUID(),
        ],
      );
      await c.query("SET session_replication_role = origin");

      const foto = async () => ({
        versiones: (await c!.query("select to_jsonb(v) - 'moneda_montos' - 'fecha_corregida' - 'tipo_cambio_corregido' as f from compra_version v order by id")).rows,
        archivos: (await c!.query("select to_jsonb(a) - 'montos_en_soles' as f from archivo_generado a order by id")).rows,
        // Sin reescritura de la tabla: mismo archivo en disco.
        nodos: (await c!.query("select pg_relation_filenode('compra_version') as v, pg_relation_filenode('archivo_generado') as a")).rows[0],
      });
      const antes = await foto();
      expect(antes.versiones).toHaveLength(3);
      expect(antes.archivos).toHaveLength(1);

      await aplicar(c, todas.slice(i));

      expect(await foto()).toEqual(antes);
      const nuevas = await c.query(
        `select (select count(*)::int from compra_version where moneda_montos is not null) as v,
                (select count(*)::int from archivo_generado where montos_en_soles is not null) as a,
                (select count(*)::int from compra_version where fecha_corregida is not null or tipo_cambio_corregido is not null) as c`,
      );
      expect(nuevas.rows[0]).toEqual({ v: 0, a: 0, c: 0 });
    } finally {
      await c?.end().catch(() => undefined);
      await raiz.query(`drop database if exists ${nombre} with (force)`).catch(() => undefined);
      await raiz.end().catch(() => undefined);
    }
  }, 120_000);
});

// =================================================================================================
describe("repositorios · quién escribe la marca (R-3)", () => {
  it("insertarCompras escribe 'PEN' en PEN y en USD con TC, y NULL en USD sin TC; evaluar recibe la marca", async () => {
    const c = await ec.cliente(X);
    const propuestaId = await ec.propuesta(X, c, { libro: "compras", nuevas: 3 });
    const vistas: CompraLeida[] = [];
    const evaluar: Evaluar = (f) => {
      vistas.push(f);
      return [];
    };
    const ids = await comoX((tx) =>
      insertarCompras(
        tx,
        { clienteId: c.id, periodo: PERIODO, propuestaId },
        [
          { ...identidad("F001", "1"), montos: MONTOS_DG },
          { ...identidad("F001", "2", { moneda: "USD", tipoCambio: "3.750" }), montos: MONTOS_DG },
          { ...identidad("F001", "3", { moneda: "USD", tipoCambio: null }), montos: MONTOS_DG },
        ],
        { evaluar },
      ),
    );
    expect(await marcas(ids[0]!)).toEqual(["PEN"]);
    expect(await marcas(ids[1]!)).toEqual(["PEN"]);
    expect(await marcas(ids[2]!)).toEqual([null]);
    expect(vistas.map((v) => v.monedaMontos)).toEqual(["PEN", "PEN", null]);
    const d = await comoX((tx) => leerDetalleCompra(tx, c.id, PERIODO, ids[1]!));
    expect(d?.compra.monedaMontos).toBe("PEN");
  });

  it("agregarCompra (alta en dólares ya convertida) escribe 'PEN'", async () => {
    const c = await ec.cliente(X);
    const r = await comoX((tx) =>
      agregarCompra(
        tx,
        {
          clienteId: c.id,
          periodo: PERIODO,
          usuarioId: ux,
          identidad: identidad("F009", "1", { moneda: "USD", tipoCambio: "3.750" }),
          montos: montos({ biDg: "375.11", igvDg: "67.54" }),
        },
        { evaluar: sinHallazgos().evaluar },
      ),
    );
    expect(r.version.monedaMontos).toBe("PEN");
    expect(await marcas(r.id)).toEqual(["PEN"]);
  });

  it("crearVersion guarda la marca que traen los datos", async () => {
    const c = await ec.cliente(X);
    const k = await agregada(c);
    const datos: DatosVersion = {
      montos: montos({ biDg: "375.00", igvDg: "67.50" }),
      excluida: false,
      motivo: null,
      clasificada: false,
      monedaMontos: "PEN",
    };
    const v = await comoX((tx) =>
      crearVersion(tx, { compraId: k.id, versionBase: 1, datos, accion: "convertir_soles", usuarioId: ux }, { evaluar: sinHallazgos().evaluar }),
    );
    expect(v.monedaMontos).toBe("PEN");
    expect(await marcas(k.id)).toEqual([null, "PEN"]);
  });

  it("los datos anteriores a la 072 se leen con marca null, y leerFilasReemplazo y leerLoteParaResumen traen la vigente", async () => {
    const c = await ec.cliente(X);
    const vieja = await agregada(c);
    const convertida = await agregada(c);
    await ec.version(X, convertida.id, 2, { monedaMontos: "PEN" });
    const d = await comoX((tx) => leerDetalleCompra(tx, c.id, PERIODO, vieja.id));
    expect(d?.compra.monedaMontos).toBeNull();
    const lote = await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 100));
    expect(Object.fromEntries(lote.map((f) => [f.id, f.monedaMontos]))).toEqual({ [vieja.id]: null, [convertida.id]: "PEN" });
    const filas = await comoX((tx) => leerFilasReemplazo(tx, c.id, PERIODO));
    expect(Object.fromEntries(filas.vigente.map((f) => [f.id, f.monedaMontos]))).toEqual({
      [vieja.id]: null,
      [convertida.id]: "PEN",
    });
  });
});

// =================================================================================================
describe("«Ya están en soles», «Convertir», editar y la pila de deshacer (CA-5)", () => {
  it("«Ya están en soles» no cambia montos, la versión 1 sigue igual; deshacer vuelve a por confirmar y rehacer a PEN", async () => {
    const c = await ec.cliente(X);
    const k = await agregada(c);
    const v1 = (await admin.query("select * from compra_version where compra_id = $1 and n = 1", [k.id])).rows[0];
    const r = await accion(k.id, 1, "confirmar_soles", { tipo: "ya_en_soles" });
    expect(r.version.monedaMontos).toBe("PEN");
    await pila(deshacer, c);
    expect(await marcas(k.id)).toEqual([null, "PEN", null]);
    await pila(rehacer, c);
    expect(await marcas(k.id)).toEqual([null, "PEN", null, "PEN"]);
    const filas = (await admin.query("select * from compra_version where compra_id = $1 order by n", [k.id])).rows;
    expect(filas[0]).toEqual(v1);
    expect(filas.map((f) => f.total)).toEqual(["118.00", "118.00", "118.00", "118.00"]);
  });

  it("«Convertir» guarda los soles; deshacer devuelve los dólares y la marca vacía", async () => {
    const c = await ec.cliente(X);
    const k = await agregada(c);
    await accion(k.id, 1, "convertir_soles", { tipo: "convertir", bi: "375.00", igv: "67.50" });
    await pila(deshacer, c);
    const filas = (await admin.query("select moneda_montos, total from compra_version where compra_id = $1 order by n", [k.id])).rows;
    expect(filas).toEqual([
      { moneda_montos: null, total: "118.00" },
      { moneda_montos: "PEN", total: "442.50" },
      { moneda_montos: null, total: "118.00" },
    ]);
  });

  it("si otro confirmó la marca sin cambiar montos, deshacer lo anterior responde fila_cambiada (la marca es parte de la versión)", async () => {
    const c = await ec.cliente(X);
    const k = await agregada(c);
    await accion(k.id, 1, "editar", { tipo: "bi", valor: "200.00" });
    await accion(k.id, 2, "confirmar_soles", { tipo: "ya_en_soles" }, ux2);
    await expect(pila(deshacer, c)).rejects.toMatchObject({ codigo: "fila_cambiada" });
    expect(await marcas(k.id)).toEqual([null, null, "PEN"]);
  });

  it("«Ya están en soles» saca de «por revisar» a una fila del SIRE sin cambiar montos; deshacer la devuelve", async () => {
    const c = await ec.cliente(X);
    const k = await sire(c);
    await ec.version(X, k.id, 2, { montos: { biDg: "200.00", igvDg: "36.00" } });
    const porRevisar = async () => (await comoX((tx) => contarMontosUsd(tx, c.id, PERIODO))).porRevisar;
    expect(await porRevisar()).toBe(1);
    await accion(k.id, 2, "confirmar_soles", { tipo: "ya_en_soles" });
    expect(await porRevisar()).toBe(0);
    const filas = (await admin.query("select total from compra_version where compra_id = $1 and n > 1 order by n", [k.id])).rows;
    expect(filas).toEqual([{ total: "236.00" }, { total: "236.00" }]);
    await pila(deshacer, c);
    expect(await porRevisar()).toBe(1);
  });

  it("editar una por confirmar conserva la marca vacía; editar una en soles conserva 'PEN'", async () => {
    const c = await ec.cliente(X);
    const pendiente = await agregada(c);
    const enSoles = await agregada(c, { monedaMontos: "PEN" });
    const a = await accion(pendiente.id, 1, "editar", { tipo: "bi", valor: "200.00" });
    const b = await accion(enSoles.id, 1, "editar", { tipo: "bi", valor: "200.00" });
    expect([a.version.monedaMontos, b.version.monedaMontos]).toEqual([null, "PEN"]);
    expect(await marcas(pendiente.id)).toEqual([null, null]);
    expect(await marcas(enSoles.id)).toEqual(["PEN", "PEN"]);
  });
});

// =================================================================================================
describe("por confirmar y por revisar: listarCompras y contarMontosUsd", () => {
  let c: ClientePrueba;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    c = await ec.cliente(X);
    let n = 0;
    const siguiente = () => ({ serie: "F001", numero: String(++n) });
    const SUBE: Partial<Montos> = { biDg: "200.00", igvDg: "36.00" };
    /** Mismo total que la versión 1 (100 + 18). */
    const MUEVE: Partial<Montos> = { biDg: "90.00", igvDg: "18.00", isc: "10.00" };
    const nueva = async (nombre: string, o: Partial<OpcionesCompra> = {}, origen: "sire" | "agregada" = "sire") => {
      const num = siguiente();
      const k = await (origen === "sire" ? sire(c, { ...num, ...o }) : agregada(c, { ...num, ...o }));
      id[nombre] = k.id;
      return { k, num };
    };

    // --- por confirmar: agregadas en dólares sin marca ---
    await nueva("pendiente", {}, "agregada");
    const editada = await nueva("pendienteEditada", {}, "agregada");
    await ec.version(X, editada.k.id, 2, { montos: SUBE });
    await nueva("agregadaSoles", { monedaMontos: "PEN" }, "agregada");
    const confirmada = await nueva("agregadaConfirmada", {}, "agregada");
    await ec.version(X, confirmada.k.id, 2, { monedaMontos: "PEN" });
    await nueva("agregadaPen", { moneda: "PEN", tipoCambio: null }, "agregada");
    const descartada = await nueva("agregadaDescartada", {}, "agregada");
    await admin.query("update compra set descartada_en = now() where id = $1", [descartada.k.id]);

    // --- por revisar: SIRE en dólares con TC, marca vacía, con versiones ---
    const conVersion = async (nombre: string, o: Partial<OpcionesCompra>, m: Partial<Montos> | undefined, extra = {}) => {
      const r = await nueva(nombre, o);
      await ec.version(X, r.k.id, 2, { montos: m, ...extra });
      return r;
    };
    await conVersion("totalCambiado", {}, SUBE);
    await conVersion("mismoTotal", {}, MUEVE);
    await nueva("sinTocar");
    await conVersion("totalCambiadoEnSoles", {}, SUBE, { monedaMontos: "PEN" });
    await conVersion("totalCambiadoPen", { moneda: "PEN", tipoCambio: null }, SUBE);
    await conVersion("totalCambiadoSinTc", { tipoCambio: null }, SUBE);

    // Sugerencia aceptada con el mismo total: solo cuenta si la versión PREVIA se evaluó con un XML no simulado.
    const conSugerencia = async (nombre: string, origenXml: "real" | "subido" | "simulado" | null, enVersion: 1 | 2 = 1) => {
      const r = await nueva(nombre);
      await ec.version(X, r.k.id, 2, { montos: MUEVE, accion: "sugerencia" });
      let xmlId: string | null = null;
      if (origenXml !== null) {
        const identidadXml = { rucEmisor: "20701000260", tipo: "01", serie: r.num.serie, numero: r.num.numero };
        xmlId = await ec.xml(X, c, identidadXml, { origen: origenXml, subidoPor: origenXml === "subido" ? ux : null });
      }
      await ec.evaluacion(X, r.k.id, enVersion, 1, xmlId);
      return r;
    };
    await conSugerencia("sugerenciaXmlReal", "real");
    await conSugerencia("sugerenciaXmlSubido", "subido");
    await conSugerencia("sugerenciaXmlSimulado", "simulado");
    await conSugerencia("sugerenciaSinXml", null);
    await conSugerencia("xmlSoloEnLaVersionNueva", "real", 2);
    const luego = await conSugerencia("sugerenciaYLuegoEditar", "real");
    await ec.version(X, luego.k.id, 3, { accion: "editar" });
  }, 60_000);

  const listar = async (filtro: "por_confirmar" | "por_revisar") => {
    const p = await comoX((tx) => listarCompras(tx, c.id, PERIODO, { limite: 100, montos: filtro }));
    const nombres = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));
    return p.filas.map((f) => nombres[f.compra.id]!).sort();
  };

  it("por_confirmar: agregadas USD sin marca, también las editadas", async () => {
    expect(await listar("por_confirmar")).toEqual(["pendiente", "pendienteEditada"]);
  });

  it("por_revisar: SIRE USD sin marca que cambió de total o aceptó una sugerencia con XML no simulado", async () => {
    expect(await listar("por_revisar")).toEqual(
      ["sugerenciaXmlReal", "sugerenciaXmlSubido", "sugerenciaYLuegoEditar", "totalCambiado"].sort(),
    );
  });

  it("contarMontosUsd cuenta las dos listas del cliente y periodo; otro periodo y otro estudio dan cero", async () => {
    expect(await comoX((tx) => contarMontosUsd(tx, c.id, PERIODO))).toEqual({ porConfirmar: 2, porRevisar: 4 });
    expect(await comoX((tx) => contarMontosUsd(tx, c.id, "202609"))).toEqual({ porConfirmar: 0, porRevisar: 0 });
    expect(await backend.withTenant({ tenantId: Y }, (tx) => contarMontosUsd(tx, c.id, PERIODO))).toEqual({
      porConfirmar: 0,
      porRevisar: 0,
    });
  });
});
