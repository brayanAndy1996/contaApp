import { RutaStorageError } from "./errores.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RE_UUID = new RegExp(`^${UUID}$`);
/** Extensiones del buzón (023): adjuntos permitidos por el dominio y `txt` para el contenido del mensaje. Siempre en minúsculas. */
const EXT_BUZON = ["pdf", "xml", "png", "jpg", "zip", "txt"] as const;
const RE_EXT_BUZON = new RegExp(`^(?:${EXT_BUZON.join("|")})$`);
const RE_RUTA = new RegExp(
  `^(?:xml/${UUID}/${UUID}/${UUID}\\.xml|archivos/${UUID}/${UUID}/${UUID}\\.zip|buzon/${UUID}/${UUID}/${UUID}\\.(?:${EXT_BUZON.join("|")}))$`,
);

/** `xml/{tenant}/{cliente}/{uuid}.xml`. Las tres partes deben ser uuid (minúsculas): nada del usuario entra en la ruta. */
export function rutaXml(tenantId: string, clienteId: string, uuid: string): string {
  for (const parte of [tenantId, clienteId, uuid]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return `xml/${tenantId}/${clienteId}/${uuid}.xml`;
}

/** Devuelve la ruta si cumple `xml/{uuid}/{uuid}/{uuid}.xml`, `archivos/{uuid}/{uuid}/{uuid}.zip` o `buzon/{uuid}/{uuid}/{uuid}.{pdf|xml|png|jpg|zip|txt}`; si no, `RutaStorageError` (sin la ruta). */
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

/** `buzon/{tenant}/{cliente}/{uuid}.{ext}`. Las tres partes deben ser uuid (minúsculas) y `ext` una de la lista, en minúsculas. */
export function rutaBuzon(tenantId: string, clienteId: string, uuid: string, ext: string): string {
  for (const parte of [tenantId, clienteId, uuid]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  if (typeof ext !== "string" || !RE_EXT_BUZON.test(ext)) throw new RutaStorageError();
  return `buzon/${tenantId}/${clienteId}/${uuid}.${ext}`;
}

const RE_PREFIJO_CLIENTE = new RegExp(`^(?:archivos|xml|buzon)/${UUID}/${UUID}/$`);

/** Valida un prefijo de purga `{archivos|xml|buzon}/{uuid}/{uuid}/` y lo devuelve; si no, `RutaStorageError` (sin el valor). */
export function validarPrefijoCliente(prefijo: string): string {
  if (typeof prefijo !== "string" || !RE_PREFIJO_CLIENTE.test(prefijo)) throw new RutaStorageError();
  return prefijo;
}

/** Los 3 prefijos de un cliente: `archivos|xml|buzon/{tenant}/{cliente}/`. Ambas partes deben ser uuid (minúsculas). */
export function prefijosCliente(tenantId: string, clienteId: string): string[] {
  for (const parte of [tenantId, clienteId]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return ["archivos", "xml", "buzon"].map((area) => `${area}/${tenantId}/${clienteId}/`);
}

/**
 * `importaciones/{tenant}/{cliente}/{uuid}`: el archivo que el contador sube en «Importar propuesta» de compras, mientras espera al
 * trabajo `sire.propuesta.importar` (spec 044, A3, P-8). STUB de T2: las pruebas de `importaciones.spec.ts` fallan hasta T4.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub de T2
export function rutaImportacion(_tenantId: string, _clienteId: string, _id: string): string {
  throw new Error("rutaImportacion: no implementado (spec 044, T4)");
}
