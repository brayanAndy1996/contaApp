/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 058b · B8 (adversarial). Corregir la fecha y el TC por HTTP: cadenas de acciones en cualquier orden contra un modelo propio (BigInt),
// la misma cifra en todas las lecturas, la referencia de «soles editados», otra persona en medio, masivas y cierre del periodo a la vez, y
// cuerpos raros. Lo esperado se calcula a mano o en céntimos enteros, nunca con el dominio. Datos sintéticos.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { centimosDeCelda, leerLibroXlsx, type Actor, type Estudio, type OpcionesCompra } from "../../../test/soporte-compras.js";
import {
  abrirBancoProrrata,
  declaracionesCA1,
  facturaVenta,
  rutaVista,
  type BancoProrrata,
} from "../../../test/soporte-prorrata.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import { base, montos, PERIODO } from "../../../test/soporte-reglas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let E: Estudio;
let contador: Actor;
let asistente: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  asistente = await v.b.c.p.b.miembro(E.tenantId, "asistente");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string };
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id] });
let serial = 0;
/** Del SIRE en dólares, TC 3.700, con la marca `PEN` de hoy: US$ 100.00 + 18.00 = S/ 436.60. */
const sembrar = (c: Cliente, o: Partial<OpcionesCompra> = {}): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, {
    serie: "F008", numero: String(++serial), usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.700", monedaMontos: "PEN",
    montos: { biDg: "370.00", igvDg: "66.60" }, ...o,
  });
const SIN_TC = { tipoCambio: null, monedaMontos: null, montos: { biDg: "100.00", igvDg: "18.00" } } as const;

const post = (c: Cliente, ruta: string, cuerpo: unknown, a: Actor = contador, periodo = PERIODO) =>
  v.llamar(a, "POST", `${base(c.id, periodo)}${ruta}`, cuerpo);
async function ok(r: Promise<any>): Promise<any> {
  const x = await r;
  expect(x.status, x.text).toBe(200);
  return x.body;
}
const get = (c: Cliente, ruta = "") => ok(v.llamar(contador, "GET", `${base(c.id)}${ruta}`) as Promise<any>);
const fila = async (c: Cliente, id: string): Promise<any> => ((await get(c, "?limite=5000")).filas as any[]).find((x) => x.id === id);
const nVersiones = async (id: string): Promise<number> =>
  ((await v.b.sql("select count(*)::int as n from compra_version where compra_id = $1", [id])) as any[])[0].n;
/** Una acción sobre la versión vigente de la fila. */
const accion = async (c: Cliente, id: string, ruta: string, cuerpo: Record<string, unknown>, a: Actor = contador) =>
  post(c, `/${id}/${ruta}`, { versionBase: (await fila(c, id)).version, ...cuerpo }, a);

// --- Modelo ----------------------------------------------------------------------------------------------------------

const COLS = ["biDg", "igvDg", "biDgng", "igvDgng", "biDng", "igvDng", "noGravado", "isc", "icbper", "otrosTributos"] as const;
type Col = (typeof COLS)[number];
type Cents = Record<Col, bigint>;
const texto = (c: bigint): string => {
  const d = (c < 0n ? -c : c).toString().padStart(3, "0");
  return `${c < 0n ? "-" : ""}${d.slice(0, -2)}.${d.slice(-2)}`;
};
const cents = (s: string): bigint => BigInt(s.replace(".", ""));
const cociente = (n: bigint, d: bigint): bigint => {
  const q = (2n * (n < 0n ? -n : n) + d) / (2n * d);
  return n < 0n ? -q : q;
};
const mapa = (f: (k: Col) => bigint): Cents => Object.fromEntries(COLS.map((k) => [k, f(k)])) as Cents;
const suma = (c: Cents): bigint => COLS.reduce((s, k) => s + c[k], 0n);
const cadenas = (c: Cents) => ({ ...Object.fromEntries(COLS.map((k) => [k, texto(c[k])])), total: texto(suma(c)) });
const milesimas = (tc: string): bigint => BigInt(tc.replace(".", ""));
const enSoles = (usd: Cents, tc: string): Cents => mapa((k) => cociente(usd[k] * milesimas(tc), 1000n));
const enDolares = (pen: Cents, tc: string): Cents => mapa((k) => cociente(pen[k] * 1000n, milesimas(tc)));

