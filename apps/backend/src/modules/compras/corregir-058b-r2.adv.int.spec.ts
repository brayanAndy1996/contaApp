/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 058b · B8, segunda ronda (adversarial), sobre `procedenciaDeSoles` (B9). Regla, de `spec.md` R-7 y P-11: pide elegir si y solo si desde
// la última conversión cambió la suma de las columnas o alguien confirmó los soles; lo deshecho no cuenta. El modelo es propio: dos personas,
// dos filas, masivas, sugerencias y pocas cifras distintas a propósito, para que muchas versiones y operaciones valgan lo mismo.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Actor, type Estudio, type OpcionesCompra } from "../../../test/soporte-compras.js";
import { abrirBancoReglas, base, PERIODO, type BancoReglas } from "../../../test/soporte-reglas.js";

vi.setConfig({ testTimeout: 280_000, hookTimeout: 120_000 });

let v: BancoReglas;
let E: Estudio;
let A: Actor;
let B: Actor;
beforeAll(async () => {
  v = await abrirBancoReglas();
  E = await v.estudio();
  A = await v.b.c.p.b.miembro(E.tenantId, "contador");
  B = E.titular;
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string };
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: A.id });
let serial = 0;
/** Del SIRE a 3.700 con la marca vacía, como lo guardado antes de la 072 (vale soles). */
const sembrar = (c: Cliente, o: Partial<OpcionesCompra> = {}): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, {
    serie: "F082", numero: String(++serial), usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.700",
    montos: { biDg: "370.00", igvDg: "66.60" }, ...o,
  });
const post = (c: Cliente, ruta: string, cuerpo: unknown, a: Actor = A): Promise<any> =>
  v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo) as Promise<any>;
async function ok(r: Promise<any>, nota = ""): Promise<any> {
  const x = await r;
  expect(x.status, `${nota} ${x.text}`).toBe(200);
  return x.body;
}
/** Lo que distingue a una versión de otra, tal como está en la BD: sus valores, sin número, acción, operación ni autor. */
const valores = async (id: string): Promise<{ n: number; obs: string; m: Record<string, string>; hallazgos: string[] }> => {
  const [f] = (await v.b.sql(
    `select x.n::int as n, (to_jsonb(x) - '{id,n,accion,operacion_id,usuario_id,creada_en}'::text[])::text as obs, to_jsonb(x) as m,
            array(select h.regla from compra_hallazgo h where h.compra_id = c.id and h.version_n = x.n and h.sugerencia is not null
                    and h.sugerencia ->> 'tipo' <> 'excluir' order by h.regla) as hallazgos
       from compra c join compra_version x on x.compra_id = c.id and x.n = c.version_vigente where c.id = $1`,
    [id],
  )) as any[];
  return f;
};
const accion = async (c: Cliente, id: string, ruta: string, cuerpo: Record<string, unknown>, a: Actor = A) =>
  post(c, `/${id}/${ruta}`, { versionBase: (await valores(id)).n, ...cuerpo }, a);
/** Lo que pide la vista al pasar a otro TC. */
const eleccion = async (c: Cliente, id: string, tipoCambio: string): Promise<[string | null, string | null]> => {
  const b = await ok(post(c, `/${id}/corregir/vista`, { tipoCambio }));
  return [b.eleccion, b.despues?.montos.total ?? null];
};

// --- Modelo ----------------------------------------------------------------------------------------------------------

const COLS = ["bi_dg", "igv_dg", "bi_dgng", "igv_dgng", "bi_dng", "igv_dng", "no_gravado", "isc", "icbper", "otros_tributos"] as const;
type Cents = bigint[];
const cociente = (n: bigint, d: bigint): bigint => (n < 0n ? -((-2n * n + d) / (2n * d)) : (2n * n + d) / (2n * d));
const mil = (tc: string): bigint => BigInt(tc.replace(".", ""));
const enSoles = (usd: Cents, tc: string): Cents => usd.map((x) => cociente(x * mil(tc), 1000n));
const enDolares = (pen: Cents, tc: string): Cents => pen.map((x) => cociente(x * 1000n, mil(tc)));
const suma = (m: Cents): bigint => m.reduce((s, x) => s + x, 0n);
const iguales = (a: Cents, b: Cents): boolean => a.every((x, i) => x === b[i]);
const cents = (s: unknown): bigint => BigInt(Number(s).toFixed(2).replace(".", ""));

