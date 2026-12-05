/**
 * Puerto de purga de objetos por prefijo (spec 037, D-4). Va APARTE de `StorageProvider`: un método obligatorio nuevo
 * rompería los dobles ajenos. Solo acepta `^(archivos|xml|buzon|importaciones)/<uuid>/<uuid>/$` (los prefijos de `prefijosCliente`).
 */
export interface StoragePurga {
  /** Borra todos los objetos bajo el prefijo y devuelve cuántos. Idempotente: 0 si no hay nada. Prefijo inválido: `RutaStorageError`. */
  eliminarPrefijo(prefijo: string): Promise<number>;
}
