// Spec 058 · D-3, segunda causa (CI de `main`: CA-15 en 3293 ms). Regresión del PLAN, no del tiempo.
//   Tras borrar decenas de miles de versiones, `compra_version` queda con pocas filas vivas y dispersas y su índice único
//   (tenant_id, compra_id, n) inflado: el vacuum recorta la tabla, pero no el índice. PostgreSQL reparte las páginas del índice entre las
//   pocas filas que cree que hay, la búsqueda por compra le parece más cara que recorrer la tabla y la recorre ENTERA por cada compra
//   (5.000 compras: 2 a 3 s por lectura). Un ANALYZE posterior lo cura, así que aquí no se hace.
//   P-1  control: en ese estado, la misma sentencia sin la protección recorre la tabla (si no, estas pruebas no probarían nada).
//   P-2  ninguna lectura que busca la versión fila por fila repite un Seq Scan de `compra_version`.
//   P-3  los hallazgos de miles de compras entran por la compra: con sus tablas sin estadísticas, cada hallazgo se comparaba con todos los
//        ids pedidos (5.000: 3,4 s).
//   P-4  la protección no sale de la lectura: ni a lo que sigue en la transacción, ni a la siguiente de la misma conexión, ni tras un error.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EscenarioArchivos } from "./archivos-soporte";
import { abrirAdmin, exportado } from "./auth-soporte";
import { sinHallazgos, transformarFalso } from "./compras-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";

