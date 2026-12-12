// Spec 032 (T2, rojo): la migracion 0106 y su diario (plan: «siguiente libre al implementar, hoy 0106»; nunca se edita una aplicada).
// Unitarias: leen los archivos, no usan Postgres. Hasta T8 fallan porque la migracion no existe. Reglas de seguridad de 016/026: nada de
// grants amplios, toda tabla con RLS ENABLE + FORCE y dueno contapp_migrator, toda funcion SECURITY DEFINER con search_path fijo.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const carpeta = resolve(__dirname, "../../migrations");
const TAG = "0106_envio_sire";
const TABLAS = ["envio_sire", "envio_sire_error", "envio_confirmacion"] as const;
const FUNCIONES = ["envio_sire_preparar", "envio_sire_confirmar", "envio_sire_transicionar"] as const;

const leer = (tag: string) => (existsSync(`${carpeta}/${tag}.sql`) ? readFileSync(`${carpeta}/${tag}.sql`, "utf8") : "");
const sinComentarios = (s: string) => s.replace(/--.*$/gm, "");

describe("diario y archivo de la migracion 0106", () => {
  const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as {
    entries: { idx: number; tag: string; breakpoints: boolean }[];
  };

  it("existe 0106_envio_sire.sql y esta en el diario con su indice, a continuacion de la 0105", () => {
    expect(existsSync(`${carpeta}/${TAG}.sql`), `falta ${TAG}.sql (T8)`).toBe(true);
    const e = diario.entries.find((x) => x.tag === TAG);
    expect(e, `${TAG} no esta en el diario`).toBeDefined();
    expect(e?.idx).toBe(106);
    expect(e?.breakpoints).toBe(true);
    const tags = diario.entries.map((x) => x.tag);
    expect(tags.indexOf(TAG)).toBe(tags.indexOf("0105_motivo_credencial_ilegible") + 1);
    expect(new Set(tags).size).toBe(tags.length);
    expect(diario.entries.map((x) => x.idx)).toEqual(diario.entries.map((_, i) => i));
  });
});

describe("contenido de seguridad de la migracion 0106", () => {
  const sql = sinComentarios(leer(TAG));

  it("crea las tres tablas con RLS ENABLE + FORCE, politica tenant_isolation y dueno contapp_migrator", () => {
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    for (const t of TABLAS) {
      expect(sql, `${t}: CREATE`).toMatch(new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?"?(?:public"?\\.)?"?${t}"?`, "i"));
      expect(sql, `${t}: ENABLE`).toMatch(new RegExp(`ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+ENABLE ROW LEVEL SECURITY`, "i"));
      expect(sql, `${t}: FORCE`).toMatch(new RegExp(`ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+FORCE ROW LEVEL SECURITY`, "i"));
      expect(sql, `${t}: dueno`).toMatch(new RegExp(`ALTER TABLE\\s+(?:public\\.)?"?${t}"?\\s+OWNER TO\\s+contapp_migrator`, "i"));
      expect(sql, `${t}: politica`).toMatch(new RegExp(`CREATE POLICY\\s+tenant_isolation\\s+ON\\s+(?:public\\.)?${t}\\b`, "i"));
    }
  });

  it("ningun GRANT amplio ni a PUBLIC; ni escritura directa para el backend o el worker en las tablas nuevas", () => {
    expect(sql, `falta ${TAG}.sql (T8)`).not.toBe("");
    expect(sql).not.toMatch(/GRANT\s+ALL/i);
    expect(sql).not.toMatch(/\bTO\s+PUBLIC\b/i);
    expect(sql).not.toMatch(/ALTER\s+DEFAULT\s+PRIVILEGES/i);
    expect(sql).not.toMatch(
      /GRANT\s+(?:[A-Z, ]*\b)?(INSERT|UPDATE|DELETE|TRUNCATE)\b[^;]*\bON\s+(?:TABLE\s+)?(?:public\.)?(?:envio_sire|envio_sire_error|envio_confirmacion)\b[^;]*TO[^;]*contapp_(backend|worker)/i,
    );
  });

  it("toda funcion fija search_path, es de contapp_migrator (la de auth, de contapp_auth) y no queda ejecutable por PUBLIC", () => {
    const funciones = [...sql.matchAll(/CREATE\s+(?:OR REPLACE\s+)?FUNCTION\s+((?:public|auth)\.)?(\w+)\s*\(([\s\S]*?)\$\$/gi)];
    for (const f of FUNCIONES) expect(funciones.map((m) => m[2]), `falta ${f}`).toContain(f);
    expect(funciones.map((m) => m[2])).toContain("estudio_escritura_sire_fijar");
    for (const m of funciones) {
      expect(m[0], `${m[2]}: SECURITY DEFINER`).toMatch(/SECURITY DEFINER/i);
      expect(m[0], `${m[2]}: search_path fijo`).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i);
      expect(sql, `${m[2]}: sin EXECUTE a PUBLIC`).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION\\s+(?:(?:public|auth)\\.)?${m[2]}\\([^)]*\\)\\s+FROM\\s+PUBLIC`, "i"),
      );
    }
    for (const f of FUNCIONES)
      expect(sql, `${f}: dueno`).toMatch(new RegExp(`ALTER FUNCTION\\s+(?:public\\.)?${f}\\([^)]*\\)\\s+OWNER TO\\s+contapp_migrator`, "i"));
  });

  it("D-4: envio_sire lleva sin_coincidencia_en timestamptz NULL", () => {
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).toMatch(/sin_coincidencia_en"?\s+(?:timestamptz|timestamp with time zone)(?!\s+NOT NULL)/i);
  });

  it("D-5: contapp_purgador recibe exactamente SELECT y DELETE en las tres tablas (nada de INSERT, UPDATE, TRUNCATE ni ALL)", () => {
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    const grants = sql.split(";").filter((x) => /\bGRANT\b/i.test(x) && /contapp_purgador/i.test(x));
    for (const t of TABLAS) {
      const g = grants.filter((x) => new RegExp(`\\b${t}\\b`).test(x)).join(" ");
      expect(g, `${t}: GRANT a contapp_purgador`).not.toBe("");
      expect(g, `${t}: SELECT`).toMatch(/\bSELECT\b/i);
      expect(g, `${t}: DELETE`).toMatch(/\bDELETE\b/i);
      expect(g, `${t}: nada mas`).not.toMatch(/\b(INSERT|UPDATE|TRUNCATE|ALL|REFERENCES|TRIGGER)\b/i);
    }
  });

  it("D-1: amplia auditoria_accion_valida con las 9 acciones de 032", () => {
    expect(sql, `falta ${TAG}.sql`).not.toBe("");
    expect(sql).toMatch(/auditoria_accion_valida/);
    for (const a of [
      "envio.preparado",
      "envio.confirmado",
      "envio.ticket_recibido",
      "envio.finalizado",
      "envio.incierto",
      "envio.verificado",
      "envio.propuesta_aceptada",
      "envio.preliminar_registrado",
      "plataforma.escritura_cambiada",
    ])
      expect(sql, a).toContain(`'${a}'`);
  });

  it("ensancha el CHECK de los periodos con `enviado` y agrega tenant.escritura_sire apagada por defecto", () => {
    expect(sql).toMatch(/enviado/);
    expect(sql).toMatch(/ADD COLUMN\s+(?:IF NOT EXISTS\s+)?"?escritura_sire"?\s+boolean\s+NOT NULL\s+DEFAULT\s+false/i);
  });
});

