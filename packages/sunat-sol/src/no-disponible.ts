// 045 (P-3) · Con `SOL_PORTAL=playwright`, el buzón, el PDT 621 y los emitidos reales llegan en specs aparte: hasta
// entonces rechazan con `ErrorPortalSol("no_disponible")` (nunca mensajes inventados). No tocan la credencial.
import type {
  ComprobanteEmitidoSol,
  Declaracion621,
  MensajeSol,
  PaginaMensajesSol,
  SolEmitidos,
  SolPortal,
} from "@contapp/sunat";
import { ErrorPortalSol } from "./errores.js";

const noDisponible = <T>(): Promise<T> => Promise.reject(new ErrorPortalSol("no_disponible"));

export class SolPortalNoDisponible implements SolPortal {
  listarMensajes(): Promise<PaginaMensajesSol> {
    return noDisponible();
  }
  obtenerMensaje(): Promise<MensajeSol> {
    return noDisponible();
  }
  obtenerDeclaraciones621(): Promise<Declaracion621[]> {
    return noDisponible();
  }
}

export class SolEmitidosNoDisponible implements SolEmitidos {
  listarComprobantesEmitidos(): Promise<ComprobanteEmitidoSol[]> {
    return noDisponible();
  }
}
