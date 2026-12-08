// Acceso a BD del envío a SUNAT (spec 032) para backend y worker. Las escrituras pasan solo por las funciones acotadas de 0102.
export {
  ARGUMENTO_INVALIDO,
  EnviosRepoError,
  MOTIVOS_ENVIO_SIRE,
  type MotivoEnvioSire,
  type TxEnvios,
} from "./errores";
export {
  confirmarEnvio,
  encolarConsultaTicket,
  envioEnCurso,
  erroresDeEnvio,
  escrituraSireHabilitada,
  fijarEscrituraSire,
  leerConfirmacionEnvio,
  leerEnvio,
  listarEnvios,
  MAX_ERRORES_ENVIO_BD,
  prepararEnvio,
  transicionarEnvio,
  type ConfirmacionEnvioFila,
  type ConsultaTicketEncolada,
  type EnvioSireFila,
  type ErrorSunatEnvio,
  type EstadoEnvioSire,
  type LibroEnvioSire,
  type OperacionEnvioSire,
} from "./repositorio";
