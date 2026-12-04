// Spec 044 · revisión final (R-1, R-3) en «Importar propuesta» de COMPRAS: el tope descomprimido de 16 MiB solo para importar y la
// misma lectura (`leerArchivoCompras` de `sire-archivo`) en la vista previa, al confirmar y en el trabajo.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, PERIODO, type Actor, type BancoCompras } from "../../../test/soporte-compras.js";
import { COMPRAS_REAL, enZip, fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { archivosBajo, prepararStorage, trabajosDeTipo, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MIB = 1024 * 1024;
const TXT = fixtureSire(COMPRAS_REAL);

let st: StoragePrueba;
let v: BancoCompras;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar") => `${base(clienteId, PERIODO)}/importar/${paso}`;
const pasos = [
  ["vista previa", (a: Actor, c: string, b: Uint8Array) => v.bin(a, "POST", ruta(c, "vista-previa"), b)],
  ["confirmar", (a: Actor, c: string, b: Uint8Array) => v.bin(a, "POST", ruta(c, "confirmar"), b)],
] as const;

async function fresco() {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  return { F, c, a: F.titular };
}

/** `total` bytes con 1 KiB aleatorio por cada 64 KiB (razón de compresión ≈ 58:1, bajo el tope de 200:1). */
function datosCompresibles(total: number): Uint8Array {
  const d = new Uint8Array(total);
  for (let o = 0; o < total; o += 64 * 1024) d.set(randomBytes(Math.min(1024, total - o)), o);
  return d;
}

describe("R-1 · tope descomprimido de 16 MiB en la importación de compras", () => {
  it.each(pasos)("%s: un ZIP que se expande a 17 MiB es 400 archivo_invalido y no guarda ni encola nada", async (_n, paso) => {
    const { F, c, a } = await fresco();
    const zip = enZip(datosCompresibles(17 * MIB), "LE20700000002202610.txt");
    expect(zip.length).toBeLessThan(8 * MIB);
    const r = await paso(a, c.id, zip);
    expect(r.status, r.texto).toBe(400);
    expect(r.json).toEqual({ codigo: "archivo_invalido" });
    expect(await trabajosDeTipo(v, c.id, "sire.propuesta.importar")).toHaveLength(0);
    expect(archivosBajo(st.dir, `importaciones/${F.tenantId}/${c.id}/`)).toEqual([]);
  });
});

describe("R-3 · la vista previa y el trabajo leen el archivo con la misma función", () => {
  it.each(pasos)("%s: un ZIP cuyo encabezado pasa de 64 KiB se rechaza como el TXT suelto (antes pasaba la vista previa y fallaba el trabajo)", async (_n, paso) => {
    const { F, c, a } = await fresco();
    const lineas = Buffer.from(TXT).toString("utf8").split("\n");
    lineas[0] = `${lineas[0]!.replace(/\r$/, "")}|${"X".repeat(70 * 1024)}`;
    const largo = new Uint8Array(Buffer.from(lineas.join("\n"), "utf8"));
    for (const archivo of [largo, enZip(largo, "LE20700000002202610.txt")]) {
      const r = await paso(a, c.id, archivo);
      expect(r.status, r.texto).toBe(400);
      expect(r.json).toEqual({ codigo: "archivo_invalido" });
    }
    expect(await trabajosDeTipo(v, c.id, "sire.propuesta.importar")).toHaveLength(0);
    expect(archivosBajo(st.dir, `importaciones/${F.tenantId}/${c.id}/`)).toEqual([]);
  });
});
