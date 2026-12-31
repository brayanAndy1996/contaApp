// 045 (P-3) · Con `SOL_PORTAL=playwright`, el buzón, el PDT 621 y los emitidos reales llegan en specs aparte: hasta
// entonces rechazan con `ErrorPortalSol("no_disponible")` (nunca mensajes inventados). No tocan la credencial.
import type {
  ComprobanteEmitidoSol,
  CredencialSol,
  Declaracion621,
  MensajeSol,
  PaginaMensajesSol,
  SolEmitidos,
  SolPortal,
} from "@contapp/sunat";
import { ErrorPortalSol } from "./errores.js";
import { lecturaCompletaPropia } from "./autorizacion.js";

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

/**
 * 075 (D-2, P-2) · En producción sin `SOL_PUERTA_BUZON`: el buzón real solo para el estudio que autorizó la lectura
 * completa del cliente. `listarMensajes` y `obtenerMensaje` delegan en el real (misma credencial y mismas opciones) solo
 * con `lecturaCompleta === true` (estricto); si no, `no_disponible` sin tocar la credencial. `obtenerDeclaraciones621`
 * sigue `no_disponible`. `cerrarSesion` llega siempre al real (el «Salir» de la revisión).
 */
export class SolPortalSoloAutorizados implements SolPortal {
  constructor(private readonly real: SolPortal) {}

  listarMensajes(
    credencial: CredencialSol,
    opciones: { cursor: string | null; limite: number; lecturaCompleta?: boolean },
  ): Promise<PaginaMensajesSol> {
    if (!autorizada(opciones)) return noDisponible();
    return delegar(() => this.real.listarMensajes(credencial, opciones));
  }

  obtenerMensaje(
    credencial: CredencialSol,
    idSunat: string,
    opciones: { maxBytesAdjunto: number; maxBytesMensaje: number; lecturaCompleta?: boolean },
  ): Promise<MensajeSol> {
    if (!autorizada(opciones)) return noDisponible();
    return delegar(() => this.real.obtenerMensaje(credencial, idSunat, opciones));
  }

  obtenerDeclaraciones621(): Promise<Declaracion621[]> {
    return noDisponible();
  }

  async cerrarSesion(credencial: CredencialSol): Promise<void> {
    await this.real.cerrarSesion?.(credencial);
  }
}

/** Solo el booleano `true` propio de las opciones autoriza (ni `"true"` ni `1`, ni heredado: T14-4). Nunca lanza. */
const autorizada = (opciones: unknown): boolean => lecturaCompletaPropia(opciones);

/** La puerta siempre responde con una promesa: un fallo síncrono del real llega como rechazo, nunca como `throw` (T14 r2). */
function delegar<T>(f: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(f());
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new ErrorPortalSol("no_disponible"));
  }
}