interface Estado {
  m: Cents;
  tc: string | null;
  soles: boolean;
  /** Suma con que la última conversión dejó los soles; `null` si alguien los confirmó (o si no están en soles). */
  fijados: bigint | null;
  /** Los soles a los que vuelve el TC de partida, si desde entonces solo se corrigió. */
  partida: { tc: string; m: Cents } | null;
  /** Los valores guardados: deshacer decide con ellos si la fila sigue como la dejó la operación. */
  obs: string;
}
interface Op {
  quien: Actor;
  estado: "vigente" | "deshecha" | "caducada";
  orden: number;
  filas: Map<string, [antes: Estado, despues: Estado]>;
}

let semilla = 582;
const azar = (n: number): number => (semilla = (semilla * 48271) % 2147483647) % n;
const uno = <T>(xs: readonly T[]): T => xs[azar(xs.length)]!;
const TCS = ["3.700", "3.750", "3.800"] as const;

type Tipo = [nombre: string, o: Partial<OpcionesCompra>, soles: boolean];
const TIPOS: Tipo[] = [
  ["SIRE 118.00", { montos: { biDg: "100.00", igvDg: "18.00" } }, true],
  ["SIRE 436.60", {}, true],
  ["SIRE sin TC", { tipoCambio: null, montos: { biDg: "100.00", igvDg: "18.00" } }, false],
  ["agregada antigua", { origen: "agregada", montos: { biDg: "100.00", igvDg: "18.00" } }, false],
];

