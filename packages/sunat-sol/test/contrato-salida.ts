// 046 · T13 · Filtro de salida de la prueba de contrato contra SOL real (`src/sol.contrato.spec.ts`). Aparte para poder
// probarlo con canarios (`src/contrato-salida.spec.ts`): la prueba de contrato no corre en `test`.
//
// Una línea no se imprime si contiene (sin distinguir mayúsculas) un valor secreto:
//  - las credenciales (RUC, usuario, clave): SIEMPRE, sea cual sea su largo; también (T13) `codUsuario` y `nombUsuario`
//    del detalle (RUC y nombre del titular), en cuanto se ven (3+ caracteres);
//  - lo sensible que se lea del buzón, con un mínimo para no sobrecoincidir (corrida 1 de T13: casi todas las líneas
//    `diag`/`buzon abortado` salían omitidas): códigos de mensaje de 5+ dígitos y asuntos y nombres de adjunto de 8+
//    caracteres. Los remitentes (`codUsremisor`) NO son secretos (pocos y cortos, del tipo «SUNAT») y un valor del buzón
//    que es parte de un texto público (hosts y rutas de SUNAT, nombres de campos) tampoco: aparecería en toda línea.
import type { MetadatosMensajeSol } from "@contapp/sunat";
import { DOMINIO_SUNAT, JSON_VISOR, PARAMETROS_VISOR, RUTAS_VISOR, URL_INICIO_SUNAT } from "../src/selectores.js";

/** Mínimo de dígitos de un código de mensaje para tratarlo como secreto. */
export const MIN_DIGITOS_CODIGO = 5;
/** Mínimo de caracteres de un asunto o nombre de adjunto para tratarlo como secreto. */
export const MIN_CARACTERES_TEXTO = 8;

/** Mínimo de caracteres de un dato del titular (`codUsuario`, `nombUsuario`) para tratarlo como secreto. */
export const MIN_CARACTERES_TITULAR = 3;

/** Textos públicos fijos: hosts y rutas de SUNAT que salen en las líneas, y nombres de campos y parámetros del visor. */
export const TEXTOS_PUBLICOS: readonly string[] = [
  URL_INICIO_SUNAT,
  DOMINIO_SUNAT,
  ...RUTAS_VISOR.ambitos,
  ...RUTAS_VISOR.permitidas,
  RUTAS_VISOR.listado,
  RUTAS_VISOR.detalle,
  RUTAS_VISOR.contenido,
  RUTAS_VISOR.archivo,
  ...Object.values(PARAMETROS_VISOR),
  ...Object.values(JSON_VISOR.campos),
];

/** Lo que se imprime en lugar de una línea con un secreto. */
export const LINEA_OMITIDA = "diag (línea omitida: contenía un valor secreto: credenciales o dato del buzón)";

export class FiltroSalida {
  private readonly credenciales: string[];
  private readonly delBuzon = new Set<string>();
  private readonly publicos: string[];

  constructor(credenciales: readonly string[]) {
    this.credenciales = credenciales.filter((c) => c !== "").map((c) => c.toLowerCase());
    this.publicos = TEXTOS_PUBLICOS.map((t) => t.toLowerCase());
  }

  /**
   * Agrega un host o una ruta (ya enmascarada) de SUNAT vista en el diagnóstico: un valor del buzón que sea parte de ella no
   * se trata como secreto. Solo textos sin 5+ dígitos seguidos (así ningún código de mensaje cabe en uno).
   */
  agregarPublico(texto: string | undefined): void {
    if (texto === undefined || texto === "" || /\d{5,}/.test(texto)) return;
    const t = texto.toLowerCase();
    if (!this.publicos.includes(t) && this.publicos.length < 500) this.publicos.push(t);
  }

  /** ¿`v` (del buzón) es parte de un texto público? */
  private esPublico(v: string): boolean {
    return this.publicos.some((p) => p.includes(v));
  }

  private agregarDelBuzon(v: string): void {
    if (this.delBuzon.size < 100_000) this.delBuzon.add(v.toLowerCase());
  }

  /** Registra lo sensible de los mensajes leídos: códigos (5+ dígitos), asuntos y nombres de adjunto (8+). Nunca remitentes. */
  agregarMensajes(ms: readonly MetadatosMensajeSol[]): void {
    for (const m of ms) {
      if (m.idSunat.length >= MIN_DIGITOS_CODIGO) this.agregarDelBuzon(m.idSunat);
      for (const t of [m.asunto, ...m.adjuntos.map((a) => a.nombre)]) this.agregarTexto(t);
    }
  }

  /** Registra un asunto o nombre de adjunto (8+ caracteres). Recortado: es subcadena del original, así lo cubre igual. */
  agregarTexto(t: string): void {
    if (t.trim().length >= MIN_CARACTERES_TEXTO) this.agregarDelBuzon(t.trim());
  }

  /**
   * (T13) Registra un dato del titular visto en el detalle (`codUsuario` = RUC, `nombUsuario`): secreto como las
   * credenciales (sin excepción de textos públicos). Recortado; con menos de `MIN_CARACTERES_TITULAR` no se registra (un
   * valor de 1–2 caracteres omitiría casi todas las líneas: el contrato tampoco imprime esos campos).
   */
  agregarSecreto(v: unknown): void {
    if (typeof v !== "string" && typeof v !== "number") return;
    const t = String(v).trim().toLowerCase();
    if (t.length >= MIN_CARACTERES_TITULAR && !this.credenciales.includes(t)) this.credenciales.push(t);
  }

  /** ¿La línea contiene algún secreto? */
  contiene(linea: string): boolean {
    const l = linea.toLowerCase();
    if (this.credenciales.some((c) => l.includes(c))) return true;
    // Lo público se mira al comparar: vale también para hosts y rutas agregados después del valor.
    for (const v of this.delBuzon) if (l.includes(v) && !this.esPublico(v)) return true;
    return false;
  }

  /** La línea tal cual, o el aviso fijo de omisión si contiene un secreto. */
  aplicar(linea: string): string {
    return this.contiene(linea) ? LINEA_OMITIDA : linea;
  }
}
