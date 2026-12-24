import type { Manejador } from "./soporte";
import { BASE, montosDe } from "./compras";

// Doble de `POST …/compras/vista-soles` (spec 072, T11): no escribe y devuelve los montos en soles. No convierte: cada prueba
// declara las cifras (inventadas) que respondería el servidor.

export const RUTA_VISTA_SOLES = `POST ${BASE}/vista-soles`;

export const vistaSoles = (parcial: Parameters<typeof montosDe>[0] = {}): Manejador => ({
  status: 200,
  cuerpo: { montos: montosDe(parcial) },
});

/** US$ 100.00 + 18.00 con tipo de cambio 3.750. */
export const VISTA_100_18 = vistaSoles({ biDg: "375.00", igvDg: "67.50" });