async function paseo(pasos: number, vistos: Record<string, number>): Promise<void> {
  const c = await nuevoCliente();
  const e = new Map<string, Estado>();
  const rastro: string[] = [];
  for (const [nombre, o, soles] of [uno(TIPOS), uno(TIPOS)]) {
    const id = await sembrar(c, o);
    const f = await valores(id);
    const m = COLS.map((k) => cents(f.m[k]));
    const tc = o.tipoCambio === null ? null : "3.700";
    e.set(id, { m, tc, soles, fijados: soles ? suma(m) : null, partida: soles ? { tc: tc!, m } : null, obs: f.obs });
    rastro.push(nombre);
  }
  const ids = [...e.keys()];
  const nombre = (id: string) => `f${ids.indexOf(id) + 1}`;
  const nota = () => rastro.join(" · ");
  const ops: Op[] = [];
  let reloj = 0;
  const anotar = async (quien: Actor, que: string, nuevos: Map<string, Omit<Estado, "obs">>) => {
    for (const o of ops) if (o.quien === quien && o.estado === "deshecha") o.estado = "caducada";
    const filas = new Map<string, [Estado, Estado]>();
    rastro.push(`${quien === A ? "A" : "B"} ${que}`);
    for (const [id, n] of nuevos) {
      const f = await valores(id);
      expect(COLS.map((k) => cents(f.m[k])), nota()).toEqual(n.m);
      const despues = { ...n, obs: f.obs };
      filas.set(id, [e.get(id)!, despues]);
      e.set(id, despues);
    }
    ops.push({ quien, estado: "vigente", orden: ++reloj, filas });
    vistos[que.split(" ")[0]!] = (vistos[que.split(" ")[0]!] ?? 0) + 1;
  };
  /** Las columnas cambiaron: se pierde la partida; los soles fijados siguen siendo los de la conversión. */
  const conColumnas = (s: Estado, m: Cents): Omit<Estado, "obs"> => ({ ...s, m, partida: iguales(s.m, m) ? s.partida : null });

  for (let paso = 0; paso < pasos; paso++) {
    const quien = uno([A, A, B]);
    const id = uno(ids);
    const s = e.get(id)!;
    const que = uno([
      "tc", "tc", "tc", "editar", "editar", "igual", "mismaSuma", "sunat", "clasificar", "fecha", "masiva", "moneda", "sugerencia", "deshacer", "deshacer",
      "deshacer", "rehacer", "rehacer",
    ] as const);
    if (que === "tc") {
      const tc = uno(TCS);
      if (tc === s.tc) continue;
      if (!s.soles && s.tc !== null) {
        expect((await accion(c, id, "corregir", { tipoCambio: tc }, quien)).status, nota()).toBe(409);
        continue;
      }
      const pide = !s.soles ? "sin_tc" : s.fijados === null || s.fijados !== suma(s.m) ? "soles_editados" : null;
      expect((await eleccion(c, id, tc))[0], `${nota()} → ${nombre(id)} TC ${tc}`).toBe(pide);
      vistos[`pide ${pide}`] = (vistos[`pide ${pide}`] ?? 0) + 1;
      const soles = pide === null ? undefined : uno(["convertir", "mantener"] as const);
      if (soles === "mantener") {
        await ok(accion(c, id, "corregir", { tipoCambio: tc, soles }, quien), nota());
        await anotar(quien, `dejar ${nombre(id)} ${tc}`, new Map([[id, { m: s.m, tc, soles: true, fijados: null, partida: null }]]));
        continue;
      }
      const vuelta = pide === null && s.partida?.tc === tc;
      if (vuelta) vistos.vuelta = (vistos.vuelta ?? 0) + 1;
      const m = vuelta ? s.partida!.m : enSoles(s.soles ? enDolares(s.m, s.tc!) : s.m, tc);
      await ok(accion(c, id, "corregir", { tipoCambio: tc, ...(soles === undefined ? {} : { soles }) }, quien), nota());
      const partida = pide === null ? s.partida : pide === "sin_tc" ? { tc, m } : null;
      await anotar(quien, `TC ${nombre(id)} ${tc}`, new Map([[id, { m, tc, soles: true, fijados: suma(m), partida }]]));
    } else if (que === "editar" || que === "igual" || que === "mismaSuma" || que === "sunat") {
      const m = [...s.m];
      let cambios: Record<string, unknown>;
      const t = (x: bigint): string => (Number(x) / 100).toFixed(2);
      if (que === "editar") {
        const [bi, igv] = uno([[37000n, 6660n], [37500n, 6750n], [38000n, 6840n], [10000n, 1800n]] as const);
        [m[0], m[1]] = [bi, igv];
        cambios = { biDg: t(bi), igvDg: t(igv) };
      } else if (que === "igual") cambios = { biDg: t(m[0]!), noGravado: t(m[6]!) };
      else if (que === "mismaSuma") {
        m[0]! -= 1000n;
        m[6]! += 1000n;
        cambios = { biDg: t(m[0]!), noGravado: t(m[6]!) };
      } else cambios = { datosOficiales: { fechaVencimiento: uno(["2026-11-05", "2026-11-06"]) } };
      await ok(accion(c, id, "editar", { cambios }, quien), nota());
      await anotar(quien, `${que} ${nombre(id)} ${JSON.stringify(cambios)}`, new Map([[id, conColumnas(s, m)]]));
    } else if (que === "clasificar" || que === "masiva") {
      const destino = uno(["DG", "DNG"] as const);
      const tocadas = que === "masiva" ? ids : [id];
      const nuevos = new Map(
        tocadas.map((x) => {
          const y = e.get(x)!;
          const m = [...y.m];
          const [bi, igv] = [m[0]! + m[2]! + m[4]!, m[1]! + m[3]! + m[5]!];
          for (let i = 0; i < 6; i++) m[i] = 0n;
          m[destino === "DG" ? 0 : 4] = bi;
          m[destino === "DG" ? 1 : 5] = igv;
          return [x, conColumnas(y, m)] as const;
        }),
      );
      if (que === "masiva") {
        const items = await Promise.all(ids.map(async (x) => ({ compraId: x, versionBase: (await valores(x)).n })));
        expect(await ok(post(c, "/masivas/clasificar", { items, destino }, quien), nota())).toMatchObject({ aplicadas: 2 });
      } else await ok(accion(c, id, "clasificar", { destino }, quien), nota());
      await anotar(quien, `${que} ${tocadas.map(nombre).join("+")} ${destino}`, nuevos);
    } else if (que === "fecha") {
      const fecha = uno(["2026-10-05", "2026-10-06", "2026-10-07"]);
      const r = await accion(c, id, "corregir", { fecha }, quien);
      if (r.status === 400) continue; // la que ya tiene
      expect(r.status, `${nota()} ${r.text}`).toBe(200);
      await anotar(quien, `fecha ${nombre(id)} ${fecha}`, new Map([[id, s]]));
    } else if (que === "moneda") {
      if (s.soles || s.tc === null) continue;
      const decision = uno(["convertir", "ya_en_soles"] as const);
      const items = [{ compraId: id, versionBase: (await valores(id)).n }];
      expect(await ok(post(c, "/masivas/moneda-montos", { items, decision }, quien), nota())).toMatchObject({ aplicadas: 1 });
      const m = decision === "convertir" ? enSoles(s.m, s.tc) : s.m;
      const convertida = decision === "convertir" ? { fijados: suma(m), partida: { tc: s.tc, m } } : { fijados: null, partida: null };
      await anotar(quien, `${decision} ${nombre(id)}`, new Map([[id, { ...s, m, soles: true, ...convertida }]]));
    } else if (que === "sugerencia") {
      const { hallazgos } = await valores(id);
      if (hallazgos.length === 0) continue;
      const regla = uno(hallazgos);
      const dato = regla === "R-NEW" ? { destino: uno(["DG", "DGNG"]) } : { gravado: "10.00" };
      const r = await accion(c, id, "sugerencias/aceptar", { regla, confirmar: true, dato }, quien);
      expect(r.status, `${nota()} ${regla} ${r.text}`).toBeLessThan(500);
      if (r.status !== 200) continue;
      const f = await valores(id);
      await anotar(quien, `sugerencia ${nombre(id)} ${regla}`, new Map([[id, conColumnas(s, COLS.map((k) => cents(f.m[k])))]]));
    } else {
      const de = que === "deshacer" ? "vigente" : "deshecha";
      const op = ops.filter((o) => o.quien === quien && o.estado === de).sort((a, b) => b.orden - a.orden)[0];
      const r = await post(c, `/${que}`, {}, quien);
      const lado = que === "deshacer" ? 0 : 1;
      const sigue = op !== undefined && [...op.filas].every(([x, par]) => e.get(x)!.obs === par[1 - lado]!.obs);
      if (!sigue) {
        expect(r.status, `${nota()} · ${que}: ${r.text}`).toBe(409);
        if (op !== undefined) vistos.fila_cambiada = (vistos.fila_cambiada ?? 0) + 1;
        continue;
      }
      expect(r.status, `${nota()} · ${que}: ${r.text}`).toBe(200);
      for (const [x, par] of op.filas) {
        e.set(x, par[lado]!);
        expect((await valores(x)).obs, nota()).toBe(par[lado]!.obs);
      }
      op.estado = que === "deshacer" ? "deshecha" : "vigente";
      // La pila de rehacer va por la hora en que se deshizo; la de deshacer, por la de creación.
      if (que === "deshacer") deshechasEn.set(op, ++reloj);
      op.orden = que === "deshacer" ? deshechasEn.get(op)! : creadaEn.get(op) ?? op.orden;
      rastro.push(`${quien === A ? "A" : "B"} ${que}`);
      vistos[que] = (vistos[que] ?? 0) + 1;
    }
    for (const o of ops) if (!creadaEn.has(o)) creadaEn.set(o, o.orden);
  }
}
const creadaEn = new Map<Op, number>();
const deshechasEn = new Map<Op, number>();

