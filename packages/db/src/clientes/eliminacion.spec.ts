// Spec 037 · T3 (rojo hasta T9) · CA-1, CA-2: repositorio del backend para la eliminacion de clientes, sin BD (tx falsa). Solo llama a
// las funciones acotadas de 0095 y traduce su resultado y sus errores; el comportamiento contra la BD real esta en
// tests/aislamiento/cliente-eliminacion-*.spec.ts.
//
// CONTRATO que fijan estas pruebas (lo implementa T9 en `packages/db/src/clientes/eliminacion.ts`, reexportado por `src/index.ts`; con la
// `tx` de withTenant de contapp_backend, actor = app.user_id):
//   solicitarEliminacion(tx, clienteId, ruc) -> Promise<{ solicitadaEn: string; purgaEn: string }>   (ISO 8601, EliminacionClienteDto)
//     UNA sentencia `select … from cliente_eliminacion_solicitar($1, $2)` con [clienteId, ruc]; nada va en el texto. La funcion devuelve
//     una fila (solicitada_en, purga_en) timestamptz.
//   cancelarEliminacion(tx, clienteId) -> Promise<void>: UNA sentencia `select … cliente_eliminacion_cancelar($1)` con [clienteId].
//   EliminacionError (exportado por ./eliminacion e index) con solo `motivo`:
//     P0001 con message 'cliente_no_archivado' | 'eliminacion_vencida' | 'eliminacion_inexistente' | 'cliente_en_eliminacion' -> ese motivo;
//     22023 -> 'ruc_no_coincide'. Todo lo demas (42501, P0002, 40P01, P0001 con otro mensaje, sin code) -> AccesoRepoError con solo el
//     SQLSTATE. Ningun error lleva el RUC, el id ni el texto/detalle de `pg`.
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import * as db from "../index";
import { AccesoRepoError } from "../acceso/errores";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import { EliminacionError, cancelarEliminacion, solicitarEliminacion } from "./eliminacion";

const C = "0190b037-0000-7000-8000-0000000000c1";
const RUC = "20100070970";
const SOL = new Date("2026-11-29T15:00:00.000Z");
const PUR = new Date("2026-12-06T15:00:00.000Z");
const fila = { solicitada_en: SOL, purga_en: PUR };

/** Error de `pg` con SQLSTATE, mensaje propio y datos que no deben filtrarse. */
const errorFn = (code: string, message: string) =>
  Object.assign(errorPg(code, `${RUC}-${C}`), { message });

describe("solicitarEliminacion", () => {
  it("una sola sentencia a cliente_eliminacion_solicitar con [clienteId, ruc]; ningun valor en el texto", async () => {
    const { tx, llamadas } = txFalso({ rows: [fila] });
    await solicitarEliminacion(tx, C, RUC);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/cliente_eliminacion_solicitar\s*\(/i);
    expect(llamadas[0]!.valores).toEqual([C, RUC]);
    for (const v of [C, RUC]) expect(llamadas[0]!.texto).not.toContain(v);
    expect(llamadas[0]!.texto).not.toMatch(/\b(insert|update|delete)\b/i);
  });

  it("devuelve {solicitadaEn, purgaEn} en ISO (exactamente esas claves)", async () => {
    const { tx } = txFalso({ rows: [fila] });
    expect(await solicitarEliminacion(tx, C, RUC)).toEqual({ solicitadaEn: SOL.toISOString(), purgaEn: PUR.toISOString() });
  });

  it("acepta las fechas tambien como texto de pg", async () => {
    const { tx } = txFalso({ rows: [{ solicitada_en: "2026-11-29 15:00:00+00", purga_en: "2026-12-06 15:00:00+00" }] });
    expect(await solicitarEliminacion(tx, C, RUC)).toEqual({ solicitadaEn: SOL.toISOString(), purgaEn: PUR.toISOString() });
  });

  it.each([
    ["P0001", "cliente_no_archivado", "cliente_no_archivado"],
    ["P0001", "cliente_en_eliminacion", "cliente_en_eliminacion"],
    ["22023", "ruc_no_coincide", "ruc_no_coincide"],
    ["22023", "cualquier texto", "ruc_no_coincide"],
  ])("%s %s -> EliminacionError(%s)", async (code, message, esperado) => {
    const { tx } = txFalso(errorFn(code, message));
    const e = await solicitarEliminacion(tx, C, RUC).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EliminacionError);
    expect((e as EliminacionError).motivo).toBe(esperado);
  });

  it.each(["42501", "P0002", "40P01", "23505"])("%s -> AccesoRepoError con solo el SQLSTATE", async (code) => {
    const { tx } = txFalso(errorFn(code, "algo"));
    const e = await solicitarEliminacion(tx, C, RUC).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe(code);
  });

  it("P0001 con un mensaje que no es del contrato no se convierte en un motivo (AccesoRepoError P0001)", async () => {
    const { tx } = txFalso(errorFn("P0001", "el estudio debe conservar al menos un Dueño activo"));
    const e = await solicitarEliminacion(tx, C, RUC).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe("P0001");
  });

  it("los errores no llevan el RUC, el id ni el texto o detalle de pg", async () => {
    for (const [code, message] of [
      ["22023", "ruc_no_coincide"],
      ["P0001", "cliente_no_archivado"],
      ["P0002", "no_encontrado"],
    ] as const) {
      const { tx } = txFalso(errorFn(code, message));
      const e = await solicitarEliminacion(tx, C, RUC).catch((x: unknown) => x);
      const visto = `${String(e)} ${inspect(e, { depth: 5, showHidden: true })} ${JSON.stringify(e)}`;
      for (const s of [RUC, C, "Failing row", "job_registro"]) expect(visto, `${code}`).not.toContain(s);
    }
  });
});

describe("cancelarEliminacion", () => {
  it("una sola sentencia a cliente_eliminacion_cancelar con [clienteId] y no devuelve nada", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ cliente_eliminacion_cancelar: "" }] });
    expect(await cancelarEliminacion(tx, C)).toBeUndefined();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/cliente_eliminacion_cancelar\s*\(/i);
    expect(llamadas[0]!.valores).toEqual([C]);
    expect(llamadas[0]!.texto).not.toContain(C);
  });

  it.each(["eliminacion_vencida", "eliminacion_inexistente"])("P0001 %s -> EliminacionError con ese motivo", async (m) => {
    const { tx } = txFalso(errorFn("P0001", m));
    const e = await cancelarEliminacion(tx, C).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EliminacionError);
    expect((e as EliminacionError).motivo).toBe(m);
  });

  it.each(["42501", "P0002"])("%s -> AccesoRepoError", async (code) => {
    const { tx } = txFalso(errorFn(code, "x"));
    const e = await cancelarEliminacion(tx, C).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe(code);
  });
});

describe("EliminacionError y exportes", () => {
  it("es Error, con nombre, mensaje fijo por motivo y sin mas claves propias que `motivo`", () => {
    const e = new EliminacionError("ruc_no_coincide");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("EliminacionError");
    expect(Object.keys(e)).toEqual(["motivo"]);
    expect(e.message).not.toContain(RUC);
  });

  it("@contapp/db reexporta solicitarEliminacion, cancelarEliminacion y EliminacionError", () => {
    const m = db as unknown as Record<string, unknown>;
    expect(m.solicitarEliminacion).toBe(solicitarEliminacion);
    expect(m.cancelarEliminacion).toBe(cancelarEliminacion);
    expect(m.EliminacionError).toBe(EliminacionError);
  });
});
