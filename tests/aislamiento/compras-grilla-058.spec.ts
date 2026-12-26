// Spec 058a · T1 (rojo). Lecturas de la grilla de compras en `packages/db` contra la BD real, con RLS (plan «Contratos · db»;
// CA-3, CA-12, CA-13 en su parte de datos; R-1 a R-3). Datos sintéticos; los montos viajan como cadenas.
//
// CONTRATO QUE FIJAN ESTAS PRUEBAS (T3 lo implementa; todo exportado por `@contapp/db`):
//   listarCompras(tx, clienteId, periodo, filtros): suma `orden` (ids de `ORDENES_COMPRAS`: tipo, comprobante, proveedor, fecha,
//     vencimiento, tipoCambio, glosa, estado, origen, moneda, destino, alertas, las 10 columnas de monto y total) y
//     `sentido` (asc | desc). Sin ellos, fecha ascendente. Clave con los vacíos al final en ambos sentidos y, en los empates,
//     siempre fecha, serie, número e id ascendentes. `siguiente` es opaco: se devuelve tal cual como `cursor`.
//   idsDelFiltro(tx, clienteId, periodo, filtros): Promise<string[]>, con los mismos filtros (sin cursor, limite ni orden).
//   leerExtrasGrilla(tx, ids): Promise<Map<id, { corregida: boolean; glosa: { texto: string; mas: number } | null }>>, con una
//     entrada por cada compra visible de `ids` (también sin glosa y sin corregir).
//   leerLoteParaResumen(tx, clienteId, periodo, despuesDe, tamano, ids?): con `ids`, solo esas compras del cliente y periodo.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";
import { COLUMNAS_MONTO, montos, PERIODO, sinHallazgos, transformarFalso, type Montos } from "./compras-soporte";
import {
  aplicarAccion,
  deshacer,
  EscenarioXml,
  identidadDe,
  type OrigenXml,
} from "./compras-xml-soporte";

type Sentido = "asc" | "desc";
type Vista = "con_igv" | "sin_igv" | "excluidas";
interface Filtros {
  vista?: Vista;
  alertas?: boolean;
  proveedorNuevo?: boolean;
  segunHistorial?: boolean;
  regla?: string;
  montos?: "por_confirmar" | "por_revisar";
  q?: string;
}
interface Pagina {
  filas: { compra: { id: string } }[];
  siguiente: unknown;
}
interface Extra {
  corregida: boolean;
  glosa: { texto: string; mas: number } | null;
}

const listarCompras = (tx: Tx, c: string, p: string, f: Filtros & { limite: number; cursor?: unknown; orden?: string; sentido?: Sentido }) =>
  exportado<(tx: Tx, c: string, p: string, f: unknown) => Promise<Pagina>>("listarCompras")(tx, c, p, f);
const idsDelFiltro = (tx: Tx, c: string, p: string, f: Filtros) =>
  exportado<(tx: Tx, c: string, p: string, f: Filtros) => Promise<string[]>>("idsDelFiltro")(tx, c, p, f);
const leerExtrasGrilla = (tx: Tx, ids: string[]) =>
  exportado<(tx: Tx, ids: string[]) => Promise<Map<string, Extra>>>("leerExtrasGrilla")(tx, ids);
const leerLoteParaResumen = (tx: Tx, c: string, p: string, despuesDe: string | null, n: number, ids?: string[]) =>
  exportado<(...a: unknown[]) => Promise<{ id: string }[]>>("leerLoteParaResumen")(tx, c, p, despuesDe, n, ids);

let admin: Pool;
let ec: EscenarioXml;
let backend: ContappDb;
let X: string;
let Y: string;
let propX: string;
let usuario: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioXml(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  backend = crearDb("contapp_backend", 6);
  propX = await ec.propuesta(X, await ec.cliente(X), { libro: "compras", nuevas: 1 });
  usuario = await ec.usuarioDe(X);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await admin?.end();
});

const comoX = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: X }, fn);
const comoY = <T>(fn: (tx: Tx) => Promise<T>) => backend.withTenant({ tenantId: Y }, fn);

