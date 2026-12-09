// Spec 046 (T3, rojo): migración 0100, parte de la ventana de captura (CA-10; D-5 de 023). `buzon_programacion` gana
// `ventana_inicio_min` y `ventana_duracion_min`, que `sistema.buzon_ciclo_tomar` entrega junto con el resto de la configuración del
// ciclo: cambiar la fila cambia el resultado del ciclo siguiente, sin reiniciar el worker. Falla hoy porque 0100 no existe.
//
// CONTRATO DE BD que fijan estas pruebas (lo implementa T6 en `packages/db/migrations/0100_buzon_sol_real.sql`):
//   buzon_programacion.ventana_inicio_min   integer NOT NULL DEFAULT 0     CHECK 0..1439   (minuto de Lima en que abre la ventana)
//   buzon_programacion.ventana_duracion_min integer NOT NULL DEFAULT 360   CHECK 60..720   (la fila única existente queda en 0 y 360)
//   sistema.buzon_ciclo_tomar(text) RETURNS TABLE (ahora, intervalo_min, reserva_interactiva, lote_estudio, ventana_inicio_min,
//     ventana_duracion_min)   las seis columnas con esos nombres. Cambiar el tipo de retorno obliga a DROP + CREATE: la migración debe
//     dejar de nuevo dueño contapp_migrator, search_path fijo y EXECUTE solo para contapp_worker (lo comprueban buzon-programacion.spec).
//   Los roles de la aplicación siguen sin ningún privilegio sobre la tabla (RLS ENABLE sin políticas, como 0055).
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, comoAdmin, comoRol, probar } from "./buzon-soporte";

let admin: Pool;
beforeAll(() => {
  admin = abrirAdmin(4);
});
afterAll(async () => {
  await admin?.end();
});

/** Todo dentro de una transacción como superusuario que se revierte: la fila única no queda cambiada. */
const enTx = <T>(fn: (c: PoolClient) => Promise<T>) =>
  comoRol(admin, null, null, fn);

