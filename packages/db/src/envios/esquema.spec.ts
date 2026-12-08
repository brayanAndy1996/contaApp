// Spec 032 (T2, rojo): declaracion Drizzle de `envio_sire`, `envio_sire_error` y `envio_confirmacion` (0102), sin BD. Las restricciones
// reales (RLS, grants, funciones, carreras) las prueban tests/aislamiento/envios-032.int.spec.ts. Hasta T8 falla porque `../schema/envios`
// no existe. Nombres exportados (schema/envios.ts): envioSire, envioSireError, envioConfirmacion.
import { getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { envioConfirmacion, envioSire, envioSireError } from "../schema/envios";

type Config = ReturnType<typeof getTableConfig>;
const fks = (c: Config) =>
  c.foreignKeys.map((f) => {
    const r = f.reference();
    return {
      desde: r.columns.map((x) => x.name),
      hacia: getTableName(r.foreignTable),
      destino: r.foreignColumns.map((x) => x.name),
    };
  });
const col = (c: Config, n: string) => c.columns.find((x) => x.name === n)!;
const opcionales = (c: Config) =>
  c.columns
    .filter((x) => !x.notNull)
    .map((x) => x.name)
    .sort();

describe("esquema 032: envio_sire", () => {
  const c = getTableConfig(envioSire);

  it("se llama envio_sire, tiene las columnas del plan y solo los datos del archivo y del ticket son opcionales", () => {
    expect(getTableName(envioSire)).toBe("envio_sire");
    const nombres = c.columns.map((x) => x.name);
    for (const n of [
      "id", "tenant_id", "cliente_id", "periodo", "libro", "operacion", "archivo_id", "sha256_zip", "nom_archivo", "estado",
      "num_ticket", "cod_estado_sunat", "proxima_consulta", "sin_coincidencia_en", "creado_por", "creado_en", "actualizado_en",
    ])
      expect(nombres, n).toContain(n);
    expect(opcionales(c)).toEqual(
      ["archivo_id", "cod_estado_sunat", "nom_archivo", "num_ticket", "proxima_consulta", "sha256_zip", "sin_coincidencia_en"].sort(),
    );
  });

  it("tipos: periodo char(6), hash bytea, fechas con zona, ids uuid (nunca number para nada monetario: aqui no hay montos)", () => {
    expect(col(c, "periodo").getSQLType()).toBe("char(6)");
    expect(col(c, "sha256_zip").getSQLType()).toBe("bytea");
    expect(col(c, "proxima_consulta").getSQLType()).toBe("timestamp with time zone");
    expect(col(c, "sin_coincidencia_en").getSQLType()).toBe("timestamp with time zone"); // D-4: incierto verificado sin coincidencia
    expect(col(c, "creado_en").getSQLType()).toBe("timestamp with time zone");
    for (const n of ["id", "tenant_id", "cliente_id", "archivo_id", "creado_por"]) expect(col(c, n).getSQLType(), n).toBe("uuid");
  });

  it("estado nace `pendiente`", () => {
    expect(col(c, "estado").default).toBeDefined();
    expect(JSON.stringify(col(c, "estado").default)).toContain("pendiente");
  });

  it("FK compuestas a cliente y membresia, y a archivo_generado por archivo_id", () => {
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "cliente_id"], hacia: "cliente", destino: ["tenant_id", "id"] });
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "creado_por"], hacia: "membresia", destino: ["tenant_id", "usuario_id"] });
    expect(fks(c).some((f) => f.hacia === "archivo_generado" && f.desde.includes("archivo_id"))).toBe(true);
  });

  it("indice unico parcial (tenant_id, cliente_id, periodo, libro): un solo envio no final de los 6 de P-11 (R-2)", () => {
    const parcial = c.indexes
      .map((i) => i.config as unknown as { unique?: boolean; where?: unknown; columns: { name: string }[] })
      .find((i) => i.unique && i.where !== undefined);
    expect(parcial?.columns.map((x) => x.name)).toEqual(["tenant_id", "cliente_id", "periodo", "libro"]);
  });

  it("CHECK de estado, operacion, libro y periodo declarados", () => {
    const checks = c.checks.map((x) => x.name).join(" ");
    for (const p of ["estado", "operacion", "libro", "periodo"]) expect(checks, p).toContain(p);
  });
});

describe("esquema 032: envio_sire_error", () => {
  const c = getTableConfig(envioSireError);
  it("se llama envio_sire_error, tiene cod, mensaje y linea (opcional) y su FK compuesta al envio", () => {
    expect(getTableName(envioSireError)).toBe("envio_sire_error");
    const nombres = c.columns.map((x) => x.name);
    for (const n of ["id", "tenant_id", "envio_id", "cod", "mensaje", "linea", "creado_en"]) expect(nombres, n).toContain(n);
    expect(col(c, "linea").notNull).toBe(false);
    expect(col(c, "mensaje").notNull).toBe(true);
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "envio_id"], hacia: "envio_sire", destino: ["tenant_id", "id"] });
  });
});

describe("esquema 032: envio_confirmacion", () => {
  const c = getTableConfig(envioConfirmacion);
  it("se llama envio_confirmacion y guarda usuario, version, SHA-256, vencimiento y uso (un solo uso, R-5)", () => {
    expect(getTableName(envioConfirmacion)).toBe("envio_confirmacion");
    const nombres = c.columns.map((x) => x.name);
    for (const n of [
      "id", "tenant_id", "cliente_id", "periodo", "libro", "operacion", "archivo_id", "sha256_zip", "usuario_id", "creada_en",
      "expira_en", "usada_en", "envio_id",
    ])
      expect(nombres, n).toContain(n);
    for (const n of ["usada_en", "envio_id"]) expect(col(c, n).notNull, n).toBe(false);
    for (const n of ["usuario_id", "creada_en", "expira_en"]) expect(col(c, n).notNull, n).toBe(true);
    expect(col(c, "sha256_zip").getSQLType()).toBe("bytea");
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "usuario_id"], hacia: "membresia", destino: ["tenant_id", "usuario_id"] });
    expect(fks(c)).toContainEqual({ desde: ["tenant_id", "cliente_id"], hacia: "cliente", destino: ["tenant_id", "id"] });
  });
});