interface Estado {
  m: Cents;
  tc: string | null;
  fecha: string;
  soles: boolean;
  /** Alguien cambió los soles a mano, o los confirmó, desde la última conversión: cambiar el TC tiene que preguntar (R-7, P-11). */
  editado: boolean;
}

/** Todas las lecturas de la fila (única del periodo) contra el modelo. */
async function mismaCifra(c: Cliente, id: string, e: Estado, nota: string): Promise<void> {
  // Una «por confirmar» se muestra en dólares y suma convertida; una sin TC no suma.
  const suman = e.soles ? e.m : e.tc === null ? mapa(() => 0n) : enSoles(e.m, e.tc);
  const f = await fila(c, id);
  expect([f.montos, f.tipoCambio, f.fecha], `${nota}: grilla`).toEqual([cadenas(e.m), e.tc, e.fecha]);
  const [r, t, d, previo] = await Promise.all([
    get(c, "/resumen"),
    get(c, "/totales"),
    get(c, `/${id}`),
    ok(v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`) as Promise<any>),
  ]);
  expect(r.casilleros.vigente, `${nota}: resumen`).toEqual(cadenas(suman));
  expect(t.casilleros, `${nota}: pie`).toEqual(r.casilleros.vigente);
  expect((d.versiones as any[]).at(-1), `${nota}: historial`).toMatchObject({ montos: cadenas(e.m), tipoCambio: e.tc, fecha: e.fecha });
  const igv = (x: any): bigint => cents(x.igvDg) + cents(x.igvDgng) + cents(x.igvDng);
  expect(cents(previo.resumen.impactoIgv.total), `${nota}: previo`).toBe(igv(r.casilleros.vigente) - igv(r.casilleros.original));
}

let semilla = 58058;
const azar = (n: number): number => (semilla = (semilla * 48271) % 2147483647) % n;
const uno = <T>(xs: readonly T[]): T => xs[azar(xs.length)]!;

// =================================================================================================
describe("cadenas de acciones en cualquier orden", () => {
  it.each([
    ["del SIRE con TC", {}, 5],
    ["del SIRE sin TC", SIN_TC, 5],
    ["agregada antigua con la marca vacía", { origen: "agregada", monedaMontos: null, montos: { biDg: "100.00", igvDg: "18.00" } }, 5],
    [
      "nota de crédito con los 10 casilleros, sin TC",
      {
        ...SIN_TC, tipoDoc: "07",
        montos: {
          biDg: "-100.01", igvDg: "-18.00", biDgng: "-50.55", igvDgng: "-9.10", biDng: "-33.33", igvDng: "-6.00", noGravado: "-7.77",
          isc: "-3.33", icbper: "-0.50", otrosTributos: "0.05",
        },
      },
      4,
    ],
  ] as [string, Partial<OpcionesCompra>, number][])("%s: nunca se convierte dos veces ni sin preguntar", async (_n, o, paseos) => {
    for (let p = 0; p < paseos; p++) {
      const c = await nuevoCliente();
      const id = await sembrar(c, o);
      const f0 = await fila(c, id);
      const vieja = f0.estadoMontos === "por_confirmar";
      let e: Estado = { m: mapa((k) => cents(f0.montos[k])), tc: f0.tipoCambio, fecha: f0.fecha, soles: f0.tipoCambio !== null && !vieja, editado: false };
      const pila: [antes: Estado, despues: Estado][] = [];
      let deshechas: [Estado, Estado][] = [];
      const rastro: string[] = [];
      const hecho = (que: string, nuevo: Estado) => {
        rastro.push(que);
        pila.push([e, nuevo]);
        deshechas = [];
        e = nuevo;
      };
      for (let paso = 0; paso < 14; paso++) {
        const que = uno(["tc", "tc", "tc", "editar", "clasificar", "fecha", "deshacer", "deshacer", "rehacer", "moneda", "excluir"] as const);
        const nota = () => `paseo ${p}: ${rastro.join(" · ")}`;
        if (que === "tc") {
          const tc = `${1 + azar(9)}.${String(azar(1000)).padStart(3, "0")}`;
          if (tc === e.tc) continue;
          if (!e.soles && e.tc !== null) {
            const r = await accion(c, id, "corregir", { tipoCambio: tc, soles: "convertir" });
            expect([r.status, r.body.codigo], nota()).toEqual([409, "montos_sin_confirmar"]);
            continue;
          }
          const motivo = !e.soles ? "sin_tc" : e.editado ? "soles_editados" : null;
          const vista = await ok(post(c, `/${id}/corregir/vista`, { tipoCambio: tc }) as Promise<any>);
          expect(vista.eleccion, `${nota()} → TC ${tc}`).toBe(motivo);
          let soles: "convertir" | "mantener" | undefined;
          if (motivo !== null) {
            const n = await nVersiones(id);
            const r = await accion(c, id, "corregir", { tipoCambio: tc });
            expect([r.status, r.body.codigo], nota()).toEqual([422, "requiere_eleccion_soles"]);
            expect(await nVersiones(id)).toBe(n);
            soles = uno(["convertir", "mantener"] as const);
          }
          const m = soles === "mantener" ? e.m : enSoles(e.soles ? enDolares(e.m, e.tc!) : e.m, tc);
          const cuerpo = { tipoCambio: tc, ...(soles === undefined ? {} : { soles }) };
          const conVista = await ok(post(c, `/${id}/corregir/vista`, cuerpo) as Promise<any>);
          const r = await ok(accion(c, id, "corregir", cuerpo) as Promise<any>);
          expect(conVista.despues.montos, `${nota()}: la vista es lo que se guarda`).toEqual(r.fila.montos);
          hecho(`TC ${tc} ${soles ?? ""}`, { ...e, m, tc, soles: true, editado: soles === "mantener" });
        } else if (que === "editar") {
          const k = uno(COLS);
          const valor = e.m[k] + BigInt(1 + azar(50_000));
          await ok(accion(c, id, "editar", { cambios: { [k]: texto(valor) } }) as Promise<any>);
          hecho(`editar ${k}`, { ...e, m: { ...e.m, [k]: valor }, editado: e.soles });
        } else if (que === "clasificar") {
          const destino = uno(["Dg", "Dgng", "Dng"] as const);
          await ok(accion(c, id, "clasificar", { destino: destino.toUpperCase() }) as Promise<any>);
          const bi = e.m.biDg + e.m.biDgng + e.m.biDng;
          const igv = e.m.igvDg + e.m.igvDgng + e.m.igvDng;
          const cero = { biDg: 0n, igvDg: 0n, biDgng: 0n, igvDgng: 0n, biDng: 0n, igvDng: 0n };
          hecho(`clasificar ${destino}`, { ...e, m: { ...e.m, ...cero, [`bi${destino}`]: bi, [`igv${destino}`]: igv } });
        } else if (que === "fecha") {
          const fecha = `2026-10-${String(1 + azar(31)).padStart(2, "0")}`;
          if (fecha === e.fecha) continue;
          await ok(accion(c, id, "corregir", { fecha }) as Promise<any>);
          hecho(`fecha ${fecha}`, { ...e, fecha });
        } else if (que === "moneda") {
          if (e.soles || e.tc === null) continue;
          const decision = uno(["convertir", "ya_en_soles"] as const);
          const items = [{ compraId: id, versionBase: (await fila(c, id)).version }];
          expect(await ok(post(c, "/masivas/moneda-montos", { items, decision }) as Promise<any>)).toMatchObject({ aplicadas: 1 });
          hecho(decision, { ...e, m: decision === "convertir" ? enSoles(e.m, e.tc) : e.m, soles: true, editado: decision === "ya_en_soles" });
        } else if (que === "excluir") {
          if (f0.origen === "agregada") continue;
          await ok(accion(c, id, "excluir", { motivo: "prueba" }) as Promise<any>);
          await ok(post(c, "/deshacer", {}) as Promise<any>);
          deshechas = [];
          rastro.push("excluir y deshacer");
          // Queda en la pila de rehacer: se rehace y se vuelve a deshacer, sin tocar los montos.
          await ok(post(c, "/rehacer", {}) as Promise<any>);
          await ok(post(c, "/deshacer", {}) as Promise<any>);
          // Una acción nueva caduca lo deshecho, para que el modelo siga igual que la pila del servidor.
          const fecha = e.fecha === "2026-10-15" ? "2026-10-16" : "2026-10-15";
          await ok(accion(c, id, "corregir", { fecha }) as Promise<any>);
          hecho(`fecha ${fecha}`, { ...e, fecha });
        } else {
          const [de, a] = que === "deshacer" ? [pila, deshechas] : [deshechas, pila];
          const op = de.pop();
          if (op === undefined) continue;
          await ok(post(c, `/${que}`, {}) as Promise<any>);
          a.push(op);
          e = op[que === "deshacer" ? 0 : 1];
          rastro.push(que);
        }
        await mismaCifra(c, id, e, nota());
      }
    }
  });
});

// =================================================================================================
describe("¿se puede engañar a la referencia?", () => {
  it("lo deshecho no cuenta: 442.50 dejados a 3.700, deshechos y vueltos a teclear, siguen siendo soles editados (P-11)", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c);
    const EDITADOS = { cambios: { biDg: "375.00", igvDg: "67.50" } };
    await ok(accion(c, id, "corregir", { tipoCambio: "3.800" }) as Promise<any>);
    await ok(accion(c, id, "editar", EDITADOS) as Promise<any>);
    await ok(accion(c, id, "corregir", { tipoCambio: "3.700", soles: "mantener" }) as Promise<any>);
    for (let i = 0; i < 3; i++) await ok(post(c, "/deshacer", {}) as Promise<any>);
    expect(await fila(c, id)).toMatchObject({ tipoCambio: "3.700", montos: { total: "436.60" } });
    // Desde aquí es CA-14 tal cual: 375.00 + 67.50 tecleados con TC 3.700 y el TC pasa a 3.750.
    await ok(accion(c, id, "editar", EDITADOS) as Promise<any>);
    const vista = await ok(post(c, `/${id}/corregir/vista`, { tipoCambio: "3.750" }) as Promise<any>);
    expect([vista.eleccion, vista.despues?.montos.total]).toEqual(["soles_editados", undefined]);
  });

  it("editar solo un dato para SUNAT no es corregir los soles, aunque el total del SIRE no cuadre por un céntimo", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, { montos: { biDg: "370.00", igvDg: "66.60", total: "436.61" } });
    expect((await ok(post(c, `/${id}/corregir/vista`, { tipoCambio: "3.750" }) as Promise<any>)).eleccion).toBeNull();
    await ok(accion(c, id, "editar", { cambios: { datosOficiales: { fechaVencimiento: "2026-11-05" } } }) as Promise<any>);
    const vista = await ok(post(c, `/${id}/corregir/vista`, { tipoCambio: "3.750" }) as Promise<any>);
    expect([vista.eleccion, vista.despues?.montos.total]).toEqual([null, "442.50"]);
  });
});

// =================================================================================================
describe("otra persona en medio", () => {
  it("entre la vista y el guardado, cualquier cambio ajeno es 409 y no se escribe; con la versión nueva vuelve a preguntar", async () => {
    const c = await nuevoCliente();
    const ajenas: [string, Record<string, unknown>][] = [
      ["editar", { cambios: { biDg: "375.00", igvDg: "67.50" } }],
      ["corregir", { tipoCambio: "3.800" }],
      ["corregir", { fecha: "2026-10-09" }],
      ["clasificar", { destino: "DNG" }],
      ["excluir", { motivo: "otra persona" }],
    ];
    for (const [ruta, cuerpo] of ajenas) {
      const id = await sembrar(c);
      await ok(post(c, `/${id}/corregir/vista`, { tipoCambio: "3.750" }) as Promise<any>);
      await ok(post(c, `/${id}/${ruta}`, { versionBase: 1, ...cuerpo }, E.titular) as Promise<any>);
      const r = await post(c, `/${id}/corregir`, { versionBase: 1, tipoCambio: "3.750" });
      expect([r.status, r.body], ruta).toEqual([409, { codigo: "version_obsoleta", versionVigente: 2 }]);
      expect(await nVersiones(id)).toBe(2);
      if (ruta === "editar")
        expect((await post(c, `/${id}/corregir`, { versionBase: 2, tipoCambio: "3.750" })).body).toEqual({ codigo: "requiere_eleccion_soles" });
    }
  });

  it("a la vez con una masiva, un deshacer o un «Convertir a soles»: el TC guardado y los soles siempre casan", async () => {
    const c = await nuevoCliente();
    for (let i = 0; i < 6; i++) {
      const id = await sembrar(c);
      await ok(post(c, `/${id}/corregir`, { versionBase: 1, tipoCambio: "3.750" }) as Promise<any>);
      const vieja = await sembrar(c, { origen: "agregada", monedaMontos: null, montos: { biDg: "100.00", igvDg: "18.00" } });
      const items = [{ compraId: id, versionBase: 2 }];
      const rs = await Promise.all([
        post(c, "/masivas/clasificar", { items, destino: "DNG" }, E.titular),
        post(c, `/${id}/corregir`, { versionBase: 2, tipoCambio: "3.800" }, asistente),
        post(c, "/deshacer", {}),
        post(c, "/masivas/moneda-montos", { items: [{ compraId: vieja, versionBase: 1 }], decision: "convertir" }, E.titular),
        post(c, `/${vieja}/corregir`, { versionBase: 1, tipoCambio: "3.800", soles: "convertir" }, asistente),
      ]);
      expect(rs.every((r) => r.status === 200 || r.status === 409), rs.map((r) => r.text).join(" ")).toBe(true);
      const total: Record<string, string> = { "3.700": "436.60", "3.750": "442.50", "3.800": "448.40" };
      for (const x of [await fila(c, id), await fila(c, vieja)])
        expect([x.tipoCambio, x.montos.total], JSON.stringify(rs.map((r) => r.body))).toEqual([x.tipoCambio, total[x.tipoCambio]]);
    }
  });

  it("a la vez que se marca revisado: la corrección del asistente entra antes o se rechaza, nunca después; un previo visto antes no genera", async () => {
    for (let i = 0; i < 5; i++) {
      const c = await nuevoCliente();
      const id = await sembrar(c);
      const huella = (await ok(v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`) as Promise<any>)).huella;
      const [r, rev] = await Promise.all([
        post(c, `/${id}/corregir`, { versionBase: 1, tipoCambio: "3.750" }, asistente),
        post(c, "/estado/revisar", {}),
      ]);
      expect(rev.status, rev.text).toBe(200);
      expect([200, 403], r.text).toContain(r.status);
      expect(await nVersiones(id)).toBe(r.status === 200 ? 2 : 1);
      expect((await post(c, `/${id}/corregir`, { versionBase: await nVersiones(id), fecha: "2026-10-09" }, asistente)).status).toBe(403);
      if (r.status !== 200) continue;
      const g = await v.llamar(contador, "POST", rutaArchivos(c.id, PERIODO, "compras"), { estadoVisto: "revisado", huella });
      expect([g.status, g.body]).toEqual([409, { codigo: "resumen_cambiado" }]);
    }
  });
});

