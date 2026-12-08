import { RutaStorageError } from "./errores.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RE_UUID = new RegExp(`^${UUID}$`);
/** Extensiones del buzón (023): adjuntos permitidos por el dominio y `txt` para el contenido del mensaje. Siempre en minúsculas. */
const EXT_BUZON = ["pdf", "xml", "png", "jpg", "zip", "txt"] as const;
const RE_EXT_BUZON = new RegExp(`^(?:${EXT_BUZON.join("|")})$`);
const RE_RUTA = new RegExp(
  `^(?:xml/${UUID}/${UUID}/${UUID}\\.xml|archivos/${UUID}/${UUID}/${UUID}\\.zip|buzon/${UUID}/${UUID}/${UUID}\\.(?:${EXT_BUZON.join("|")})|importaciones/${UUID}/${UUID}/${UUID}|envios/${UUID}/${UUID}/${UUID}\\.zip)$`,
);

/** `xml/{tenant}/{cliente}/{uuid}.xml`. Las tres partes deben ser uuid (minúsculas): nada del usuario entra en la ruta. */
export function rutaXml(tenantId: string, clienteId: string, uuid: string): string {
  for (const parte of [tenantId, clienteId, uuid]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return `xml/${tenantId}/${clienteId}/${uuid}.xml`;
}

/** Devuelve la ruta si cumple `xml/{uuid}/{uuid}/{uuid}.xml`, `archivos/{uuid}/{uuid}/{uuid}.zip`, `buzon/{uuid}/{uuid}/{uuid}.{pdf|xml|png|jpg|zip|txt}` `importaciones/{uuid}/{uuid}/{uuid}` (044) o `envios/{uuid}/{uuid}/{uuid}.zip` (032); si no, `RutaStorageError` (sin la ruta). */
export function validarRuta(ruta: string): string {
  if (typeof ruta !== "string" || !RE_RUTA.test(ruta)) throw new RutaStorageError();
  return ruta;
}

/** `archivos/{tenant}/{cliente}/{id}.zip`. Las tres partes deben ser uuid (minúsculas): nada del usuario entra en la ruta. */
export function rutaArchivo(tenantId: string, clienteId: string, id: string): string {
  for (const parte of [tenantId, clienteId, id]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return `archivos/${tenantId}/${clienteId}/${id}.zip`;
}

/**
 * `envios/{tenant}/{cliente}/{envioId}.zip`: el reporte de errores de un envío al SIRE (032, D-10, P-8), sin columna en BD. Las tres
 * partes deben ser uuid (minúsculas): nada del usuario ni de SUNAT entra en la ruta.
 */
export function rutaReporteEnvio(tenantId: string, clienteId: string, envioId: string): string {
  for (const parte of [tenantId, clienteId, envioId]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return `envios/${tenantId}/${clienteId}/${envioId}.zip`;
}

/** `buzon/{tenant}/{cliente}/{uuid}.{ext}`. Las tres partes deben ser uuid (minúsculas) y `ext` una de la lista, en minúsculas. */
export function rutaBuzon(tenantId: string, clienteId: string, uuid: string, ext: string): string {
  for (const parte of [tenantId, clienteId, uuid]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  if (typeof ext !== "string" || !RE_EXT_BUZON.test(ext)) throw new RutaStorageError();
  return `buzon/${tenantId}/${clienteId}/${uuid}.${ext}`;
}

/** Áreas de un cliente en el almacenamiento: las que la purga de la 037 borra al eliminarlo (`importaciones`: spec 044; `envios`: 032). */
const AREAS_CLIENTE = ["archivos", "xml", "buzon", "importaciones", "envios"] as const;
const RE_PREFIJO_CLIENTE = new RegExp(`^(?:${AREAS_CLIENTE.join("|")})/${UUID}/${UUID}/$`);

/** Valida un prefijo de purga `{archivos|xml|buzon|importaciones|envios}/{uuid}/{uuid}/` y lo devuelve; si no, `RutaStorageError` (sin el valor). */
export function validarPrefijoCliente(prefijo: string): string {
  if (typeof prefijo !== "string" || !RE_PREFIJO_CLIENTE.test(prefijo)) throw new RutaStorageError();
  return prefijo;
}

/** Los 5 prefijos de un cliente: `archivos|xml|buzon|importaciones|envios/{tenant}/{cliente}/`. Ambas partes deben ser uuid (minúsculas). */
export function prefijosCliente(tenantId: string, clienteId: string): string[] {
  for (const parte of [tenantId, clienteId]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return AREAS_CLIENTE.map((area) => `${area}/${tenantId}/${clienteId}/`);
}

/**
 * `importaciones/{tenant}/{cliente}/{id}`: el archivo que el contador sube en «Importar propuesta» de compras, mientras espera al
 * trabajo `sire.propuesta.importar` (spec 044, A3, P-8). Sin extensión: el formato (TXT o ZIP) sale del contenido. Las tres partes
 * deben ser uuid (minúsculas): nada del usuario entra en la ruta.
 */
export function rutaImportacion(tenantId: string, clienteId: string, id: string): string {
  for (const parte of [tenantId, clienteId, id]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return `importaciones/${tenantId}/${clienteId}/${id}`;
}

const RE_IMPORTACION = new RegExp(`^importaciones/(${UUID})/(${UUID})/${UUID}$`);

/**
 * La ruta de `importaciones/` de un trabajo si `objeto` cumple la gramática y es del estudio y del cliente dados (044, CA-8);
 * si no, `null`. Así quien borra el archivo de un trabajo nunca toca uno de otro cliente aunque el parámetro venga forjado.
 */
export function importacionDelCliente(objeto: unknown, tenantId: string, clienteId: string): string | null {
  if (typeof objeto !== "string" || typeof tenantId !== "string" || typeof clienteId !== "string") return null;
  const m = RE_IMPORTACION.exec(objeto);
  if (m === null) return null;
  return m[1] === tenantId.toLowerCase() && m[2] === clienteId.toLowerCase() ? objeto : null;
}