const P = "202603";
/** Versiones que infla el índice y se borran, y compras vivas que se leen. */
const INFLAR = 120_000;
const COMPRAS = 2_000;
const TABLAS = ["compra", "compra_version", "compra_evaluacion", "compra_hallazgo"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const de = (nombre: string) => (...a: unknown[]) => exportado<(...a: unknown[]) => Promise<any>>(nombre)(...a);

interface Nodo {
  "Node Type": string;
  "Relation Name"?: string;
  "Actual Loops"?: number;
  Plans?: Nodo[];
}
const nodos = (n: Nodo): Nodo[] => [n, ...(n.Plans ?? []).flatMap(nodos)];
const recorridos = (plan: Nodo): Nodo[] =>
  nodos(plan).filter((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === "compra_version");
const seRepite = (n: Nodo): boolean => (n["Actual Loops"] ?? 0) > 1;

interface Vista {
  texto: string;
  valores: unknown[];
  plan: Nodo;
}
const planDe = async (tx: Tx, texto: string, valores: unknown[], opciones: string): Promise<Nodo> => {
  const r = await tx.query(`explain (${opciones}costs off, format json) ${texto}`, valores);
  return (r.rows[0]["QUERY PLAN"] as { Plan: Nodo }[])[0]!.Plan;
};

/** La misma `tx`, que antes de cada lectura de versiones o hallazgos guarda su plan, con los ajustes que rigen en ese momento. */
function espiar(tx: Tx): { tx: Tx; vistas: Vista[] } {
  const vistas: Vista[] = [];
  const query = async (texto: string, valores: unknown[] = []) => {
    if (/^\s*(select|with)\b/.test(texto) && /compra_(version|hallazgo)/.test(texto))
      vistas.push({ texto, valores, plan: await planDe(tx, texto, valores, "analyze, timing off, ") });
    return tx.query(texto, valores);
  };
  return { tx: { query } as unknown as Tx, vistas };
}

let admin: Pool;
let ec: EscenarioArchivos;
let backend: ContappDb;
let X: string;
let c: ClientePrueba;
let usuario: string;
let archivo: string;
let ids: string[];

/** 2.000 compras del SIRE (1 de cada 5 en dólares) con su versión 1, como las deja una descarga: sin ANALYZE. */
async function cargar(): Promise<void> {
  const prop = await ec.propuesta(X, c, { periodo: P, libro: "compras", nuevas: COMPRAS });
  await ec.compra(X, c, { periodo: P, propuestaId: prop, serie: "F999", numero: "999999" }); // registra el estudio para la limpieza
  await admin.query(
    `with nuevas as (
       insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero, doc_tipo, doc_numero,
                           razon_social, fecha, moneda, tipo_cambio, origen, version_vigente)
       select $1, $2, $3, $4, '01|F001|' || i || '|6|20700000011', '01', 'F001', i::text, '6', '20700000011', 'PROVEEDOR SINTETICO SAC',
              date '2026-03-05', case when i % 5 = 0 then 'USD' else 'PEN' end, case when i % 5 = 0 then 3.7 end, 'sire', 1
         from generate_series(1, $5::int) i returning id)
     insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
                                 otros_tributos, total, accion)
     select $1, id, 1, 1000, 180, 0, 0, 0, 0, 0, 0, 0, 0, 1180, 'original' from nuevas`,
    [X, c.id, P, prop, COMPRAS],
  );
  await admin.query("insert into compra_evaluacion (tenant_id, compra_id, version_n, n) select tenant_id, id, 1, 1 from compra where tenant_id = $1", [X]);
  await admin.query(
    `insert into compra_hallazgo (tenant_id, compra_id, version_n, evaluacion_n, regla, lecturas, requiere_confirmacion)
     select tenant_id, id, 1, 1, 'R-NEW', '{}', false from compra where tenant_id = $1`,
    [X],
  );
}

/** Deja `compra_version` casi vacía y su índice con cientos de páginas, con las estadísticas de ese momento. */
async function inflar(): Promise<void> {
  const cx = await admin.connect();
  const T = randomUUID();
  try {
    await cx.query("set session_replication_role = replica"); // versiones sin compra: solo importan el índice y las páginas
    await cx.query("vacuum full compra_version"); // el mismo punto de partida, sin las páginas que dejaron las suites anteriores
    await cx.query(
      `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
                                   otros_tributos, total, accion)
       select $1, gen_random_uuid(), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'original' from generate_series(1, $2::int)`,
      [T, INFLAR],
    );
    // Quedan 20 filas, una cada 5 páginas: lo que sobrevive de una limpieza no está junto.
    await cx.query(
      `delete from compra_version where tenant_id = $1 and id not in (
         select distinct on (pagina) id from (select id, (ctid::text::point)[0]::int / 5 as pagina from compra_version where tenant_id = $1) x
          order by pagina limit 20)`,
      [T],
    );
    for (const t of [...TABLAS, "compra_version"]) await cx.query(`vacuum analyze ${t}`);
    // Y los hallazgos como los deja un ANALYZE que los vio recién borrados: páginas, pero ninguna fila viva (022 RP-2).
    await cx.query(
      `insert into compra_hallazgo (tenant_id, compra_id, version_n, evaluacion_n, regla, lecturas, requiere_confirmacion)
       select $1, gen_random_uuid(), 1, 1, 'R-NEW', '{}', false from generate_series(1, 2000)`,
      [T],
    );
    await cx.query("delete from compra_hallazgo where tenant_id = $1", [T]);
    await cx.query("analyze compra_hallazgo");
  } finally {
    cx.release(true);
  }
  inflado = T;
}
let inflado: string | undefined;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioArchivos(admin);
  backend = crearDb("contapp_backend", 1);
  for (const t of TABLAS) await admin.query(`alter table ${t} set (autovacuum_enabled = false)`);
  X = (await ec.estudio()).id;
  c = await ec.cliente(X);
  usuario = await ec.usuarioDe(X);
  await inflar();
  await cargar();
  archivo = (await ec.archivo(X, c, usuario, { periodo: P })).id;
  ids = (await admin.query("select id from compra where tenant_id = $1 order by id", [X])).rows.map((f) => f.id as string);
}, 120_000);

afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  if (admin !== undefined) {
    const cx = await admin.connect();
    await cx.query("set session_replication_role = replica");
    if (inflado !== undefined) await cx.query("delete from compra_version where tenant_id = $1", [inflado]);
    // Que las suites que siguen no hereden ni el índice inflado ni sus estadísticas.
    await cx.query("reindex table compra_version");
    for (const t of TABLAS) {
      await cx.query(`alter table ${t} reset (autovacuum_enabled)`);
      await cx.query(`vacuum analyze ${t}`);
    }
    cx.release(true);
    await admin.end();
  }
}, 120_000);

const enTx = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: usuario }, fn);
const ajuste = async (tx: Tx) => (await tx.query("select current_setting('enable_seqscan') as v")).rows[0].v as string;

