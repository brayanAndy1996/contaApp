/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 058b · B3 (rojo). Corregir la fecha y el tipo de cambio por HTTP (R-5 a R-11; CA-6 a CA-12 y CA-14). Cifras a mano:
// soles ÷ TC anterior = dólares a 2 decimales, × TC nuevo, por columna; el total es la suma. Datos sintéticos.
//
// CONTRATO que fija (plan 058b «HTTP» y «Backend», con las «Decisiones de B2»; lo implementa B5 sobre B4):
//  - `POST …/compras/:compraId/corregir` `{ versionBase, fecha?, tipoCambio?, soles? }` → 200 `AccionCompraRespuesta`, versión nueva
//    con acción `corregir` y su operación.
//  - `POST …/compras/:compraId/corregir/vista` (sin `versionBase`) → 200 `{ antes, despues, dolares, eleccion, cuadre, avisos }` sin
//    escribir nada. Si hay que elegir: `despues`, `dolares` y `cuadre` en `null`. Elegido (o si no hacía falta): `eleccion` `null`.
//  - 409 `montos_sin_confirmar` (las dos rutas); `corregir` sin la elección obligatoria: 422 `requiere_eleccion_soles`;
//    400 `solicitud_invalida` (R-6, sin cambios, `soles` que la fila no pide, monto que no cabe) en las dos.
//  - Estado, permiso, alcance, versión base y fila excluida: lo mismo que `editar` (la vista, lo mismo que `calcular`).
import * as shared from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  base,
  centimosDeCelda,
  leerLibroXlsx,
  type Actor,
  type Estudio,
  type OpcionesCompra,
} from "../../../test/soporte-compras.js";
import { abrirBancoReglas, montos, PERIODO, type BancoReglas } from "../../../test/soporte-reglas.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoReglas;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;
let ajeno: Actor;

beforeAll(async () => {
  v = await abrirBancoReglas();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  ajeno = await p.miembro(E.tenantId, "asistente"); // sin ningún cliente asignado
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = (o: Record<string, unknown> = {}) =>
  v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id], ...o });
const u = (): string => E.titular.id;
const ENERO = "202701";

// --- Siembra --------------------------------------------------------------------------------------------------------

let serial = 0;
const sembrar = (c: Cliente, o: Partial<OpcionesCompra> = {}): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero: String(++serial), usuarioId: u(), ...o });
/** Del SIRE en dólares con TC 3.700: los soles 370.00 + 66.60 = 436.60. */
const sireUsd = (c: Cliente, o: Partial<OpcionesCompra> = {}) =>
  sembrar(c, { moneda: "USD", tipoCambio: "3.700", montos: { biDg: "370.00", igvDg: "66.60" }, ...o });
/** Del SIRE en dólares sin TC: 100.00 + 18.00 en dólares. */
const sinTc = (c: Cliente, o: Partial<OpcionesCompra> = {}) =>
  sembrar(c, { moneda: "USD", tipoCambio: null, montos: { biDg: "100.00", igvDg: "18.00" }, ...o });

// --- Llamadas -------------------------------------------------------------------------------------------------------

const post = (c: Cliente, ruta: string, cuerpo: unknown, a: Actor = contador, periodo = PERIODO) =>
  v.llamar(a, "POST", `${base(c.id, periodo)}${ruta}`, cuerpo);
const get = (c: Cliente, ruta = "", periodo = PERIODO) => v.llamar(contador, "GET", `${base(c.id, periodo)}${ruta}`);
const corregir = (c: Cliente, id: string, cuerpo: Record<string, unknown>, a: Actor = contador, periodo = PERIODO) =>
  post(c, `/${id}/corregir`, { versionBase: 1, ...cuerpo }, a, periodo);
const vista = (c: Cliente, id: string, cuerpo: Record<string, unknown>, a: Actor = contador, periodo = PERIODO) =>
  post(c, `/${id}/corregir/vista`, cuerpo, a, periodo);

async function cuerpoOk(r: ReturnType<typeof post>): Promise<any> {
  const x = await r;
  expect(x.status, x.text).toBe(200);
  return x.body;
}
const corregido = async (c: Cliente, id: string, cuerpo: Record<string, unknown>, periodo = PERIODO) =>
  (await cuerpoOk(corregir(c, id, cuerpo, contador, periodo))).fila;
