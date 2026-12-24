/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 072 (T6, rojo; T9): un archivo de compras generado antes de la 072 (`montos_en_soles` vacío) avisa en la versión y en su
// envío si pudo llevar agregadas en dólares o un impacto en IGV mal calculado (`avisosMoneda`). El archivo no cambia.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import {
  abrirEscenarioEnvios,
  cumple,
  PERIODO,
  type EscenarioEnvios,
  type Listo,
} from "../../../test/soporte-envios.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

type Caso = "agregada" | "impacto" | "ambos" | "ninguno";

/** Un cliente con las compras del caso y, después, su versión de archivo sin la marca `montos_en_soles`. */
async function listoCon(caso: Caso): Promise<Listo> {
  const c = await S.v.cliente(S.E, { responsable: S.contador.id, colaboradores: [S.lectura.id] });
  const usuarioId = S.E.titular.id;
  const comun = { moneda: "USD" as const, tipoCambio: "3.750", usuarioId };
  // Siempre hay una del SIRE en dólares sin cambios: sola no da ningún aviso.
  await S.v.sembrarCompra(S.E.tenantId, c.id, { ...comun, serie: "F001", numero: "1", montos: { biDg: "375.00", igvDg: "67.50" } });
  if (caso === "agregada" || caso === "ambos")
    await S.v.sembrarCompra(S.E.tenantId, c.id, {
      ...comun,
      origen: "agregada",
      serie: "F001",
      numero: "2",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
  if (caso === "impacto" || caso === "ambos")
    await S.v.sembrarCompra(S.E.tenantId, c.id, {
      ...comun,
      serie: "F001",
      numero: "3",
      montos: { biDg: "375.00", igvDg: "67.50" },
      versiones: [{ excluida: true, accion: "excluir" }],
    });
  return S.listo({ existente: c, usuario: S.contador.id });
}

const versiones = async (l: Listo): Promise<any> => {
  const r = await S.v.llamar(S.contador, "GET", rutaArchivos(l.c.id, PERIODO, "compras"));
  expect(r.status, r.text).toBe(200);
  expect(r.body).toHaveLength(1);
  return r.body[0];
};

const ESPERADO: Array<[Caso, { agregadasEnDolares: boolean; impactoInexacto: boolean }]> = [
  ["agregada", { agregadasEnDolares: true, impactoInexacto: false }],
  ["impacto", { agregadasEnDolares: false, impactoInexacto: true }],
  ["ambos", { agregadasEnDolares: true, impactoInexacto: true }],
];

describe("072 · avisos de moneda en la versión y en su envío", () => {
  it.each(ESPERADO)("caso «%s»: la versión, el resumen de preparar, el listado y el detalle del envío lo dicen", async (caso, avisos) => {
    const l = await listoCon(caso);
    const version = await versiones(l);
    expect(cumple("versionArchivoSchema", version)).toBe(true);
    expect(version.avisosMoneda).toEqual(avisos);

    const prep = await S.prepararOk(S.dueno, l);
    expect(prep.resumen.avisosMoneda).toEqual(avisos);

    const envioId = await S.X.envio(S.E, l, { estado: "incierto" });
    const lista = await S.listar(S.contador, l);
    expect(lista.status, lista.text).toBe(200);
    expect((lista.body as any[]).find((x) => x.id === envioId)?.avisosMoneda).toEqual(avisos);
    const detalle = await S.detalle(S.contador, l, envioId);
    expect(detalle.status, detalle.text).toBe(200);
    expect(detalle.body.avisosMoneda).toEqual(avisos);
  });

  it("control: solo compras del SIRE sin cambios de IGV: sin `avisosMoneda` en ningún sitio", async () => {
    const l = await listoCon("ninguno");
    expect(await versiones(l)).not.toHaveProperty("avisosMoneda");
    const prep = await S.prepararOk(S.dueno, l);
    expect(prep.resumen).not.toHaveProperty("avisosMoneda");
  });
});
