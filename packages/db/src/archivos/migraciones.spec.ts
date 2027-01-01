// Spec 012b (T4, rojo): las migraciones 0039 y 0040 y su diario (plan «Archivos»: 012b usa 0039 y 0040; nunca se edita una
// migracion aplicada). Unitarias: leen los archivos, no usan Postgres. Hasta T10 fallan porque las migraciones no existen.
// Reglas de seguridad de 016: nada de grants amplios al worker; toda funcion con dueno contapp_migrator y search_path fijo.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const carpeta = resolve(__dirname, "../../migrations");
const MIGRACIONES = [
  "0039_venta_periodo_exclusion",
  "0040_archivo_generado",
] as const;
const leer = (tag: string) =>
  existsSync(`${carpeta}/${tag}.sql`)
    ? readFileSync(`${carpeta}/${tag}.sql`, "utf8")
    : "";
const sinComentarios = (s: string) => s.replace(/--.*$/gm, "");

describe("diario y archivos de migracion", () => {
  const diario = JSON.parse(
    readFileSync(`${carpeta}/meta/_journal.json`, "utf8"),
  ) as { entries: { idx: number; tag: string; breakpoints: boolean }[] };

  it.each(MIGRACIONES)(
    "existe %s.sql y esta en el diario con su indice",
    (tag) => {
      expect(
        existsSync(`${carpeta}/${tag}.sql`),
        `falta ${tag}.sql (T10)`,
      ).toBe(true);
      const e = diario.entries.find((x) => x.tag === tag);
      expect(e, `${tag} no esta en el diario`).toBeDefined();
      expect(e?.idx).toBe(Number(tag.slice(0, 4)));
      expect(e?.breakpoints).toBe(true);
    },
  );

  it("0039 y 0040 siguen a la 0038 sin huecos ni repetidos, en orden", () => {
    const tags = diario.entries.map((x) => x.tag);
    expect(tags.indexOf("0039_venta_periodo_exclusion")).toBe(
      tags.indexOf("0038_compra_worker_sin_update") + 1,
    );
    expect(tags.indexOf("0040_archivo_generado")).toBe(
      tags.indexOf("0039_venta_periodo_exclusion") + 1,
    );
    expect(new Set(tags).size).toBe(tags.length);
    expect(diario.entries.map((x) => x.idx)).toEqual(
      diario.entries.map((_, i) => i),
    );
  });
});