// T10b (plan D-22, D-23): 0108 sigue a la 0107 y sus funciones son acotadas como las de 0106.
describe("migracion 0108 (encolar la consulta del ticket y aviso al creador)", () => {
  const TAG_0108 = "0108_envio_sire_consulta_y_aviso";
  const sql0108 = sinComentarios(leer(TAG_0108));

  it("esta en el diario a continuacion de la 0107", () => {
    const diario = JSON.parse(readFileSync(`${carpeta}/meta/_journal.json`, "utf8")) as { entries: { idx: number; tag: string }[] };
    const tags = diario.entries.map((x) => x.tag);
    expect(diario.entries.find((x) => x.tag === TAG_0108)?.idx).toBe(108);
    expect(tags.indexOf(TAG_0108)).toBe(tags.indexOf("0107_envio_sire_aceptar_enviado") + 1);
  });

  it("las dos funciones: SECURITY DEFINER de contapp_migrator, search_path fijo, sin PUBLIC y EXECUTE solo contapp_worker", () => {
    expect(sql0108, `falta ${TAG_0108}.sql`).not.toBe("");
    expect(sql0108).not.toMatch(/\bTO\s+PUBLIC\b/i);
    for (const f of ["envio_sire_encolar_consulta", "envio_sire_transicionar"]) {
      const m = new RegExp(`CREATE\\s+OR REPLACE\\s+FUNCTION\\s+public\\.${f}\\s*\\([\\s\\S]*?\\$\\$`, "i").exec(sql0108);
      expect(m, `falta ${f}`).not.toBeNull();
      expect(m![0]).toMatch(/SECURITY DEFINER/i);
      expect(m![0]).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*pg_temp/i);
      expect(sql0108).toMatch(new RegExp(`ALTER FUNCTION\\s+public\\.${f}\\([^)]*\\)\\s+OWNER TO\\s+contapp_migrator`, "i"));
      expect(sql0108).toMatch(new RegExp(`REVOKE ALL ON FUNCTION\\s+public\\.${f}\\([^)]*\\)\\s+FROM\\s+PUBLIC`, "i"));
      const grants = sql0108.split(";").filter((x) => new RegExp(`GRANT[\\s\\S]*\\b${f}\\b`, "i").test(x));
      expect(grants.map((x) => /TO\s+(\w+)/i.exec(x)?.[1])).toEqual(["contapp_worker"]);
    }
  });

  it("la consulta va `programado` y el aviso es `envio_finalizado` (D-23)", () => {
    expect(sql0108).toMatch(/'programado'/);
    expect(sql0108).toMatch(/'envio_finalizado'/);
    expect(sql0108).toMatch(/notificacion_tipo_valido/);
  });
});
