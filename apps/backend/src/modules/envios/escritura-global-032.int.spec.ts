/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 032 (T20b, F-2, plan D-30; spec R-4, CA-3): el interruptor global `SIRE_ESCRITURA` que el backend lee de su entorno.
// Con `off` (o ausente), aunque la bandera del estudio esté encendida: `GET /acceso/escritura-sire` -> `{ habilitada: false }` y
// `preparar` / `confirmar` (las tres operaciones: reemplazar, aceptar, preliminar) -> 409 `escritura_apagada` sin confirmación, envío ni
// trabajo. `verificar` y las lecturas no cambian (D-21). La app se arma con `SIRE_ESCRITURA=off` (el entorno de pruebas la trae en `mock`).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirEscenarioEnvios, type EscenarioEnvios } from "../../../test/soporte-envios.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const PREVIO = process.env.SIRE_ESCRITURA;
let S: EscenarioEnvios;
beforeAll(async () => {
  process.env.SIRE_ESCRITURA = "off";
  try {
    S = await abrirEscenarioEnvios();
  } finally {
    if (PREVIO === undefined) delete process.env.SIRE_ESCRITURA;
    else process.env.SIRE_ESCRITURA = PREVIO;
  }
});
afterAll(async () => {
  await S?.cerrar();
});

const rechazo = (r: { status: number; body: any; text: string }) => {
  expect(r.status, r.text).toBe(409);
  expect(r.body).toEqual({ codigo: "escritura_apagada" });
};

describe("D-30 · SIRE_ESCRITURA=off con la bandera del estudio encendida", () => {
  it("GET /acceso/escritura-sire responde { habilitada: false }", async () => {
    await S.X.bandera(S.E.tenantId, true);
    const r = await S.v.llamar(S.dueno, "GET", "/acceso/escritura-sire");
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ habilitada: false });
  });

  it.each(["reemplazar", "aceptar", "preliminar"] as const)("preparar %s: 409 escritura_apagada sin confirmación, envío ni trabajo", async (operacion) => {
    const l = await S.listo({ bandera: true });
    rechazo(await S.preparar(S.dueno, l, { versionId: l.version.id, operacion }));
    expect(await S.X.confirmaciones(l.c.id)).toEqual([]);
    expect(await S.X.enviosDe(l.c.id)).toEqual([]);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });

  it("confirmar: 409 escritura_apagada sin envío ni trabajo", async () => {
    const l = await S.listo({ bandera: true });
    const r = await S.confirmar(S.dueno, l, { confirmacionId: randomUUID(), sha256Zip: "a".repeat(64), periodoEscrito: l.periodo });
    rechazo(r);
    expect(await S.X.enviosDe(l.c.id)).toEqual([]);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });

  it("verificar no mira el interruptor (D-21): un incierto sigue verificable (202)", async () => {
    const l = await S.listo({ bandera: true });
    const id = await S.X.envio(S.E, l, { estado: "incierto" });
    const r = await S.verificar(S.dueno, l, id);
    expect(r.status, r.text).toBe(202);
  });

  it("las consultas de lectura siguen: el historial responde 200", async () => {
    const l = await S.listo({ bandera: true });
    await S.X.envio(S.E, l, { estado: "sin_errores" });
    const r = await S.listar(S.dueno, l);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toHaveLength(1);
  });
});
