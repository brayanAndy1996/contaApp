// Procesador de `sire.preliminar.registrar` (spec 032; P-7, P-12; R-3, R-4; CA-3, CA-9; plan D-17, U-2). Registra el preliminar
// del periodo y libro del envío. CA-9 como defensa en profundidad (además del 409 del backend y de la BD): el último envío final
// de operación `reemplazar` o `aceptar` del mismo (cliente, periodo, libro) debe ser `sin_errores`; si no, `cancelado`
// `sin_reemplazo_sin_errores`. «Debe completar no domiciliados» → final `requiere_no_domiciliados`. Secuencia común en
// `escritura-envio.ts`.
import { ESTADOS_ENVIO_SIRE_FINALES_BD, listarEnvios } from "@contapp/db";
import { SIRE_PRELIMINAR_REGISTRAR } from "@contapp/queue";
import type { Procesador } from "../ejecutor.js";
import type { DepsEnvio } from "./envios-comun.js";
import { procesadorEscritura } from "./escritura-envio.js";

const RUC = /^[0-9]{11}$/;
const FINALES: readonly string[] = ESTADOS_ENVIO_SIRE_FINALES_BD;

export function registrarPreliminar(d: DepsEnvio): Procesador {
  return procesadorEscritura(d, {
    operacion: "preliminar",
    parametros: SIRE_PRELIMINAR_REGISTRAR.parametros,
    async verificar(tx, envio, t) {
      if (!RUC.test(t.ruc)) return { cancelar: "datos_invalidos" };
      const historial = await listarEnvios(tx, { clienteId: envio.clienteId, periodo: envio.periodo, libro: envio.libro }, 200);
      // Del más reciente al más antiguo: el último final de reemplazar o aceptar decide.
      const ultimo = historial.find((e) => (e.operacion === "reemplazar" || e.operacion === "aceptar") && FINALES.includes(e.estado));
      if (ultimo?.estado !== "sin_errores") return { cancelar: "sin_reemplazo_sin_errores" };
      return { seguir: null };
    },
    async preparar(_dato, envio, t) {
      return {
        llamar: (puerto, token) => puerto.registrarPreliminar(token, { ruc: t.ruc, periodo: envio.periodo, libro: envio.libro }),
      };
    },
  });
}
