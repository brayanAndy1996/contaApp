// Spec 044 (T4; CA-8, decisión del usuario 2026-12-03 en lugar de la caducidad de 24 h): cancelar desde «Trabajos» un
// `sire.propuesta.importar` aún en cola borra su archivo temporal de `importaciones/{tenant}/{cliente}/`; cancelar otro tipo de
// trabajo no toca esa área.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, PERIODO, type BancoCompras } from "../../../test/soporte-compras.js";
import { COMPRAS_REAL, fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { archivosBajo, prepararStorage, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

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

async function confirmado() {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  const r = await v.bin(F.titular, "POST", `${base(c.id, PERIODO)}/importar/confirmar`, TXT);
  expect(r.status, r.texto).toBe(202);
  return { F, c, trabajoId: r.json.trabajoId as string };
}

describe("CA-8 · cancelar un sire.propuesta.importar en cola", () => {
  it("200 cancelado y el archivo temporal del cliente se borra", async () => {
    const { F, c, trabajoId } = await confirmado();
    const prefijo = `importaciones/${F.tenantId}/${c.id}/`;
    expect(archivosBajo(st.dir, prefijo)).toHaveLength(1);
    const r = await v.llamar(F.titular, "POST", `/trabajos/${trabajoId}/cancelar`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estado: "cancelado", motivo: "cancelado_usuario" });
    expect(archivosBajo(st.dir, prefijo)).toEqual([]);
  });

  it("un trabajo que ya no está en cola (409): no se cancela y el archivo sigue", async () => {
    const { F, c, trabajoId } = await confirmado();
    await v.b.sql("update job_registro set estado = 'ejecutando', iniciado_en = now() where id = $1", [trabajoId]);
    const r = await v.llamar(F.titular, "POST", `/trabajos/${trabajoId}/cancelar`);
    expect(r.status).toBe(409);
    expect(archivosBajo(st.dir, `importaciones/${F.tenantId}/${c.id}/`)).toHaveLength(1);
  });
});
