// Spec 053 · T9: las salidas sin filas de `datos-sunat.ts`, con una transacción falsa (sin BD). Las escrituras reales se prueban
// en las integraciones del worker y del backend. Datos sintéticos.
import { describe, expect, it } from "vitest";
import { comprasQueGananModificado, completarDatosCompras, editarDatosVenta } from "./datos-sunat";
import type { TxConsulta } from "./ventas/errores";

/** Toda consulta responde sin filas; `textos` registra lo que se pidió. */
function txVacia() {
  const textos: string[] = [];
  const tx = {
    query: async (texto: string) => {
      textos.push(texto);
      return { rows: [], rowCount: 0 };
    },
  } as unknown as TxConsulta;
  return { tx, textos };
}
const CTX = { clienteId: "00000000-0000-4000-8000-000000000001", periodo: "202701" };
const CLAVE = "07|F001|1|6|20700000096";

describe("053 · comprasQueGananModificado", () => {
  it("sin fecha del documento modificado en ninguna fila no consulta: no hay nada que re-evaluar", async () => {
    const { tx, textos } = txVacia();
    const filas = [{ clave: CLAVE }, { clave: CLAVE, datosOficiales: { modificado: { serie: "F001" } } }];
    expect(await comprasQueGananModificado(tx, CTX, filas as never)).toEqual([]);
    expect(textos).toEqual([]);
  });
});

describe("datos para SUNAT sin filas afectadas", () => {
  it("completar compras cuenta 0 cuando la función no devuelve filas", async () => {
    const { tx } = txVacia();
    const filas = [{ clave: CLAVE, datosOficiales: { modificado: { fecha: "2026-12-15" } } }];
    expect(await completarDatosCompras(tx, CTX, filas as never)).toBe(0);
  });

  it("editar una venta que no existe devuelve false y no audita", async () => {
    const { tx, textos } = txVacia();
    const columnas = {
      fecha_vencimiento: null,
      mod_fecha: null,
      mod_tipo: null,
      mod_serie: null,
      mod_numero: null,
      nombre_contraparte: null,
    };
    expect(await editarDatosVenta(tx, CTX.clienteId, columnas, [])).toBe(false);
    expect(textos).toHaveLength(1);
  });
});
