// Procesador de `sire.reemplazo.enviar` (spec 032; R-1, R-3, R-4, R-8; CA-1, CA-3 a CA-5, CA-7). Sube por TUS el ZIP de la versión
// confirmada. Antes del token: interruptor, versión del envío, nombre oficial (043) y SHA-256 de los bytes releídos del almacenamiento
// (R-1); lo demás es la secuencia común de `escritura-envio.ts` (como máximo una vez).
import { createHash } from "node:crypto";
import { leerVersion } from "@contapp/db";
import { SIRE_REEMPLAZO_ENVIAR } from "@contapp/queue";
import type { Procesador } from "../ejecutor.js";
import type { DepsEnvio } from "./envios-comun.js";
import { procesadorEscritura } from "./escritura-envio.js";

const RUC = /^[0-9]{11}$/;
const LIBRO_EN_NOMBRE = { compras: "080400", ventas: "140400" } as const;

interface DatoReemplazo {
  ruta: string;
  sha256Hex: string;
}

export function enviarReemplazo(d: DepsEnvio): Procesador {
  return procesadorEscritura(d, {
    operacion: "reemplazar",
    parametros: SIRE_REEMPLAZO_ENVIAR.parametros,
    async verificar(tx, envio, t) {
      if (envio.archivoId === null || envio.sha256Zip === null || envio.nomArchivo === null) return { cancelar: "datos_invalidos" };
      // D-18: RUC, periodo y nombre se validan ANTES de `subiendo`; un `ErrorDatos` del puerto después es solo defensa.
      const nombre = new RegExp(`^LE${t.ruc}${envio.periodo}00${LIBRO_EN_NOMBRE[envio.libro]}02[0-9][01][0-9]2\\.zip$`);
      if (!RUC.test(t.ruc) || !nombre.test(envio.nomArchivo)) return { cancelar: "datos_invalidos" };
      const version = await leerVersion(tx, envio.archivoId, {
        clienteId: envio.clienteId,
        periodo: envio.periodo,
        libro: envio.libro,
      });
      if (version === null || version.nombreZip !== envio.nomArchivo) return { cancelar: "version_no_encontrada" };
      if (version.sha256Zip.toLowerCase() !== envio.sha256Zip.toString("hex")) return { cancelar: "sha256_distinto" };
      return { seguir: { ruta: version.ruta, sha256Hex: version.sha256Zip.toLowerCase() } satisfies DatoReemplazo };
    },
    async preparar(dato, envio, t) {
      const { ruta, sha256Hex } = dato as DatoReemplazo;
      const zip = await d.storage.leer(ruta); // un fallo se propaga: el envío sigue `pendiente` y 008 reintenta
      if (createHash("sha256").update(zip).digest("hex") !== sha256Hex) return { cancelar: "sha256_distinto" };
      return {
        llamar: (puerto, token) =>
          puerto.reemplazarPropuesta(token, {
            ruc: t.ruc,
            periodo: envio.periodo,
            libro: envio.libro,
            nombreArchivo: envio.nomArchivo!,
            zip,
          }),
      };
    },
  });
}
