// Spec 059b · C5 (rojo): CA-13 y plan «Riesgos» («Lentitud»): 5.000 ventas, todas corregidas. Grilla entera, resumen, Excel y previo en
// menos de 2 s; la vista de una corrección (el recálculo) en menos de 100 ms (mediana). Sin `ANALYZE` a propósito: así las estadísticas
// quedan viejas, como tras una siembra grande. Como las demás de tiempo (DT-1), no se evalúa bajo cobertura; lo funcional, siempre.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import { componentes, rutaVistaCorregir } from "../../../test/soporte-correccion.js";
import { BAJO_COBERTURA, medirMediana } from "../../../test/tiempos.js";
import { abrirBancoVentas, base, type Actor, type BancoVentas, type Estudio } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });

const N = 5000;

let v: BancoVentas;
let E: Estudio;
let contador: Actor;
let cliente: { id: string; ruc: string };
let unaVenta: string;

beforeAll(async () => {
  v = await abrirBancoVentas();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  cliente = await v.cliente(E, { responsable: contador.id });
  await v.sembrarMuchas(E.tenantId, cliente.id, N, { usuarioId: E.titular.id });
  await v.b.sql(
    `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, base_gravada, igv, exonerada, inafecta, isc, icbper,
                                otros, total, accion, usuario_id)
     select tenant_id, cliente_id, periodo, id, 2, 200, 36, 0, 0, 0, 0, 0, 236, 'corregir', $2 from venta where cliente_id = $1`,
    [cliente.id, contador.id],
  );
  unaVenta = (await v.b.sql("select id from venta where cliente_id = $1 and numero_n = 2500", [cliente.id]))[0].id as string;
});
afterAll(async () => {
  await v?.cerrar();
});

async function cronometrar<T>(fn: () => Promise<T>): Promise<{ ms: number; r: T }> {
  const t0 = performance.now();
  const r = await fn();
  return { ms: performance.now() - t0, r };
}
const limite = (ms: number, tope: number, que: string): void => {
  if (!BAJO_COBERTURA) expect(ms, `${que} tardó ${ms.toFixed(0)} ms`).toBeLessThan(tope);
};

describe("059 CA-13 · 5.000 ventas corregidas", () => {
  it("la grilla entera trae las 5.000 vigentes en menos de 2 s", async () => {
    const { ms, r } = await cronometrar(() => v.llamar(contador, "GET", `${base(cliente.id)}?tamano=todas`));
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    expect(r.body.total).toBe(N);
    expect(r.body.filas[0]).toMatchObject({ total: "236.00", version: 2, corregida: true });
    limite(ms, 2000, "la grilla");
  });

  it("el resumen suma lo vigente en menos de 2 s", async () => {
    const { ms, r } = await cronometrar(() => v.llamar(contador, "GET", `${base(cliente.id)}/resumen`));
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    expect(r.body.total).toMatchObject({ cantidad: N, baseGravada: "1000000.00", igv: "180000.00", total: "1180000.00" });
    limite(ms, 2000, "el resumen");
  });

  it("el previo cuenta 5.000 modificadas en menos de 2 s", async () => {
    const { ms, r } = await cronometrar(() => v.llamar(contador, "GET", `${rutaArchivos(cliente.id, "202610", "ventas")}/previo`));
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    expect(r.body.resumen).toMatchObject({ modificadas: N, impactoIgv: { total: "90000.00" } });
    limite(ms, 2000, "el previo");
  });

  it("el Excel sale en menos de 2 s", async () => {
    const { ms, r } = await cronometrar(() => v.bin(contador, "GET", `${base(cliente.id)}/exportar.xlsx`));
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    limite(ms, 2000, "el Excel");
  });

  it("la vista de una corrección responde en menos de 100 ms (mediana de 9)", async () => {
    const montos = componentes({ baseGravada: "300.00", igv: "54.00" });
    const mediana = await medirMediana(async () => {
      const { ms, r } = await cronometrar(() => v.llamar(contador, "POST", rutaVistaCorregir(cliente.id, unaVenta), { montos }));
      expect(r.status, r.text.slice(0, 200)).toBe(200);
      return ms;
    }, 9);
    limite(mediana, 100, "la vista");
  });
});
