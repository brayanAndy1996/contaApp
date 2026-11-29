// Spec 033 (D-8): errores de los repositorios del catálogo global. Del error de `pg` solo se conserva el SQLSTATE; nunca el mensaje
// original, detail, where, constraint ni cause (pueden traer el RUC, la razón social o la nota). Rechazos estables de 0090 y 0091:
// 42501 (sin permiso), 22023 (entrada inválida), P0002 (no existe), CA409 (versión cambiada), CA420 (RUC ya existente).

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** Lo mínimo de una transacción (`Tx` de withTenant o un cliente de `pg`) que usan estos repositorios. */
export interface TxCatalogo {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(texto: string, valores?: unknown[]): Promise<{ rows: any[] }>;
}

export class CatalogoRepoError extends Error {
  /** SQLSTATE de PostgreSQL o "desconocido" si el error no trae uno. */
  readonly codigo: string;

  constructor(codigo: string) {
    super(`Error de base de datos en el catalogo (SQLSTATE ${codigo})`);
    this.name = "CatalogoRepoError";
    this.codigo = codigo;
  }

  /** Reduce cualquier error lanzado por `pg` a su SQLSTATE. */
  static desde(error: unknown): CatalogoRepoError {
    const code =
      typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
    return new CatalogoRepoError(typeof code === "string" && SQLSTATE.test(code) ? code : "desconocido");
  }
}

/** Consulta con texto estático y parámetros posicionales; todo error sale como CatalogoRepoError. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function consultarCatalogo(tx: TxCatalogo, texto: string, valores: unknown[]): Promise<any[]> {
  try {
    return (await tx.query(texto, valores)).rows;
  } catch (e) {
    throw CatalogoRepoError.desde(e);
  }
}