/** El vencimiento vive en la versión, que es inmutable: se escribe como lo haría la siembra, sin triggers. */
const fijarVencimiento = async (compraId: string, fecha: string) => {
  const c = await admin.connect();
  try {
    await c.query("set session_replication_role = replica");
    await c.query("update compra_version set fecha_vencimiento = $2 where compra_id = $1", [compraId, fecha]);
  } finally {
    c.release(true);
  }
};

interface Sembrar {
  tipoDoc?: string;
  serie: string;
  numero: string;
  docNumero?: string;
  razonSocial?: string | null;
  fecha?: string;
  moneda?: "PEN" | "USD";
  tipoCambio?: string | null;
  origen?: "sire" | "agregada";
  montos?: Partial<Montos>;
}
const sembrar = (c: ClientePrueba, o: Sembrar, periodo = PERIODO) =>
  ec.compra(X, c, { ...o, periodo, ...(o.origen === "agregada" ? {} : { propuestaId: propX }) });

const xmlDe = (c: ClientePrueba, o: Sembrar, descripciones: string[], origen: OrigenXml = "real") =>
  ec.xml(X, c, identidadDe(o), {
    origen,
    subidoPor: origen === "subido" ? usuario : null,
    detalle: { items: descripciones.map((descripcion) => ({ descripcion })) },
  });

const centimos = (s: string): bigint => BigInt(s.replace(".", ""));

// --- orden -----------------------------------------------------------------------------------------------------------------

/** Posición de cada fila en cada clave (`null` = vacío); las de monto salen de los montos. Escrito a mano: es el oráculo. */
interface Claves {
  tipo: number;
  comprobante: number;
  proveedor: number | null;
  vencimiento: number | null;
  tipoCambio: number | null;
  glosa: number | null;
  estado: number;
  origen: number;
  moneda: number;
  destino: number;
  alertas: number | null;
}
interface FilaOrden {
  nombre: string;
  id: string;
  fecha: string;
  serie: string;
  numero: string;
  montos: Montos;
  claves: Claves;
}

const ORDENES = [
  "tipo",
  "comprobante",
  "proveedor",
  "fecha",
  "vencimiento",
  "tipoCambio",
  "glosa",
  "estado",
  "origen",
  "moneda",
  "destino",
  "alertas",
  ...COLUMNAS_MONTO,
  "total",
] as const;
type Orden = (typeof ORDENES)[number];

const clave = (f: FilaOrden, o: Orden): bigint | null => {
  if (o === "fecha") return BigInt(f.fecha.replaceAll("-", ""));
  if (o === "total" || (COLUMNAS_MONTO as readonly string[]).includes(o)) return centimos(f.montos[o as keyof Montos]);
  const v = f.claves[o as keyof Claves];
  return v === null ? null : BigInt(v);
};
const comparar = <T>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);
const esperado = (filas: FilaOrden[], o: Orden, sentido: Sentido): string[] =>
  [...filas]
    .sort((a, b) => {
      const [ka, kb] = [clave(a, o), clave(b, o)];
      if (ka !== kb) {
        if (ka === null) return 1;
        if (kb === null) return -1;
        return comparar(ka, kb) * (sentido === "asc" ? 1 : -1);
      }
      return (
        comparar(a.fecha, b.fecha) ||
        comparar(a.serie, b.serie) ||
        comparar(BigInt(a.numero), BigInt(b.numero)) ||
        comparar(a.id, b.id)
      );
    })
    .map((f) => f.nombre);