async function vistaOk(c: Cliente, id: string, cuerpo: Record<string, unknown>, periodo = PERIODO): Promise<any> {
  const b = await cuerpoOk(vista(c, id, cuerpo, contador, periodo));
  const esquema = (shared as Record<string, any>).vistaCorregirRespuestaSchema;
  expect(esquema, "@contapp/shared exporta vistaCorregirRespuestaSchema").toBeDefined();
  expect(esquema.parse(b)).toEqual(b);
  return b;
}
const deshacer = (c: Cliente) => cuerpoOk(post(c, "/deshacer", {}));
const fila = async (c: Cliente, id: string, periodo = PERIODO): Promise<any> => {
  const b = await cuerpoOk(get(c, "?limite=5000", periodo));
  return (b.filas as any[]).find((x) => x.id === id);
};
const resumen = (c: Cliente) => cuerpoOk(get(c, "/resumen"));
const totales = (c: Cliente) => cuerpoOk(get(c, "/totales"));
const previo = (c: Cliente) => cuerpoOk(v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`));
const DE_CORRECCION = ["FECHA_CORREGIDA", "TC_CORREGIDO"];
const avisosCorreccion = (p: any): any[] => (p.avisos as any[]).filter((a) => DE_CORRECCION.includes(a.codigo));

// --- Verificación ---------------------------------------------------------------------------------------------------

/** Todo lo que una corrección podría escribir de un cliente (todos sus periodos). */
async function estado(c: Cliente) {
  const q = (sql: string) => v.b.sql(sql, [c.id]);
  return {
    compras: await q("select to_jsonb(c) as f from compra c where cliente_id = $1 order by id"),
    versiones: await q(
      "select to_jsonb(x) as f from compra_version x join compra c on c.id = x.compra_id where c.cliente_id = $1 order by c.id, x.n",
    ),
    otros: await q(
      `select (select count(*)::int from compra_operacion where cliente_id = $1) as operaciones,
              (select count(*)::int from compra_periodo where cliente_id = $1) as periodos,
              (select count(*)::int from auditoria where cliente_id = $1 and accion = 'compra.operacion') as auditoria`,
    ),
  };
}
interface VersionBd {
  n: number;
  accion: string;
  fecha: string | null;
  tc: string | null;
  marca: string | null;
  total: string;
  operacion_id: string | null;
}
const versiones = (id: string): Promise<VersionBd[]> =>
  v.b.sql(
    `select n::int as n, accion, fecha_corregida::text as fecha, tipo_cambio_corregido::text as tc, moneda_montos as marca,
            total::text as total, operacion_id from compra_version where compra_id = $1 order by n`,
    [id],
  ) as Promise<VersionBd[]>;
const compraBd = async (id: string) =>
  ((await v.b.sql("select to_jsonb(c) - 'version_vigente' as f from compra c where id = $1", [id])) as any[])[0].f;
const v1Bd = async (id: string) =>
  ((await v.b.sql("select to_jsonb(x) as f from compra_version x where compra_id = $1 and n = 1", [id])) as any[])[0].f;

/** El rechazo con su estado y código, y nada escrito. */
async function rechaza(
  c: Cliente,
  llamada: () => ReturnType<typeof post>,
  status: number,
  codigo: string,
  nota = "",
): Promise<void> {
  const antes = await estado(c);
  const r = await llamada();
  expect(r.status, `${nota} ${r.text}`).toBe(status);
  expect(r.body, nota).toEqual({ codigo });
  expect(await estado(c), `${nota}: nada escrito`).toEqual(antes);
}

// =================================================================================================
describe("CA-6 (P-8): corregir el TC recalcula los soles", () => {
  it("la vista muestra dólares, antes y después, y no escribe nada", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    const antes = await estado(c);
    const b = await vistaOk(c, id, { tipoCambio: "3.750" });
    expect(b).toMatchObject({
      antes: { fecha: "2026-10-05", tipoCambio: "3.700", montos: montos({ biDg: "370.00", igvDg: "66.60" }) },
      despues: { fecha: "2026-10-05", tipoCambio: "3.750", montos: montos({ biDg: "375.00", igvDg: "67.50" }) },
      dolares: montos({ biDg: "100.00", igvDg: "18.00" }),
      eleccion: null,
      cuadre: { cuadra: true },
      avisos: [],
    });
    // «Recalcular» donde ya se recalcula solo da lo mismo que no enviarlo.
    expect(await vistaOk(c, id, { tipoCambio: "3.750", soles: "convertir" })).toEqual(b);
    expect(await estado(c)).toEqual(antes);
  });

  it("guarda fecha/TC con la fila: versión `corregir` con su operación; `compra` y la versión 1 no cambian; auditoría sin valores", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    const [compra, v1] = [await compraBd(id), await v1Bd(id)];
    const f = await corregido(c, id, { tipoCambio: "3.750", fecha: "2026-10-06" });
    expect(f).toMatchObject({
      fecha: "2026-10-06",
      tipoCambio: "3.750",
      version: 2,
      corregida: true,
      montos: montos({ biDg: "375.00", igvDg: "67.50" }),
    });
    const vs = await versiones(id);
    expect(vs).toMatchObject([
      { n: 1, fecha: null, tc: null },
      { n: 2, accion: "corregir", fecha: "2026-10-06", tc: "3.750", marca: "PEN", total: "442.50" },
    ]);
    expect(await compraBd(id)).toEqual(compra);
    expect(await v1Bd(id)).toEqual(v1);
    expect(await v.operaciones(c.id)).toMatchObject([{ tipo: "corregir", estado: "vigente", usuario_id: contador.id }]);
    const aud = (await v.auditoriaDe(E.tenantId, "compra.operacion")).filter((a) => a.entidad_id === vs[1]!.operacion_id);
    expect(aud).toHaveLength(1);
    expect(aud[0].datos).toMatchObject({ tipo: "corregir", filas: 1 });
    expect(JSON.stringify(aud[0].datos)).not.toMatch(/3\.750|2026-10-06|375\.00/);
  });

  it("el detalle: original con su fecha y TC, vigente con los corregidos y cada versión con los suyos (R-11)", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await corregido(c, id, { tipoCambio: "3.750", fecha: "2026-10-06" });
    const d = await cuerpoOk(get(c, `/${id}`));
    expect(d.original).toMatchObject({ fecha: "2026-10-05", tipoCambio: "3.700" });
    expect(d.vigente).toMatchObject({ fecha: "2026-10-06", tipoCambio: "3.750" });
    expect((d.versiones as any[]).map((x) => [x.n, x.accion, x.fecha, x.tipoCambio])).toEqual([
      [1, "original", "2026-10-05", "3.700"],
      [2, "corregir", "2026-10-06", "3.750"],
    ]);
  });

  it("resumen, pie, previo y Excel dan la misma cifra con un TC corregido, una sin TC convertida y una fecha corregida", async () => {
    const c = await nuevoCliente();
    const a = await sireUsd(c);
    const b = await sinTc(c);
    const s = await sembrar(c, { montos: { biDg: "100.00", igvDg: "18.00" } });
    await corregido(c, a, { tipoCambio: "3.750" });
    await corregido(c, b, { tipoCambio: "3.750", soles: "convertir" });
    await corregido(c, s, { fecha: "2026-10-06" });

    const r = await resumen(c);
    // Original: 436.60 + 118.00 (la sin TC no convierte). Vigente: 442.50 + 442.50 + 118.00.
    expect(r.casilleros.original.total).toBe("554.60");
    expect(r.casilleros.vigente).toEqual(montos({ biDg: "850.00", igvDg: "153.00" }));
    expect(r.casilleros.diferencia.total).toBe("448.40");
    expect(r.filasSinConvertir).toEqual([]);
    expect(await totales(c)).toMatchObject({ n: 3, casilleros: r.casilleros.vigente, sinConvertir: 0, porConfirmar: 0 });

    const p = await previo(c);
    expect(p.errores).toEqual([]);
    // IGV: (67.50 − 66.60) + 67.50 (sin TC original) + 0.
    expect(p.resumen.impactoIgv.total).toBe("68.40");
    expect(p.resumen.filasSinConvertir).toEqual([]);
    expect(avisosCorreccion(p).map((x) => `${x.filaId}:${x.codigo}`).sort()).toEqual(
      [`${a}:TC_CORREGIDO`, `${b}:TC_CORREGIDO`, `${s}:FECHA_CORREGIDA`].sort(),
    );
    expect(avisosCorreccion(p).find((x) => x.filaId === a).explicacion).toMatch(/3\.700.*3\.750/);
    expect(avisosCorreccion(p).find((x) => x.filaId === s).explicacion).toBe(
      "El SIRE propone 05/10/2026 y se enviará 06/10/2026.",
    );

    const x = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    expect(x.status).toBe(200);
    const [hoja] = leerLibroXlsx(new Uint8Array(x.bytes));
    const texto = (celda: { valor: unknown } | null | undefined) => (celda == null ? "" : String(celda.valor));
    const titulos = hoja!.filas[0]!.map(texto);
    const col = (t: string) => titulos.indexOf(t);
    const filas = hoja!.filas.slice(1).filter((f) => texto(f[col("Tipo")]) === "01");
    expect(filas).toHaveLength(3);
    expect(filas.reduce((s_, f) => s_ + centimosDeCelda(texto(f[col("Total (S/)")])), 0n)).toBe(100300n);
    expect(filas.map((f) => [texto(f[col("Fecha")]), texto(f[col("Tipo de cambio")])]).sort()).toEqual([
      ["2026-10-05", "3.750"],
      ["2026-10-05", "3.750"],
      ["2026-10-06", ""],
    ]);
  });

  it("un previo abierto queda viejo: generar con esa huella es 409 resumen_cambiado (también si solo cambió la fecha)", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    const huella = (await previo(c)).huella;
    await corregido(c, id, { fecha: "2026-10-06" });
    expect((await previo(c)).huella).not.toBe(huella);
    const r = await v.llamar(contador, "POST", rutaArchivos(c.id, PERIODO, "compras"), { estadoVisto: "abierto", huella });
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "resumen_cambiado" });
    await deshacer(c);
    expect(avisosCorreccion(await previo(c))).toEqual([]);
  });

  it("agregada 375.11 + 67.54: de 3.750 a 3.700 → 370.11 + 66.64; de vuelta, 442.65", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, {
      origen: "agregada",
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "375.11", igvDg: "67.54" },
      monedaMontos: "PEN",
    });
    expect((await corregido(c, id, { tipoCambio: "3.700" })).montos).toEqual(montos({ biDg: "370.11", igvDg: "66.64" }));
    const f = await corregido(c, id, { versionBase: 2, tipoCambio: "3.750" });
    expect(f.montos.total).toBe("442.65");
    expect(f.corregida).toBe(false); // agregada: nunca «SUNAT · corregida»
  });

  it("corregir el TC dos veces seguidas no pide elegir; deshacer devuelve lo exacto", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await corregido(c, id, { tipoCambio: "3.750" });
    const f = await corregido(c, id, { versionBase: 2, tipoCambio: "3.800" });
    expect(f.montos).toEqual(montos({ biDg: "380.00", igvDg: "68.40" }));
    await deshacer(c);
    expect(await fila(c, id)).toMatchObject({ tipoCambio: "3.750", montos: { total: "442.50" } });
    await deshacer(c);
    expect(await fila(c, id)).toMatchObject({ tipoCambio: "3.700", montos: { total: "436.60" }, corregida: false });
    expect((await resumen(c)).casilleros.vigente.total).toBe("436.60");
    await cuerpoOk(post(c, "/rehacer", {}));
    expect(await fila(c, id)).toMatchObject({ tipoCambio: "3.750", montos: { total: "442.50" } });
  });

  it("agregada de antes de la 072 ya convertida: la referencia es su primera versión en soles, no la de dólares", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, {
      origen: "agregada",
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
    await cuerpoOk(post(c, "/masivas/moneda-montos", { items: [{ compraId: id, versionBase: 1 }], decision: "convertir" }));
    const f = await corregido(c, id, { versionBase: 2, tipoCambio: "3.700" });
    expect(f.montos).toEqual(montos({ biDg: "370.00", igvDg: "66.60" }));
  });

  it.each([
    ["mixta 21.48 / 1.61", "3.700", { biDg: "79.48", igvDg: "5.96" }, { biDg: "80.55", igvDg: "6.04" }, "86.59"],
    ["redondeo USD: 0.56 + 0.11, no 0.68", "3.300", { biDg: "0.50", igvDg: "0.10" }, { biDg: "0.56", igvDg: "0.11" }, "0.67"],
  ])("caso real, %s", async (_n, tipoCambio, antes, despues, total) => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, { tipoCambio, montos: antes });
    const f = await corregido(c, id, { tipoCambio: "3.750" });
    expect(f.montos).toEqual(montos(despues));
    expect(f.montos.total).toBe(total);
    expect((await totales(c)).casilleros.total).toBe(total);
  });
});

// =================================================================================================
describe("CA-14 (P-11): los soles ya se corrigieron a mano", () => {
  const editar = (c: Cliente, id: string, versionBase: number, cambios: Record<string, string>) =>
    cuerpoOk(post(c, `/${id}/editar`, { versionBase, cambios }));
  const EDITADOS = { biDg: "375.00", igvDg: "67.50" };

  it("sin elegir, la vista pide la elección y `corregir` es 422 sin escribir nada", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await editar(c, id, 1, EDITADOS);
    const b = await vistaOk(c, id, { tipoCambio: "3.750" });
    expect(b).toMatchObject({ eleccion: "soles_editados", despues: null, dolares: null, cuadre: null });
    await rechaza(c, () => corregir(c, id, { versionBase: 2, tipoCambio: "3.750" }), 422, "requiere_eleccion_soles");
    await rechaza(
      c,
      () => corregir(c, id, { versionBase: 2, tipoCambio: "3.750", fecha: "2026-10-06" }),
      422,
      "requiere_eleccion_soles",
    );
  });

  it("«Dejar los soles»: 375.00 + 67.50 con TC 3.750; quedan confirmados, así que el siguiente cambio de TC vuelve a pedir elegir", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await editar(c, id, 1, EDITADOS);
    expect(await vistaOk(c, id, { tipoCambio: "3.750", soles: "mantener" })).toMatchObject({
      eleccion: null,
      dolares: null,
      despues: { montos: montos(EDITADOS) },
    });
    const f = await corregido(c, id, { versionBase: 2, tipoCambio: "3.750", soles: "mantener" });
    expect(f).toMatchObject({ tipoCambio: "3.750", montos: montos(EDITADOS) });
    expect((await versiones(id))[2]).toMatchObject({ tc: "3.750", marca: "PEN" });
    await rechaza(c, () => corregir(c, id, { versionBase: 3, tipoCambio: "3.700" }), 422, "requiere_eleccion_soles");
    expect((await corregido(c, id, { versionBase: 3, tipoCambio: "3.700", soles: "convertir" })).montos).toEqual(
      montos({ biDg: "370.00", igvDg: "66.60" }),
    );
  });

  it("«Recalcular»: 380.06 + 68.40 = 448.46, desde 101.35 + 18.24 dólares", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await editar(c, id, 1, EDITADOS);
    expect((await vistaOk(c, id, { tipoCambio: "3.750", soles: "convertir" })).dolares).toEqual(
      montos({ biDg: "101.35", igvDg: "18.24" }),
    );
    const f = await corregido(c, id, { versionBase: 2, tipoCambio: "3.750", soles: "convertir" });
    expect(f.montos).toEqual(montos({ biDg: "380.06", igvDg: "68.40" }));
    expect(f.montos.total).toBe("448.46");
  });

  it("editar los soles DESPUÉS de una corrección de TC también obliga a elegir: 405.35 + 72.96", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await corregido(c, id, { tipoCambio: "3.750" });
    await editar(c, id, 2, { biDg: "400.00", igvDg: "72.00" });
    await rechaza(c, () => corregir(c, id, { versionBase: 3, tipoCambio: "3.800" }), 422, "requiere_eleccion_soles");
    const f = await corregido(c, id, { versionBase: 3, tipoCambio: "3.800", soles: "convertir" });
    expect(f.montos).toEqual(montos({ biDg: "405.35", igvDg: "72.96" }));
  });

  it("si la edición se deshizo, recalcula sin preguntar", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await editar(c, id, 1, EDITADOS);
    await deshacer(c);
    expect((await corregido(c, id, { versionBase: 3, tipoCambio: "3.750" })).montos.total).toBe("442.50");
  });
});

// =================================================================================================
describe("CA-7: SIRE en dólares sin tipo de cambio", () => {
  it("sin elegir, nada escrito y sigue fuera del resumen", async () => {
    const c = await nuevoCliente();
    const id = await sinTc(c);
    expect((await resumen(c)).filasSinConvertir).toEqual([id]);
    expect(await vistaOk(c, id, { tipoCambio: "3.750" })).toMatchObject({
      antes: { tipoCambio: null },
      eleccion: "sin_tc",
      despues: null,
      dolares: null,
    });
    await rechaza(c, () => corregir(c, id, { tipoCambio: "3.750" }), 422, "requiere_eleccion_soles");
  });

  it("«Convertir»: 375.00 + 67.50, suma solo en «Vigente»; deshacer la deja sin TC y en dólares", async () => {
    const c = await nuevoCliente();
    const id = await sinTc(c);
    const f = await corregido(c, id, { tipoCambio: "3.750", soles: "convertir" });
    expect(f).toMatchObject({ tipoCambio: "3.750", estadoMontos: "en_soles", montos: montos({ biDg: "375.00", igvDg: "67.50" }) });
    let r = await resumen(c);
    expect([r.casilleros.original.total, r.casilleros.vigente.total, r.filasSinConvertir]).toEqual(["0.00", "442.50", []]);
    expect((await totales(c)).casilleros).toEqual(r.casilleros.vigente);

    await deshacer(c);
    expect(await fila(c, id)).toMatchObject({
      tipoCambio: null,
      montos: montos({ biDg: "100.00", igvDg: "18.00" }),
    });
    expect((await versiones(id))[2]).toMatchObject({ tc: null, marca: null, total: "118.00" });
    r = await resumen(c);
    expect([r.casilleros.original.total, r.casilleros.vigente.total, r.filasSinConvertir]).toEqual(["0.00", "0.00", [id]]);
  });

  it("«Ya están en soles»: 100.00 + 18.00 sin tocar, marcados en soles", async () => {
    const c = await nuevoCliente();
    const id = await sinTc(c);
    const f = await corregido(c, id, { tipoCambio: "3.750", soles: "mantener" });
    expect(f).toMatchObject({ tipoCambio: "3.750", montos: montos({ biDg: "100.00", igvDg: "18.00" }) });
    expect((await versiones(id))[1]).toMatchObject({ tc: "3.750", marca: "PEN", total: "118.00" });
    const r = await resumen(c);
    expect([r.casilleros.original.total, r.casilleros.vigente.total]).toEqual(["0.00", "118.00"]);
  });

  it.each([
    ["convertir", "375.00", "67.50", "442.50"],
    ["mantener", "100.00", "18.00", "118.01"],
  ])("un total que no cuadra (118.01) nunca da 500: antes, «%s» y después", async (soles, biDg, igvDg, total) => {
    const c = await nuevoCliente();
    const id = await sinTc(c, { montos: { biDg: "100.00", igvDg: "18.00", total: "118.01" } });
    const lecturas = async (momento: string) => {
      for (const r of [
        await get(c),
        await get(c, "/resumen"),
        await get(c, "/totales"),
        await get(c, `/${id}`),
        await v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "compras")}/previo`),
      ])
        expect(r.status, `${momento}: ${r.text}`).toBe(200);
    };
    await lecturas("antes");
    expect((await vistaOk(c, id, { tipoCambio: "3.750" })).eleccion).toBe("sin_tc");
    expect((await vistaOk(c, id, { tipoCambio: "3.750", soles })).despues.montos.total).toBe(total);
    const f = await corregido(c, id, { tipoCambio: "3.750", soles });
    expect(f.montos).toEqual(montos({ biDg, igvDg, total }));
    await lecturas("después");
  });

  it("corregir solo la fecha no pide elegir ni cambia los dólares", async () => {
    const c = await nuevoCliente();
    const id = await sinTc(c);
    const f = await corregido(c, id, { fecha: "2026-10-06" });
    expect(f).toMatchObject({ fecha: "2026-10-06", tipoCambio: null, montos: montos({ biDg: "100.00", igvDg: "18.00" }) });
    expect((await versiones(id))[1]).toMatchObject({ fecha: "2026-10-06", tc: null, marca: null });
  });
});

