// Spec 044 · T6 (ronda adversarial 2): `esSireEnOtraCodificacion` (corrección de H-044-1-5, 6f466ae9) en «Importar propuesta» de VENTAS
// en producción. Cada prueba que falla es un hallazgo H-044-2-n (`docs/specs/044-importar-archivo-sire/resultados.md`). Solo pruebas.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, type Actor, type BancoVentas } from "../../../test/soporte-ventas.js";
import { fixtureSire, PERIODO_FIXTURE, RUC_FIXTURE, VENTAS_REAL } from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const SIN_BOM = Buffer.from(fixtureSire(VENTAS_REAL)).toString("utf8").replace("﻿", "");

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

describe("T6 r2 · TXT real de ventas en otra codificación, NODE_ENV=production", () => {
  it.each([
    ["latin1 (control de H-044-1-5)", new Uint8Array(Buffer.from(SIN_BOM, "latin1"))],
    ["UTF-16LE con BOM (Bloc de notas «Unicode»)", new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(SIN_BOM, "utf16le")]))],
  ] as const)("%s: 400 archivo_invalido, no 422 layout_no_oficial", async (_n, bytes) => {
    const F = await v.estudio();
    const c = await v.cliente(F, { ruc: RUC_FIXTURE });
    vi.stubEnv("NODE_ENV", "production");
    try {
      for (const paso of [previa, confirmar]) {
        const r = await paso(F.titular, c.id, bytes);
        expect(r.json, r.texto).toEqual({ codigo: "archivo_invalido" });
        expect(r.status).toBe(400);
      }
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await v.conteo(c.id)).toEqual({ propuestas: 0, ventas: 0, diferencias: 0, saltos: 0 });
  });
});
