// Spec 075 (B-8, P-1; plan 075, D-6). Cómo se muestra el contenido guardado de un mensaje del buzón. Sin IO.
// La salida es siempre texto plano: quien la pinta nunca debe interpretarla como HTML.

export type ContenidoBuzonPresentado =
  | { tipo: "texto"; texto: string }
  | { tipo: "constancia"; titulo: string; parrafos: string[] }
  | { tipo: "aviso"; texto: string };

const AVISO = "Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.";
/** Por encima de esto no se intenta leer el JSON. */
const MAX_JSON = 64 * 1024;
const MAX_CAMPO = 500;

const aviso = (): ContenidoBuzonPresentado => ({ tipo: "aviso", texto: AVISO });

export function presentarContenidoBuzon(contenido: string): ContenidoBuzonPresentado {
  const texto: ContenidoBuzonPresentado = { tipo: "texto", texto: contenido };
  const recortado = contenido.trim();
  const inicio = recortado[0];
  if (inicio !== "{" && inicio !== "[") return texto;
  // Demasiado grande: si tiene forma de JSON, aviso (nunca el crudo); un texto que solo empieza así sale tal cual.
  if (recortado.length > MAX_JSON) return recortado.endsWith(inicio === "{" ? "}" : "]") ? aviso() : texto;

  let datos: unknown;
  try {
    datos = JSON.parse(recortado);
  } catch {
    return texto;
  }
  return constancia(datos) ?? aviso();
}

/** `null` si el JSON no es una constancia de notificación que se pueda mostrar. */
function constancia(datos: unknown): ContenidoBuzonPresentado | null {
  if (typeof datos !== "object" || datos === null || Array.isArray(datos)) return null;
  // Solo propiedades propias: nada heredado del prototipo.
  const campo = (nombre: string): unknown =>
    Object.hasOwn(datos, nombre) ? (datos as Record<string, unknown>)[nombre] : undefined;

  const [numero, fecha, nombre, ruc] = ["numero", "fecha_deposito", "nombre", "numruc"].map(campo);
  if ([numero, fecha, nombre, ruc].some((v) => typeof v === "string" && v.length > MAX_CAMPO)) return null;
  if (typeof numero !== "string" || typeof fecha !== "string") return null;

  const parrafos = [
    `La presente constancia acredita el depósito de la ${numero} de conformidad con lo establecido en el Artículo 10 de la Resolución de Superintendencia N° 014-2008/SUNAT y modificatorias.`,
    `Fecha de depósito: ${fecha}`,
  ];
  if (typeof nombre === "string" && nombre !== "" && typeof ruc === "string" && ruc !== "")
    parrafos.push(`Destinatario: ${nombre} (RUC ${ruc})`);
  parrafos.push(
    "De acuerdo con el inciso b) del artículo 104° y el artículo 106° del T.U.O. del Código Tributario, la notificación surte efecto al día hábil siguiente al del depósito.",
  );
  return { tipo: "constancia", titulo: "Constancia de Notificación", parrafos };
}