// =================================================================================================
describe("CA-8: «por confirmar» y «por revisar»", () => {
  const porConfirmar = (c: Cliente) =>
    sembrar(c, { origen: "agregada", moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.00", igvDg: "18.00" } });
  const porRevisar = (c: Cliente) =>
    sireUsd(c, { tipoCambio: "3.750", versiones: [{ montos: { biDg: "200.00" }, accion: "editar" }] });

  it.each([
    ["por_confirmar", porConfirmar, 1],
    ["por_revisar", porRevisar, 2],
  ] as const)("%s: el TC se rechaza, la fecha se guarda y sigue en su lista", async (lista, poner, versionBase) => {
    const c = await nuevoCliente();
    const id = await poner(c);
    const antes = await fila(c, id);
    expect(antes.estadoMontos).toBe(lista);
    for (const cambios of [
      { tipoCambio: "3.800" },
      { tipoCambio: "3.800", soles: "convertir" },
      { tipoCambio: "3.800", soles: "mantener" },
      { tipoCambio: "3.800", fecha: "2026-10-06" },
    ]) {
      const nota = JSON.stringify(cambios);
      await rechaza(c, () => vista(c, id, cambios), 409, "montos_sin_confirmar", `vista ${nota}`);
      await rechaza(c, () => corregir(c, id, { versionBase, ...cambios }), 409, "montos_sin_confirmar", nota);
    }
    // Repetir el TC vigente junto a la fecha no es corregirlo.
    const f = await corregido(c, id, { versionBase, fecha: "2026-10-06", tipoCambio: "3.750" });
    expect(f).toMatchObject({ fecha: "2026-10-06", tipoCambio: "3.750", estadoMontos: lista, montos: antes.montos });
    expect((await versiones(id)).at(-1)).toMatchObject({ fecha: "2026-10-06", tc: null, marca: null });
    const filtradas = (await cuerpoOk(get(c, `?montos=${lista}`))).filas as any[];
    expect(filtradas.map((x) => x.id)).toEqual([id]);
  });

  it("al convertir a soles después, la fecha corregida se conserva y la conversión usa el TC del comprobante", async () => {
    const c = await nuevoCliente();
    const id = await porConfirmar(c);
    await corregido(c, id, { fecha: "2026-10-06" });
    await cuerpoOk(post(c, "/masivas/moneda-montos", { items: [{ compraId: id, versionBase: 2 }], decision: "convertir" }));
    expect(await fila(c, id)).toMatchObject({ fecha: "2026-10-06", montos: { total: "442.50" } });
    expect((await versiones(id))[2]).toMatchObject({ fecha: "2026-10-06", tc: null, marca: "PEN" });
  });
});

// =================================================================================================
describe("CA-9 (P-9): corregir la fecha", () => {
  const enEnero = (c: Cliente, o: Partial<OpcionesCompra> = {}) =>
    sembrar(c, { periodo: ENERO, fecha: "2027-01-05", montos: { biDg: "100.00", igvDg: "10.50" }, ...o });
  const R_MIX = { regla: "R-MIX" as const, sugerencia: null, lecturas: {}, requiereConfirmacion: false };

  // El previo y el archivo de 202701 van en la prueba del worker: la ruta del previo rechaza un periodo que aún no empieza.
  it("de 2027-01-05 a 2026-12-28 con IGV 10.50: se va R-MIX, cuadra, y `calcular` usa la fecha nueva", async () => {
    const c = await nuevoCliente();
    const id = await enEnero(c, { hallazgos: [R_MIX] });
    expect(await vistaOk(c, id, { fecha: "2026-12-28" }, ENERO)).toMatchObject({
      cuadre: { cuadra: true },
      eleccion: null,
      dolares: null,
      avisos: [],
    });
    const r = await cuerpoOk(corregir(c, id, { fecha: "2026-12-28" }, contador, ENERO));
    expect(r.cuadre.cuadra).toBe(true);
    expect(r.fila).toMatchObject({ fecha: "2026-12-28", montos: montos({ biDg: "100.00", igvDg: "10.50" }) });
    expect((r.fila.hallazgos as any[]).map((h) => h.regla)).not.toContain("R-MIX");
    const calculo = await cuerpoOk(post(c, `/${id}/calcular`, { cambios: { biDg: "200.00", igvDg: "21.00" } }, contador, ENERO));
    expect(calculo.cuadre.cuadra).toBe(true);
  });

  it("`igv_no_cuadra` solo si cuadraba y deja de cuadrar; guardar no se bloquea ni toca montos", async () => {
    const c = await nuevoCliente();
    const bien = await enEnero(c, { fecha: "2026-12-28" });
    expect(await vistaOk(c, bien, { fecha: "2027-01-05" }, ENERO)).toMatchObject({
      avisos: ["igv_no_cuadra"],
      cuadre: { cuadra: false },
    });
    expect((await corregido(c, bien, { fecha: "2027-01-05" }, ENERO)).montos.total).toBe("110.50");
    // Ya no cuadraba (12.00 no es ninguna tasa): ni al seguir en 2027 ni al pasar a 2026.
    const mal = await enEnero(c, { montos: { biDg: "100.00", igvDg: "12.00" } });
    for (const fecha of ["2027-01-06", "2026-12-28"])
      expect((await vistaOk(c, mal, { fecha }, ENERO)).avisos, fecha).toEqual([]);
  });

  it("en dólares avisa «revisa el TC»; TC y montos no cambian", async () => {
    const c = await nuevoCliente();
    const id = await enEnero(c, { moneda: "USD", tipoCambio: "3.700", montos: { biDg: "370.00", igvDg: "38.85" } });
    expect((await vistaOk(c, id, { fecha: "2026-12-28" }, ENERO)).avisos).toEqual(["revisa_tipo_cambio"]);
    expect((await vistaOk(c, id, { fecha: "2026-12-28", tipoCambio: "3.750" }, ENERO)).avisos).toEqual([]);
    const f = await corregido(c, id, { fecha: "2026-12-28" }, ENERO);
    expect(f).toMatchObject({ tipoCambio: "3.700", montos: montos({ biDg: "370.00", igvDg: "38.85" }) });
  });
});

// =================================================================================================
describe("CA-10: validación (R-6)", () => {
  const usdEnero = (c: Cliente) => sireUsd(c, { periodo: ENERO, fecha: "2027-01-05" });
  const penEnero = (c: Cliente) => sembrar(c, { periodo: ENERO, fecha: "2027-01-05" });

  it("en 202701 se rechazan las dos rutas con 400 y no se escribe nada", async () => {
    const c = await nuevoCliente();
    const usd = await usdEnero(c);
    const pen = await penEnero(c);
    await vistaOk(c, usd, { tipoCambio: "3.750" }, ENERO);
    const casos: [string, Record<string, unknown>][] = [
      [usd, { fecha: "2027-02-01" }],
      [usd, { fecha: "1999-12-31" }],
      [usd, { fecha: "2026-02-30" }],
      [usd, { tipoCambio: "0" }],
      [usd, { tipoCambio: "0.375" }],
      [usd, { tipoCambio: "10.000" }],
      [usd, { tipoCambio: "3.7501" }],
      [usd, { tipoCambio: 3.75 }],
      [usd, {}],
      [usd, { fecha: "2027-01-05" }],
      [usd, { tipoCambio: "3.7" }],
      [pen, { tipoCambio: "3.750" }],
      // `soles` que la fila no pide.
      [usd, { tipoCambio: "3.750", soles: "mantener" }],
      [usd, { fecha: "2027-01-06", soles: "mantener" }],
      [pen, { fecha: "2027-01-06", soles: "mantener" }],
      [pen, { fecha: "2027-01-06", soles: "convertir" }],
    ];
    for (const [id, cambios] of casos) {
      const nota = JSON.stringify(cambios);
      await rechaza(c, () => vista(c, id, cambios, contador, ENERO), 400, "solicitud_invalida", `vista ${nota}`);
      await rechaza(c, () => corregir(c, id, cambios, contador, ENERO), 400, "solicitud_invalida", nota);
    }
    await rechaza(c, () => post(c, `/${usd}/corregir`, { fecha: "2027-01-06" }, contador, ENERO), 400, "solicitud_invalida");
  });

  it("entran 1.000, 9.999, 2000-01-01 y el último día del periodo; montos u otros campos en el cuerpo se ignoran", async () => {
    const c = await nuevoCliente();
    const usd = await usdEnero(c);
    const pen = await penEnero(c);
    expect((await corregido(c, usd, { tipoCambio: "1.000" }, ENERO)).montos.total).toBe("118.00");
    expect((await corregido(c, usd, { versionBase: 2, tipoCambio: "9.999" }, ENERO)).montos).toEqual(
      montos({ biDg: "999.90", igvDg: "179.98" }),
    );
    expect((await corregido(c, pen, { fecha: "2000-01-01" }, ENERO)).fecha).toBe("2000-01-01");
    const f = await corregido(c, pen, { versionBase: 2, fecha: "2027-01-31", montos: { biDg: "1.00" }, origen: "agregada" }, ENERO);
    expect(f).toMatchObject({ fecha: "2027-01-31", origen: "sire", montos: { biDg: "100.00", total: "118.00" } });
  });

  it.each([
    ["una columna", { tipoCambio: "1.000", montos: { biDg: "999999999999.99" } }, { tipoCambio: "9.999" }],
    [
      "solo la suma",
      { tipoCambio: "1.000", montos: { biDg: "300000000000.00", noGravado: "300000000000.00" } },
      { tipoCambio: "2.000" },
    ],
    ["al convertir una sin TC", { tipoCambio: null, montos: { biDg: "500000000000.00" } }, { tipoCambio: "3.750", soles: "convertir" }],
  ])("un monto que no cabe en NUMERIC(14,2) (%s) es 400 y no escribe", async (_n, o, cambios) => {
    const c = await nuevoCliente();
    const id = await sireUsd(c, o);
    await rechaza(c, () => vista(c, id, cambios), 400, "solicitud_invalida", "vista");
    await rechaza(c, () => corregir(c, id, cambios), 400, "solicitud_invalida");
  });
});

// =================================================================================================
describe("CA-12: estado, permiso, alcance, versión y excluida, como editar", () => {
  const editar = (c: Cliente, id: string, a: Actor, periodo = PERIODO, versionBase = 1) =>
    post(c, `/${id}/editar`, { versionBase, cambios: { biDg: "1.00" } }, a, periodo);
  const calcular = (c: Cliente, id: string, a: Actor, periodo = PERIODO) =>
    post(c, `/${id}/calcular`, { cambios: { biDg: "1.00" } }, a, periodo);
  const CAMBIO = { fecha: "2026-10-06" };

  /** Control: la ruta existe y funciona (sin él, el 404 de una ruta que falta pasaría por «compra ajena»). */
  async function control(c: Cliente, a: Actor = contador): Promise<void> {
    await cuerpoOk(vista(c, await sireUsd(c), CAMBIO, a));
  }
  async function comoLasDeSiempre(c: Cliente, objetivo: Cliente, id: string, a: Actor, periodo = PERIODO): Promise<number> {
    const antes = await estado(c);
    const ref = await editar(objetivo, id, a, periodo);
    const r = await corregir(objetivo, id, CAMBIO, a, periodo);
    expect([r.status, r.body]).toEqual([ref.status, ref.body]);
    const refVista = await calcular(objetivo, id, a, periodo);
    if (refVista.status !== 200) {
      const rv = await vista(objetivo, id, CAMBIO, a, periodo);
      expect([rv.status, rv.body]).toEqual([refVista.status, refVista.body]);
    }
    expect(await estado(c)).toEqual(antes);
    return r.status;
  }

  it("periodo revisado sin aprobar (403) y generado (409); con `sire.aprobar_generar`, revisado deja corregir", async () => {
    const c = await nuevoCliente();
    await control(c);
    const id = await sireUsd(c);
    await v.estadoPeriodo(E.tenantId, c.id, PERIODO, "revisado", contador.id);
    expect(await comoLasDeSiempre(c, c, id, asistente)).toBe(403);
    await cuerpoOk(corregir(c, id, CAMBIO));
    await v.estadoPeriodo(E.tenantId, c.id, PERIODO, "generado", contador.id);
    expect(await comoLasDeSiempre(c, c, id, contador)).toBe(409);
  });

  it("lectura 403; no asignado, otro estudio, otro cliente, otro periodo e id mal formado; sin sesión 401", async () => {
    const c = await nuevoCliente();
    const otro = await nuevoCliente();
    await control(c);
    const id = await sireUsd(c);
    expect(await comoLasDeSiempre(c, c, id, lectura)).toBe(403);
    expect(await comoLasDeSiempre(c, c, id, ajeno)).toBe(404);
    expect(await comoLasDeSiempre(c, c, id, F.titular)).toBe(404);
    expect(await comoLasDeSiempre(c, otro, id, contador)).toBe(404);
    expect(await comoLasDeSiempre(c, c, id, contador, "202609")).toBe(404);
    await comoLasDeSiempre(c, c, "no-es-un-id", contador);
    for (const ruta of ["corregir", "corregir/vista"]) {
      const r = await v.sinSesion("POST", `${base(c.id)}/${id}/${ruta}`, { versionBase: 1, ...CAMBIO });
      expect(r.status, ruta).toBe(401);
    }
  });

  it("versión obsoleta y fila excluida: 409 con el mismo cuerpo que editar; cliente archivado, como editar", async () => {
    const c = await nuevoCliente();
    await control(c);
    const id = await sireUsd(c);
    await cuerpoOk(corregir(c, id, CAMBIO));
    expect(await comoLasDeSiempre(c, c, id, contador)).toBe(409);
    const excluida = await sireUsd(c, { versiones: [{ excluida: true, motivo: "gasto personal", accion: "excluir" }] });
    const antes = await estado(c);
    const r = await corregir(c, excluida, { versionBase: 2, ...CAMBIO });
    expect([r.status, r.body]).toEqual([409, { codigo: "fila_excluida" }]);
    expect(await estado(c)).toEqual(antes);

    const archivado = await nuevoCliente({ archivado: true });
    const a = await sireUsd(archivado);
    expect(await comoLasDeSiempre(archivado, archivado, a, contador)).toBe(409);
  });
});

// =================================================================================================
describe("dos personas a la vez y lo que conserva la corrección", () => {
  it("dos correcciones con la misma versión base: una 200 y otra 409 version_obsoleta; una sola versión y operación", async () => {
    const c = await nuevoCliente();
    for (let ronda = 0; ronda < 5; ronda++) {
      const id = await sireUsd(c);
      const ops = (await v.operaciones(c.id)).length;
      const rs = await Promise.all([
        corregir(c, id, { tipoCambio: "3.750" }),
        corregir(c, id, { fecha: "2026-10-06" }, E.titular),
      ]);
      expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" ")).toEqual([200, 409]);
      expect(rs.find((r) => r.status === 409)!.body).toEqual({ codigo: "version_obsoleta", versionVigente: 2 });
      expect(await versiones(id)).toHaveLength(2);
      expect((await v.operaciones(c.id)).length).toBe(ops + 1);
    }
  });

  it("corregir y editar a la vez: solo entra una", async () => {
    const c = await nuevoCliente();
    for (let ronda = 0; ronda < 5; ronda++) {
      const id = await sireUsd(c);
      const rs = await Promise.all([
        corregir(c, id, { tipoCambio: "3.750" }),
        post(c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "400.00" } }, E.titular),
      ]);
      expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" ")).toEqual([200, 409]);
      expect(await versiones(id)).toHaveLength(2);
    }
  });

  it("si otra persona corrigió después, deshacer lo propio es 409 fila_cambiada y no escribe", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await corregido(c, id, { tipoCambio: "3.750" });
    await cuerpoOk(corregir(c, id, { versionBase: 2, fecha: "2026-10-06" }, E.titular));
    const antes = await estado(c);
    const r = await post(c, "/deshacer", {});
    expect(r.status, r.text).toBe(409);
    expect(r.body).toMatchObject({ codigo: "fila_cambiada", ids: [id] });
    expect(await estado(c)).toEqual(antes);
  });

  it("clasificar, excluir, restaurar (en lote) y editar conservan la corrección; clasificar no obliga a elegir", async () => {
    const c = await nuevoCliente();
    const id = await sireUsd(c);
    await corregido(c, id, { fecha: "2026-10-06", tipoCambio: "3.750" });
    const items = (versionBase: number) => [{ compraId: id, versionBase }];
    await cuerpoOk(post(c, "/masivas/clasificar", { items: items(2), destino: "DNG" }));
    expect(await fila(c, id)).toMatchObject({ fecha: "2026-10-06", tipoCambio: "3.750", montos: { biDng: "375.00" } });
    // Los soles no los tocó nadie (mismo total): recalcula solo, en la columna donde están.
    const f = await corregido(c, id, { versionBase: 3, tipoCambio: "3.800" });
    expect(f.montos).toEqual(montos({ biDng: "380.00", igvDng: "68.40" }));
    await cuerpoOk(post(c, "/masivas/excluir", { items: items(4), motivo: "gasto personal" }));
    await cuerpoOk(post(c, "/masivas/restaurar", { items: items(5) }));
    await cuerpoOk(post(c, `/${id}/editar`, { versionBase: 6, cambios: { biDng: "400.00" } }));
    expect(await fila(c, id)).toMatchObject({ fecha: "2026-10-06", tipoCambio: "3.800", corregida: true });
    for (const x of (await versiones(id)).slice(3)) expect(x, `versión ${x.n}`).toMatchObject({ fecha: "2026-10-06", tc: "3.800" });
  });

  it("«Según historial»: corregir la fecha la quita; deshacer la devuelve, también tras otra acción sobre la fila corregida", async () => {
    const c = await nuevoCliente();
    const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { libro: "compras", nuevas: 1, usuarioId: u() });
    const regla = await v.sembrarRegla(E.tenantId, c.id, { docNumero: "20700000026", usuarioId: u(), destino: "DNG" });
    const id = await v.sembrarSegunHistorial(E.tenantId, c.id, regla, {
      serie: "F006",
      numero: "1",
      doc: "20700000026",
      montos: { biDg: "32.00", igvDg: "5.76" },
      propuestaId,
      usuarioId: u(),
    });
    const marcada = async () => (await fila(c, id)).segunHistorial !== null;
    const filtradas = async () => ((await cuerpoOk(get(c, "?segunHistorial=true"))).filas as any[]).length;
    expect(await marcada()).toBe(true);
    const f = await corregido(c, id, { versionBase: 2, fecha: "2026-10-06" });
    expect(f.segunHistorial).toBeNull();
    expect(await filtradas()).toBe(0);
    await deshacer(c);
    expect([await marcada(), await filtradas()]).toEqual([true, 1]);
    await cuerpoOk(post(c, "/rehacer", {}));
    expect(await marcada()).toBe(false);
    // Con la fecha aún corregida, deshacer otra acción posterior no la vuelve a marcar.
    const vigente = (await fila(c, id)).version as number;
    await cuerpoOk(post(c, `/${id}/clasificar`, { versionBase: vigente, destino: "DG" }));
    await deshacer(c);
    expect([await marcada(), await filtradas()]).toEqual([false, 0]);
  });
});
