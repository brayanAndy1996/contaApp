// Spec 044 · T6 (ronda adversarial 1): «Importar propuesta» de VENTAS con el archivo real del SIRE. Caja negra (spec CA-3, CA-4, CA-5)
// y caja blanca sobre `ventas/importar-propuesta.service.ts` (`clasificar`, `esFormatoReal`, `esPeligrosa`). Solo pruebas.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, type Actor, type BancoVentas } from "../../../test/soporte-ventas.js";
import {
  COMPRAS_REAL,
  conCelda,
  enZip,
  fixtureSire,
  PERIODO_FIXTURE,
  RUC_FIXTURE,
  VENTAS_REAL,
} from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const TXT = fixtureSire(VENTAS_REAL);

let v: BancoVentas;

beforeAll(async () => {
  v = await abrirBancoVentas();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await v?.cerrar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar") => `${base(clienteId, PERIODO_FIXTURE)}/importar/${paso}`;
const previa = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "vista-previa"), bytes);
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "confirmar"), bytes);

async function fresco(): Promise<{ c: { id: string }; a: Actor }> {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  return { c, a: F.titular };
}
const vacio = async (clienteId: string) =>
  expect(await v.conteo(clienteId), "no se escribió nada").toEqual({ propuestas: 0, ventas: 0, diferencias: 0, saltos: 0 });

/** El TXT real de ventas tal como lo daría un portal en latin1 (sin BOM): el encabezado trae «emisión» y «Razón». */
const LATIN1 = new Uint8Array(Buffer.from(Buffer.from(TXT).toString("utf8").replace("﻿", ""), "latin1"));

describe("T6 · TXT real de ventas que no es UTF-8 (CA-5, CA-3 «mensaje claro»)", () => {
  it.each(["test", "production"] as const)(
    "NODE_ENV=%s: TXT suelto en latin1 -> 400 archivo_invalido (como el mismo TXT dentro de un ZIP), no columnas_faltantes ni layout_no_oficial",
    async (entorno) => {
      const { c, a } = await fresco();
      vi.stubEnv("NODE_ENV", entorno);
      try {
        // Control: el mismo contenido dentro de un ZIP ya da archivo_invalido (encoding) en ambos entornos.
        const enZipR = await previa(a, c.id, enZip(LATIN1, "LE20700000002202610140400021112.txt"));
        expect(enZipR.status, enZipR.texto).toBe(400);
        expect(enZipR.json).toEqual({ codigo: "archivo_invalido" });
        for (const paso of [previa, confirmar]) {
          const r = await paso(a, c.id, LATIN1);
          expect(r.json, `${paso === previa ? "vista previa" : "confirmar"} con el TXT suelto`).toEqual({ codigo: "archivo_invalido" });
          expect(r.status).toBe(400);
        }
      } finally {
        vi.unstubAllEnvs();
      }
      await vacio(c.id);
    },
  );

  it("TXT en UTF-16LE con BOM: rechazado (400) sin 500 y sin guardar nada", async () => {
    const { c, a } = await fresco();
    const utf16 = new Uint8Array(
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(Buffer.from(TXT).toString("utf8").replace("﻿", ""), "utf16le")]),
    );
    for (const paso of [previa, confirmar]) {
      const r = await paso(a, c.id, utf16);
      expect(r.status, r.texto).toBe(400);
    }
    await vacio(c.id);
  });
});

describe("T6 · archivo del otro libro", () => {
  it("el TXT de COMPRAS (suelto o en ZIP) en ventas, también en producción: 400 columnas_faltantes y nada guardado", async () => {
    const { c, a } = await fresco();
    const compras = fixtureSire(COMPRAS_REAL);
    vi.stubEnv("NODE_ENV", "production");
    try {
      for (const bytes of [compras, enZip(compras, "LE20700000002202610080400021112.txt")]) {
        for (const paso of [previa, confirmar]) {
          const r = await paso(a, c.id, bytes);
          expect(r.status, r.texto).toBe(400);
          expect(r.json).toEqual({ codigo: "columnas_faltantes" });
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
    await vacio(c.id);
  });
});

describe("T6 · CSV injection en el formato real", () => {
  it.each([
    ["Nro Doc Identidad", "=1+2"],
    ["Nro Doc Identidad", "@SUM(1)"],
    ["Nro Doc Identidad", "+20700000096"],
    ["Serie del CDP", "=F1"],
    ["Tipo Doc Identidad", "@"],
  ] as const)("%s = %j: la fila no es válida, confirmar 422 y nada guardado", async (columna, valor) => {
    const { c, a } = await fresco();
    const bytes = conCelda(TXT, 1, columna, valor);
    const p = await previa(a, c.id, bytes);
    if (p.status === 200) {
      expect(p.json.filas[0].estado).toBe("error");
    } else {
      expect(p.status, p.texto).toBe(422);
    }
    expect(p.texto).not.toContain(valor.length > 1 ? valor : "\"@\"");
    const r = await confirmar(a, c.id, bytes);
    expect(r.status, r.texto).toBe(422);
    await vacio(c.id);
  });
});