// =================================================================================================
describe("cuerpos raros", () => {
  it("TC y fechas mal formados, tipos cambiados y versiones absurdas: 400 en las dos rutas y nada escrito; el id en mayúsculas sirve", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c);
    const raros: Record<string, unknown>[] = [
      ...["3,750", " 3.75 ", "3.7505", "3.750\n", "375e-2", "-3.750", "+3.750", "0.999", "10", "03.75", "", "٣.٧٥", null, 3.75, ["3.750"], { a: 1 }, true]
        .map((tipoCambio) => ({ tipoCambio })),
      ...["2026-10-06T23:59:59-05:00", "2026-10-06Z", "2026-10-6", "06/10/2026", "2026-02-29", "2026-11-01", "1999-12-31", "", null, 20261006, ["2026-10-06"]]
        .map((fecha) => ({ fecha })),
      ...["CONVERTIR", "", null, 1, ["convertir"]].map((soles) => ({ tipoCambio: "3.750", soles })),
    ];
    for (const cuerpo of raros) {
      for (const [ruta, extra] of [["corregir/vista", {}], ["corregir", { versionBase: 1 }]] as const) {
        const r = await post(c, `/${id}/${ruta}`, { ...cuerpo, ...extra });
        expect([r.status, r.body], `${ruta} ${JSON.stringify(cuerpo)}`).toEqual([400, { codigo: "solicitud_invalida" }]);
      }
    }
    for (const versionBase of [0, -1, 1.5, "1", null, 1e15]) {
      const r = await post(c, `/${id}/corregir`, { versionBase, tipoCambio: "3.750" });
      expect(r.status, `versionBase ${versionBase}: ${r.text}`).toBeLessThan(500);
      expect(r.status).not.toBe(200);
    }
    expect(await nVersiones(id)).toBe(1);
    const r = await ok(post(c, `/${id.toUpperCase()}/corregir`, { versionBase: 1, tipoCambio: "3.75", fecha: "2024-02-29" }) as Promise<any>);
    expect(r.fila).toMatchObject({ id, fecha: "2024-02-29", tipoCambio: "3.750", montos: montos({ biDg: "375.00", igvDg: "67.50" }) });
  });
});