// =================================================================================================
describe("procedencia de los soles", () => {
  it("dos personas, dos filas, masivas, sugerencias y cifras repetidas: pide elegir si y solo si toca, y volver al TC de partida es exacto", async () => {
    const vistos: Record<string, number> = {};
    for (let i = 0; i < 24; i++) await paseo(28, vistos);
    if (process.env.ADV_VER === "1") console.log(vistos);
    // Sin esto la prueba no ejercitaría lo que dice.
    for (const k of ["pide null", "pide sin_tc", "pide soles_editados", "vuelta", "deshacer", "rehacer", "fila_cambiada", "masiva", "sugerencia", "ya_en_soles"])
      expect(vistos[k] ?? 0, k).toBeGreaterThan(2);
  });

  it("aceptar R-RED (un céntimo del total, no de los soles) no obliga a elegir; que cambie una columna, sí", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, { monedaMontos: "PEN", montos: { biDg: "370.00", igvDg: "66.60", total: "436.61" } });
    await ok(accion(c, id, "corregir", { fecha: "2026-10-06" })); // la evalúa y deja el hallazgo
    expect((await valores(id)).hallazgos).toContain("R-RED");
    const { fila } = await ok(accion(c, id, "sugerencias/aceptar", { regla: "R-RED", confirmar: true }));
    expect(fila.montos.total).toBe("436.60");
    expect(await eleccion(c, id, "3.750")).toEqual([null, "442.50"]);
    // Volver al TC del SIRE da la cifra del SIRE; deshacer todo, el 436.61 original.
    await ok(accion(c, id, "editar", { cambios: { igvDg: "66.61" } }));
    expect(await eleccion(c, id, "3.750")).toEqual(["soles_editados", null]);
    for (let i = 0; i < 3; i++) await ok(post(c, "/deshacer", {}));
    expect((await valores(id)).m).toMatchObject({ total: 436.61 });
    expect(await eleccion(c, id, "3.750")).toEqual([null, "442.50"]);
  });

  it("«por revisar» de antes de la 072, sin operación ni marca: bloqueada, confirmada, deshecha y arreglada a mano", async () => {
    const c = await nuevoCliente();
    // Alguien escribió dólares (100.00 + 18.00) sobre los 436.60 del SIRE; versión sin marca y sin operación.
    const id = await sembrar(c, { versiones: [{ accion: "editar", montos: { biDg: "100.00", igvDg: "18.00" } }] });
    const bloqueada = async () => {
      const r = await post(c, `/${id}/corregir/vista`, { tipoCambio: "3.750" });
      expect([r.status, r.body]).toEqual([409, { codigo: "montos_sin_confirmar" }]);
    };
    await bloqueada();
    await ok(accion(c, id, "corregir", { fecha: "2026-10-06" }));
    await bloqueada();
    const items = [{ compraId: id, versionBase: (await valores(id)).n }];
    await ok(post(c, "/masivas/moneda-montos", { items, decision: "ya_en_soles" }));
    expect(await eleccion(c, id, "3.750")).toEqual(["soles_editados", null]);
    await ok(accion(c, id, "clasificar", { destino: "DNG" }));
    expect(await eleccion(c, id, "3.750")).toEqual(["soles_editados", null]);
    await ok(post(c, "/deshacer", {}));
    await ok(post(c, "/deshacer", {}));
    await bloqueada();
    // Teclear de nuevo los soles del SIRE los confirma en soles (072) con la suma de su conversión: ya no hay nada que preguntar.
    await ok(accion(c, id, "editar", { cambios: { biDg: "370.00", igvDg: "66.60" } }));
    expect(await eleccion(c, id, "3.750")).toEqual([null, "442.50"]);
    // Otra cifra tecleada (la buena a 3.750) sí pregunta.
    await ok(accion(c, id, "editar", { cambios: { biDg: "375.00", igvDg: "67.50" } }));
    expect(await eleccion(c, id, "3.750")).toEqual(["soles_editados", null]);
  });

  it("«Según historial» (sin operación ni marca) recalcula sola en su casillero; deshacer lo posterior no la hace editada", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, { versiones: [{ accion: "historial", clasificada: true, montos: { biDg: "0.00", igvDg: "0.00", biDng: "370.00", igvDng: "66.60" } }] });
    expect(await eleccion(c, id, "3.750")).toEqual([null, "442.50"]);
    await ok(accion(c, id, "corregir", { tipoCambio: "3.750" }));
    await ok(accion(c, id, "editar", { cambios: { biDng: "400.00" } }));
    await ok(post(c, "/deshacer", {}));
    await ok(post(c, "/deshacer", {}));
    expect((await valores(id)).m).toMatchObject({ moneda_montos: null, tipo_cambio_corregido: null, total: 436.6 });
    expect(await eleccion(c, id, "3.800")).toEqual([null, "448.40"]);
  });
});

