// Spec 044 · revisión final (R-1) en «Importar propuesta» de VENTAS: el tope descomprimido de 16 MiB solo para importar.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, type BancoVentas } from "../../../test/soporte-ventas.js";
import { enZip, PERIODO_FIXTURE, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const MIB = 1024 * 1024;
let v: BancoVentas;
beforeAll(async () => {
  v = await abrirBancoVentas();
});
afterAll(async () => {
  await v?.cerrar();
});

/** `total` bytes con 1 KiB aleatorio por cada 64 KiB (razón de compresión ≈ 58:1, bajo el tope de 200:1). */
function datosCompresibles(total: number): Uint8Array {
  const d = new Uint8Array(total);
  for (let o = 0; o < total; o += 64 * 1024) d.set(randomBytes(Math.min(1024, total - o)), o);
  return d;
}

describe("R-1 · tope descomprimido de 16 MiB en la importación de ventas", () => {
  it.each(["vista-previa", "confirmar"] as const)("%s: un ZIP que se expande a 17 MiB es 400 archivo_invalido", async (paso) => {
    const F = await v.estudio();
    const c = await v.cliente(F, { ruc: RUC_FIXTURE });
    const zip = enZip(datosCompresibles(17 * MIB), "LE20700000002202610.txt");
    expect(zip.length).toBeLessThan(8 * MIB);
    const r = await v.bin(F.titular, "POST", `${base(c.id, PERIODO_FIXTURE)}/importar/${paso}`, zip);
    expect(r.status, r.texto).toBe(400);
    expect(r.json).toEqual({ codigo: "archivo_invalido" });
  });
});
