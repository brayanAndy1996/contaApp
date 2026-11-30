// Spec 037 (T19a, opcional): ramas de borde de `eliminacion.ts` y `purga.ts` con `tx` falsa (sin BD). Los caminos felices y la
// traducción de SQLSTATE ya están en `eliminacion.spec.ts` y `purga.spec.ts`; aquí, entradas fuera de contrato y formatos de `pg`.
import { describe, expect, it } from "vitest";
import { AccesoRepoError } from "../acceso/errores";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import { aIso, cancelarEliminacion, EliminacionError, solicitarEliminacion } from "./eliminacion";
import { eliminacionesPendientes, purgarCliente, retenerAuditoria } from "./purga";

const C = "0190b037-0000-7000-8000-0000000000c2";

async function rechazo(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("se esperaba un rechazo");
}

describe("eliminacion · traducir con errores que no son de pg", () => {
  it.each([
    ["null", null],
    ["texto", "boom"],
    ["número", 42],
  ])("valor lanzado %s -> AccesoRepoError desconocido", async (_n, valor) => {
    const tx = { query: async () => Promise.reject(valor) } as never;
    const e = await rechazo(cancelarEliminacion(tx, C));
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe("desconocido");
  });

  it("P0001 con un mensaje fuera del contrato no es EliminacionError: queda el SQLSTATE", async () => {
    const { tx } = txFalso(Object.assign(new Error("otra cosa"), { code: "P0001" }));
    const e = await rechazo(cancelarEliminacion(tx, C));
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe("P0001");
  });

  it("P0001 sin mensaje de texto tampoco se traduce a motivo", async () => {
    const { tx } = txFalso(Object.assign(new Error("x"), { code: "P0001", message: 7 }));
    const e = await rechazo(cancelarEliminacion(tx, C));
    expect(e).toBeInstanceOf(AccesoRepoError);
  });

  it("22023 -> ruc_no_coincide al solicitar", async () => {
    const { tx } = txFalso(errorPg("22023"));
    const e = await rechazo(solicitarEliminacion(tx, C, "20123456786"));
    expect(e).toBeInstanceOf(EliminacionError);
    expect((e as EliminacionError).motivo).toBe("ruc_no_coincide");
  });
});

describe("eliminacion · fechas y filas", () => {
  it("aIso acepta Date y texto de pg con zona abreviada (+00)", () => {
    expect(aIso(new Date("2026-11-30T10:00:00Z"))).toBe("2026-11-30T10:00:00.000Z");
    expect(aIso("2026-11-30 10:00:00+00")).toBe("2026-11-30T10:00:00.000Z");
  });

  it("aIso con un valor que no es fecha -> AccesoRepoError desconocido", () => {
    expect(() => aIso("no-es-fecha")).toThrowError(AccesoRepoError);
  });

  it("solicitar sin filas -> AccesoRepoError desconocido", async () => {
    const { tx } = txFalso({ rows: [] });
    const e = await rechazo(solicitarEliminacion(tx, C, "20123456786"));
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect((e as AccesoRepoError).codigo).toBe("desconocido");
  });
});

describe("purga · respuestas fuera de contrato y conteos", () => {
  it.each([
    ["sin filas", { rows: [] }],
    ["r null", { rows: [{ r: null }] }],
    ["r no objeto", { rows: [{ r: "purgada" }] }],
    ["estado desconocido", { rows: [{ r: { estado: "otro", conteos: {} } }] }],
    ["estado no texto", { rows: [{ r: { estado: 1 } }] }],
  ])("purgarCliente %s falla cerrado", async (_n, respuesta) => {
    const { tx } = txFalso(respuesta);
    const e = await rechazo(purgarCliente(tx, C));
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toBe("cliente_eliminacion_purgar: respuesta fuera del contrato");
  });

  it("conteos: acepta números y texto numérico; descarta vacíos, no finitos y no numéricos; sin conteos queda {}", async () => {
    const r1 = await purgarCliente(
      txFalso({ rows: [{ r: { estado: "purgada", conteos: { a: 3, b: "4", c: " ", d: "x", e: null, f: Number.NaN } } }] }).tx,
      C,
    );
    expect(r1).toEqual({ estado: "purgada", conteos: { a: 3, b: 4 } });
    const r2 = await purgarCliente(txFalso({ rows: [{ r: { estado: "esperando", conteos: null } }] }).tx, C);
    expect(r2).toEqual({ estado: "esperando", conteos: {} });
    const r3 = await purgarCliente(txFalso({ rows: [{ r: { estado: "no_vencida" } }] }).tx, C);
    expect(r3).toEqual({ estado: "no_vencida", conteos: {} });
  });

  it("retenerAuditoria: resultado ausente, nulo o no numérico cuenta 0; texto numérico se convierte", async () => {
    expect(await retenerAuditoria(txFalso({ rows: [] }).tx)).toEqual({ auditoria: 0, descifrado: 0 });
    expect(await retenerAuditoria(txFalso({ rows: [{ r: null }] }).tx)).toEqual({ auditoria: 0, descifrado: 0 });
    expect(await retenerAuditoria(txFalso({ rows: [{ r: { auditoria: "12", descifrado: "x" } }] }).tx)).toEqual({
      auditoria: 12,
      descifrado: 0,
    });
  });

  it("eliminacionesPendientes: 'archivos' solo cuando la columna lo dice; cualquier otro valor es 'purga'", async () => {
    const { tx } = txFalso({
      rows: [
        { cliente_id: C, pendiente: "archivos" },
        { cliente_id: "otro", pendiente: "purga" },
        { cliente_id: "raro", pendiente: null },
      ],
    });
    expect(await eliminacionesPendientes(tx)).toEqual([
      { clienteId: C, pendiente: "archivos" },
      { clienteId: "otro", pendiente: "purga" },
      { clienteId: "raro", pendiente: "purga" },
    ]);
  });
});
