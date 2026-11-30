// Spec 037 · T3 (rojo hasta T9) · D-3, D-4, D-8, CA-8, CA-11: repositorio del worker para la purga de clientes y la retencion de
// auditoria, sin BD (tx falsa). Solo llama a las funciones acotadas de 0095 (o lee `cliente_eliminacion`) y traduce resultado y errores;
// el comportamiento contra la BD real esta en tests/aislamiento/cliente-eliminacion-*.spec.ts.
//
// CONTRATO que fijan estas pruebas (lo implementa T9 en `packages/db/src/clientes/purga.ts`, reexportado por `src/index.ts`; con la `tx`
// de withTenant de contapp_worker, estudio = app.tenant_id):
//   purgarCliente(tx, clienteId) -> Promise<{ estado: EstadoPurga; conteos: Record<string, number> }>
//     UNA sentencia `select cliente_eliminacion_purgar($1)` con [clienteId]; la funcion devuelve jsonb {estado, conteos}.
//     estado fuera de ESTADOS_PURGA -> Error (falla cerrado). Solo esas dos claves salen.
//   marcarArchivosPurgados(tx, clienteId) -> Promise<void>: UNA sentencia `select cliente_eliminacion_archivos_purgados($1)`.
//   retenerAuditoria(tx) -> Promise<{ auditoria: number; descifrado: number }>: UNA sentencia `select auditoria_retencion_purgar()` sin
//     valores (el corte de 5 años va en SQL); jsonb {auditoria, descifrado}.
//   eliminacionesPendientes(tx) -> Promise<{ clienteId: string; pendiente: "purga" | "archivos" }[]>: UNA lectura de cliente_eliminacion
//     (columnas cliente_id, pendiente) sin escribir; el plazo va en SQL (now()), nunca por parametro.
//   ESTADOS_PURGA = ["purgada", "esperando", "ya_purgada", "cancelada", "no_vencida"].
//   Todo error de pg -> AccesoRepoError con solo el SQLSTATE (sin texto, detalle ni ids).
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import * as db from "../index";
import { AccesoRepoError } from "../acceso/errores";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import { ESTADOS_PURGA, eliminacionesPendientes, marcarArchivosPurgados, purgarCliente, retenerAuditoria } from "./purga";

const C = "0190b037-0000-7000-8000-0000000000c2";
const C2 = "0190b037-0000-7000-8000-0000000000c3";

/** Fila con un solo valor escalar bajo CUALQUIER alias (`as r`, el nombre de la funcion, …). */
function filaEscalar(valor: unknown): Record<string, unknown> {
  return new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => (typeof k === "string" && k !== "then" && k !== "toJSON" ? valor : undefined),
    has: () => true,
    ownKeys: () => ["valor"],
    getOwnPropertyDescriptor: () => ({ value: valor, enumerable: true, configurable: true, writable: false }),
  });
}

describe("purgarCliente", () => {
  it("una sola sentencia a cliente_eliminacion_purgar con [clienteId]; sin valores en el texto y sin escribir por su cuenta", async () => {
    const { tx, llamadas } = txFalso({ rows: [filaEscalar({ estado: "purgada", conteos: { cliente: 1 } })] });
    await purgarCliente(tx, C);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/cliente_eliminacion_purgar\s*\(/i);
    expect(llamadas[0]!.valores).toEqual([C]);
    expect(llamadas[0]!.texto).not.toContain(C);
    expect(llamadas[0]!.texto).not.toMatch(/\b(insert|update|delete|truncate)\b/i);
    expect(llamadas[0]!.texto).not.toMatch(/set_config|app\.cliente_purga|app\.purga_modo/i);
  });

  it.each(["purgada", "esperando", "ya_purgada", "cancelada", "no_vencida"])("estado %s vuelve tal cual con sus conteos numericos", async (estado: string) => {
    const { tx } = txFalso({ rows: [filaEscalar({ estado, conteos: { cliente: 1, compra: "3" } })] });
    expect(await purgarCliente(tx, C)).toEqual({ estado, conteos: { cliente: 1, compra: 3 } });
  });

  it("sin conteos devuelve conteos = {} y no deja salir otras claves", async () => {
    const { tx } = txFalso({ rows: [filaEscalar({ estado: "esperando", ruc: "20100070970", razonSocial: "X SAC" })] });
    const r = await purgarCliente(tx, C);
    expect(r).toEqual({ estado: "esperando", conteos: {} });
  });

  it("un estado fuera del contrato o sin fila: Error (falla cerrado)", async () => {
    for (const rows of [[filaEscalar({ estado: "borrada", conteos: {} })], [filaEscalar(null)], []]) {
      const { tx } = txFalso({ rows });
      await expect(purgarCliente(tx, C)).rejects.toThrow();
    }
  });

  it.each(["P0002", "42501", "40P01", "55P03"])("%s -> AccesoRepoError con solo el SQLSTATE, sin ids ni texto de pg", async (code) => {
    const { tx } = txFalso(errorPg(code, `CANARIO-${C}`));
    const e = await purgarCliente(tx, C).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe(code);
    const visto = `${String(e)} ${inspect(e, { depth: 5, showHidden: true })}`;
    for (const s of [C, "CANARIO", "Failing row"]) expect(visto).not.toContain(s);
  });
});

