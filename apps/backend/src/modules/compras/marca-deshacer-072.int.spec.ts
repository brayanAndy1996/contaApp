// Spec 072 (R-3): deshacer y rehacer devuelven también la marca de la versión a la que vuelven, así que deshacer lo que sacó una fila de
// «por revisar» la devuelve a la lista. Datos sintéticos.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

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

describe("R-3 · deshacer y rehacer lo que sacó una fila de «por revisar»", () => {
  it.each([
    ["editar montos", (id: string) => [`/${id}/editar`, { versionBase: 2, cambios: { biDg: "505.00" } }], "505.00"],
    ["«Ya están en soles»", (id: string) => ["/masivas/moneda-montos", { items: [{ compraId: id, versionBase: 2 }], decision: "ya_en_soles" }], "510.00"],
  ] as [string, (id: string) => [string, unknown], string][])("%s", async (_n, peticion, total) => {
    const c = await v.cliente(E, { responsable: contador.id });
    const id = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F001",
      numero: "1",
      doc: "20700000061",
      moneda: "USD",
      tipoCambio: "3.750",
      usuarioId: E.titular.id,
      montos: { biDg: "500.00" },
      versiones: [{ montos: { biDg: "510.00" }, accion: "editar" }],
    });
    const post = async (ruta: string, cuerpo?: unknown): Promise<void> => {
      const r = await v.llamar(contador, "POST", `${base(c.id)}${ruta}`, cuerpo);
      expect(r.status, r.text).toBe(200);
    };
    const comprobar = async (estadoMontos: string, marca: string | null, esperado: string): Promise<void> => {
      const r = await v.llamar(contador, "GET", base(c.id));
      expect(r.body.filas).toMatchObject([{ id, estadoMontos, montos: { total: esperado } }]);
      const [ultima] = await v.b.sql("select moneda_montos from compra_version where compra_id = $1 order by n desc limit 1", [id]);
      expect(ultima).toEqual({ moneda_montos: marca });
    };
    await comprobar("por_revisar", null, "510.00");
    const [ruta, cuerpo] = peticion(id);
    await post(ruta, cuerpo);
    await comprobar("en_soles", "PEN", total);
    await post("/deshacer");
    await comprobar("por_revisar", null, "510.00");
    await post("/rehacer");
    await comprobar("en_soles", "PEN", total);
  });
});
