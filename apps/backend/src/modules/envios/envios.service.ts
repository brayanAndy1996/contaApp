import { Inject, Injectable } from "@nestjs/common";
import {
  avisosMonedaDeArchivos,
  confirmarEnvio,
  erroresDeEnvio,
  leerClienteDto,
  leerConfirmacionEnvio,
  leerEnvio,
  leerEstadoCredenciales,
  leerVersion,
  listarEnvios,
  prepararEnvio,
  type Alcance,
  type ContappDb,
  type EnvioSireFila,
  type LibroEnvioSire,
  type Tx,
} from "@contapp/db";
import {
  confirmarEnvioSchema,
  prepararEnvioSchema,
  type ConfirmarEnvioRespuestaDto,
  type EnvioDetalleDto,
  type EnvioVistaDto,
  type OperacionEnvio,
  type PrepararEnvioRespuestaDto,
} from "@contapp/shared";
import { ArchivoNoEncontradoError, RutaStorageError, rutaReporteEnvio, type StorageProvider } from "@contapp/storage";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { exigirCliente, idDe, periodoDe } from "../compras/apoyo.js";
import { autoresDe } from "../compras/autor.js";
import { STORAGE } from "../storage/storage.module.js";
import { Encolador } from "../trabajos/encolador.js";
import { ESCRITURA_SIRE_GLOBAL } from "./escritura-global.js";
import { EnviosError, traducirEnvios } from "./errores.js";
import { aEnvioVista, aResumenEnvio } from "./vistas.js";

const PERMISO_ENVIAR = "sire.enviar";

/** Tipo de trabajo que encola `confirmar` según la operación (catálogo de la cola, 032). */
const TIPO_TRABAJO: Record<OperacionEnvio, string> = {
  reemplazar: "sire.reemplazo.enviar",
  aceptar: "sire.propuesta.aceptar",
  preliminar: "sire.preliminar.registrar",
};
/** D-7: «Verificar» reutiliza el seguimiento del ticket. */
const TIPO_CONSULTA = "sire.ticket.consultar";
/** Estados desde los que se puede pedir «Verificar en SUNAT» / «Consultar de nuevo» (plan HTTP, D-7). */
const VERIFICABLES: readonly string[] = ["incierto", "sin_respuesta", "estado_desconocido"];

/** El reporte de errores del envío (P-8), tal como lo guardó el worker. */
export interface ReporteDescargable {
  nombre: string;
  bytes: Uint8Array;
}

/**
 * Envío a SUNAT (spec 032): preparar, confirmar, verificar, historial, detalle y reporte. Toda consulta va dentro de `withTenant`. El
 * backend NUNCA llama a SUNAT ni toca la clave SOL ni el token: confirmar y verificar solo encolan (el trabajo y el cambio de estado
 * van en la MISMA transacción) y el worker hace el resto. Las escrituras de BD pasan solo por las funciones acotadas de 0106
 * (`@contapp/db/envios`), que validan R-1, R-2, R-4, R-5 y auditan (D-1). Los errores salen como códigos sin eco de la BD ni de SUNAT.
 */
@Injectable()
export class EnviosService {
  constructor(
    @Inject(DB) private readonly db: Pick<ContappDb, "withTenant">,
    @Inject(Encolador) private readonly encolador: Encolador,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(ESCRITURA_SIRE_GLOBAL) private readonly escrituraGlobal: boolean,
  ) {}

  /** D-30 (R-4, CA-3): con `SIRE_ESCRITURA=off` en el entorno del backend no se prepara ni se confirma, aunque el estudio la tenga encendida. */
  private exigirEscrituraGlobal(): void {
    if (!this.escrituraGlobal) throw new EnviosError("escritura_apagada");
  }

  /** 403 sin `sire.enviar`; va DESPUÉS de `ClienteScopeGuard` (quien no ve al cliente recibe el 404, 012b D9). */
  private exigirPermiso(permisos: ReadonlySet<string>): void {
    if (!permisos.has(PERMISO_ENVIAR)) throw new AccesoError("permiso_denegado");
  }

