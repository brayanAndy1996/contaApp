import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { auditarImportacionCompras, leerClienteDto, leerEstadoPeriodo, type Alcance, type ContappDb, type Tx } from "@contapp/db";
import { ErrorArchivoDemasiadoGrande, ErrorDatosSire, ErrorPortalSire, leerArchivoCompras } from "@contapp/sire-archivo";
import { rutaImportacion, type StorageProvider } from "@contapp/storage";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { STORAGE } from "../storage/storage.module.js";
import { Encolador } from "../trabajos/encolador.js";
import { periodoSinFuturoDe } from "../ventas/apoyo.js";
import { escrituraEnPeriodo, exigirCliente } from "./apoyo.js";
import { ComprasError, type CodigoCompras } from "./errores.js";

const TIPO = "sire.propuesta.importar";

/** Vista previa con la forma de la de ventas (013): `n` es la línea del archivo (la primera de datos es la 2); sin contenido. */
export interface VistaPreviaCompras {
  filas: Array<{ n: number; estado: "valida" | "error"; motivos: string[] }>;
  validas: number;
  conError: number;
}

/** Error del lector del SIRE (041) -> código de compras (plan 044, «Contratos»); nunca copia datos del archivo. */
function errorDeSire(e: ErrorDatosSire | ErrorPortalSire): ComprasError {
  if (e instanceof ErrorDatosSire) {
    const codigo: Partial<Record<ErrorDatosSire["detalle"], CodigoCompras>> = {
      respuesta_ajena: "archivo_ajeno",
      fila_invalida: "filas_con_errores",
      columna_no_soportada: "columna_sin_equivalente",
    };
    return new ComprasError(codigo[e.detalle] ?? "archivo_invalido", e.columna === undefined ? {} : { columna: e.columna });
  }
  return new ComprasError(e.detalle === "encabezado" ? "columnas_faltantes" : "archivo_invalido");
}

/**
 * El archivo de compras del SIRE (TXT, o ZIP con ese TXT) leído con `leerArchivoCompras` de `sire-archivo`, la misma función que usa
 * el worker al procesar el trabajo (R-3): detección, tope descomprimido y de filas, mapeo con el RUC del cliente y el periodo de la
 * ruta, y la validación de cada fila del persistidor. Compras no tiene formato provisional: xlsx, CSV, vacío o el TXT de ventas son
 * `archivo_invalido` o `columnas_faltantes`. `n` = línea del archivo.
 */
function leerArchivo(cuerpo: unknown, esperado: { ruc: string; periodo: string }): VistaPreviaCompras["filas"] {
  if (!(cuerpo instanceof Uint8Array)) throw new ComprasError("archivo_invalido");
  try {
    return leerArchivoCompras(cuerpo, esperado).map(({ n, valida }) =>
      valida ? { n, estado: "valida", motivos: [] } : { n, estado: "error", motivos: ["fila_invalida"] },
    );
  } catch (e) {
    if (e instanceof ErrorArchivoDemasiadoGrande) throw new ComprasError("propuesta_demasiado_grande");
    if (e instanceof ErrorDatosSire || e instanceof ErrorPortalSire) throw errorDeSire(e);
    throw e;
  }
}

/**
 * Cliente del alcance (404; con `escritura`, archivado 409), estado del periodo de compras (`generado` 409; `revisado` sin
 * `sire.aprobar_generar` 403, 014 D-9) y el RUC del cliente: lo que cada fila del archivo debe traer.
 */
async function exigirImportable(
  tx: Tx,
  clienteId: string,
  periodo: string,
  alcance: Alcance,
  permisos: ReadonlySet<string>,
  escritura: boolean,
): Promise<string> {
  await exigirCliente(tx, clienteId, alcance, escritura);
  const { estado } = await leerEstadoPeriodo(tx, clienteId, periodo);
  const r = escrituraEnPeriodo(estado, [...permisos]);
  if (!r.ok) throw new ComprasError(r.codigo);
  const cliente = await leerClienteDto(tx, clienteId);
  if (cliente === null) throw new AccesoError("no_encontrado");
  return cliente.ruc;
}

