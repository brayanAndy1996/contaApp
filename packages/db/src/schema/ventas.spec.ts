import { getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as ventas from "./ventas";
import { venta, ventaSaltoJustificado } from "./ventas";

// Spec 013 (T2, rojo): declaración Drizzle de `venta` (0030) y `venta_salto_justificado` (0031), sin BD. Las restricciones
// reales (RLS, trigger, grants, carreras) las prueban tests/aislamiento/venta*.spec.ts. Hasta T8 falla porque `./ventas` no
// existe. Nombres exportados: `venta` y `ventaSaltoJustificado` (patrón de credenciales.ts); columnas y restricciones, las de
// plan.md (Contratos: tablas).
const dialecto = new PgDialect();
const sqlDe = (x: unknown) => dialecto.sqlToQuery(x as never).sql;

type Config = ReturnType<typeof getTableConfig>;
const unicas = (c: Config): string[][] => [
  ...c.uniqueConstraints.map((u) => u.columns.map((x) => x.name)),
  ...c.indexes
    .filter((i) => (i.config as { unique?: boolean }).unique)
    .map((i) => (i.config.columns as { name: string }[]).map((x) => x.name)),
];
const fks = (c: Config) =>
  c.foreignKeys.map((f) => {
    const r = f.reference();
    return {
      desde: r.columns.map((x) => x.name),
      hacia: getTableName(r.foreignTable),
      destino: r.foreignColumns.map((x) => x.name),
    };
  });
// Spec 060a (0116): 12 componentes y el total.
const NUEVAS = ["descuento_base", "descuento_igv", "exportacion", "base_ivap", "ivap"];
const INFORMATIVAS = ["valor_fob", "op_gratuitas"];
const MONTOS = ["base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total", ...NUEVAS];

describe("esquema 013: venta", () => {
  const c = getTableConfig(venta);
  const col = (n: string) => c.columns.find((x) => x.name === n)!;

  it("se llama venta y tiene las 40 columnas del plan (072: moneda_montos)", () => {
    expect(getTableName(venta)).toBe("venta");
    expect(c.columns.map((x) => x.name).sort()).toEqual(
      [
        "id", "tenant_id", "cliente_id", "periodo", "propuesta_id", "origen", "clave", "tipo", "serie", "numero",
        "numero_n", "fecha", "tipo_doc_contraparte", "doc_contraparte", "moneda", "tipo_cambio", "base_gravada", "igv",
        "exonerada", "inafecta", "isc", "icbper", "otros", "total", "creada_por", "creada_en",
        // Spec 043 (0100): datos del formato oficial.
        "fecha_vencimiento", "mod_fecha", "mod_tipo", "mod_serie", "mod_numero", "nombre_contraparte",
        // Spec 060a (0116).
        ...NUEVAS, ...INFORMATIVAS,
        // Spec 072 corte 2 (0117).
        "moneda_montos",
      ].sort(),
    );
  });

  it("solo son opcionales las columnas previstas", () => {
    expect(
      c.columns
        .filter((x) => !x.notNull)
        .map((x) => x.name)
        .sort(),
    ).toEqual(
      // Spec 043: los 6 datos del formato oficial también son opcionales. Spec 060a: FOB y gratuitas.
      // Spec 072: la marca vacía es un valor con significado.
      [
        "creada_por", "fecha_vencimiento", "mod_fecha", "mod_numero", "mod_serie", "mod_tipo", "moneda_montos", "nombre_contraparte",
        "numero_n", "op_gratuitas", "propuesta_id", "tipo_cambio", "valor_fob",
      ],
    );
  });

  it("los montos son numeric(14, 2): nunca doble precisión ni entero", () => {
    for (const m of [...MONTOS, ...INFORMATIVAS]) expect(col(m)?.getSQLType(), m).toBe("numeric(14, 2)");
  });

  it("tipos de texto del plan: periodo char(6), tipo char(2), serie varchar(4), numero varchar(20), fecha date", () => {
    expect(col("periodo").getSQLType()).toBe("char(6)");
    expect(col("tipo").getSQLType()).toBe("char(2)");
    expect(col("serie").getSQLType()).toBe("varchar(4)");
    expect(col("numero").getSQLType()).toBe("varchar(20)");
    expect(col("fecha").getSQLType()).toBe("date");
  });

  it("tipo_cambio es numeric (la escala de TipoCambio de 010) y tenant_id sale del contexto", () => {
    expect(col("tipo_cambio").getSQLType()).toMatch(/^numeric/);
    expect(sqlDe(col("tenant_id").default)).toContain("app.tenant_id");
  });

  it("FK compuestas a cliente(tenant_id, id) y a propuesta(tenant_id, id)", () => {
    const f = fks(c);
    expect(f).toContainEqual({ desde: ["tenant_id", "cliente_id"], hacia: "cliente", destino: ["tenant_id", "id"] });
    expect(f).toContainEqual({ desde: ["tenant_id", "propuesta_id"], hacia: "propuesta", destino: ["tenant_id", "id"] });
  });

  it("única (tenant_id, cliente_id, periodo, clave) sin condición", () => {
    expect(unicas(c)).toContainEqual(["tenant_id", "cliente_id", "periodo", "clave"]);
  });

  it("índice de lectura (cliente_id, periodo, tipo, serie, numero_n)", () => {
    const columnas = c.indexes.map((i) => (i.config.columns as { name: string }[]).map((x) => x.name));
    expect(columnas).toContainEqual(["cliente_id", "periodo", "tipo", "serie", "numero_n"]);
  });

  it("CHECK: origen sire|manual, moneda PEN|USD y propuesta_id nulo si y solo si origen = manual", () => {
    const todos = c.checks.map((k) => sqlDe(k.value)).join(" || ");
    expect(todos).toContain("'sire'");
    expect(todos).toContain("'manual'");
    expect(todos).toContain("'PEN'");
    expect(todos).toContain("'USD'");
    expect(todos).toContain("propuesta_id");
  });
});

describe("esquema 013: venta_salto_justificado", () => {
  const c = getTableConfig(ventaSaltoJustificado);

  it("se llama venta_salto_justificado y tiene las 13 columnas del plan; solo revertido_* son opcionales", () => {
    expect(getTableName(ventaSaltoJustificado)).toBe("venta_salto_justificado");
    expect(c.columns.map((x) => x.name).sort()).toEqual(
      [
        "id", "tenant_id", "cliente_id", "periodo", "tipo", "serie", "desde", "hasta", "comentario", "usuario_id",
        "creada_en", "revertido_por", "revertido_en",
      ].sort(),
    );
    expect(
      c.columns
        .filter((x) => !x.notNull)
        .map((x) => x.name)
        .sort(),
    ).toEqual(["revertido_en", "revertido_por"]);
  });

  it("FK compuesta (tenant_id, cliente_id) -> cliente(tenant_id, id)", () => {
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "cliente_id"], hacia: "cliente", destino: ["tenant_id", "id"] });
  });

  it("única PARCIAL (tenant_id, cliente_id, periodo, tipo, serie, desde, hasta) WHERE revertido_en IS NULL", () => {
    type Indice = { unique?: boolean; where?: unknown; columns: { name: string }[] };
    const parcial = c.indexes
      .map((i) => i.config as unknown as Indice)
      .find((i) => i.unique && i.where !== undefined);
    expect(parcial, "falta la única parcial de justificaciones vigentes").toBeDefined();
    expect(parcial!.columns.map((x) => x.name)).toEqual([
      "tenant_id", "cliente_id", "periodo", "tipo", "serie", "desde", "hasta",
    ]);
    expect(sqlDe(parcial!.where)).toMatch(/revertido_en.*is null/i);
  });

  it("CHECK: desde <= hasta, enteros de 1 a 8 dígitos y comentario de 1 a 500", () => {
    const todos = c.checks.map((k) => sqlDe(k.value)).join(" || ");
    expect(todos).toContain("desde");
    expect(todos).toContain("hasta");
    expect(todos).toContain("99999999");
    expect(todos).toContain("500");
  });
});

