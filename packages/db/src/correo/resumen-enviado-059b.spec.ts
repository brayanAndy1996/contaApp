// Spec 059b · C10 (misma omisión que H-059b-1): un periodo `enviado` (032, P-10) ya no está pendiente. El resumen diario no lo cuenta, como
// `generado` (028, D-6), aunque haya una descarga completada.
import { afterAll, beforeAll, expect, it } from "vitest";
import { leerResumen } from "./index";
import { abrirArnes, asignarCliente, descarga, DESDE, PERIODO, periodoEstado, type Arnes } from "./soporte-prueba";

let h: Arnes;
beforeAll(async () => {
  h = await abrirArnes();
}, 60_000);
afterAll(async () => {
  await h?.cerrar();
});

it.each([
  ["compras", "ventas"],
  ["ventas", "compras"],
] as const)("%s `enviado`: no sale como pendiente; el otro libro no cambia", async (libro, otro) => {
  const e = await h.nuevoEstudio();
  const u = await e.nuevoUsuario("contador");
  const c = await e.nuevoCliente();
  await asignarCliente(h, e, c, u, "responsable");
  for (const l of [libro, otro]) await descarga(h, e, c, l, PERIODO, "completado");
  await periodoEstado(h, e, c, libro, PERIODO, "enviado" as never);
  const leer = () => h.comoWorker(e, (tx) => leerResumen(tx, { usuarioId: u.id, desde: DESDE, periodo: PERIODO, todos: false }));
  expect((await leer())[0]).toMatchObject({ [libro]: null, [otro]: "abierto" });
  await periodoEstado(h, e, c, otro, PERIODO, "enviado" as never);
  expect(await leer(), "con los dos enviados y sin mensajes no hay nada que contar").toEqual([]);
});
