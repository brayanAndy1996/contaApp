/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 053 · T6, ronda adversarial 1 (integración HTTP). La 10 % distingue si la fecha del documento modificado llega de verdad: en una
// nota de 2027 vale si es desconocida (P-3) y no vale si se sabe que modifica una factura de 2026 (R-3). Datos sintéticos.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const P2027 = "202701";
let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

const reglas = (fila: any): string[] => (fila.hallazgos as any[]).map((h) => h.regla);

it("editar el documento modificado de una nota cambia las tasas: grilla, cuadre y previo coinciden al ponerlo y al borrarlo", async () => {
  const c = await v.cliente(E, { responsable: contador.id });
  const post = (ruta: string, cuerpo: unknown) => v.llamar(contador, "POST", ruta, cuerpo);
  // El previo no admite periodos futuros: reloj en enero de 2027 (solo `Date`).
  const igvEnPrevio = async (): Promise<boolean> => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-20T12:00:00Z") });
    try {
      const r = await v.llamar(contador, "GET", `${rutaArchivos(c.id, P2027, "compras")}/previo`);
      expect(r.status, r.text).toBe(200);
      return (r.body.errores as any[]).some((e) => e.codigo === "IGV");
    } finally {
      vi.useRealTimers();
    }
  };
  const alta = await post(base(c.id, P2027), {
    tipo: "07", serie: "F001", numero: "5391", fecha: "2027-01-10", moneda: "PEN",
    proveedor: { tipo: "6", numero: "20700000011", razonSocial: "PROVEEDOR SINTETICO SAC" },
    montos: { biDg: "-100.00", igvDg: "-10.00" },
  });
  expect(alta.status, alta.text).toBe(201);
  expect(reglas(alta.body.fila)).not.toContain("R-MIX");
  expect(await igvEnPrevio()).toBe(false);

  const ruta = `${base(c.id, P2027)}/${alta.body.fila.id as string}/editar`;
  const modificado = { fecha: "2026-12-15", tipo: "01", serie: "F001", numero: "77" };
  const conFecha = await post(ruta, { versionBase: 1, cambios: { datosOficiales: { modificado } } });
  expect(conFecha.status, conFecha.text).toBe(200);
  expect(reglas(conFecha.body.fila)).toContain("R-MIX");
  expect((conFecha.body.fila.hallazgos as any[]).find((h) => h.regla === "R-MIX").explicacion).toBe("-10.00 no es 18 % ni 10.5 % ni 15 % de -100.00");
  expect(conFecha.body.cuadre.cuadra).toBe(false);
  expect(await igvEnPrevio()).toBe(true);

  const sinFecha = await post(ruta, { versionBase: 2, cambios: { datosOficiales: { modificado: null } } });
  expect(sinFecha.status, sinFecha.text).toBe(200);
  expect(reglas(sinFecha.body.fila)).not.toContain("R-MIX");
  expect(sinFecha.body.cuadre.cuadra).toBe(true);
  expect(await igvEnPrevio()).toBe(false);
});
