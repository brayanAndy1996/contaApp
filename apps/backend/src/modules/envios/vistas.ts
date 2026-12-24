import type { AvisosMonedaArchivo, EnvioSireFila, VersionArchivo } from "@contapp/db";
import type { EnvioVistaDto, ResumenEnvioDto } from "@contapp/shared";
import { autorDe, type Autores } from "../compras/autor.js";

/** Prefijo del SHA-256 que ve el usuario en el resumen (R-5): nunca el completo. */
const LARGO_SHA_ABREVIADO = 12;

/** Un envío con el número de versión de su archivo (`null` si no tiene archivo) y el autor resuelto. Nunca ruta, SHA-256 ni estudio. */
export function aEnvioVista(
  f: EnvioSireFila,
  version: number | null,
  autores: Autores,
  avisosMoneda?: AvisosMonedaArchivo,
): EnvioVistaDto {
  return {
    id: f.id,
    libro: f.libro,
    periodo: f.periodo,
    operacion: f.operacion,
    estado: f.estado,
    numTicket: f.numTicket,
    codEstadoSunat: f.codEstadoSunat,
    nombreArchivo: f.nomArchivo,
    version,
    creadoPor: f.creadoPor,
    autor: autorDe(autores, f.creadoPor)!,
    creadoEn: f.creadoEn.toISOString(),
    actualizadoEn: f.actualizadoEn.toISOString(),
    proximaConsulta: f.proximaConsulta === null ? null : f.proximaConsulta.toISOString(),
    sinCoincidenciaEn: f.sinCoincidenciaEn === null ? null : f.sinCoincidenciaEn.toISOString(),
    // 072 (R-7): el aviso es del archivo enviado; no impide enviar.
    ...(avisosMoneda === undefined ? {} : { avisosMoneda }),
  };
}

/** Lo que ve el usuario antes de confirmar (R-5): cliente, periodo, libro, versión, nombre oficial, filas, cambios e impacto de 012b. */
export function aResumenEnvio(
  cliente: { ruc: string; razonSocial: string },
  v: VersionArchivo,
  operacion: ResumenEnvioDto["operacion"],
  avisosMoneda?: AvisosMonedaArchivo,
): ResumenEnvioDto {
  return {
    ruc: cliente.ruc,
    razonSocial: cliente.razonSocial,
    periodo: v.periodo,
    libro: v.libro,
    operacion,
    version: v.version,
    nombreArchivo: v.nombreZip,
    filas: v.lineas,
    resumen: {
      modificadas: v.modificadas,
      excluidas: v.excluidas,
      agregadas: v.agregadas,
      impactoIgv: { DG: v.impactoIgvDg, DGNG: v.impactoIgvDgng, DNG: v.impactoIgvDng, total: v.impactoIgvTotal },
      // No se guarda por versión: la lista de filas sin convertir solo existe en el previo.
      filasSinConvertir: [],
    },
    sha256Abreviado: v.sha256Zip.slice(0, LARGO_SHA_ABREVIADO),
    ...(avisosMoneda === undefined ? {} : { avisosMoneda }),
  };
}