describe("contenido de seguridad de las migraciones", () => {
  it.each(MIGRACIONES)(
    "%s: ningun GRANT amplio ni a PUBLIC; ninguna tabla queda sin RLS FORCE",
    (tag) => {
      const sql = sinComentarios(leer(tag));
      expect(sql, `falta ${tag}.sql`).not.toBe("");
      expect(sql).not.toMatch(/GRANT\s+ALL/i);
      expect(sql).not.toMatch(/\bTO\s+PUBLIC\b/i);
      expect(sql).not.toMatch(/ALTER\s+DEFAULT\s+PRIVILEGES/i);
      expect(sql).not.toMatch(
        /GRANT\s+(?:[A-Z, ]*\b)?(UPDATE|DELETE|TRUNCATE)\s+ON\s+(?:TABLE\s+)?(?:public\.)?\w+\s+TO[^;]*contapp_worker/i,
      );
      const tablas = [
        ...sql.matchAll(
          /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"?(?:public"?\.)?"?(\w+)"?/gi,
        ),
      ].map((m) => m[1]);
      for (const t of tablas) {
        expect(sql, `${t}: ENABLE`).toMatch(
          new RegExp(
            `ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+ENABLE ROW LEVEL SECURITY`,
            "i",
          ),
        );
        expect(sql, `${t}: FORCE`).toMatch(
          new RegExp(
            `ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+FORCE ROW LEVEL SECURITY`,
            "i",
          ),
        );
        expect(sql, `${t}: dueno`).toMatch(
          new RegExp(
            `ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+OWNER TO\\s+contapp_migrator`,
            "i",
          ),
        );
      }
    },
  );

  it.each(MIGRACIONES)(
    "%s: toda funcion fija search_path, es de contapp_migrator y no se deja ejecutable por PUBLIC",
    (tag) => {
      const sql = sinComentarios(leer(tag));
      const funciones = [
        ...sql.matchAll(
          /CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$\$/gi,
        ),
      ];
      expect(sql, `falta ${tag}.sql`).not.toBe("");
      expect(
        funciones.length,
        `${tag} debe crear al menos una funcion de trigger`,
      ).toBeGreaterThan(0);
      for (const m of funciones) {
        expect(m[0], `${m[1]}: search_path fijo`).toMatch(
          /SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i,
        );
        expect(sql, `${m[1]}: dueno`).toMatch(
          new RegExp(
            `ALTER FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+OWNER TO\\s+contapp_migrator`,
            "i",
          ),
        );
        expect(sql, `${m[1]}: sin EXECUTE a PUBLIC`).toMatch(
          new RegExp(
            `REVOKE ALL ON FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+FROM\\s+PUBLIC`,
            "i",
          ),
        );
      }
    },
  );

  it("0039 declara venta_periodo, venta_exclusion y el trigger periodo_worker_acotado en compra_periodo y venta_periodo; 0040 declara archivo_generado", () => {
    const a = sinComentarios(leer("0039_venta_periodo_exclusion"));
    const crea = (t: string) =>
      new RegExp(
        `CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?"?(?:public"?\\.)?"?${t}"?`,
        "i",
      );
    expect(a).toMatch(crea("venta_periodo"));
    expect(a).toMatch(crea("venta_exclusion"));
    expect(
      a.match(/CREATE TRIGGER\s+periodo_worker_acotado/gi) ?? [],
    ).toHaveLength(2);
    expect(a).toMatch(
      /GRANT SELECT ON[^;]*venta_salto_justificado[^;]*TO contapp_worker/i,
    );
    const b = sinComentarios(leer("0040_archivo_generado"));
    expect(b).toMatch(crea("archivo_generado"));
    expect(b).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)[^;]*archivo_generado/i);
  });
});

// Spec 072 (T3, rojo): 0113 agrega las dos columnas que dicen en qué moneda están los montos (plan 072, «Contratos: BD»).
describe("0113_moneda_montos", () => {
  const TAG = "0113_moneda_montos";

  it("existe, está en el diario y sigue a la 0112", () => {
    expect(existsSync(`${carpeta}/${TAG}.sql`), `falta ${TAG}.sql (T4)`).toBe(true);
    const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
      entries: { idx: number; tag: string; breakpoints: boolean }[];
    };
    const i = diario.entries.findIndex((x) => x.tag === TAG);
    expect(diario.entries[i]).toMatchObject({ idx: 113, breakpoints: true });
    expect(diario.entries[i - 1]?.tag).toBe("0112_escritura_sire_factor");
  });

  it("agrega las dos columnas sin valor por defecto ni NOT NULL, con el CHECK NOT VALID", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).toMatch(/ADD COLUMN\s+"?moneda_montos"?\s+text/i);
    expect(sql).toMatch(/ADD COLUMN\s+"?montos_en_soles"?\s+boolean/i);
    expect(sql).toMatch(/CHECK\s*\([\s\S]*moneda_montos[\s\S]*'PEN'[\s\S]*\)\s*NOT VALID/i);
    expect(sql).not.toMatch(/\bDEFAULT\b/i);
    expect(sql).not.toMatch(/\bSET\s+NOT NULL\b/i);
  });

  it("no toca permisos ni RLS y no reescribe datos", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).not.toMatch(/\b(GRANT|REVOKE)\b/i);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|DROP POLICY|ALTER POLICY/i);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE\s+FROM|INSERT\s+INTO|VALIDATE\s+CONSTRAINT|CREATE\s+(UNIQUE\s+)?INDEX)\b/i);
  });
});

