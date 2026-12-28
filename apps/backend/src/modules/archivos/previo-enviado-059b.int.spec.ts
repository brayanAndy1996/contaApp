// Spec 059b · C10 (misma omisión que H-059b-1): con el periodo `enviado` (032, P-10) el previo no dice «generable»: `generar` lo rechaza con 409
// `estado_invalido` hasta reabrir. El motivo es el de `generado` (el contrato de `shared` no tiene otro). Con el formato oficial de siempre.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { abrirArchivos, prepararStorage, rutaArchivos, type SoporteArchivos, type StoragePrueba } from "../../../test/soporte-archivos.js";
import { abrirBancoCompras, PERIODO, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { boletas290y292 } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;
beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
  st?.restaurar();
});

it.each(["compras", "ventas"] as const)("%s `enviado`: generable false con motivo periodo_generado, y generar 409; reabierto vuelve a ser generable", async (libro) => {
  const c = await v.cliente(E, { responsable: contador.id });
  // Compras sin filas también se puede generar (043, R-3).
  if (libro === "ventas") await v.sembrarVentas(E.tenantId, c.id, boletas290y292(), { usuarioId: E.titular.id });
  const marcar = (estado: "abierto" | "enviado") =>
    libro === "compras" ? v.estadoPeriodo(E.tenantId, c.id, PERIODO, estado, contador.id) : A.estadoVentas(E.tenantId, c.id, PERIODO, estado, contador.id);
  const ruta = rutaArchivos(c.id, PERIODO, libro);
  const previo = async () => (await v.llamar(contador, "GET", `${ruta}/previo`)).body;

  const abierto = await previo();
  expect(abierto).toMatchObject({ apto: true, generable: true, motivo: null });
  await marcar("enviado");
  expect(await previo()).toMatchObject({ apto: true, generable: false, motivo: "periodo_generado", estado: { estado: "enviado" } });
  const r = await v.llamar(contador, "POST", ruta, { estadoVisto: "abierto", huella: abierto.huella });
  expect([r.status, r.body]).toEqual([409, { codigo: "estado_invalido" }]);
  await marcar("abierto");
  expect(await previo()).toMatchObject({ generable: true, motivo: null });
});
