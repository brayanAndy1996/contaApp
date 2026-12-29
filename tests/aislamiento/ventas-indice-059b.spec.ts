// Spec 059b · C3 (rojo). Regresión del PLAN, no del tiempo (como `compras-indice-058r`). Tras borrar muchas versiones,
// `venta_version` queda con pocas filas vivas y su índice (tenant_id, venta_id, n) inflado: sin protección, PostgreSQL recorre
// la tabla entera por CADA venta. Toda lectura con la versión vigente va en `porIndice`, también la prorrata.
//   P-1  control: en ese estado, la misma sentencia sin la protección recorre la tabla (si no, lo demás no probaría nada).
//   P-2  ninguna lectura recorre `venta_version`, ni repite un recorrido de `venta_exclusion`, y la protección no sale de ella.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import {
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerFilaVenta,
  leerTotalesVentasProrrata,
  leerVersionesVenta,
  listarVentas,
} from "./venta-version-soporte";
import { EscenarioVentas } from "./ventas-soporte";

const P = "202603";
/** Versiones que inflan el índice y se borran, y ventas vivas que se leen. */
const INFLAR = 120_000;
const VENTAS = 2_000;
const TABLAS = ["venta", "venta_version", "venta_exclusion"] as const;
const MONTOS = "base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total";

interface Nodo {
  "Node Type": string;
  "Relation Name"?: string;
  "Actual Loops"?: number;
  Plans?: Nodo[];
}
const nodos = (n: Nodo): Nodo[] => [n, ...(n.Plans ?? []).flatMap(nodos)];
const recorridos = (plan: Nodo, tabla: string): Nodo[] =>
  nodos(plan).filter((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === tabla);

interface Vista {
  texto: string;
  valores: unknown[];
  plan: Nodo;
}
const planDe = async (tx: Tx, texto: string, valores: unknown[], opciones: string): Promise<Nodo> => {
  const r = await tx.query(`explain (${opciones}costs off, format json) ${texto}`, valores);
  return (r.rows[0]["QUERY PLAN"] as { Plan: Nodo }[])[0]!.Plan;
};

/** La misma `tx`, que antes de cada lectura de versiones guarda su plan, con los ajustes que rigen en ese momento. */
function espiar(tx: Tx): { tx: Tx; vistas: Vista[] } {
  const vistas: Vista[] = [];
  const query = async (texto: string, valores: unknown[] = []) => {
    if (/^\s*(select|with)\b/.test(texto) && /venta_version/.test(texto))
      vistas.push({ texto, valores, plan: await planDe(tx, texto, valores, "analyze, timing off, ") });
    return tx.query(texto, valores);
  };
  return { tx: { query } as unknown as Tx, vistas };
}

let admin: Pool;
let ec: EscenarioVentas;
let backend: ContappDb;
let X: string;
let c: ClientePrueba;
let usuario: string;
let una: string;
let inflado: string | undefined;

/** 2.000 ventas del SIRE (1 de cada 5 en dólares) con su versión 2: sin ANALYZE. */
async function cargar(): Promise<void> {
  const prop = await ec.propuesta(X, c, { periodo: P, nuevas: VENTAS }); // registra el estudio para la limpieza
  await admin.query(
    `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
                        tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, ${MONTOS})
     select $1, $2, $3, $4, 'sire', '01|F001|' || i, '01', 'F001', i::text, i, date '2026-03-05', '0', '-',
            case when i % 5 = 0 then 'USD' else 'PEN' end, case when i % 5 = 0 then 3.7 end, 1000, 180, 0, 0, 0, 0, 0, 1180
       from generate_series(1, $5::int) i`,
    [X, c.id, P, prop, VENTAS],
  );
  await admin.query(
    `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, ${MONTOS}, accion, usuario_id)
     select tenant_id, cliente_id, periodo, id, 2, 0, 0, 0, 0, 0, 0, 0, 0, 'cero', $2 from venta where tenant_id = $1`,
    [X, usuario],
  );
}

/** Deja `venta_version` casi vacía y su índice con cientos de páginas, con las estadísticas de ese momento. */
async function inflar(): Promise<void> {
  const cx = await admin.connect();
  const T = randomUUID();
  try {
    await cx.query("set session_replication_role = replica"); // versiones sin venta: solo importan el índice y las páginas
    await cx.query("vacuum full venta_version"); // el mismo punto de partida, sin las páginas que dejaron las suites anteriores
    await cx.query(
      `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, ${MONTOS}, accion, usuario_id)
       select $1, $1, $3, gen_random_uuid(), 2, 0, 0, 0, 0, 0, 0, 0, 0, 'cero', $1 from generate_series(1, $2::int)`,
      [T, INFLAR, P],
    );
    inflado = T;
    // Quedan 20 filas, una cada 3 páginas: lo que sobrevive de una limpieza no está junto. Son unas 60 páginas de tabla, y
    // recorrerlas cuesta al planificador ~60 frente a ~100 por el índice. Con una cada 5 salían ~100 contra ~100 (P-1 al azar).
    await cx.query(
      `delete from venta_version where tenant_id = $1 and venta_id not in (
         select distinct on (pagina) venta_id from
           (select venta_id, (ctid::text::point)[0]::int / 3 as pagina from venta_version where tenant_id = $1) x
          order by pagina limit 20)`,
      [T],
    );
    for (const t of [...TABLAS, "venta_version"]) await cx.query(`vacuum analyze ${t}`);
  } finally {
    cx.release(true);
  }
}

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioVentas(admin);
  backend = crearDb("contapp_backend", 1);
  for (const t of TABLAS) await admin.query(`alter table ${t} set (autovacuum_enabled = false)`);
  X = (await ec.estudio()).id;
  c = await ec.cliente(X);
  usuario = await ec.usuarioDe(X);
  await inflar();
  await cargar();
  una = (await admin.query("select id from venta where tenant_id = $1 and numero = '7'", [X])).rows[0].id as string;
}, 120_000);

afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  if (admin !== undefined) {
    const cx = await admin.connect();
    await cx.query("set session_replication_role = replica");
    if (inflado !== undefined) await cx.query("delete from venta_version where tenant_id = $1", [inflado]);
    // Que las suites que siguen no hereden ni el índice inflado ni sus estadísticas.
    for (const t of TABLAS) {
      await cx.query(`alter table ${t} reset (autovacuum_enabled)`).catch(() => undefined);
      await cx.query(`vacuum analyze ${t}`).catch(() => undefined);
    }
    await cx.query("reindex table venta_version").catch(() => undefined);
    cx.release(true);
    await admin.end();
  }
}, 120_000);

const enTx = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X, userId: usuario }, fn);
const ajuste = async (tx: Tx) => (await tx.query("select current_setting('enable_seqscan') as v")).rows[0].v as string;

const LECTURAS: [string, (tx: Tx) => Promise<unknown>][] = [
  ["la página de 50", (tx) => listarVentas(tx, c.id, P, { pagina: 1, tamano: 50 })],
  ["todas", (tx) => listarVentas(tx, c.id, P, { pagina: 1, tamano: "todas" })],
  ["el filtro por monto y su conteo", (tx) => listarVentas(tx, c.id, P, { pagina: 1, tamano: 50, min: "0", max: "100" })],
  ["el resumen y la correlatividad", (tx) => leerFilasVentas(tx, c.id, P)],
  ["una venta por id (lupa)", (tx) => leerFilaVenta(tx, c.id, P, una)],
  ["las filas del archivo de reemplazo", (tx) => leerFilasReemplazoVentas(tx, c.id, P, (v) => v)],
  ["la prorrata de 12 meses", (tx) =>
    leerTotalesVentasProrrata(tx, c.id, Array.from({ length: 12 }, (_, i) => `2026${String(i + 1).padStart(2, "0")}`))],
  ["el historial de una venta", (tx) => leerVersionesVenta(tx, c.id, P, una)],
];

describe("059b · buscar la versión vigente de cada venta no depende de las estadísticas", () => {
  it("P-1 · control: sin la protección, este estado hace recorrer venta_version por cada venta", async () => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      await listarVentas(e.tx, c.id, P, { pagina: 1, tamano: 50 });
      const listado = e.vistas.find((v) => /limit/i.test(v.texto));
      expect(listado, "la grilla no lee venta_version").toBeDefined();
      await tx.query("select set_config('enable_seqscan', 'on', true)");
      expect(recorridos(await planDe(tx, listado!.texto, listado!.valores, ""), "venta_version")).not.toEqual([]);
    });
  });

  it.each(LECTURAS)("P-2 · %s", async (_nombre, leer) => {
    await enTx(async (tx) => {
      const e = espiar(tx);
      await leer(e.tx);
      expect(e.vistas.length, "no lee venta_version").toBeGreaterThan(0);
      const malas = e.vistas.filter(
        (v) =>
          recorridos(v.plan, "venta_version").length > 0 ||
          recorridos(v.plan, "venta_exclusion").some((x) => (x["Actual Loops"] ?? 0) > 1),
      );
      expect(malas.map((v) => v.texto.trim().slice(0, 80))).toEqual([]);
      // 060a: lo vigente incluye las columnas nuevas y sigue saliendo por el mismo índice.
      expect(e.vistas.filter((v) => !/descuento_base/.test(v.texto)).map((v) => v.texto.trim().slice(0, 80))).toEqual([]);
      expect(await ajuste(tx)).toBe("on");
    });
  }, 60_000);
});