const listar = de("listarCompras");
const LECTURAS: [string, (tx: Tx) => Promise<unknown>][] = [
  ["el listado", (tx) => listar(tx, c.id, P, { limite: 5000 })],
  ["la página de 200", (tx) => listar(tx, c.id, P, { limite: 200 })],
  ["los ids del filtro", (tx) => de("idsDelFiltro")(tx, c.id, P, {})],
  ["los extras de la grilla", (tx) => de("leerExtrasGrilla")(tx, ids)],
  ["el lote del resumen", (tx) => de("leerLoteParaResumen")(tx, c.id, P, null, 5000)],
  ["el lote de los totales", (tx) => de("leerLoteParaResumen")(tx, c.id, P, null, 5000, ids)],
  ["los estados de montos", (tx) => de("leerEstadosMontos")(tx, c.id, P)],
  ["el conteo de dólares", (tx) => de("contarMontosUsd")(tx, c.id, P)],
  ["las existentes de la descarga (worker)", (tx) => de("leerExistentesCompras")(tx, c.id, P)],
  ["las que ganan documento modificado (worker)", (tx) =>
    de("comprasQueGananModificado")(
      tx,
      { clienteId: c.id, periodo: P },
      ids.map((_, i) => ({
        clave: `01|F001|${i + 1}|6|20700000011`,
        datosOficiales: { modificado: { fecha: "2026-02-01", tipo: "01", serie: "F001", numero: "1" } },
      })),
    )],
  ["las filas del archivo de reemplazo", (tx) => de("leerFilasReemplazo")(tx, c.id, P, (x: unknown) => x)],
  ["los avisos de moneda del archivo", (tx) => de("avisosMonedaDeArchivos")(tx, [archivo])],
  ["el historial del proveedor", (tx) =>
    de("leerHistorialProveedor")(tx, c.id, "202604", { docTipo: "6", docNumero: "20700000011" })],
];

/** Las que tienen algún recorrido de `compra_version` que se repitió por fila. */
const repetidos = (vistas: Vista[]) =>
  vistas.filter((v) => recorridos(v.plan).some(seRepite)).map((v) => v.texto.trim().slice(0, 80));

describe("D-3 · buscar la versión de cada compra no depende de las estadísticas", () => {
  it("P-1 · control: sin la protección, este estado hace recorrer compra_version por cada compra", async () => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      await listar(e.tx, c.id, P, { limite: 200 });
      const [listado] = e.vistas;
      await tx.query("select set_config('enable_seqscan', 'on', true)");
      expect(recorridos(await planDe(tx, listado!.texto, listado!.valores, ""))).not.toEqual([]);
    });
  });

  it.each(LECTURAS)("P-2 · %s", async (_nombre, leer) => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      await leer(e.tx);
      expect(e.vistas.length).toBeGreaterThan(0);
      expect(repetidos(e.vistas)).toEqual([]);
      expect(await ajuste(tx)).toBe("on");
    });
  });

  it("P-2 · el listado en todos los órdenes", async () => {
    const ordenes = exportado<readonly string[]>("ORDENES_LISTADO_COMPRAS");
    expect(ordenes.length).toBeGreaterThan(10);
    await enTx(async (tx) => {
      const e = espiar(tx);
      for (const orden of ordenes)
        for (const sentido of ["asc", "desc"]) await listar(e.tx, c.id, P, { limite: 50, orden, sentido });
      expect(e.vistas.length).toBeGreaterThanOrEqual(ordenes.length * 2);
      expect(repetidos(e.vistas)).toEqual([]);
    });
  }, 60_000);

  it("P-3 · los hallazgos vigentes leen cada compra una vez", async () => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      const m = await de("leerHallazgosVigentes")(e.tx, ids);
      expect(m.size).toBe(ids.length);
      expect(e.vistas).toHaveLength(1);
      expect(nodos(e.vistas[0]!.plan).filter((n) => n["Relation Name"] === "compra" && seRepite(n))).toEqual([]);
    });
  });

  it("P-2 · la masiva y deshacer", async () => {
    const pila = { clienteId: c.id, periodo: P, usuarioId: usuario };
    const { evaluar } = sinHallazgos();
    await enTx(async (tx) => {
      const e = espiar(tx);
      const items = ids.map((compraId) => ({ compraId, versionBase: 1 }));
      const f = { transformar: transformarFalso, evaluar };
      const m = await de("aplicarMasiva")(e.tx, { ...pila, accion: "clasificar", parametros: { tipo: "dng" }, items }, f);
      expect(m.aplicadas).toBe(ids.length);
      const d = await de("deshacer")(e.tx, pila, { evaluar });
      expect(d.filas).toBe(ids.length);
      expect(e.vistas.length).toBeGreaterThanOrEqual(4);
      expect(repetidos(e.vistas)).toEqual([]);
      expect(await ajuste(tx)).toBe("on");
    });
  }, 60_000);

  it("P-4 · tras un error dentro de la lectura sale el error de siempre y la siguiente transacción empieza limpia", async () => {
    const fallo = await enTx((tx) => de("leerExtrasGrilla")({ query: (t: string, v: unknown[]) =>
      tx.query(t.includes("compra_version") ? "select 1/0" : t, t.includes("compra_version") ? [] : v) }, ids)).catch((x: unknown) => x);
    expect(fallo).toMatchObject({ name: "ComprasRepoError", codigo: "22012" });
    // `poolMax` = 1: es la misma conexión.
    expect(await enTx(ajuste)).toBe("on");
  });
});