describe("marcarArchivosPurgados", () => {
  it("una sola sentencia a cliente_eliminacion_archivos_purgados con [clienteId]", async () => {
    const { tx, llamadas } = txFalso({ rows: [filaEscalar("")] });
    expect(await marcarArchivosPurgados(tx, C)).toBeUndefined();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/cliente_eliminacion_archivos_purgados\s*\(/i);
    expect(llamadas[0]!.valores).toEqual([C]);
  });

  it("error -> AccesoRepoError", async () => {
    const { tx } = txFalso(errorPg("42501"));
    await expect(marcarArchivosPurgados(tx, C)).rejects.toBeInstanceOf(AccesoRepoError);
  });
});

describe("retenerAuditoria", () => {
  it("una sola sentencia a auditoria_retencion_purgar() sin valores; devuelve {auditoria, descifrado} numericos", async () => {
    const { tx, llamadas } = txFalso({ rows: [filaEscalar({ auditoria: 4, descifrado: "2" })] });
    expect(await retenerAuditoria(tx)).toEqual({ auditoria: 4, descifrado: 2 });
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/auditoria_retencion_purgar\s*\(\s*\)/i);
    expect(llamadas[0]!.valores ?? []).toEqual([]);
    expect(llamadas[0]!.texto).not.toMatch(/\b(delete|update|interval)\b/i);
  });

  it("error -> AccesoRepoError", async () => {
    const { tx } = txFalso(errorPg("42501"));
    await expect(retenerAuditoria(tx)).rejects.toBeInstanceOf(AccesoRepoError);
  });
});

describe("eliminacionesPendientes", () => {
  it("una sola lectura de cliente_eliminacion, sin escribir ni pasar fechas por parametro", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    expect(await eliminacionesPendientes(tx)).toEqual([]);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/\bcliente_eliminacion\b/i);
    expect(llamadas[0]!.texto).not.toMatch(/\b(insert|update|delete)\b/i);
    for (const v of llamadas[0]!.valores ?? []) expect(v).not.toBeInstanceOf(Date);
  });

  it("mapea cada fila a {clienteId, pendiente} y nada mas", async () => {
    const { tx } = txFalso({
      rows: [
        { cliente_id: C, pendiente: "purga", tenant_id: "x", solicitada_por: "y" },
        { cliente_id: C2, pendiente: "archivos" },
      ],
    });
    expect(await eliminacionesPendientes(tx)).toEqual([
      { clienteId: C, pendiente: "purga" },
      { clienteId: C2, pendiente: "archivos" },
    ]);
  });
});

describe("exportes", () => {
  it("ESTADOS_PURGA es la lista del plan", () => {
    expect([...ESTADOS_PURGA].sort()).toEqual(["cancelada", "esperando", "no_vencida", "purgada", "ya_purgada"]);
  });

  it("@contapp/db reexporta las cuatro funciones y ESTADOS_PURGA", () => {
    const m = db as unknown as Record<string, unknown>;
    expect(m.purgarCliente).toBe(purgarCliente);
    expect(m.marcarArchivosPurgados).toBe(marcarArchivosPurgados);
    expect(m.retenerAuditoria).toBe(retenerAuditoria);
    expect(m.eliminacionesPendientes).toBe(eliminacionesPendientes);
    expect(m.ESTADOS_PURGA).toBe(ESTADOS_PURGA);
  });
});
