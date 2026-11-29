import { getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  ACCIONES_HISTORIAL_CATALOGO_BD,
  correccionConfirmacion,
  proveedorGlobal,
  proveedorGlobalHistorial,
  SENALES_CORRECCION_BD,
} from "./catalogo";

// Spec 033 (T20, cobertura): declaración Drizzle del catálogo global y de la corrección aceptada, sin BD. Recorre los callbacks
// perezosos de checks, único y claves foráneas. La RLS, los grants, el trigger y las funciones los prueban
// tests/aislamiento/catalogo-global-*.spec.ts contra la BD real.
const dialecto = new PgDialect();
const sqlDe = (x: unknown) => dialecto.sqlToQuery(x as never).sql;
const checks = (t: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(getTableConfig(t).checks.map((c) => [c.name, sqlDe(c.value)]));
const columnas = (t: Parameters<typeof getTableConfig>[0]) => getTableConfig(t).columns.map((c) => c.name);

describe("proveedor_global (0090, D-3)", () => {
  it("sin tenant_id; RUC char(11) como clave; marcas y activa NOT NULL; razón social y nota opcionales", () => {
    expect(getTableName(proveedorGlobal)).toBe("proveedor_global");
    expect(columnas(proveedorGlobal)).toEqual(["ruc", "razon_social", "emisor_isc", "emisor_icbper", "nota", "activa", "version", "actualizada_en"]);
    const c = getTableConfig(proveedorGlobal).columns;
    const col = (n: string) => c.find((x) => x.name === n)!;
    expect(col("ruc").primary).toBe(true);
    expect(col("ruc").getSQLType()).toBe("char(11)");
    for (const n of ["emisor_isc", "emisor_icbper", "activa", "version", "actualizada_en"]) expect(col(n).notNull, n).toBe(true);
    for (const n of ["razon_social", "nota"]) expect(col(n).notNull, n).toBe(false);
  });

  it("los CHECK fijan el RUC 20, razón social (1–200, sin controles ni marcas bidi), nota (≤ 500, sin controles) y versión ≥ 1", () => {
    const k = checks(proveedorGlobal);
    expect(Object.keys(k).sort()).toEqual([
      "proveedor_global_nota_valida",
      "proveedor_global_razon_social_valida",
      "proveedor_global_ruc_20",
      "proveedor_global_version_positiva",
    ]);
    expect(k.proveedor_global_ruc_20).toContain("^20[0-9]{9}$");
    expect(k.proveedor_global_razon_social_valida).toContain("BETWEEN 1 AND 200");
    expect(k.proveedor_global_razon_social_valida).toContain("\\u202A-\\u202E");
    expect(k.proveedor_global_nota_valida).toContain("<= 500");
    expect(k.proveedor_global_nota_valida).not.toContain("\\u202A");
    expect(k.proveedor_global_version_positiva).toContain(">= 1");
  });
});

describe("proveedor_global_historial (0090)", () => {
  it("sin tenant_id; antes opcional y después obligatorio; el actor es obligatorio y referencia a usuario", () => {
    expect(columnas(proveedorGlobalHistorial)).toEqual(["id", "ruc", "accion", "antes", "despues", "usuario_id", "ocurrida_en"]);
    const c = getTableConfig(proveedorGlobalHistorial).columns;
    expect(c.find((x) => x.name === "antes")!.notNull).toBe(false);
    expect(c.find((x) => x.name === "despues")!.notNull).toBe(true);
    expect(c.find((x) => x.name === "usuario_id")!.notNull).toBe(true);
    const fks = getTableConfig(proveedorGlobalHistorial).foreignKeys.map((f) => {
      const r = f.reference();
      return [r.columns.map((x) => x.name), getTableName(r.foreignTable), r.foreignColumns.map((x) => x.name)];
    });
    expect(fks).toEqual([[["usuario_id"], "usuario", ["id"]]]);
  });

  it("los CHECK fijan el RUC 20 y las cuatro acciones", () => {
    const k = checks(proveedorGlobalHistorial);
    expect(k.proveedor_global_historial_ruc_20).toContain("^20[0-9]{9}$");
    for (const a of ACCIONES_HISTORIAL_CATALOGO_BD) expect(k.proveedor_global_historial_accion_valida).toContain(`'${a}'`);
    expect([...ACCIONES_HISTORIAL_CATALOGO_BD]).toEqual(["creado", "editado", "activado", "desactivado"]);
  });
});

describe("correccion_confirmacion (0090, D-7)", () => {
  it("estudio, id, cliente, compra, RUC, señal y fecha: sin usuario ni montos", () => {
    expect(columnas(correccionConfirmacion)).toEqual(["tenant_id", "id", "cliente_id", "compra_id", "ruc_proveedor", "senal", "creada_en"]);
  });

  it("única por (estudio, compra, señal) y con claves foráneas compuestas a cliente y compra", () => {
    const cfg = getTableConfig(correccionConfirmacion);
    expect(cfg.uniqueConstraints.map((u) => [u.name, u.columns.map((c) => c.name)])).toEqual([
      ["correccion_confirmacion_compra_senal_unique", ["tenant_id", "compra_id", "senal"]],
    ]);
    const compuestas = cfg.foreignKeys
      .map((f) => {
        const r = f.reference();
        return [f.getName(), r.columns.map((x) => x.name), getTableName(r.foreignTable), r.foreignColumns.map((x) => x.name)];
      })
      .filter((x) => (x[1] as string[]).length === 2);
    expect(compuestas).toEqual([
      ["correccion_confirmacion_cliente_fk", ["tenant_id", "cliente_id"], "cliente", ["tenant_id", "id"]],
      ["correccion_confirmacion_compra_fk", ["tenant_id", "compra_id"], "compra", ["tenant_id", "id"]],
    ]);
  });

  it("los CHECK fijan el RUC 20 y las señales R-ISC y R-ICB", () => {
    const k = checks(correccionConfirmacion);
    expect(k.correccion_confirmacion_ruc_20).toContain("^20[0-9]{9}$");
    expect(k.correccion_confirmacion_senal_valida).toContain("'R-ISC', 'R-ICB'");
    expect([...SENALES_CORRECCION_BD]).toEqual(["R-ISC", "R-ICB"]);
  });
});