describe("listarCompras · orden por cada columna, en ambos sentidos", () => {
  let c: ClientePrueba;
  const filas: FilaOrden[] = [];
  const nombreDe = new Map<string, string>();

  beforeAll(async () => {
    c = await ec.cliente(X);
    const poner = async (
      nombre: string,
      o: Sembrar & { fecha: string; razonSocial: string | null; montos: Partial<Montos> },
      claves: Claves,
      vigente?: Partial<Montos>,
    ) => {
      const s = await sembrar(c, o);
      if (vigente) await ec.version(X, s.id, 2, { montos: vigente });
      nombreDe.set(s.id, nombre);
      filas.push({ nombre, id: s.id, fecha: o.fecha, serie: o.serie, numero: o.numero, montos: montos(vigente ?? o.montos), claves });
      return s;
    };

    // r1: SUNAT, soles, DG, vence, glosa «Zapatillas».
    const o1 = { serie: "F001", numero: "1000", docNumero: "20100070901", razonSocial: "gamma sac", fecha: "2026-10-05", montos: { biDg: "100.00", igvDg: "18.00" } };
    const r1 = await poner("r1", o1, { tipo: 1, comprobante: 4, proveedor: 4, vencimiento: 2, tipoCambio: null, glosa: 3, estado: 2, origen: 2, moneda: 1, destino: 1, alertas: null });
    // r2: SUNAT, USD, DNG, con R-ISC, sin vencimiento.
    const o2 = { tipoDoc: "03", serie: "F001", numero: "999", docNumero: "20100070908", razonSocial: "BETA SAC", fecha: "2026-10-05", moneda: "USD" as const, tipoCambio: "3.750", montos: { biDng: "200.00", igvDng: "36.00" } };
    const r2 = await poner("r2", o2, { tipo: 2, comprobante: 3, proveedor: 2, vencimiento: null, tipoCambio: 2, glosa: 1, estado: 1, origen: 2, moneda: 2, destino: 3, alertas: 1 });
    // r3: a mano, USD sin marca (montos por confirmar → con observación), DGNG, sin XML.
    const o3 = { origen: "agregada" as const, tipoDoc: "03", serie: "B001", numero: "7", docNumero: "20100070903", razonSocial: "Álamo SAC", fecha: "2026-10-10", moneda: "USD" as const, tipoCambio: "3.700", montos: { biDgng: "50.00", igvDgng: "9.00" } };
    const r3 = await poner("r3", o3, { tipo: 2, comprobante: 1, proveedor: 1, vencimiento: 1, tipoCambio: 1, glosa: null, estado: 1, origen: 1, moneda: 2, destino: 2, alertas: null });
    // r4: nota de crédito corregida, Mixta, sin razón social, con R-ISC.
    const o4 = { tipoDoc: "07", serie: "F002", numero: "1", docNumero: "20100070904", razonSocial: null, fecha: "2026-10-01", montos: { biDg: "-5.00", igvDg: "-0.90" } };
    const r4 = await poner(
      "r4",
      o4,
      { tipo: 3, comprobante: 5, proveedor: null, vencimiento: 3, tipoCambio: null, glosa: 1, estado: 1, origen: 3, moneda: 1, destino: 4, alertas: 1 },
      { biDg: "-10.00", igvDg: "-1.80", biDng: "-20.00", igvDng: "-3.60" },
    );
    // r5: San Juan sintético (ISC, ICBPER, otros), Sin base, con R-MIX, mismo vencimiento que r1.
    const o5 = { serie: "F001", numero: "5", docNumero: "20100070905", razonSocial: "delta sac", fecha: "2026-10-07", montos: { noGravado: "30.00", isc: "5.00", icbper: "0.40", otrosTributos: "2.00" } };
    const r5 = await poner("r5", o5, { tipo: 1, comprobante: 2, proveedor: 3, vencimiento: 2, tipoCambio: null, glosa: 2, estado: 1, origen: 2, moneda: 1, destino: 5, alertas: 2 });
    // r6 y r7: empatan en todo, incluso fecha, serie y número: decide el id. TC 10.500 (como texto iría antes que 3.700).
    const o6 = { serie: "F009", numero: "1", docNumero: "20100070906", razonSocial: "omega sac", fecha: "2026-10-12", moneda: "USD" as const, tipoCambio: "10.500", montos: { biDg: "10.00", igvDg: "1.80" } };
    const gemelas: Claves = { tipo: 1, comprobante: 6, proveedor: 5, vencimiento: null, tipoCambio: 3, glosa: null, estado: 2, origen: 2, moneda: 2, destino: 1, alertas: null };
    await poner("r6", o6, gemelas);
    await poner("r7", { ...o6, docNumero: "20100070907" }, gemelas);

    await ec.hallazgo(X, r2.id, 1, "R-ISC");
    await ec.hallazgo(X, r4.id, 2, "R-ISC");
    await ec.hallazgo(X, r5.id, 1, "R-MIX");
    await fijarVencimiento(r1.id, "2026-11-10");
    await fijarVencimiento(r3.id, "2026-10-20");
    await fijarVencimiento(r4.id, "2026-12-01");
    await fijarVencimiento(r5.id, "2026-11-10");
    await xmlDe(c, o1, ["Zapatillas urbanas"]);
    await xmlDe(c, o2, ["aceite vegetal"]);
    await xmlDe(c, o4, ["aceite vegetal", "envase"]);
    await xmlDe(c, o5, ["Ñandú: carne"]);
    // r6 solo tiene un XML simulado: su glosa sigue vacía.
    await xmlDe(c, o6, ["AAA simulada"], "simulado");
  });

  const nombres = (p: Pagina) => p.filas.map((f) => nombreDe.get(f.compra.id)!);

  /** Todas las páginas de 2 en 2, devolviendo el cursor tal como llega. */
  const porPaginas = async (orden: Orden, sentido: Sentido): Promise<string[]> => {
    const vistas: string[] = [];
    let cursor: unknown = null;
    for (let i = 0; i <= filas.length; i++) {
      const p: Pagina = await comoX((tx) =>
        listarCompras(tx, c.id, PERIODO, { limite: 2, orden, sentido, ...(cursor === null ? {} : { cursor }) }),
      );
      vistas.push(...nombres(p));
      if (p.siguiente === null) return vistas;
      cursor = p.siguiente;
    }
    throw new Error("la paginación no termina");
  };

  describe.each(ORDENES)("orden %s", (orden) => {
    it.each(["asc", "desc"] as const)("%s: completo y por páginas de 2, sin repetir ni saltar", async (sentido) => {
      const p = await comoX((tx) => listarCompras(tx, c.id, PERIODO, { limite: 50, orden, sentido }));
      expect(nombres(p)).toEqual(esperado(filas, orden, sentido));
      expect(await porPaginas(orden, sentido)).toEqual(esperado(filas, orden, sentido));
    });
  });

  it("sin orden ni sentido es fecha ascendente, como hasta ahora", async () => {
    const p = await comoX((tx) => listarCompras(tx, c.id, PERIODO, { limite: 50 }));
    expect(nombres(p)).toEqual(esperado(filas, "fecha", "asc"));
  });

  it("el proveedor se ordena por sus primeros 60 caracteres: lo demás empata y manda la fecha", async () => {
    const d = await ec.cliente(X);
    const prefijo = "PROVEEDOR SINTETICO CON UNA RAZON SOCIAL LARGUISIMA DE PRUEBA ".slice(0, 60);
    const tarde = await sembrar(d, { serie: "F001", numero: "1", razonSocial: `${prefijo} AAA`, fecha: "2026-10-09" });
    const pronto = await sembrar(d, { serie: "F001", numero: "2", razonSocial: `${prefijo} ZZZ`, fecha: "2026-10-02" });
    const antes = await sembrar(d, { serie: "F001", numero: "3", razonSocial: "AAAA SAC", fecha: "2026-10-20" });
    const ids = async (sentido: Sentido) =>
      (await comoX((tx) => listarCompras(tx, d.id, PERIODO, { limite: 50, orden: "proveedor", sentido }))).filas.map((f) => f.compra.id);
    expect(await ids("desc")).toEqual([pronto.id, tarde.id, antes.id]);
    expect(await ids("asc")).toEqual([antes.id, pronto.id, tarde.id]);
  });

  it("RLS: otro estudio no ve nada con ningún orden", async () => {
    for (const orden of ["glosa", "total", "alertas"] as const) {
      const p = await comoY((tx) => listarCompras(tx, c.id, PERIODO, { limite: 50, orden, sentido: "desc" }));
      expect(p.filas, orden).toEqual([]);
    }
  });
});

