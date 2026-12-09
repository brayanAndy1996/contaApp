// Spec 046 · T10 ronda 2 (adversario): paridad de `extraerNumeroDocumento` (dominio, TS) con `interno.buzon_numero_documento`
// (SQL de 0100, que rellena las filas existentes) con asuntos raros: Unicode que cambia de largo al pasar a minúsculas, tildes
// compuestas y descompuestas, espacios que no son de la regla, dígitos de otros alfabetos, marcadores repetidos o solapados, y
// miles de asuntos pseudoaleatorios con esas piezas. Solo lee (una SELECT del superusuario); no escribe nada.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extraerNumeroDocumento } from "../../packages/domain/src/buzon/numero-documento";
import { abrirAdmin } from "./buzon-soporte";

let admin: Pool;
beforeAll(() => {
  admin = abrirAdmin();
});
afterAll(async () => {
  await admin.end();
});

const RAROS = [
  "N° 123456", // NBSP: no es espacio de la regla
  "N° 123456",
  "N°\v123456",
  "N°\f123456",
  "N°\t\r\n123456",
  "N° １２３４５６", // dígitos de ancho completo
  "N° ١٢٣٤٥٦", // arábigo-índicos
  "N˚ 123456", // anillo, no ordinal
  "Nº 123456",
  "n.º123456",
  "N.° 123456",
  "N..° 123456",
  "Nro.. 123456",
  "NRO.123456",
  "nRo 123456",
  "NÚMERO 123456", // Ú descompuesta
  "NÚMERO 123456",
  "NÙMERO 123456", // Ù
  "número 123456",
  "İNRO 123456", // İ: en JS pasa a 2 unidades
  "İİİİ N° 123456-",
  "ẞ N° 1234567890-12",
  "ΣΑΣ N° 123456",
  "K N° 123456", // signo Kelvin
  "nnro 123456",
  "nn° 123456",
  "nron° 123456",
  "númeronro 123456",
  "N° N° 123456",
  "N° x N° 123456",
  "N° 12345 N° 123456",
  "N° -123456",
  "N° 1-----",
  "N° 12345------6",
  "N° 1--------------------------------------------",
  `N° ${"9".repeat(30)}-`,
  `N° ${"9".repeat(29)}-9`,
  `N° ${"9".repeat(31)}`,
  "Ñ° 123456",
  "Nº123456ABC",
  "N°123456/2026",
  "N°123456.2026",
  "😀 N° 123456 😀",
];

/** PRNG determinista (mulberry32). */
function prng(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIEZAS = ["N", "n", "°", "º", ".", "ro", "RO", "úmero", "ÚMERO", "umero", "Ú", " ", "\t", "\n", " ", "-", "0", "1", "9", "123", "45", "a", "İ", "ẞ", "x", "Ñ"];

function aleatorios(n: number): string[] {
  const r = prng(46);
  return Array.from({ length: n }, () => {
    const largo = 1 + Math.floor(r() * 24);
    let s = "";
    for (let i = 0; i < largo; i++) s += PIEZAS[Math.floor(r() * PIEZAS.length)];
    return s;
  });
}

async function sql(asuntos: string[]): Promise<(string | null)[]> {
  const { rows } = await admin.query<{ n: string | null }>(
    "SELECT interno.buzon_numero_documento(a) AS n FROM unnest($1::text[]) WITH ORDINALITY AS t(a, i) ORDER BY i",
    [asuntos],
  );
  return rows.map((x) => x.n);
}

describe("adv 046 r2 · paridad TS ↔ SQL del número de documento", () => {
  it("N1 · asuntos raros: mismo resultado en las dos implementaciones", async () => {
    const enSql = await sql(RAROS);
    const distintos = RAROS.map((a, i) => ({ a, ts: extraerNumeroDocumento(a), sql: enSql[i] })).filter((x) => x.ts !== x.sql);
    expect(distintos).toEqual([]);
  });

  it("N2 · 20 000 asuntos pseudoaleatorios con piezas de marcador: mismo resultado", async () => {
    const asuntos = aleatorios(20_000);
    const enSql = await sql(asuntos);
    const distintos = asuntos
      .map((a, i) => ({ a: JSON.stringify(a), ts: extraerNumeroDocumento(a), sql: enSql[i] }))
      .filter((x) => x.ts !== x.sql);
    expect(distintos.slice(0, 10)).toEqual([]);
  });
});