// =================================================================================================
describe("Excel e IGV estimado de la prorrata", () => {
  it("con TC recalculado, dejado, sin TC convertida, clasificada y una excluida: Excel = resumen = pie = prorrata", async () => {
    const c = await v.cliente(E, { responsable: E.titular.id });
    await v.sembrarDeclaraciones(E.tenantId, c.id, declaracionesCA1(), { periodoHasta: PERIODO });
    await v.sembrarVentasSire(E.tenantId, c.id, PERIODO, [facturaVenta("F001", 1, "10000.00", "1800.00")], E.titular.id);
    const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { periodo: PERIODO, libro: "compras", nuevas: 5, usuarioId: E.titular.id });
    let n = 0;
    const poner = (o: Record<string, unknown> = {}): Promise<string> =>
      v.sembrarCompra(E.tenantId, c.id, {
        propuestaId, usuarioId: E.titular.id, serie: "F009", numero: String(++n), doc: "20700000026", moneda: "USD", tipoCambio: "3.700",
        monedaMontos: "PEN", montos: { biDg: "370.00", igvDg: "66.60" }, ...o,
      } as any);
    const hacer = async (id: string, ruta: string, cuerpo: Record<string, unknown>): Promise<any> => {
      const r = await v.http(E.titular, "POST", `${base(c.id)}/${id}/${ruta}`, cuerpo);
      expect(r.status, r.text).toBe(200);
      return r.body;
    };
    const [recalculada, dejada, sinTc, clasificada, excluida] = [
      await poner(), await poner(), await poner(SIN_TC), await poner({ tipoDoc: "07", montos: { biDg: "-370.00", igvDg: "-66.60" } }), await poner(),
    ];
    await hacer(recalculada, "corregir", { versionBase: 1, tipoCambio: "3.750" }); // 375.00 + 67.50
    await hacer(dejada, "editar", { versionBase: 1, cambios: { biDg: "400.00", igvDg: "72.00" } });
    await hacer(dejada, "corregir", { versionBase: 2, tipoCambio: "4.000", soles: "mantener" }); // 400.00 + 72.00
    await hacer(sinTc, "corregir", { versionBase: 1, tipoCambio: "3.750", soles: "convertir", fecha: "2026-10-31" }); // 375.00 + 67.50
    await hacer(clasificada, "corregir", { versionBase: 1, tipoCambio: "3.800" });
    await hacer(clasificada, "clasificar", { versionBase: 2, destino: "DNG" }); // −380.00 − 68.40 en DNG
    await hacer(excluida, "corregir", { versionBase: 1, tipoCambio: "9.999" });
    await hacer(excluida, "excluir", { versionBase: 2, motivo: "prueba" });

    const leer = async (ruta: string): Promise<any> => {
      const r = await v.http(E.titular, "GET", ruta);
      expect(r.status, r.text).toBe(200);
      return r.body;
    };
    const esperado = montos({ biDg: "1150.00", igvDg: "207.00", biDng: "-380.00", igvDng: "-68.40" });
    expect(esperado.total).toBe("908.60");
    expect((await leer(`${base(c.id)}/resumen`)).casilleros.vigente).toEqual(esperado);
    expect((await leer(`${base(c.id)}/totales`)).casilleros).toEqual(esperado);
    expect((await leer(rutaVista(c.id, PERIODO))).igvEstimado).toMatchObject({ estado: "calculado", creditoDg: "207.00", igvDng: "-68.40" });

    const x = await v.bin(E.titular, "GET", `${base(c.id)}/exportar.xlsx`);
    expect(x.status).toBe(200);
    const hojas = leerLibroXlsx(new Uint8Array(x.bytes));
    const celda = (y: any): string => (y == null ? "" : String(y.valor));
    const suman = (hoja: any): bigint => {
      const col = (hoja.filas[0] as any[]).map(celda).indexOf("Total (S/)");
      return (hoja.filas.slice(1) as any[][]).reduce((s, f) => s + centimosDeCelda(celda(f[col])), 0n);
    };
    expect([suman(hojas[0]), suman(hojas[1])]).toEqual([90860n, 117988n]);
  });
});