// --- idsDelFiltro y lote -------------------------------------------------------------------------------------------------

describe("idsDelFiltro · las mismas compras que el listado, con cada filtro", () => {
  let c: ClientePrueba;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    c = await ec.cliente(X);
    const s = async (nombre: string, o: Sembrar) => (id[nombre] = (await sembrar(c, o)).id);
    await s("conIgv", { serie: "F001", numero: "1", docNumero: "20100070921", razonSocial: "ALFA SAC" });
    await s("sinIgv", { serie: "B001", numero: "2", docNumero: "20100070912", razonSocial: "BETA SAC", montos: { noGravado: "20.00" } });
    await s("alerta", { serie: "F001", numero: "3", docNumero: "20100070913", razonSocial: "GAMMA SAC" });
    await s("conocida", { serie: "F001", numero: "4", docNumero: "20100070914", razonSocial: "DELTA SAC" });
    await s("excluida", { serie: "F001", numero: "5", docNumero: "20100070915", razonSocial: "EPSILON SAC" });
    await s("porConfirmar", { origen: "agregada", serie: "F001", numero: "6", docNumero: "20100070916", razonSocial: "ZETA SAC", moneda: "USD", tipoCambio: "3.750" });
    await s("porRevisar", { serie: "F001", numero: "7", docNumero: "20100070917", razonSocial: "ETA SAC", moneda: "USD", tipoCambio: "3.750" });
    await s("descartada", { origen: "agregada", serie: "F001", numero: "8", docNumero: "20100070918", razonSocial: "TETA SAC" });
    await sembrar(c, { serie: "F001", numero: "9", docNumero: "20100070914" }, "202609");
    await ec.hallazgo(X, id.alerta!, 1, "R-ISC");
    await ec.version(X, id.excluida!, 2, { excluida: true, motivo: "no es del giro", accion: "excluir" });
    await ec.version(X, id.porRevisar!, 2, { montos: { biDg: "900.00" }, accion: "editar" });
    await admin.query("update compra set descartada_en = now() where id = $1", [id.descartada]);
  });

  const vivas = ["conIgv", "sinIgv", "alerta", "conocida", "porConfirmar", "porRevisar"];
  const CASOS: [string, Filtros, string[]][] = [
    ["sin filtros", {}, vivas],
    ["vista con_igv", { vista: "con_igv" }, ["conIgv", "alerta", "conocida", "porConfirmar", "porRevisar"]],
    ["vista sin_igv", { vista: "sin_igv" }, ["sinIgv"]],
    ["vista excluidas", { vista: "excluidas" }, ["excluida"]],
    ["alertas", { alertas: true }, ["alerta"]],
    ["proveedor nuevo", { proveedorNuevo: true }, ["conIgv", "sinIgv", "alerta", "porConfirmar", "porRevisar"]],
    ["proveedor conocido", { proveedorNuevo: false }, ["conocida"]],
    ["según historial", { segunHistorial: true }, []],
    ["no según historial", { segunHistorial: false }, vivas],
    ["regla", { regla: "R-ISC" }, ["alerta"]],
    ["por confirmar", { montos: "por_confirmar" }, ["porConfirmar"]],
    ["por revisar", { montos: "por_revisar" }, ["porRevisar"]],
    ["q por RUC", { q: "20100070912" }, ["sinIgv"]],
    ["q por razón social", { q: "alfa" }, ["conIgv"]],
    ["q por serie-número", { q: "f001-3" }, ["alerta"]],
    ["q literal %", { q: "%" }, []],
    ["varios a la vez", { vista: "con_igv", proveedorNuevo: true, q: "gamma" }, ["alerta"]],
  ];

  it.each(CASOS)("%s", async (_n, filtros, nombres) => {
    const quiero = nombres.map((n) => id[n]!).sort();
    const listado = await comoX((tx) => listarCompras(tx, c.id, PERIODO, { limite: 5000, ...filtros }));
    expect(listado.filas.map((f) => f.compra.id).sort()).toEqual(quiero);
    expect([...(await comoX((tx) => idsDelFiltro(tx, c.id, PERIODO, filtros)))].sort()).toEqual(quiero);
  });

  it("RLS: otro estudio, otro cliente u otro periodo no obtienen ids ajenos", async () => {
    const otro = await ec.cliente(X);
    expect(await comoY((tx) => idsDelFiltro(tx, c.id, PERIODO, {}))).toEqual([]);
    expect(await comoX((tx) => idsDelFiltro(tx, otro.id, PERIODO, {}))).toEqual([]);
    expect(await comoX((tx) => idsDelFiltro(tx, c.id, "202608", {}))).toEqual([]);
  });

  it("leerLoteParaResumen con ids trae solo esas, del cliente y periodo, y sigue paginando por id", async () => {
    const otro = await ec.cliente(X);
    const ajena = await sembrar(otro, { serie: "F001", numero: "1" });
    const pedidas = [id.conIgv!, id.alerta!, id.excluida!];
    const lote = await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 100, [...pedidas, ajena.id]));
    expect(lote.map((l) => l.id)).toEqual([...pedidas].sort());
    const primero = await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 2, pedidas));
    const resto = await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, primero[1]!.id, 2, pedidas));
    expect([...primero, ...resto].map((l) => l.id)).toEqual([...pedidas].sort());
    expect(await comoX((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 100, []))).toEqual([]);
    expect(await comoY((tx) => leerLoteParaResumen(tx, c.id, PERIODO, null, 100, pedidas))).toEqual([]);
  });
});

