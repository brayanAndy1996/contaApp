// Spec 037 · T22 (rojo hasta T23) · D-9, CA-13: `barridosPendientes(tx)`, la lectura del barrido de seguridad de 30 días, sin BD (tx falsa).
//
// CONTRATO que fijan estas pruebas (lo implementa T23 en `packages/db/src/clientes/purga.ts`, reexportado por `src/index.ts`; con la `tx` de
// withTenant de contapp_worker, estudio = app.tenant_id por RLS):
//   barridosPendientes(tx) -> Promise<Array<{ clienteId: string }>>
//     UNA sentencia SELECT sobre `cliente_eliminacion` SIN parámetros: el corte `interval '30 days'` va en el TEXTO (SQL, `now()`), nunca como
//     valor. Solo lee (sin insert/update/delete). Devuelve `{ clienteId }` y nada más. Todo error de pg -> AccesoRepoError (solo SQLSTATE).
//   El comportamiento contra la BD real (RLS, frontera de 30 días) está en tests/aislamiento/cliente-eliminacion-barrido.spec.ts.
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import * as db from "../index";
import { AccesoRepoError } from "../acceso/errores";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import * as purga from "./purga";

const C = "0190b037-0000-7000-8000-0000000000c2";
const C2 = "0190b037-0000-7000-8000-0000000000c3";

type Tx = Parameters<typeof purga.eliminacionesPendientes>[0];
type BarridosPendientes = (tx: Tx) => Promise<Array<{ clienteId: string }>>;

/** Pide el símbolo por nombre: mientras T23 no lo exporte, la prueba falla por ausencia (y no por un error de compilación). */
function barridosPendientes(): BarridosPendientes {
  const f = (purga as Record<string, unknown>).barridosPendientes;
  if (typeof f !== "function")
    throw new Error(
      "packages/db/src/clientes/purga.ts no exporta `barridosPendientes` (lo crea T23): rojo por ausencia",
    );
  return f as BarridosPendientes;
}

const sql = (texto: string): string => texto.replace(/\s+/g, " ").toLowerCase();

describe("barridosPendientes · la sentencia", () => {
  it("una sola lectura de cliente_eliminacion, sin parámetros y sin escribir", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    expect(await barridosPendientes()(tx)).toEqual([]);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/^\s*select\b/i);
    expect(llamadas[0]!.texto).toMatch(
      /\bfrom\s+(public\.)?cliente_eliminacion\b/i,
    );
    expect(llamadas[0]!.texto).not.toMatch(
      /\b(insert|update|delete|truncate)\b/i,
    );
    expect(llamadas[0]!.texto).not.toMatch(
      /set_config|app\.cliente_purga|app\.purga_modo/i,
    );
    expect(llamadas[0]!.valores ?? []).toEqual([]);
  });

  it("el corte de 30 días va en el texto SQL (now() - interval '30 days'), nunca como valor ni fecha", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    await barridosPendientes()(tx);
    const t = sql(llamadas[0]!.texto);
    expect(t).toMatch(
      /purgada_en\s*>\s*(now\(\)|current_timestamp)\s*-\s*interval\s*'30 days'/,
    );
    for (const v of llamadas[0]!.valores ?? []) {
      expect(v).not.toBeInstanceOf(Date);
      expect(String(v)).not.toMatch(/30/);
    }
  });

  it("solo purgadas con el storage ya purgado y no canceladas (purgada_en, archivos_purgados_en, cancelada_en)", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    await barridosPendientes()(tx);
    const t = sql(llamadas[0]!.texto);
    expect(t).toMatch(/cancelada_en is null/);
    expect(t).toMatch(/purgada_en is not null/);
    expect(t).toMatch(/archivos_purgados_en is not null/);
  });

  it("orden estable por purgada_en, id (el barrido recorre siempre en el mismo orden)", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    await barridosPendientes()(tx);
    expect(sql(llamadas[0]!.texto)).toMatch(
      /order by\s+(e\.)?purgada_en\s*,\s*(e\.)?id\b/,
    );
  });

  it("no filtra por estudio en el texto: el estudio lo acota la RLS de app.tenant_id", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    await barridosPendientes()(tx);
    expect(sql(llamadas[0]!.texto)).not.toMatch(/tenant_id\s*=/);
  });
});

describe("barridosPendientes · el resultado", () => {
  it("mapea cada fila a {clienteId} y nada más, en el orden recibido", async () => {
    const { tx } = txFalso({
      rows: [
        {
          cliente_id: C,
          tenant_id: "x",
          solicitada_por: "y",
          purgada_en: new Date(),
          ruc: "20100070970",
        },
        { cliente_id: C2 },
      ],
    });
    expect(await barridosPendientes()(tx)).toEqual([
      { clienteId: C },
      { clienteId: C2 },
    ]);
  });

  it("sin filas devuelve []", async () => {
    const { tx } = txFalso({ rows: [] });
    expect(await barridosPendientes()(tx)).toEqual([]);
  });
});

describe("barridosPendientes · errores", () => {
  it.each(["42501", "40P01", "55P03", "57014"])(
    "%s -> AccesoRepoError con solo el SQLSTATE, sin ids ni texto de pg",
    async (code) => {
      const { tx } = txFalso(errorPg(code, `CANARIO-${C}`));
      const e = await barridosPendientes()(tx).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AccesoRepoError);
      expect((e as AccesoRepoError).codigo).toBe(code);
      const visto = `${String(e)} ${inspect(e, { depth: 5, showHidden: true })}`;
      for (const s of [C, "CANARIO", "Failing row"])
        expect(visto).not.toContain(s);
    },
  );

  it("un error sin SQLSTATE también es AccesoRepoError", async () => {
    const { tx } = txFalso(new Error("CANARIO-sin-codigo"));
    const e = await barridosPendientes()(tx).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoRepoError);
    expect(
      `${String(e)} ${inspect(e, { depth: 5, showHidden: true })}`,
    ).not.toContain("CANARIO");
  });
});

describe("exportes", () => {
  it("@contapp/db reexporta barridosPendientes", () => {
    const m = db as unknown as Record<string, unknown>;
    expect(
      typeof m.barridosPendientes,
      "falta el export `barridosPendientes` en packages/db/src/index.ts (T23)",
    ).toBe("function");
    expect(m.barridosPendientes).toBe(
      (purga as Record<string, unknown>).barridosPendientes,
    );
  });
});
