// Spec 033 (D-3, D-4, D-8): el catálogo global para el super-admin, sobre las funciones `auth.catalogo_*` y `public.catalogo_senales`
// de 0091 (cada una revalida la sesión de plataforma: 42501). SQL estático con parámetros posicionales en el orden de la firma; filas
// en camelCase; errores solo con su SQLSTATE (CatalogoRepoError).
import { CatalogoRepoError, consultarCatalogo, type TxCatalogo } from "./errores";

export interface ProveedorGlobal {
  ruc: string;
  razonSocial: string | null;
  emisorIsc: boolean;
  emisorIcbper: boolean;
  nota: string | null;
  activa: boolean;
  version: number;
  actualizadaEn: Date;
}
export interface ProveedorGlobalNuevo {
  ruc: string;
  razonSocial?: string | null;
  emisorIsc: boolean;
  emisorIcbper: boolean;
  nota?: string | null;
}
export interface ProveedorGlobalEdicion {
  razonSocial: string | null;
  emisorIsc: boolean;
  emisorIcbper: boolean;
  nota: string | null;
  activa: boolean;
  version: number;
}
export type AccionHistorialCatalogo = "creado" | "editado" | "activado" | "desactivado";
export interface HistorialCatalogo {
  id: string;
  ruc: string;
  accion: AccionHistorialCatalogo;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  usuarioId: string;
  ocurridaEn: Date;
}
export interface SenalCatalogoFila {
  ruc: string;
  senal: string;
  n: number;
}

const SQL = {
  listar: "select * from auth.catalogo_listar($1::bytea, $2::text, $3::int)",
  crear: "select * from auth.catalogo_crear($1::bytea, $2::text, $3::text, $4::boolean, $5::boolean, $6::text)",
  editar:
    "select * from auth.catalogo_editar($1::bytea, $2::text, $3::text, $4::boolean, $5::boolean, $6::text, $7::boolean, $8::int)",
  historial: "select * from auth.catalogo_historial($1::bytea, $2::text, $3::int)",
  senales: "select ruc, senal, n from public.catalogo_senales($1::bytea)",
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = Record<string, any>;

const aProveedor = (f: Fila): ProveedorGlobal => ({
  ruc: String(f.ruc),
  razonSocial: (f.razon_social as string | null) ?? null,
  emisorIsc: f.emisor_isc as boolean,
  emisorIcbper: f.emisor_icbper as boolean,
  nota: (f.nota as string | null) ?? null,
  activa: f.activa as boolean,
  version: Number(f.version),
  actualizadaEn: f.actualizada_en as Date,
});

const unaFila = (filas: Fila[]): ProveedorGlobal => {
  const f = filas[0];
  if (!f) throw new CatalogoRepoError("desconocido");
  return aProveedor(f);
};

export function crearCatalogoRepo(tx: TxCatalogo) {
  return {
    async listar(token: Buffer, busqueda: string | null, limite: number): Promise<ProveedorGlobal[]> {
      return (await consultarCatalogo(tx, SQL.listar, [token, busqueda, limite])).map(aProveedor);
    },
    async crear(token: Buffer, d: ProveedorGlobalNuevo): Promise<ProveedorGlobal> {
      return unaFila(
        await consultarCatalogo(tx, SQL.crear, [
          token,
          d.ruc,
          d.razonSocial ?? null,
          d.emisorIsc,
          d.emisorIcbper,
          d.nota ?? null,
        ]),
      );
    },
    async editar(token: Buffer, ruc: string, e: ProveedorGlobalEdicion): Promise<ProveedorGlobal> {
      return unaFila(
        await consultarCatalogo(tx, SQL.editar, [
          token,
          ruc,
          e.razonSocial,
          e.emisorIsc,
          e.emisorIcbper,
          e.nota,
          e.activa,
          e.version,
        ]),
      );
    },
    async historial(token: Buffer, ruc: string, limite: number): Promise<HistorialCatalogo[]> {
      return (await consultarCatalogo(tx, SQL.historial, [token, ruc, limite])).map((f) => ({
        id: f.id as string,
        ruc: String(f.ruc),
        accion: f.accion as AccionHistorialCatalogo,
        antes: (f.antes as Record<string, unknown> | null) ?? null,
        despues: (f.despues as Record<string, unknown> | null) ?? null,
        usuarioId: f.usuario_id as string,
        ocurridaEn: f.ocurrida_en as Date,
      }));
    },
    async senales(token: Buffer): Promise<SenalCatalogoFila[]> {
      return (await consultarCatalogo(tx, SQL.senales, [token])).map((f) => ({
        ruc: String(f.ruc),
        senal: f.senal as string,
        n: Number(f.n),
      }));
    },
  };
}
export type CatalogoRepo = ReturnType<typeof crearCatalogoRepo>;