// --- extras de la grilla -----------------------------------------------------------------------------------------------

const extraDe = async (compraId: string): Promise<Extra | undefined> =>
  (await comoX((tx) => leerExtrasGrilla(tx, [compraId]))).get(compraId);

describe("leerExtrasGrilla · corregida", () => {
  let c: ClientePrueba;
  beforeAll(async () => {
    c = await ec.cliente(X);
  });

  const accion = (compraId: string, versionBase: number, parametros: Parameters<typeof aplicarAccion>[1]["parametros"]) =>
    comoX((tx) =>
      aplicarAccion(tx, { compraId, versionBase, accion: parametros.tipo === "excluir" ? "excluir" : "editar", parametros, usuarioId: usuario }, {
        transformar: transformarFalso,
        evaluar: sinHallazgos().evaluar,
      }),
    );

  it("una fila de SUNAT sin tocar no está corregida; al editarla sí, y al deshacer vuelve a no estarlo (CA-3)", async () => {
    const d = await ec.cliente(X);
    const k = await sembrar(d, { serie: "K001", numero: "1" });
    expect(await extraDe(k.id)).toMatchObject({ corregida: false });
    await accion(k.id, 1, { tipo: "bi", valor: "999.00" });
    expect(await extraDe(k.id)).toMatchObject({ corregida: true });
    await comoX((tx) => deshacer(tx, { clienteId: d.id, periodo: PERIODO, usuarioId: usuario }, { evaluar: sinHallazgos().evaluar }));
    expect(await extraDe(k.id)).toMatchObject({ corregida: false });
  });

  it("se compara por montos, no por número de versión: excluir no corrige y volver al original tampoco", async () => {
    const excluida = await sembrar(c, { serie: "K002", numero: "1" });
    await accion(excluida.id, 1, { tipo: "excluir", motivo: "gasto personal" });
    expect(await extraDe(excluida.id)).toMatchObject({ corregida: false });
    const vuelta = await sembrar(c, { serie: "K002", numero: "2" });
    await accion(vuelta.id, 1, { tipo: "bi", valor: "1.00" });
    await accion(vuelta.id, 2, { tipo: "bi", valor: "1000.00" });
    expect(await extraDe(vuelta.id)).toMatchObject({ corregida: false });
  });

  it("mover la base de columna sin cambiar el total sí es corregida", async () => {
    const k = await sembrar(c, { serie: "K003", numero: "1" });
    await accion(k.id, 1, { tipo: "dng" });
    expect(await extraDe(k.id)).toMatchObject({ corregida: true });
  });

  it("una compra agregada nunca es «corregida», aunque se edite", async () => {
    const k = await sembrar(c, { origen: "agregada", serie: "K004", numero: "1" });
    await accion(k.id, 1, { tipo: "bi", valor: "5.00" });
    expect(await extraDe(k.id)).toMatchObject({ corregida: false });
  });
});