// =================================================================================================
describe("historial largo", () => {
  it("250 versiones y otro cliente con 20.000 operaciones: la vista y el guardado siguen rápidos y con la regla", async () => {
    const c = await nuevoCliente();
    const otro = await nuevoCliente();
    await v.b.sql(
      `insert into compra_operacion (tenant_id, cliente_id, periodo, usuario_id, tipo, estado)
         select $1::uuid, $2::uuid, $3, $4::uuid, 'editar', 'caducada' from generate_series(1, 20000)`,
      [E.tenantId, otro.id, PERIODO, B.id],
    );
    const id = await sembrar(c);
    await ok(accion(c, id, "corregir", { tipoCambio: "3.750" }));
    await ok(accion(c, id, "editar", { cambios: { biDg: "400.00", igvDg: "72.00" } }));
    for (let i = 0; i < 124; i++) {
      await ok(post(c, "/deshacer", {}));
      if (i < 123) await ok(post(c, "/rehacer", {}));
    }
    expect((await valores(id)).n).toBe(250);
    const medir = async (f: () => Promise<unknown>): Promise<number> => {
      const t = performance.now();
      await f();
      return performance.now() - t;
    };
    // Deshecha la edición, no pregunta; rehecha, sí.
    expect(await eleccion(c, id, "3.800")).toEqual([null, "448.40"]);
    await ok(post(c, "/rehacer", {}));
    expect(await eleccion(c, id, "3.800")).toEqual(["soles_editados", null]);
    const tiempos = [];
    for (let i = 0; i < 7; i++) tiempos.push(await medir(() => eleccion(c, id, "3.800")));
    expect(tiempos.sort((a, b) => a - b)[3], `ms: ${tiempos.map(Math.round).join(", ")}`).toBeLessThan(300);
    expect(await medir(() => ok(accion(c, id, "corregir", { tipoCambio: "3.800", soles: "mantener" })))).toBeLessThan(1000);
  });
});
