// Spec 044 · prueba manual T9 (2026-12-04): el TXT real del SIRE manda las boletas a consumidor final con `-` en «Tipo Doc
// Identidad» y en «Nro Doc Identidad» (los fixtures de 041 las traían vacías). Antes, el `-` del tipo llegaba a
// `validarFilaVenta` y TODAS las boletas salían «El documento de la contraparte no es válido.». Datos sintéticos: el archivo
// real del usuario no se copia al repositorio.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, type BancoVentas } from "../../../test/soporte-ventas.js";
import {
  conCelda,
  enZip,
  fixtureSire,
  PERIODO_FIXTURE,
  RUC_FIXTURE,
  VENTAS_REAL,
} from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let v: BancoVentas;
beforeAll(async () => {
  v = await abrirBancoVentas();
});
afterAll(async () => {
  await v?.cerrar();
});

/** Las boletas del fixture (filas de datos 3 y 4) con `-` en tipo y número de documento, como el SIRE real. */
function conGuiones(): Uint8Array {
  let b = fixtureSire(VENTAS_REAL);
  for (const fila of [3, 4]) {
    b = conCelda(b, fila, "Tipo Doc Identidad", "-");
    b = conCelda(b, fila, "Nro Doc Identidad", "-");
  }
  return b;
}

describe("T9 · boletas a consumidor final con `-` en el documento (formato del SIRE real)", () => {
  it.each([
    ["TXT", () => conGuiones()],
    ["ZIP", () => enZip(conGuiones(), "LE20700000002202610.txt")],
  ] as const)("%s: la vista previa no marca error y confirmar las guarda", async (_n, archivo) => {
    const F = await v.estudio();
    const c = await v.cliente(F, { ruc: RUC_FIXTURE });
    const previa = await v.bin(F.titular, "POST", `${base(c.id, PERIODO_FIXTURE)}/importar/vista-previa`, archivo());
    expect(previa.status, previa.texto).toBe(200);
    expect(previa.json).toMatchObject({ validas: 8, conError: 0 });

    const conf = await v.bin(F.titular, "POST", `${base(c.id, PERIODO_FIXTURE)}/importar/confirmar`, archivo());
    expect(conf.status, conf.texto).toBe(201);
  });
});
