// Procesador de `sire.propuesta.aceptar` (spec 032; P-7, P-12; R-3, R-4; CA-3, CA-9). Acepta la propuesta de SUNAT del periodo
// y libro del envío. CA-9 como defensa en profundidad (además del 409 del backend y de la BD): solo con 0 cambios en la última
// versión generada (`modificadas + excluidas + agregadas = 0`); si no, `cancelado` `hay_cambios`. Secuencia común en
// `escritura-envio.ts`.
import { ultimaVersion } from "@contapp/db";
import { SIRE_PROPUESTA_ACEPTAR } from "@contapp/queue";
import type { Procesador } from "../ejecutor.js";
import type { DepsEnvio } from "./envios-comun.js";
import { procesadorEscritura } from "./escritura-envio.js";

const RUC = /^[0-9]{11}$/;

export function aceptarPropuesta(d: DepsEnvio): Procesador {
  return procesadorEscritura(d, {
    operacion: "aceptar",
    parametros: SIRE_PROPUESTA_ACEPTAR.parametros,
    async verificar(tx, envio, t) {
      if (!RUC.test(t.ruc)) return { cancelar: "datos_invalidos" };
      const v = await ultimaVersion(tx, envio.clienteId, envio.periodo, envio.libro);
      if (v === null || v.modificadas + v.excluidas + v.agregadas !== 0) return { cancelar: "hay_cambios" };
      return { seguir: null };
    },
    async preparar(_dato, envio, t) {
      return {
        llamar: (puerto, token) => puerto.aceptarPropuesta(token, { ruc: t.ruc, periodo: envio.periodo, libro: envio.libro }),
      };
    },
  });
}
