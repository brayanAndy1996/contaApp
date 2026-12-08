// Nombres de archivo (D7; plan, Ratificación 6). Los componentes se validan con una gramática
// estricta ASCII antes de armar el nombre: sin `/`, `\`, `..`, espacios ni controles.
import { NombreArchivoInvalidoError } from "./errores";
import type { CodigoLibro, ComponentesNombre, NombresArchivo } from "./tipos";

const RUC_11 = /^[0-9]{11}$/;
const PERIODO = /^[0-9]{4}(0[1-9]|1[0-2])$/;

/**
 * Gramáticas de los nombres que producen los formatos registrados: los oficiales de REGISTRO_FORMATOS (043:
 * `LE{RUC}{AAAAMM}00{080400|140400}02{O=1}{I}{M=1}2`, `.TXT` o `.zip`) y los provisionales de REGISTRO_PROVISIONAL.
 */
const GRAMATICAS: readonly RegExp[] = Object.freeze([
  /^LE[0-9]{11}[0-9]{4}(0[1-9]|1[0-2])00(080400|140400)021[01]12\.(TXT|zip)$/,
  /^CONTAPP-PROVISIONAL-[0-9]{11}-[0-9]{4}(0[1-9]|1[0-2])-(RCE|RVIE)\.(txt|zip)$/,
]);

/**
 * `true` solo si `nombre` cumple la gramática de un formato de REGISTRO_FORMATOS. No mira el dígito
 * verificador del RUC (eso es de `prevalidar`). Nunca lanza; un registro de prueba no la amplía.
 */
export function validarNombreArchivo(nombre: string): boolean {
  return typeof nombre === "string" && GRAMATICAS.some((g) => g.test(nombre));
}

/** `nombre()` del formato provisional RCE: lanza NombreArchivoInvalidoError con componentes malos. */
export function nombreProvisional(c: ComponentesNombre): NombresArchivo {
  return nombreConSufijo(c, "RCE");
}

/** `nombre()` del formato provisional RVIE (ventas, 013 D13): inconfundible con un nombre oficial. */
export function nombreProvisionalRvie(c: ComponentesNombre): NombresArchivo {
  return nombreConSufijo(c, "RVIE");
}

function nombreConSufijo(c: ComponentesNombre, sufijo: "RCE" | "RVIE"): NombresArchivo {
  if (typeof c !== "object" || c === null) throw new NombreArchivoInvalidoError();
  const ruc: unknown = c.ruc;
  const periodo: unknown = c.periodo;
  if (typeof ruc !== "string" || !RUC_11.test(ruc) || typeof periodo !== "string" || !PERIODO.test(periodo)) {
    throw new NombreArchivoInvalidoError();
  }
  const base = `CONTAPP-PROVISIONAL-${ruc}-${periodo}-${sufijo}`;
  return Object.freeze({ nombreTxt: `${base}.txt`, nombreZip: `${base}.zip` });
}

/** `nombre()` del formato oficial RCE (043, §3): libro 080400. */
export function nombreOficialRce(c: ComponentesNombre): NombresArchivo {
  return nombreOficial(c, "080400");
}

/** `nombre()` del formato oficial RVIE (043, §3): libro 140400. */
export function nombreOficialRvie(c: ComponentesNombre): NombresArchivo {
  return nombreOficial(c, "140400");
}

/**
 * `LE{RUC}{AAAAMM}00{libro}02{O}{I}{M}2.TXT` y su `.zip`: oportunidad 02 (reemplazo), O = 1 (operativo), M = 1
 * (soles) y I según `conInformacion`, que es obligatorio. Lanza NombreArchivoInvalidoError con componentes malos.
 */
function nombreOficial(c: ComponentesNombre, libro: CodigoLibro): NombresArchivo {
  if (typeof c !== "object" || c === null) throw new NombreArchivoInvalidoError();
  const ruc: unknown = c.ruc;
  const periodo: unknown = c.periodo;
  const conInformacion: unknown = c.conInformacion;
  if (
    typeof ruc !== "string" ||
    !RUC_11.test(ruc) ||
    typeof periodo !== "string" ||
    !PERIODO.test(periodo) ||
    typeof conInformacion !== "boolean"
  ) {
    throw new NombreArchivoInvalidoError();
  }
  const base = `LE${ruc}${periodo}00${libro}021${conInformacion ? "1" : "0"}12`;
  return Object.freeze({ nombreTxt: `${base}.TXT`, nombreZip: `${base}.zip` });
}
