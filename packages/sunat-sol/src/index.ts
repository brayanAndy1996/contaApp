// 045 · Paquete `sunat-sol`: el único que depende de Playwright. Solo lo importa `apps/worker`.
export {
  ErrorPortalSol,
  ErrorTransitorioSol,
  ErrorConfiguracionSol,
  type DetallePortalSol,
  type DetalleTransitorioSol,
  type MotivoConfiguracionSol,
} from "./errores.js";
export { PoolNavegador, type OpcionesPool } from "./navegador.js";
export { abrirSesionSol, type EstadoSalida, type OpcionesSol, type SesionSol } from "./sesion.js";
export type {
  EventoDiagnosticoSol,
  FaseDiagnosticoSol,
  MotivoGuarda,
  PistaError,
  RamaTraduccion,
  TipoEventoDiagnosticoSol,
} from "./diagnostico.js";
export type { NombrePantalla } from "./pantallas.js";
export { PlaywrightSolAuth, MS_POR_PASO_SOL, MS_TOTAL_SOL } from "./sol-auth.playwright.js";
export { SolPortalNoDisponible, SolEmitidosNoDisponible } from "./no-disponible.js";