/**
 * «Importar propuesta» de compras con el archivo real del SIRE (spec 044, A3, A4, A6; RF-060 «o importarla»). El archivo llega
 * crudo (`Buffer`, ≤ 8 MB, analizado en `crearApp`) y nada de él va a logs ni a la respuesta.
 *  - `vistaPrevia` valida y no escribe nada (ni BD, ni storage, ni cola).
 *  - `confirmar` revalida, guarda el archivo tal cual en `importaciones/{tenant}/{cliente}/{uuid}` y encola
 *    `sire.propuesta.importar` `{ periodo, libro: "compras", objeto }`: el worker lo persiste con el mismo persistidor que la
 *    descarga (P-2) y borra el objeto. El backend no escribe compras ni llama a SUNAT.
 */
@Injectable()
export class ImportarPropuestaComprasService {
  constructor(
    @Inject(DB) private readonly db: Pick<ContappDb, "withTenant">,
    @Inject(Encolador) private readonly encolador: Encolador,
    @Inject(STORAGE) private readonly storage: StorageProvider,
  ) {}

  async vistaPrevia(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<VistaPreviaCompras> {
    const periodo = periodoSinFuturoDe(periodoCrudo);
    const ruc = await this.db.withTenant(contextoDe(sesion), (tx) =>
      exigirImportable(tx, clienteId, periodo, alcance, permisos, false),
    );
    // Una celda ilegible para el lector rechaza el archivo entero (como la descarga de 041); lo que el persistidor del trabajo
    // rechazaría (serie, documento, fecha, montos fuera de NUMERIC(14,2)…) sale aquí como error de su fila.
    const filas = leerArchivo(cuerpo, { ruc, periodo });
    const validas = filas.filter((f) => f.estado === "valida").length;
    return { filas, validas, conError: filas.length - validas };
  }

  async confirmar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteCrudo: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<{ trabajoId: string }> {
    const periodo = periodoSinFuturoDe(periodoCrudo);
    // La guarda de alcance acepta el UUID en cualquier grafía; la ruta del objeto y la clave de dedupe van en minúsculas.
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    const ruc = await this.db.withTenant(ctx, (tx) => exigirImportable(tx, clienteId, periodo, alcance, permisos, true));
    // Todo o nada (como ventas): una fila que el trabajo rechazaría y no se guarda ni se encola nada.
    if (leerArchivo(cuerpo, { ruc, periodo }).some((f) => f.estado === "error")) throw new ComprasError("filas_con_errores");

    const objeto = rutaImportacion(ctx.tenantId, clienteId, randomUUID());
    await this.storage.guardar(objeto, cuerpo as Uint8Array);
    try {
      const r = await this.encolador.encolarCon(
        ctx,
        { tipo: TIPO, clienteId, parametros: { periodo, libro: "compras", objeto }, prioridad: "interactivo", creadoPor: ctx.userId },
        // Lo mismo, en la transacción del encolado: el periodo pudo generarse o el cliente archivarse mientras se guardaba.
        async (tx) => {
          await exigirImportable(tx, clienteId, periodo, alcance, permisos, true);
        },
        // A7: la auditoría va en la misma transacción que el trabajo (`datos = {periodo, trabajoId}`); el objeto es único, así que
        // el trabajo siempre es nuevo.
        async (tx, resultado) => {
          if (resultado.nuevo) await auditarImportacionCompras(tx, { clienteId, periodo, trabajoId: resultado.trabajo.id });
        },
      );
      return { trabajoId: r.trabajo.id };
    } catch (e) {
      // Sin trabajo no hay quién lo borre: el objeto no queda huérfano (sin caducidad, P-8: un corte aquí lo cubre la purga de 037 al eliminar el cliente).
      await this.storage.eliminar(objeto).catch(() => undefined);
      throw e;
    }
  }
}
