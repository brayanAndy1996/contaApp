// Spec 072, corte 2 · B4. Una escritura que no escribió nada, o que falló sin un error de PostgreSQL, nunca pasa por éxito. Lo demás se prueba
// contra la BD real en tests/aislamiento/venta-moneda-072*.spec.ts.
import { describe, expect, it } from "vitest";
import type { TxConsulta } from "./errores";
import { confirmarVentaEnSoles, volverVentaAlOriginal } from "./versiones";

const datos = { clienteId: "c", periodo: "202610", ventaId: "v", versionBase: 1, usuarioId: "u" };
const tx = (query: () => Promise<unknown>) => ({ query }) as unknown as TxConsulta;

describe.each([
  ["confirmarVentaEnSoles", confirmarVentaEnSoles],
  ["volverVentaAlOriginal", volverVentaAlOriginal],
])("%s", (_nombre, escribir) => {
  it("con una fila escrita termina bien; con ninguna, o sin saber cuántas, 23514", async () => {
    await expect(escribir(tx(async () => ({ rows: [], rowCount: 1 })), datos)).resolves.toBeUndefined();
    for (const rowCount of [0, null]) {
      await expect(escribir(tx(async () => ({ rows: [], rowCount })), datos)).rejects.toMatchObject({ codigo: "23514" });
    }
  });

  it("un fallo que no es un objeto sale como error del repositorio", async () => {
    await expect(escribir(tx(() => Promise.reject(null)), datos)).rejects.toMatchObject({ name: "VentasRepoError" });
  });
});
