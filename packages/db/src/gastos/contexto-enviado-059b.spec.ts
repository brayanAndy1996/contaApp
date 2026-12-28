// Spec 059b · C10 (misma omisión que H-059b-1): enviar a SUNAT (032, P-10) no borra el historial de aceptación. Un periodo `enviado` pasó por
// `generado`, así que sus compras no excluidas siguen contando como aceptadas (027, U-8); las excluidas, igual que antes.
import { afterAll, beforeAll, expect, it } from "vitest";
import { leerContextoGastos } from "./index";
import { abrirArnes, fijarEstadoPeriodo, PROVEEDOR, restar, sembrarCompra, type Arnes } from "./soporte-prueba";

let h: Arnes;
beforeAll(async () => {
  h = await abrirArnes();
}, 60_000);
afterAll(async () => {
  await h?.cerrar();
});

it("al pasar de `generado` a `enviado`, las aceptadas y las excluidas del proveedor no cambian", async () => {
  const c = await h.A.nuevoCliente();
  const periodo = "202610";
  const [m1, m2] = [restar(periodo, 1), restar(periodo, 2)];
  await sembrarCompra(h.admin, h.A, c, { periodo: m1 });
  await sembrarCompra(h.admin, h.A, c, { periodo: m1, versiones: [true] });
  await sembrarCompra(h.admin, h.A, c, { periodo: m2 });
  for (const p of [m1, m2]) await fijarEstadoPeriodo(h.admin, h.A, c, p, "generado");
  const historial = async () => {
    const x = await h.comoDueno((tx) => leerContextoGastos(tx, { clienteId: c.id, periodo, proveedores: [PROVEEDOR] }), h.A);
    return x.historial[0];
  };
  const antes = await historial();
  expect(antes).toMatchObject({ aceptadas6: 2, excluidas6: 1, excluidas12: 1 });
  await fijarEstadoPeriodo(h.admin, h.A, c, m1, "enviado" as never);
  expect(await historial()).toEqual(antes);
});