// Spec 059b (C3, rojo): declaración Drizzle de `venta_version` (0115). Se lee por nombre para que el typecheck no dependa de ella.
describe("esquema 059b: venta_version", () => {
  const tabla = () => {
    const t = (ventas as Record<string, unknown>).ventaVersion;
    if (t === undefined) throw new Error("./ventas aún no exporta ventaVersion (C4)");
    return getTableConfig(t as never);
  };

  it("tiene las columnas del plan (más, a lo sumo, id), solo la marca es opcional y los montos en NUMERIC(14,2)", () => {
    const c = tabla();
    expect(c.name).toBe("venta_version");
    expect(c.columns.map((x) => x.name).filter((x) => x !== "id").sort()).toEqual(
      // Spec 072 corte 2 (0117): `moneda_montos`.
      ["tenant_id", "cliente_id", "periodo", "venta_id", "n", ...MONTOS, "accion", "usuario_id", "creada_en", "moneda_montos"].sort(),
    );
    expect(c.columns.filter((x) => !x.notNull).map((x) => x.name)).toEqual(["moneda_montos"]);
    for (const m of MONTOS) expect(c.columns.find((x) => x.name === m)!.getSQLType(), m).toBe("numeric(14, 2)");
  });

  it("única (tenant_id, venta_id, n) y FK a la venta, sin cascada", () => {
    const c = tabla();
    expect(unicas(c)).toContainEqual(["tenant_id", "venta_id", "n"]);
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "venta_id"], hacia: "venta", destino: ["tenant_id", "id"] });
    for (const f of c.foreignKeys) expect(f.onDelete ?? "no action").toBe("no action");
  });
});

describe("esquema 060a: los CHECK de montos de venta_version nombran los 12", () => {
  it.each(["venta_version_cero_en_cero", "venta_version_total_es_suma"])("%s", (nombre) => {
    const c = getTableConfig(ventas.ventaVersion);
    const check = c.checks.find((k) => k.name === nombre);
    expect(check, `falta ${nombre}`).toBeDefined();
    const sql = sqlDe(check!.value);
    for (const m of NUEVAS) expect(sql, m).toContain(`"${m}"`);
  });
});

describe("esquema 072 corte 2: la marca de la moneda de los montos (0117)", () => {
  it.each([
    ["venta", venta],
    ["venta_version", ventas.ventaVersion],
  ] as const)("%s: `moneda_montos` es text, sin valor por defecto y con CHECK de 'PEN'", (nombre, tabla) => {
    const c = getTableConfig(tabla);
    const col = c.columns.find((x) => x.name === "moneda_montos");
    expect(col, `falta ${nombre}.moneda_montos (B4)`).toBeDefined();
    expect([col!.getSQLType(), col!.notNull, col!.hasDefault]).toEqual(["text", false, false]);
    const check = c.checks.find((k) => k.name === `${nombre}_moneda_montos_valida`);
    expect(check, `falta ${nombre}_moneda_montos_valida`).toBeDefined();
    expect(sqlDe(check!.value)).toContain("'PEN'");
  });

  it("venta_version: el CHECK de la acción admite convertir y confirmar", () => {
    const check = getTableConfig(ventas.ventaVersion).checks.find((k) => k.name === "venta_version_accion_valida");
    for (const a of ["corregir", "cero", "original", "convertir", "confirmar"]) expect(sqlDe(check!.value), a).toContain(`'${a}'`);
  });
});