  /**
   * R-5 (1): 200 con el resumen y un `confirmacionId` de un solo uso (5 min) ligado a usuario, versión y SHA-256. Solo crea la
   * confirmación (y su auditoría `envio.preparado`, dentro de la función de BD): ni envío, ni trabajo, ni cambio de estado. Orden:
   * 403 → 400 → 404 (cliente, versión ajena) → 409 `cliente_archivado`, `escritura_apagada`, `envio_en_curso`, `version_no_vigente`,
   * `formato_no_oficial`, `periodo_no_generado`, `hay_cambios_pendientes`, `sin_ticket_sin_errores` (decide la función de BD).
   */
  async preparar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
    cuerpo: unknown,
  ): Promise<PrepararEnvioRespuestaDto> {
    this.exigirPermiso(permisos);
    const periodo = periodoDe(periodoCrudo);
    const v = prepararEnvioSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const clienteId = clienteCrudo.toLowerCase();
    const versionId = v.data.versionId.toLowerCase();
    try {
      return await this.db.withTenant(contextoDe(sesion), async (tx) => {
        await exigirCliente(tx, clienteId, alcance, false);
        this.exigirEscrituraGlobal();
        const id = await prepararEnvio(tx, { clienteId, periodo, libro, operacion: v.data.operacion, archivoId: versionId });
        const confirmacion = await leerConfirmacionEnvio(tx, id);
        const version = await leerVersion(tx, versionId, { clienteId, periodo, libro });
        const cliente = await leerClienteDto(tx, clienteId);
        if (confirmacion === null || version === null || cliente === null) throw new AccesoError("no_encontrado");
        const moneda = await avisosMonedaDeArchivos(tx, [versionId]);
        return {
          confirmacionId: confirmacion.id,
          expiraEn: confirmacion.expiraEn.toISOString(),
          resumen: aResumenEnvio(cliente, version, v.data.operacion, moneda.get(versionId)),
        };
      });
    } catch (e) {
      throw traducirEnvios(e);
    }
  }

  /**
   * R-5 (2), CA-1, CA-8: consume la confirmación, crea el envío `pendiente` y encola su trabajo `{ envioId }` en UNA transacción
   * (un fallo no consume la confirmación ni deja un envío sin trabajo). Cualquier fallo de las precondiciones (R-1, R-2, R-4, 5 min,
   * usuario, SHA-256 y periodo escrito) lo decide `envio_sire_confirmar` bajo bloqueo, así que dos `confirmar` a la vez dejan uno solo.
   * Antes de eso, que la confirmación sea de ESTE cliente, periodo y libro (404) y que el cliente tenga la credencial de la API lista
   * (409 `credencial_no_configurada` / `credencial_invalida`).
   */
  async confirmar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
    cuerpo: unknown,
  ): Promise<ConfirmarEnvioRespuestaDto> {
    this.exigirPermiso(permisos);
    const periodo = periodoDe(periodoCrudo);
    const v = confirmarEnvioSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    // El tipo y los parámetros dependen del envío que crea `confirmarEnvio`: se completan en `antes`, antes de que `encolarCon` encole.
    const entrada = { tipo: "", clienteId, parametros: {} as unknown, prioridad: "interactivo" as const, creadoPor: ctx.userId };
    let envioId = "";
    try {
      const r = await this.encolador.encolarCon(ctx, entrada, async (tx) => {
        await exigirCliente(tx, clienteId, alcance, false);
        this.exigirEscrituraGlobal();
        const conf = await leerConfirmacionEnvio(tx, v.data.confirmacionId.toLowerCase());
        if (conf === null || conf.clienteId !== clienteId || conf.periodo !== periodo || conf.libro !== libro) {
          throw new AccesoError("no_encontrado");
        }
        envioId = await confirmarEnvio(tx, {
          confirmacionId: conf.id,
          sha256: Buffer.from(v.data.sha256Zip, "hex"),
          periodoEscrito: v.data.periodoEscrito,
        });
        await exigirCredencialApi(tx, clienteId);
        entrada.tipo = TIPO_TRABAJO[conf.operacion];
        entrada.parametros = { envioId };
      });
      return { envioId, jobId: r.trabajo.id };
    } catch (e) {
      throw traducirEnvios(e);
    }
  }

  /**
   * «Verificar en SUNAT» / «Consultar de nuevo» (CA-5, D-7): encola `sire.ticket.consultar` `{ envioId }` para un envío `incierto`,
   * `sin_respuesta` o `estado_desconocido` (otro estado: 409 `estado_no_verificable`). El backend no cambia el estado del envío. Dos
   * pulsaciones con el trabajo vivo devuelven el mismo `jobId` (008 D8). No mira la bandera: el seguimiento no escribe en SUNAT (D-21).
   */
  async verificar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
    envioCrudo: string,
  ): Promise<ConfirmarEnvioRespuestaDto> {
    this.exigirPermiso(permisos);
    const periodo = periodoDe(periodoCrudo);
    const envioId = idDe(envioCrudo).toLowerCase();
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    const r = await this.encolador.encolarCon(
      ctx,
      { tipo: TIPO_CONSULTA, clienteId, parametros: { envioId }, prioridad: "interactivo", creadoPor: ctx.userId },
      async (tx) => {
        await exigirCliente(tx, clienteId, alcance, false);
        const e = await envioDeLaRuta(tx, envioId, clienteId, periodo, libro);
        if (!VERIFICABLES.includes(e.estado)) throw new EnviosError("estado_no_verificable");
      },
    );
    return { envioId, jobId: r.trabajo.id };
  }

  /** Historial del (cliente, periodo, libro), el más reciente primero (también de un cliente archivado). */
  listar(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
  ): Promise<EnvioVistaDto[]> {
    const periodo = periodoDe(periodoCrudo);
    const clienteId = clienteCrudo.toLowerCase();
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const filas = await listarEnvios(tx, { clienteId, periodo, libro });
      const versiones = await versionesDe(tx, filas, { clienteId, periodo, libro });
      const autores = await autoresDe(tx, filas.map((f) => f.creadoPor));
      const moneda = await avisosMonedaDeArchivos(tx, [...versiones.keys()]);
      return filas.map((f) =>
        aEnvioVista(
          f,
          f.archivoId === null ? null : (versiones.get(f.archivoId) ?? null),
          autores,
          f.archivoId === null ? undefined : moneda.get(f.archivoId),
        ),
      );
    });
  }

  /** El envío con hasta 200 errores de SUNAT (R-8) y si su reporte (P-8) está en el almacenamiento del estudio. */
  async detalle(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
    envioCrudo: string,
  ): Promise<EnvioDetalleDto> {
    const periodo = periodoDe(periodoCrudo);
    const envioId = idDe(envioCrudo).toLowerCase();
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    const leido = await this.db.withTenant(ctx, async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const f = await envioDeLaRuta(tx, envioId, clienteId, periodo, libro);
      const versiones = await versionesDe(tx, [f], { clienteId, periodo, libro });
      const autores = await autoresDe(tx, [f.creadoPor]);
      const { errores, total } = await erroresDeEnvio(tx, f.id);
      const moneda = await avisosMonedaDeArchivos(tx, [...versiones.keys()]);
      return {
        vista: aEnvioVista(
          f,
          f.archivoId === null ? null : (versiones.get(f.archivoId) ?? null),
          autores,
          f.archivoId === null ? undefined : moneda.get(f.archivoId),
        ),
        errores: errores.map((e) => ({ cod: e.cod, mensaje: e.mensaje, linea: e.linea })),
        omitidos: Math.max(0, total - errores.length),
      };
    });
    const hayReporte = (await this.leerReporte(ctx.tenantId, clienteId, envioId)) !== null;
    return { ...leido.vista, errores: leido.errores, erroresOmitidos: leido.omitidos, hayReporte };
  }

  /** El reporte de errores del envío como adjunto; sin reporte, o con un envío ajeno o inexistente, 404 sin bytes. */
  async reporte(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteCrudo: string,
    periodoCrudo: string,
    libro: LibroEnvioSire,
    envioCrudo: string,
  ): Promise<ReporteDescargable> {
    const periodo = periodoDe(periodoCrudo);
    const envioId = idDe(envioCrudo).toLowerCase();
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    await this.db.withTenant(ctx, async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      await envioDeLaRuta(tx, envioId, clienteId, periodo, libro);
    });
    const bytes = await this.leerReporte(ctx.tenantId, clienteId, envioId);
    if (bytes === null) throw new AccesoError("no_encontrado");
    return { nombre: `reporte-envio-${envioId}.zip`, bytes };
  }

  /** La clave sale solo de tres uuid ya validados (D-10); `null` si no hay reporte. */
  private async leerReporte(tenantId: string, clienteId: string, envioId: string): Promise<Uint8Array | null> {
    try {
      return await this.storage.leer(rutaReporteEnvio(tenantId.toLowerCase(), clienteId, envioId));
    } catch (e) {
      if (e instanceof ArchivoNoEncontradoError || e instanceof RutaStorageError) return null;
      throw e;
    }
  }
}

