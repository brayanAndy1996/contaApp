// Prueba unitaria del generador sintético para el PVSIRE (spec 043, T9). Corre en el CI normal contra una carpeta
// temporal y con un RUC inventado de dígito verificador válido (el del contribuyente de prueba de fixtures/).
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Money } from "@contapp/domain";
import { validarRuc } from "@contapp/shared";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SinteticoInvalidoError,
  casosVentas,
  generarSintetico,
  leerArgumentos,
  raizDelRepo,
} from "./generar-sintetico.js";

const RUC = "20700000002";
const PERIODO = "202610";
const NOMBRE_RCE = `LE${RUC}${PERIODO}00080400021112.zip`;
const NOMBRE_RVIE = `LE${RUC}${PERIODO}00140400021112.zip`;

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "pvsire-"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const lineasDe = (ruta: string): string[] => {
  const entradas = unzipSync(new Uint8Array(readFileSync(ruta)));
  expect(Object.keys(entradas)).toHaveLength(1);
  const texto = Buffer.from(Object.values(entradas)[0] as Uint8Array).toString("latin1");
  expect(texto.endsWith("\r\n")).toBe(true);
  return texto.slice(0, -2).split("\r\n");
};

describe("generarSintetico (CA-10, R-6, R-7)", () => {
  it("escribe 3 ZIP con el nombre oficial: dos RCE (car vacío y con propuesta) y un RVIE", () => {
    const zips = generarSintetico({ ruc: RUC, periodo: PERIODO, salida: tmp, raicesRepo: [] });
    expect(zips.map((z) => [z.carpeta, z.nombreZip])).toEqual([
      ["rce-car-vacio", NOMBRE_RCE],
      ["rce-car-propuesta", NOMBRE_RCE],
      ["rvie", NOMBRE_RVIE],
    ]);
    expect(readdirSync(join(tmp, "rvie"))).toEqual([NOMBRE_RVIE]);
    for (const z of zips) {
      expect(z.ruta).toBe(join(tmp, z.carpeta, z.nombreZip));
      expect(z.sha256).toBe(createHash("sha256").update(readFileSync(z.ruta)).digest("hex"));
    }
    expect(Object.keys(unzipSync(new Uint8Array(readFileSync(zips[0]!.ruta))))).toEqual([NOMBRE_RCE.replace(".zip", ".TXT")]);
  });

  it("el RCE tiene 37 campos por línea; el CAR va vacío o con 27 caracteres (la fila agregada, por la Tabla 7)", () => {
    const [vacio, propuesta, rvie] = generarSintetico({ ruc: RUC, periodo: PERIODO, salida: tmp, raicesRepo: [] });
    const lv = lineasDe(vacio!.ruta);
    const lp = lineasDe(propuesta!.ruta);
    expect(lv).toHaveLength(13);
    expect(lp).toHaveLength(13);
    for (const l of [...lv, ...lp]) expect(l.split("|")).toHaveLength(37);
    expect(lv.every((l) => l.split("|")[3] === "")).toBe(true);
    expect(lp.every((l) => /^[0-9A-Z]{27}$/.test(l.split("|")[3] as string))).toBe(true);
    const agregada = lp.find((l) => l.split("|")[7] === "F009") as string;
    expect(agregada.split("|")[3]).toMatch(new RegExp(`^[0-9]{11}01F0090000009001$`));
    const lr = lineasDe(rvie!.ruta);
    // 060a: el RVIE suma casos (exportación, IVAP y descuentos); una línea por caso.
    expect(lr).toHaveLength(casosVentas(PERIODO, RUC).length);
    for (const l of lr) expect(l.split("|")).toHaveLength(33);
  });

  it("los proveedores y clientes son RUC válidos distintos del declarante, y los nombres son sintéticos", () => {
    const [vacio, , rvie] = generarSintetico({ ruc: RUC, periodo: PERIODO, salida: tmp, raicesRepo: [] });
    const proveedores = lineasDe(vacio!.ruta).map((l) => l.split("|"));
    for (const campos of proveedores) {
      expect(validarRuc(campos[12] as string)).toBe(true);
      expect(campos[12]).not.toBe(RUC);
      expect(campos[13]).toMatch(/^(PROVEEDOR [A-Z]+|AGENTE ADUANAS UNO) SAC$/);
    }
    for (const campos of lineasDe(rvie!.ruta).map((l) => l.split("|"))) {
      if (campos[11] !== "" && campos[10] === "6") expect(validarRuc(campos[11] as string)).toBe(true);
      expect(campos[11]).not.toBe(RUC);
    }
  });

  describe("060a CA-9: campos 14, 16, 18, 22 y 23 del RVIE", () => {
    const lineasRvie = (): string[][] => lineasDe(generarSintetico({ ruc: RUC, periodo: PERIODO, salida: tmp, raicesRepo: [] })[2]!.ruta).map((l) => l.split("|"));
    /** Campo `n` del Anexo 3 (desde 1). */
    const campo = (l: readonly string[], n: number): string => l[n - 1] as string;
    const pen = (v: string): Money => Money.desde(v, "PEN");
    const noCero = (v: string): boolean => v !== "0.00";

    it.each([14, 16, 18, 22, 23])("alguna línea trae el campo %i distinto de 0.00", (n) => {
      expect(lineasRvie().some((l) => noCero(campo(l, n)))).toBe(true);
    });

    it("una exportación sin cliente: campo 14 y los campos 11 a 13 vacíos", () => {
      const l = lineasRvie().find((x) => noCero(campo(x, 14)) && campo(x, 12) === "");
      expect(l, "falta la exportación sin cliente").toBeDefined();
      expect([campo(l!, 11), campo(l!, 12), campo(l!, 13)]).toEqual(["", "", ""]);
    });

    it("el IVAP es el 4 % de su base (±0.01)", () => {
      const conIvap = lineasRvie().filter((l) => noCero(campo(l, 22)) || noCero(campo(l, 23)));
      expect(conIvap.length).toBeGreaterThan(0);
      for (const l of conIvap) {
        // Céntimos como BigInt: |100·IVAP − 4·base| <= 100 céntimos.
        const c = (v: string): bigint => BigInt(v.replace(".", ""));
        const dif = c(campo(l, 23)) * 100n - c(campo(l, 22)) * 4n;
        expect(dif >= -100n && dif <= 100n, `IVAP ${campo(l, 23)} sobre ${campo(l, 22)}`).toBe(true);
      }
    });

    it("una factura con descuento: campos 16 y 18 en negativo junto a su base e IGV", () => {
      const l = lineasRvie().find((x) => campo(x, 7) === "01" && campo(x, 16).startsWith("-"));
      expect(l, "falta la factura con descuento").toBeDefined();
      expect(campo(l!, 18).startsWith("-")).toBe(true);
      expect(noCero(campo(l!, 15)) && noCero(campo(l!, 17))).toBe(true);
    });

    it("una nota de crédito de un periodo anterior que trae descuentos (R-3)", () => {
      const notas = casosVentas(PERIODO, RUC)
        .map((c) => c.fila)
        .filter((f) => f.comprobante.tipo === "07" && f.datosOficiales?.modificado !== undefined && f.datosOficiales.modificado.fecha < "2026-10-01");
      const conDescuento = notas.filter((f) => {
        const d = (f.montos as unknown as Record<string, Money | undefined>).descuentoBase;
        return d !== undefined && d.esNegativo();
      });
      expect(conDescuento.length, "falta la nota de periodo anterior con descuentos").toBeGreaterThan(0);
      for (const f of conDescuento) {
        const l = lineasRvie().find((x) => campo(x, 7) === "07" && campo(x, 8) === f.comprobante.serie && campo(x, 9) === f.comprobante.numero)!;
        expect([campo(l, 15), campo(l, 17)]).toEqual(["0.00", "0.00"]);
        expect(campo(l, 16).startsWith("-") && campo(l, 18).startsWith("-")).toBe(true);
      }
    });

    it("en cada línea el total (campo 26) es la suma de los campos 14 a 25 (R-1)", () => {
      for (const l of lineasRvie()) {
        const partes = l.slice(13, 25).map(pen);
        expect(Money.suma(partes, "PEN").toString(), `${campo(l, 8)}-${campo(l, 9)}`).toBe(pen(campo(l, 26)).toString());
      }
    });
  });

  it("enero y diciembre arman bien los meses vecinos (anterior y siguiente)", () => {
    for (const periodo of ["202601", "202612"]) {
      const zips = generarSintetico({ ruc: RUC, periodo, salida: join(tmp, periodo), raicesRepo: [] });
      expect(zips).toHaveLength(3);
    }
  });

  it("no hay ningún RUC (11 dígitos) escrito en el código del script", () => {
    for (const archivo of ["generar-sintetico.ts", "cli.ts"]) {
      // Junto a esta prueba, no desde el `cwd`: con la config única del worker corre en `apps/worker` (T12b).
      expect(readFileSync(join(__dirname, archivo), "utf8")).not.toMatch(/(?<![0-9_])[0-9]{11}(?![0-9_])/);
    }
  });

  it("rechaza un RUC inválido y no escribe nada", () => {
    for (const ruc of ["20700000003", "2070000000", "abc", ""]) {
      expect(() => generarSintetico({ ruc, periodo: PERIODO, salida: tmp, raicesRepo: [] })).toThrow(
        expect.objectContaining({ name: "SinteticoInvalidoError", codigo: "RUC_INVALIDO" }),
      );
    }
    expect(readdirSync(tmp)).toEqual([]);
  });

  it("rechaza un periodo mal escrito o anterior a 202301", () => {
    for (const periodo of ["2026-10", "202613", "202212", ""]) {
      expect(() => generarSintetico({ ruc: RUC, periodo, salida: tmp, raicesRepo: [] })).toThrow(
        expect.objectContaining({ codigo: "PERIODO_INVALIDO" }),
      );
    }
  });

  it("rechaza una salida dentro del repo (raíz dada o raíz de la carpeta actual) y no crea nada", () => {
    const repo = join(tmp, "repo");
    const dentro = join(repo, "sub", "salida");
    expect(() => generarSintetico({ ruc: RUC, periodo: PERIODO, salida: dentro, raicesRepo: [repo] })).toThrow(
      expect.objectContaining({ codigo: "SALIDA_EN_REPO" }),
    );
    expect(() => generarSintetico({ ruc: RUC, periodo: PERIODO, salida: repo, raicesRepo: [repo] })).toThrow(SinteticoInvalidoError);
    expect(existsSync(repo)).toBe(false);

    const raizReal = raizDelRepo(process.cwd());
    if (raizReal !== null) {
      const enElRepo = join(raizReal, "salida-pvsire-que-no-debe-existir");
      expect(() => generarSintetico({ ruc: RUC, periodo: PERIODO, salida: enElRepo })).toThrow(
        expect.objectContaining({ codigo: "SALIDA_EN_REPO" }),
      );
      expect(existsSync(enElRepo)).toBe(false);
    }
  });

  it("una salida hermana del repo (mismo prefijo de nombre) no se confunde con una salida dentro", () => {
    const repo = join(tmp, "repo");
    const zips = generarSintetico({ ruc: RUC, periodo: PERIODO, salida: join(tmp, "repo-salida"), raicesRepo: [repo] });
    expect(zips).toHaveLength(3);
  });
});

describe("leerArgumentos", () => {
  it("lee --ruc, --periodo y --salida", () => {
    expect(leerArgumentos(["--ruc", RUC, "--periodo", PERIODO, "--salida", "/x"])).toEqual({ ruc: RUC, periodo: PERIODO, salida: "/x" });
    expect(leerArgumentos(["--periodo", PERIODO, "--ruc", RUC])).toEqual({ ruc: RUC, periodo: PERIODO });
  });

  it("rechaza argumentos faltantes, repetidos, sin valor o desconocidos", () => {
    for (const argv of [[], ["--ruc", RUC], ["--ruc", RUC, "--periodo"], ["--ruc", RUC, "--ruc", RUC, "--periodo", PERIODO], ["--ruc", RUC, "--periodo", PERIODO, "--otro", "x"]]) {
      expect(() => leerArgumentos(argv)).toThrow(expect.objectContaining({ codigo: "ARGUMENTOS" }));
    }
  });
});
