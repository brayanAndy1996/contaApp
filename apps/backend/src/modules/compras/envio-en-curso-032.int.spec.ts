// Spec 032 (T5, rojo): R-7 en compras. Reabrir el periodo de compras (`POST …/compras/estado/reabrir`) con un envío no final a SUNAT es 409
// `envio_en_curso`; con uno final o sin envío sigue como hasta hoy. Los casos viven en `test/soporte-envios-r7.ts` (compartidos con ventas).
// Rojo: la siembra de `envio_sire` y de la bandera falla hasta T8 y el 409 de R-7 llega con T11 (y el trigger de BD de D-2, T8).
import { afterAll, beforeAll, vi } from "vitest";
import { abrirEscenarioEnvios, type EscenarioEnvios } from "../../../test/soporte-envios.js";
import { casosReabrirR7 } from "../../../test/soporte-envios-r7.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

casosReabrirR7(() => S, "compras");
