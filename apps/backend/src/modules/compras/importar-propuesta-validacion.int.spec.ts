// Spec 044 (T4; decisión del usuario 2026-12-03): la vista previa de «Importar propuesta» de compras aplica la misma validación que el
// persistidor del trabajo (`validarFilaCompraSire` de `sire-archivo`). Una fila que el lector del SIRE mapea pero el trabajo rechazaría (serie de
// 5 caracteres) sale como error de SU fila en la vista previa; confirmar responde 422 `filas_con_errores` sin guardar ni encolar nada.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, PERIODO, type BancoCompras } from "../../../test/soporte-compras.js";
import { COMPRAS_REAL, conCelda, filasDeDatos, fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { archivosBajo, prepararStorage, trabajosDeTipo, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const TXT = fixtureSire(COMPRAS_REAL);
const FILAS = filasDeDatos(TXT);
const MALA = conCelda(TXT, 2, "Serie del CDP", "ABCDE");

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

describe("vista previa con la validación del persistidor", () => {
  it("la fila 3 (segunda de datos) sale con error fila_invalida y las demás válidas; sin contenido de celdas", async () => {
    const F = await v.estudio();
    const c = await v.cliente(F, { ruc: RUC_FIXTURE });
    const r = await v.bin(F.titular, "POST", `${base(c.id, PERIODO)}/importar/vista-previa`, MALA);
    expect(r.status, r.texto).toBe(200);
    expect(r.json).toMatchObject({ validas: FILAS - 1, conError: 1 });
    expect(r.json.filas.filter((f: { estado: string }) => f.estado === "error")).toEqual([
      { n: 3, estado: "error", motivos: ["fila_invalida"] },
    ]);
    expect(r.texto).not.toContain("ABCDE");
  });

  it("confirmar: 422 filas_con_errores, sin objeto en storage ni trabajo", async () => {
    const F = await v.estudio();
    const c = await v.cliente(F, { ruc: RUC_FIXTURE });
    const r = await v.bin(F.titular, "POST", `${base(c.id, PERIODO)}/importar/confirmar`, MALA);
    expect(r.status, r.texto).toBe(422);
    expect(r.json).toEqual({ codigo: "filas_con_errores" });
    expect(archivosBajo(st.dir, `importaciones/${F.tenantId}/${c.id}/`)).toEqual([]);
    expect(await trabajosDeTipo(v, c.id, "sire.propuesta.importar")).toHaveLength(0);
  });
});