// Spec 058b · B3 (rojo). Las lecturas que miran la fecha y el TC vigentes (orden, cursor, «corregida», detalle y corregir) siguen
// buscando la versión de cada compra por su índice. Va al final: deja todas las filas corregidas.
describe("058b · con las filas corregidas, las lecturas siguen por el índice", () => {
  const MONTOS = "bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper, otros_tributos, total";

  beforeAll(async () => {
    await admin.query(
      `insert into compra_version (tenant_id, compra_id, n, ${MONTOS}, accion, moneda_montos, fecha_corregida, tipo_cambio_corregido)
       select v.tenant_id, v.compra_id, v.n + 1, ${MONTOS.split(", ").map((m) => `v.${m}`).join(", ")}, 'corregir', 'PEN',
              date '2026-03-01' + (c.numero::int % 20), case when c.moneda = 'USD' then 3.8 end
         from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente
        where c.tenant_id = $1 and c.numero ~ '^[0-9]+$'`,
      [X],
    );
    await admin.query("update compra set version_vigente = version_vigente + 1 where tenant_id = $1 and numero ~ '^[0-9]+$'", [X]);
  }, 60_000);

  it("orden y cursor por fecha, TC y origen: la segunda página sigue a la primera y ningún plan recorre la tabla", async () => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      for (const orden of ["fecha", "tipoCambio", "origen"]) {
        for (const sentido of ["asc", "desc"]) {
          const una = await listar(e.tx, c.id, P, { limite: 50, orden, sentido });
          const dos = await listar(e.tx, c.id, P, { limite: 50, orden, sentido, cursor: una.siguiente });
          const ids2 = new Set([...una.filas, ...dos.filas].map((f: { compra: { id: string } }) => f.compra.id));
          expect(ids2.size, `${orden} ${sentido}`).toBe(100);
        }
      }
      const porFecha = await listar(e.tx, c.id, P, { limite: 1, orden: "fecha", sentido: "desc" });
      expect(porFecha.filas[0].compra).toMatchObject({ fecha: "2026-03-20", fechaOriginal: "2026-03-05" });
      expect(repetidos(e.vistas)).toEqual([]);
    });
  }, 60_000);

  it.each(LECTURAS)("P-2 · %s", async (_nombre, leer) => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      await leer(e.tx);
      expect(e.vistas.length).toBeGreaterThan(0);
      expect(repetidos(e.vistas)).toEqual([]);
      expect(await ajuste(tx)).toBe("on");
    });
  });

  it("el detalle (historial con su fecha y TC) y corregir en lote con deshacer no recorren la tabla por fila", async () => {
    const pila = { clienteId: c.id, periodo: P, usuarioId: usuario };
    const { evaluar } = sinHallazgos();
    await enTx(async (tx) => {
      const e = espiar(tx);
      const d = await de("leerDetalleCompra")(e.tx, c.id, P, ids[0]);
      expect(d.versiones.at(-1)).toHaveProperty("fecha");
      const corregidas = (
        await admin.query("select id, version_vigente from compra where tenant_id = $1 and numero ~ '^[0-9]+$' order by id limit 500", [X])
      ).rows as { id: string; version_vigente: number }[];
      const m = await de("aplicarMasiva")(
        e.tx,
        {
          ...pila,
          accion: "corregir",
          parametros: { tipo: "corregir", fecha: "2026-03-25" },
          items: corregidas.map((x) => ({ compraId: x.id, versionBase: x.version_vigente })),
        },
        { transformar: transformarFalso, evaluar },
      );
      expect(m.aplicadas).toBe(corregidas.length);
      expect((await de("deshacer")(e.tx, pila, { evaluar })).filas).toBe(corregidas.length);
      expect(repetidos(e.vistas)).toEqual([]);
      expect(await ajuste(tx)).toBe("on");
    });
  }, 60_000);
});