// Spec 059b (C3, rojo): 0115 crea `venta_version` (plan 059b, «BD»). Las reglas reales las prueban
// tests/aislamiento/venta-version-tablas-059b.spec.ts.
describe("0115_venta_version", () => {
  const TAG = "0115_venta_version";

  it("existe, está en el diario y sigue a la 0114", () => {
    expect(existsSync(`${carpeta}/${TAG}.sql`), `falta ${TAG}.sql (C4)`).toBe(true);
    const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
      entries: { idx: number; tag: string; breakpoints: boolean }[];
    };
    const i = diario.entries.findIndex((x) => x.tag === TAG);
    expect(diario.entries[i]).toMatchObject({ idx: 115, breakpoints: true });
    expect(diario.entries[i - 1]?.tag).toBe("0114_compra_correccion");
  });

  it("la tabla nace con RLS forzada y dueño contapp_migrator; sin grants amplios, ni UPDATE ni TRUNCATE", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    for (const accion of ["ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY", "OWNER TO\\s+contapp_migrator"]) {
      expect(sql, accion).toMatch(new RegExp(`ALTER TABLE\\s+(?:public\\.)?"?venta_version"?\\s+${accion}`, "i"));
    }
    expect(sql).not.toMatch(/GRANT\s+ALL/i);
    expect(sql).not.toMatch(/\bTO\s+PUBLIC\b/i);
    expect(sql).not.toMatch(/ALTER\s+DEFAULT\s+PRIVILEGES/i);
    expect(sql).not.toMatch(/GRANT[^;]*\b(UPDATE|TRUNCATE)\b[^;]*venta_version/i);
  });

  it("no toca `venta`, amplía el CHECK de auditoría NOT VALID y la purga borra las versiones antes que las ventas", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).not.toMatch(/ALTER TABLE\s+(?:public\.)?"?venta"?\s/i);
    expect(sql).toMatch(/auditoria_accion_valida[\s\S]*'venta\.corregida'[\s\S]*NOT VALID/i);
    expect(sql).toMatch(
      /FUNCTION\s+interno\.cliente_purgar[\s\S]*DELETE FROM public\.venta_version[\s\S]*DELETE FROM public\.venta\s/i,
    );
  });

  it("toda función de `public` fija search_path, es de contapp_migrator y no la ejecuta PUBLIC", () => {
    const sql = sinComentarios(leer(TAG));
    const funciones = [...sql.matchAll(/CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$\$/gi)];
    expect(funciones.length, `falta ${TAG}.sql o sus triggers`).toBeGreaterThan(0);
    for (const m of funciones) {
      expect(m[0], `${m[1]}: search_path fijo`).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i);
      expect(sql, `${m[1]}: dueño`).toMatch(
        new RegExp(`ALTER FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+OWNER TO\\s+contapp_migrator`, "i"),
      );
      expect(sql, `${m[1]}: sin EXECUTE a PUBLIC`).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+FROM\\s+PUBLIC`, "i"),
      );
    }
  });
});

// Spec 060a (T6, rojo): 0116 suma exportación, IVAP y descuentos (plan 060a, «BD»). Las reglas reales las prueban
// tests/aislamiento/venta-exportacion-tablas-060.spec.ts.
describe("0116_venta_exportacion_ivap", () => {
  const TAG = "0116_venta_exportacion_ivap";
  const nuevas = ["descuento_base", "descuento_igv", "exportacion", "base_ivap", "ivap"];
  const anadidas = (sql: string, tabla: string): string[] =>
    [...sql.matchAll(new RegExp(`ALTER TABLE\\s+(?:"?public"?\\.)?"?${tabla}"?\\s+ADD COLUMN\\s+(?:IF NOT EXISTS\\s+)?[^;]+`, "gi"))].map((m) => m[0]);

  it("existe, está en el diario y sigue a la 0115", () => {
    expect(existsSync(`${carpeta}/${TAG}.sql`), `falta ${TAG}.sql (T7)`).toBe(true);
    const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
      entries: { idx: number; tag: string; breakpoints: boolean }[];
    };
    const i = diario.entries.findIndex((x) => x.tag === TAG);
    expect(diario.entries[i]).toMatchObject({ idx: 116, breakpoints: true });
    expect(diario.entries[i - 1]?.tag).toBe("0115_venta_version");
  });

  it("las 5 columnas en `venta` y `venta_version`: numeric(14,2) NOT NULL con 0.00 por omisión", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    for (const tabla of ["venta", "venta_version"]) {
      for (const c of nuevas) {
        const alter = anadidas(sql, tabla).find((a) => new RegExp(`ADD COLUMN\\s+(?:IF NOT EXISTS\\s+)?"?${c}"?\\s`, "i").test(a));
        expect(alter, `${tabla}.${c}`).toBeDefined();
        expect(alter, `${tabla}.${c}`).toMatch(/numeric\(14,\s*2\)/i);
        expect(alter, `${tabla}.${c}`).toMatch(/DEFAULT\s+'?0\.00'?/i);
        expect(alter, `${tabla}.${c}`).toMatch(/NOT NULL/i);
      }
    }
  });

  it("FOB y gratuitas solo en `venta`, anulables y sin valor por omisión", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    for (const c of ["valor_fob", "op_gratuitas"]) {
      const alter = anadidas(sql, "venta").find((a) => new RegExp(`ADD COLUMN\\s+(?:IF NOT EXISTS\\s+)?"?${c}"?\\s`, "i").test(a));
      expect(alter, `venta.${c}`).toMatch(/numeric\(14,\s*2\)/i);
      expect(alter, `venta.${c}`).not.toMatch(/DEFAULT|NOT NULL/i);
      expect(anadidas(sql, "venta_version").join(" ")).not.toMatch(new RegExp(`\\b${c}\\b`));
    }
  });

  it("amplía el motivo de job_registro NOT VALID y no toca permisos, RLS, datos ni índices", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).toMatch(/job_registro_motivo_valido"?\s+CHECK[^;]*'rango_no_soportado'[^;]*NOT VALID/i);
    expect(sql).not.toMatch(/\b(GRANT|REVOKE)\b[^;]*\bON\b\s+(?:TABLE\s+)?(?:public\.)?"?venta/i);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|DROP POLICY|ALTER POLICY/i);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE\s+FROM|INSERT\s+INTO)\b/im);
    expect(sql).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX|VALIDATE\s+CONSTRAINT|venta_inmutable/i);
  });
});

// Spec 072 corte 2 (B2, rojo): 0117 agrega la marca de la moneda de los montos de ventas y las acciones «convertir» y «confirmar»
// (plan-corte2 «BD (0117)»). Las reglas reales las prueban tests/aislamiento/venta-moneda-072.spec.ts.
describe("0117 · marca de moneda en ventas", () => {
  const diario = () =>
    JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
      entries: { idx: number; tag: string; breakpoints: boolean }[];
    };
  const tag = (): string => diario().entries.find((x) => x.tag.startsWith("0117_"))?.tag ?? "0117_sin_migracion";

  it("existe, está en el diario y sigue a la 0116", () => {
    const d = diario();
    const i = d.entries.findIndex((x) => x.tag.startsWith("0117_"));
    expect(i, "falta la migración 0117 (B4)").toBeGreaterThanOrEqual(0);
    expect(d.entries[i]).toMatchObject({ idx: 117, breakpoints: true });
    expect(d.entries[i - 1]?.tag).toBe("0116_venta_exportacion_ivap");
    expect(existsSync(`${carpeta}/${tag()}.sql`)).toBe(true);
  });

  it("dos columnas text sin valor por defecto y sus CHECK NOT VALID: nada se reescribe", () => {
    const sql = sinComentarios(leer(tag()));
    expect(sql, "falta la 0117").not.toBe("");
    for (const tabla of ["venta", "venta_version"]) {
      const alta = new RegExp(`ALTER TABLE\\s+(?:"?public"?\\.)?"?${tabla}"?\\s+ADD COLUMN\\s+(?:IF NOT EXISTS\\s+)?"?moneda_montos"?[^;]*`, "i");
      const columna = alta.exec(sql)?.[0];
      expect(columna, `${tabla}.moneda_montos`).toBeDefined();
      expect(columna).toMatch(/\btext\b/i);
      expect(columna).not.toMatch(/DEFAULT|NOT NULL/i);
      expect(sql, `${tabla}: CHECK`).toMatch(new RegExp(`${tabla}_moneda_montos_valida"?\\s+CHECK[^;]*'PEN'[^;]*NOT VALID`, "i"));
    }
  });

  it("no toca datos, permisos, RLS ni índices", () => {
    const sql = sinComentarios(leer(tag()));
    expect(sql, "falta la 0117").not.toBe("");
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE\s+FROM|INSERT\s+INTO)\b/im);
    expect(sql).not.toMatch(/\b(GRANT)\b[^;]*\bON\b\s+(?:TABLE\s+)?(?:public\.)?"?venta/i);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|DROP POLICY|ALTER POLICY|DISABLE TRIGGER/i);
    expect(sql).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX|VALIDATE\s+CONSTRAINT/i);
  });

  it("toda función de `public` fija search_path, es de contapp_migrator y no la ejecuta PUBLIC", () => {
    const sql = sinComentarios(leer(tag()));
    const funciones = [...sql.matchAll(/CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$\$/gi)];
    expect(funciones.length, "falta la 0117 o su trigger").toBeGreaterThan(0);
    for (const m of funciones) {
      expect(m[0], `${m[1]}: search_path fijo`).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i);
      expect(sql, `${m[1]}: dueño`).toMatch(
        new RegExp(`ALTER FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+OWNER TO\\s+contapp_migrator`, "i"),
      );
      expect(sql, `${m[1]}: sin EXECUTE a PUBLIC`).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION\\s+(?:public\\.)?${m[1]}\\([^)]*\\)\\s+FROM\\s+PUBLIC`, "i"),
      );
    }
  });
});

// Spec 075 (T14-1): 0119 hace que un cliente siempre nazca con la casilla «Activar buzón» desactivada (la guarda de 0118 era solo
// BEFORE UPDATE). Las reglas reales las prueba src/buzon/lectura-completa-075.adv.spec.ts.
describe("0119_buzon_lectura_nace_desactivada", () => {
  const TAG = "0119_buzon_lectura_nace_desactivada";

  it("existe, está en el diario y sigue a la 0118", () => {
    expect(existsSync(`${carpeta}/${TAG}.sql`), `falta ${TAG}.sql`).toBe(true);
    const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
      entries: { idx: number; tag: string; breakpoints: boolean }[];
    };
    const i = diario.entries.findIndex((x) => x.tag === TAG);
    expect(diario.entries[i]).toMatchObject({ idx: 119, breakpoints: true });
    expect(diario.entries[i - 1]?.tag).toBe("0118_buzon_lectura_completa");
  });

  it("solo crea la guarda BEFORE INSERT en cliente: sin GRANT, sin datos, sin tocar RLS", () => {
    const sql = sinComentarios(leer(TAG));
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).toMatch(/CREATE TRIGGER\s+cliente_lectura_buzon_nace_desactivada\s+BEFORE INSERT ON public\.cliente/i);
    expect(sql).not.toMatch(/\bGRANT\b/i);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY|POLICY/i);
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE\s+FROM|INSERT\s+INTO)\b/im);
    const funcion = /FUNCTION\s+public\.cliente_lectura_buzon_nace_desactivada\(\)[\s\S]*?\$\$;/i.exec(sql)?.[0] ?? "";
    expect(funcion).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i);
    expect(funcion).toMatch(/SECURITY INVOKER/i);
    expect(sql).toMatch(/ALTER FUNCTION\s+public\.cliente_lectura_buzon_nace_desactivada\(\)\s+OWNER TO\s+contapp_migrator/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION\s+public\.cliente_lectura_buzon_nace_desactivada\(\)\s+FROM\s+PUBLIC/i);
  });
});