/** El envío de la ruta: de ESTE cliente, periodo y libro del estudio; si no, el mismo 404 que inexistente o ajeno (CA-12). */
async function envioDeLaRuta(
  tx: Tx,
  envioId: string,
  clienteId: string,
  periodo: string,
  libro: LibroEnvioSire,
): Promise<EnvioSireFila> {
  const e = await leerEnvio(tx, envioId);
  if (e === null || e.clienteId !== clienteId || e.periodo !== periodo || e.libro !== libro) throw new AccesoError("no_encontrado");
  return e;
}

/** Número de versión de los archivos de los envíos (una lectura por versión distinta). */
async function versionesDe(
  tx: Tx,
  filas: readonly EnvioSireFila[],
  serie: { clienteId: string; periodo: string; libro: LibroEnvioSire },
): Promise<Map<string, number>> {
  const salida = new Map<string, number>();
  for (const id of new Set(filas.flatMap((f) => (f.archivoId === null ? [] : [f.archivoId])))) {
    const v = await leerVersion(tx, id, serie);
    if (v !== null) salida.set(id, v.version);
  }
  return salida;
}

/** Subir a SUNAT usa la credencial de la API (no la clave SOL): sin ella 409 `credencial_no_configurada`; marcada inválida, 409 `credencial_invalida`. */
async function exigirCredencialApi(tx: Tx, clienteId: string): Promise<void> {
  const api = (await leerEstadoCredenciales(tx, clienteId)).find((f) => f.tipo === "sire_api");
  if (api === undefined) throw new AccesoError("credencial_no_configurada");
  if (api.estado === "invalida") throw new EnviosError("credencial_invalida");
}
