// 045 · Errores del adaptador SOL. Mensaje fijo por clase (el de la base) y un `detalle` literal; nunca llevan causa:
// el `message` de Playwright puede traer el selector, la URL o el valor tecleado.
import { ErrorPortal, ErrorTransitorio } from "@contapp/sunat";

export type DetallePortalSol =
  | "captcha"
  | "mfa_obligatorio"
  | "pantalla_desconocida"
  | "no_disponible"
  | "selector"
  /** 046 · El JSON del visor no tiene la forma esperada (o es hostil): nada de esa respuesta se usa (CA-6). */
  | "formato"
  /** 046 (P-1) · El mensaje no está leído en SUNAT: no se abre (abrirlo lo marcaría). */
  | "no_leido"
  /** 046 (P-6) · El usuario SOL no tiene la opción del buzón en su menú. */
  | "perfil_insuficiente"
  /**
   * 046 (T13) · ALERTA: el detalle de un mensaje que el JSON daba por leído llegó con `updateLeido: true` (SUNAT lo acaba de
   * marcar leído). La regla de leído falló: no se sigue leyendo nada y no se reintenta.
   */
  | "marcado_por_sunat";

/** El portal SOL mostró algo que el robot no debe o no sabe resolver; no se reintenta. */
export class ErrorPortalSol extends ErrorPortal {
  constructor(readonly detalle: DetallePortalSol) {
    super();
  }
}

export type DetalleTransitorioSol = "timeout" | "red" | "retorno_oauth" | "navegador";

/** El portal SOL no respondió (o el navegador falló); lo reintenta la cola (008). */
export class ErrorTransitorioSol extends ErrorTransitorio {
  constructor(readonly detalle: DetalleTransitorioSol) {
    super();
  }
}

export type MotivoConfiguracionSol = "debug_playwright" | "url_inicio" | "opciones";

const MENSAJES_CONFIGURACION: Record<MotivoConfiguracionSol, string> = {
  debug_playwright: "DEBUG activa los registros de Playwright (pw:*): el adaptador SOL no arranca",
  url_inicio: "urlInicio no permitida: solo la entrada de SUNAT o 127.0.0.1",
  opciones: "Opciones del adaptador SOL no válidas",
};

/** Configuración del adaptador inválida (error de arranque o de programación). Nunca repite el valor recibido. */
export class ErrorConfiguracionSol extends Error {
  constructor(readonly motivo: MotivoConfiguracionSol) {
    super(MENSAJES_CONFIGURACION[motivo]);
    this.name = "ErrorConfiguracionSol";
  }
}