describe("columnas y CHECK de la ventana (0100)", () => {
  it("son integer NOT NULL con defaults 0 y 360, y la fila única los tiene", async () => {
    const r = await admin.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'buzon_programacion'
          and column_name in ('ventana_inicio_min', 'ventana_duracion_min')
        order by column_name`,
    );
    expect(r.rows).toEqual([
      {
        column_name: "ventana_duracion_min",
        data_type: "integer",
        is_nullable: "NO",
        column_default: "360",
      },
      {
        column_name: "ventana_inicio_min",
        data_type: "integer",
        is_nullable: "NO",
        column_default: "0",
      },
    ]);
    const fila = (await admin.query("select * from buzon_programacion")).rows;
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({
      ventana_inicio_min: 0,
      ventana_duracion_min: 360,
    });
  });

  it.each([
    ["ventana_inicio_min", 0, true],
    ["ventana_inicio_min", 1439, true],
    ["ventana_inicio_min", -1, false],
    ["ventana_inicio_min", 1440, false],
    ["ventana_duracion_min", 60, true],
    ["ventana_duracion_min", 720, true],
    ["ventana_duracion_min", 59, false],
    ["ventana_duracion_min", 721, false],
    ["ventana_duracion_min", 0, false],
  ] as const)("%s = %i: %s", async (columna, valor, acepta) => {
    const r = await enTx((c) =>
      probar(c, `update buzon_programacion set ${columna} = $1`, [valor]),
    );
    if (acepta) expect(r.ok, `${columna} = ${valor}`).toBe(true);
    else {
      expect(r.ok, `${columna} = ${valor} debía rechazarse`).toBe(false);
      expect((r as { code: string }).code).toBe("23514");
    }
  });

  it.each(["ventana_inicio_min", "ventana_duracion_min"])(
    "%s no admite NULL (23502)",
    async (columna) => {
      const r = await enTx((c) =>
        probar(c, `update buzon_programacion set ${columna} = null`),
      );
      expect(r.ok).toBe(false);
      expect((r as { code: string }).code).toBe("23502");
    },
  );
});

describe("sistema.buzon_ciclo_tomar entrega la ventana vigente (CA-10: cambio en caliente)", () => {
  /** Deja la fila lista para que el ciclo se pueda tomar (sin candado y sin ciclo previo) con la ventana dada. */
  async function preparar(
    c: PoolClient,
    inicio: number,
    duracion: number,
  ): Promise<void> {
    await comoAdmin(c, "contapp_worker", () =>
      c.query(
        `update buzon_programacion set ventana_inicio_min = $1, ventana_duracion_min = $2, intervalo_min = 15,
                ciclo_dueno = null, ciclo_hasta = null, ultimo_ciclo_inicio = null, ultimo_ciclo_fin = null`,
        [inicio, duracion],
      ),
    );
  }
  const tomar = (c: PoolClient, dueno: string) =>
    probar(c, "select * from sistema.buzon_ciclo_tomar($1::text)", [dueno]);

  it("devuelve las seis columnas, con la ventana de la fila", async () => {
    const r = await comoRol(admin, "contapp_worker", null, async (c) => {
      await preparar(c, 0, 360);
      return tomar(c, "dueno-V");
    });
    expect(r.ok).toBe(true);
    const filas = (r as { rows: Record<string, unknown>[] }).rows;
    expect(filas).toHaveLength(1);
    expect(Object.keys(filas[0]!).sort()).toEqual([
      "ahora",
      "intervalo_min",
      "lote_estudio",
      "reserva_interactiva",
      "ventana_duracion_min",
      "ventana_inicio_min",
    ]);
    expect(filas[0]).toMatchObject({
      ventana_inicio_min: 0,
      ventana_duracion_min: 360,
    });
  });

  it("cambiar la ventana en la BD cambia lo que devuelve el ciclo siguiente, sin reiniciar nada", async () => {
    const r = await comoRol(admin, "contapp_worker", null, async (c) => {
      await preparar(c, 0, 360);
      const a = await tomar(c, "dueno-V");
      await preparar(c, 300, 120); // el superusuario cambia la ventana entre dos ciclos
      const b = await tomar(c, "dueno-V");
      await preparar(c, 0, 360);
      const d = await tomar(c, "dueno-V");
      return { a, b, d };
    });
    const v = (x: unknown) => {
      const f = (x as { rows: Record<string, unknown>[] }).rows[0]!;
      return [f.ventana_inicio_min, f.ventana_duracion_min];
    };
    expect(v(r.a)).toEqual([0, 360]);
    expect(v(r.b)).toEqual([300, 120]);
    expect(v(r.d)).toEqual([0, 360]);
  });
});

describe("la tabla sigue cerrada a los roles de la aplicación (RLS sin políticas)", () => {
  it.each([
    "contapp_backend",
    "contapp_worker",
    "contapp_app",
    "contapp_platform",
  ])("%s no tiene ningún privilegio sobre las columnas de la ventana", async (rol) => {
    for (const columna of ["ventana_inicio_min", "ventana_duracion_min"]) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "REFERENCES"]) {
        const r = await admin.query(
          "select has_column_privilege($1, 'public.buzon_programacion', $2, $3) as ok",
          [rol, columna, priv],
        );
        expect(r.rows[0].ok, `${rol} ${priv} ${columna}`).toBe(false);
      }
    }
  });

  it("RLS ENABLE y sin políticas", async () => {
    const c = await admin.query(
      `select relrowsecurity as rls from pg_class
        where oid = 'public.buzon_programacion'::regclass`,
    );
    expect(c.rows[0]).toEqual({ rls: true });
    const p = await admin.query(
      "select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'buzon_programacion'",
    );
    expect(p.rows[0].n).toBe(0);
  });
});