describe("leerExtrasGrilla · glosa", () => {
  let c: ClientePrueba;
  let n = 0;
  beforeAll(async () => {
    c = await ec.cliente(X);
  });
  const nueva = async (o: Partial<Sembrar> = {}) => {
    const datos: Sembrar = { serie: "G001", numero: String(++n), docNumero: "20100070920", ...o };
    return { datos, id: (await sembrar(c, datos)).id };
  };

  it("sin XML no hay glosa", async () => {
    const k = await nueva();
    expect(await extraDe(k.id)).toEqual({ corregida: false, glosa: null });
  });

  it("con XML solo simulado no hay glosa", async () => {
    const k = await nueva();
    await xmlDe(c, k.datos, ["Ítem inventado"], "simulado");
    expect(await extraDe(k.id)).toEqual({ corregida: false, glosa: null });
  });

  it("con un ítem, su texto y ninguno más; con tres, el primero y 2 más (caso zapatilla)", async () => {
    const uno = await nueva();
    await xmlDe(c, uno.datos, ["ZAPATILLAS URBANAS T42"]);
    expect((await extraDe(uno.id))?.glosa).toEqual({ texto: "ZAPATILLAS URBANAS T42", mas: 0 });
    const tres = await nueva();
    await xmlDe(c, tres.datos, ["Cerveza 620 ml", "Gaseosa", "Hielo"]);
    expect((await extraDe(tres.id))?.glosa).toEqual({ texto: "Cerveza 620 ml", mas: 2 });
  });

  it("manda el XML vigente (mayor n): el subido reemplaza al simulado", async () => {
    const k = await nueva();
    await xmlDe(c, k.datos, ["vieja simulada"], "simulado");
    await xmlDe(c, k.datos, ["glosa subida"], "subido");
    expect((await extraDe(k.id))?.glosa).toEqual({ texto: "glosa subida", mas: 0 });
  });

  it("un XML sin ítems no tiene glosa, y una glosa larga llega cortada a 200", async () => {
    const vacio = await nueva();
    await xmlDe(c, vacio.datos, []);
    expect((await extraDe(vacio.id))?.glosa).toBeNull();
    const larga = await nueva();
    await xmlDe(c, larga.datos, ["x".repeat(500)]);
    expect((await extraDe(larga.id))?.glosa).toEqual({ texto: "x".repeat(200), mas: 0 });
  });

  it("cruza por la identidad normalizada (ceros a la izquierda) y no toma el XML de otro cliente ni de otro emisor", async () => {
    const ceros = await nueva({ numero: "00077" });
    await xmlDe(c, ceros.datos, ["con ceros"]);
    expect((await extraDe(ceros.id))?.glosa?.texto).toBe("con ceros");
    const k = await nueva();
    await xmlDe(await ec.cliente(X), k.datos, ["de otro cliente"]);
    await xmlDe(c, { ...k.datos, docNumero: "20100070999" }, ["de otro emisor"]);
    expect((await extraDe(k.id))?.glosa).toBeNull();
  });

  it("varias compras a la vez; lista vacía; otro estudio no ve nada (RLS)", async () => {
    const a = await nueva();
    const b = await nueva();
    await xmlDe(c, b.datos, ["solo de b"]);
    const m = await comoX((tx) => leerExtrasGrilla(tx, [a.id, b.id]));
    expect(m.get(a.id)?.glosa).toBeNull();
    expect(m.get(b.id)?.glosa).toEqual({ texto: "solo de b", mas: 0 });
    expect((await comoX((tx) => leerExtrasGrilla(tx, []))).size).toBe(0);
    expect((await comoY((tx) => leerExtrasGrilla(tx, [a.id, b.id]))).size).toBe(0);
  });
});
