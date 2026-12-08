// Catálogo de tipos de trabajo (plan 008, D7). Cada tipo declara cola, canal, credencial, permiso,
// si es idempotente y el esquema zod de sus parámetros. Falla cerrado: lo no registrado no existe.
import {
  periodoProrrataSchema,
  PERMISOS,
  ROLES,
  PERMISOS_POR_ROL,
  type Permiso,
} from "@contapp/shared";
import { z, type ZodType } from "zod";
import { TipoDesconocidoError, TipoInvalidoError } from "./errores.js";
import {
  CANALES,
  COLAS,
  type Canal,
  type CredencialRequerida,
  type NombreCola,
} from "./tipos.js";

export interface DefinicionTrabajo<P = unknown> {
  tipo: string;
  cola: NombreCola;
  canal: Canal;
  credencial: CredencialRequerida;
  permiso: Permiso | null;
  idempotente: boolean;
  parametros: ZodType<P>;
}

/** Igual que el CHECK de `job_registro.tipo`. */
const TIPO_VALIDO = /^[a-z]+(\.[a-z_]+)+$/;

const registro = new Map<string, DefinicionTrabajo>();

function valida(def: DefinicionTrabajo<unknown>): boolean {
  return (
    typeof def === "object" &&
    def !== null &&
    typeof def.tipo === "string" &&
    TIPO_VALIDO.test(def.tipo) &&
    (COLAS as readonly string[]).includes(def.cola) &&
    (CANALES as readonly string[]).includes(def.canal) &&
    (def.credencial === null ||
      def.credencial === "sol" ||
      def.credencial === "sire_api") &&
    (def.permiso === null ||
      (PERMISOS as readonly string[]).includes(def.permiso)) &&
    typeof def.idempotente === "boolean" &&
    typeof def.parametros?.safeParse === "function"
  );
}

const mismaForma = (a: DefinicionTrabajo, b: DefinicionTrabajo): boolean =>
  a.cola === b.cola &&
  a.canal === b.canal &&
  a.credencial === b.credencial &&
  a.permiso === b.permiso &&
  a.idempotente === b.idempotente;

/**
 * Registra un tipo. Rechaza (TipoInvalidoError) una definición mal formada o que cambie la cola,
 * el canal, la credencial, el permiso o la idempotencia de un tipo ya registrado.
 */
export function registrarTipo<P>(def: DefinicionTrabajo<P>): void {
  const d = def as DefinicionTrabajo<unknown>;
  if (!valida(d)) throw new TipoInvalidoError();
  const previo = registro.get(d.tipo);
  if (previo !== undefined && !mismaForma(previo, d)) {
    throw new TipoInvalidoError();
  }
  registro.set(d.tipo, Object.freeze({ ...d }));
}

/** Definición registrada; un tipo desconocido lanza TipoDesconocidoError (también "constructor" y afines). */
export function definicionDe(tipo: string): DefinicionTrabajo {
  const d = typeof tipo === "string" ? registro.get(tipo) : undefined;
  if (d === undefined) throw new TipoDesconocidoError();
  return d;
}

/**
 * Roles de SISTEMA (PERMISOS_POR_ROL) que tienen el permiso del tipo, o null si el tipo no exige permiso. Solo informativo (catálogo y
 * pruebas): no decide acceso. El despachador revalida con `def.permiso` contra los permisos efectivos de la membresía (spec 030, T17a).
 */
export function rolesPermitidos(permiso: Permiso | null): string[] | null {
  return permiso === null
    ? null
    : ROLES.filter((r) => PERMISOS_POR_ROL[r].has(permiso));
}

const parametrosVacios = z.object({}).strict();

/** Spec 007b: consulta de datos del RUC tras el alta o la importación (cola `xml`, sin lock por RUC). */
export const CLIENTE_CONSULTAR_RUC: DefinicionTrabajo<Record<string, never>> = {
  tipo: "cliente.consultar_ruc",
  cola: "xml",
  canal: "ninguno",
  credencial: null,
  permiso: "clientes.crear",
  idempotente: true,
  parametros: parametrosVacios as ZodType<Record<string, never>>,
};

/**
 * Spec 007b: verificar la clave SOL / la credencial SIRE. `credencial: null` es deliberado: el despachador
 * cancela con `credencial_invalida` todo tipo cuyo sobre esté inválido, y verificar debe poder correr
 * justo en ese estado. El procesador lee el sobre por su cuenta.
 */
export const CREDENCIAL_VERIFICAR_SOL: DefinicionTrabajo<
  Record<string, never>
> = {
  tipo: "credencial.verificar_sol",
  cola: "sol",
  canal: "sol",
  credencial: null,
  permiso: "credenciales.editar",
  idempotente: true,
  parametros: parametrosVacios as ZodType<Record<string, never>>,
};

export const CREDENCIAL_VERIFICAR_SIRE: DefinicionTrabajo<
  Record<string, never>
> = {
  tipo: "credencial.verificar_sire",
  cola: "sire",
  canal: "sire",
  credencial: null,
  permiso: "credenciales.editar",
  idempotente: true,
  parametros: parametrosVacios as ZodType<Record<string, never>>,
};

const HUSO_LIMA_MS = 5 * 60 * 60 * 1000;
const PERIODO_AAAAMM = /^\d{4}(0[1-9]|1[0-2])$/;

/** Mes en curso (hora de Lima, UTC-5) como AAAAMM; se evalúa en cada validación, no al cargar el módulo. */
function periodoEnCurso(): string {
  const ahora = new Date(Date.now() - HUSO_LIMA_MS);
  return `${ahora.getUTCFullYear()}${String(ahora.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Periodo AAAAMM con mes 01-12 y sin futuro: no posterior al mes en curso (el mes en curso sí vale). */
const periodoSireSchema = z
  .string()
  .regex(PERIODO_AAAAMM)
  .refine((p) => p <= periodoEnCurso());

export interface ParametrosDescargarPropuesta {
  periodo: string;
  libro: "compras" | "ventas";
}

/**
 * Spec 013 (D2): descarga de la propuesta mensual del SIRE (cola y canal `sire`, credencial `sire_api`).
 * Los parámetros son estrictos: no hay dónde llevar un secreto, un cliente ni un estudio en el payload.
 * 014 reutiliza el mismo tipo con `libro: "compras"`.
 */
export const SIRE_PROPUESTA_DESCARGAR: DefinicionTrabajo<ParametrosDescargarPropuesta> =
  {
    tipo: "sire.propuesta.descargar",
    cola: "sire",
    canal: "sire",
    credencial: "sire_api",
    permiso: "sire.descargar",
    idempotente: true,
    parametros: z
      .object({
        periodo: periodoSireSchema,
        libro: z.enum(["compras", "ventas"]),
      })
      .strict(),
  };

export interface ParametrosImportarPropuesta {
  periodo: string;
  libro: "compras";
  objeto: string;
}

const UUID_MIN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** La ruta del área temporal de `@contapp/storage` (`rutaImportacion`): `importaciones/{tenant}/{cliente}/{uuid}`, sin extensión. */
const RE_OBJETO_IMPORTACION = new RegExp(`^importaciones/${UUID_MIN}/${UUID_MIN}/${UUID_MIN}$`);

/**
 * Spec 044 (A3, P-2): procesa el archivo del SIRE que el contador subió en «Importar propuesta» de compras con el mismo persistidor
 * que `sire.propuesta.descargar`. Cola `sire` (como la descarga), sin canal ni credencial: no habla con SUNAT. Parámetros estrictos
 * `{periodo, libro: "compras", objeto}`: el cliente sale del trabajo; `objeto` es solo la ruta del almacenamiento (el contenido nunca
 * viaja por la cola) y el worker comprueba que el estudio y el cliente de la ruta sean los del trabajo.
 */
export const SIRE_PROPUESTA_IMPORTAR: DefinicionTrabajo<ParametrosImportarPropuesta> = {
  tipo: "sire.propuesta.importar",
  cola: "sire",
  canal: "ninguno",
  credencial: null,
  permiso: "sire.descargar",
  idempotente: true,
  parametros: z
    .object({
      periodo: periodoSireSchema,
      libro: z.literal("compras"),
      objeto: z.string().regex(RE_OBJETO_IMPORTACION),
    })
    .strict(),
};

/** Lote de `xml.obtener`: de 1 a 100 compras. */
export const TOPE_LOTE_XML = 100;

export interface ParametrosObtenerXml {
  periodo: string;
  compraIds: string[];
}

/**
 * Spec 016 (D-7, P-7): obtención del XML de un lote de compras de un periodo (cola `xml`, sin canal ni credencial mientras
 * solo exista el mock; el proveedor real fija las suyas). Los parámetros son estrictos y canónicos: de 1 a 100 uuid únicos
 * y en orden ascendente (el dedupe de 008 trata igual el mismo lote); lo desordenado o repetido se rechaza, no se normaliza.
 */
export const XML_OBTENER: DefinicionTrabajo<ParametrosObtenerXml> = {
  tipo: "xml.obtener",
  cola: "xml",
  canal: "ninguno",
  credencial: null,
  permiso: "sire.clasificar",
  idempotente: true,
  parametros: z
    .object({
      periodo: z.string().regex(PERIODO_AAAAMM),
      compraIds: z
        .array(z.uuid())
        .min(1)
        .max(TOPE_LOTE_XML)
        .refine((ids) => ids.every((id, i) => i === 0 || (ids[i - 1] as string) < id)),
    })
    .strict(),
};

export interface ParametrosGenerarArchivo {
  periodo: string;
  libro: "compras" | "ventas";
  estadoVisto: "abierto" | "revisado";
  huella: string;
}

/**
 * Spec 012b (D2, D4, D6): generación del TXT/ZIP del reemplazo SIRE de un periodo y libro (cola `archivos`, sin canal ni
 * credencial). Parámetros estrictos: el estado que vio quien pide (nunca `generado`) y la huella del previo (sha256 hex en
 * minúscula). El entorno (provisional o no) y el formato los decide el worker, nunca el payload. Dos clics con el mismo
 * previo comparten clave de deduplicación de 008.
 */
export const ARCHIVO_GENERAR: DefinicionTrabajo<ParametrosGenerarArchivo> = {
  tipo: "archivo.generar",
  cola: "archivos",
  canal: "ninguno",
  credencial: null,
  permiso: "sire.aprobar_generar",
  idempotente: true,
  parametros: z
    .object({
      periodo: z.string().regex(PERIODO_AAAAMM),
      libro: z.enum(["compras", "ventas"]),
      estadoVisto: z.enum(["abierto", "revisado"]),
      huella: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
};

/**
 * Spec 023 (D-5, D-6, P-1): captura del buzón SOL de un cliente (cola y canal `sol`, credencial `sol`). Parámetros `{}`
 * estrictos: no hay dónde llevar una clave ni un cliente. Dos revisar del mismo cliente comparten clave de dedupe de 008,
 * sea cual sea su origen (usuario o programador). Permiso `buzon.ver`: lo tiene también el rol Lectura.
 */
export const SOL_BUZON_REVISAR: DefinicionTrabajo<Record<string, never>> = {
  tipo: "sol.buzon.revisar",
  cola: "sol",
  canal: "sol",
  credencial: "sol",
  permiso: "buzon.ver",
  idempotente: true,
  parametros: parametrosVacios as ZodType<Record<string, never>>,
};

export interface ParametrosAbrirMensaje {
  mensajeId: string;
}

/**
 * Spec 023 (D-5, D-6, P-1): obtención del contenido y los adjuntos de un mensaje del buzón (cola y canal `sol`). Parámetros
 * estrictos `{mensajeId}`: dedupe por mensaje. Permiso `buzon.marcar_leido`: abrir un mensaje lo marca leído en SUNAT, así
 * que el rol Lectura no lo tiene.
 */
export const SOL_BUZON_ABRIR: DefinicionTrabajo<ParametrosAbrirMensaje> = {
  tipo: "sol.buzon.abrir",
  cola: "sol",
  canal: "sol",
  credencial: "sol",
  permiso: "buzon.marcar_leido",
  idempotente: true,
  parametros: z.object({ mensajeId: z.uuid() }).strict(),
};

export interface ParametrosImportarHistorial {
  importacionId: string;
}

/**
 * Spec 025 (D-1, D-2, D-10): importación del historial presentado en el SIRE (cola y canal `sire`, credencial `sire_api`,
 * permiso `reglas.gestionar`). Parámetros estrictos `{importacionId}`: los periodos y el cliente salen de la fila de la
 * importación, así que un payload forjado no amplía nada.
 */
export const REGLAS_HISTORIAL_IMPORTAR: DefinicionTrabajo<ParametrosImportarHistorial> = {
  tipo: "reglas.historial.importar",
  cola: "sire",
  canal: "sire",
  credencial: "sire_api",
  permiso: "reglas.gestionar",
  idempotente: true,
  parametros: z.object({ importacionId: z.uuid() }).strict(),
};

export interface ParametrosDescargarDeclaraciones {
  periodo: string;
}

/**
 * Spec 026 (D-3, D-5): obtención de las declaraciones del PDT 621 de la ventana de 12 meses que termina en `periodo`
 * (cola y canal `sol`, credencial `sol`: comparte el bloqueo por RUC de 008 con `sol.buzon.*`). Parámetros estrictos
 * `{periodo}`: el cliente sale del trabajo y la ventana, del periodo; no hay dónde llevar una clave ni otro cliente.
 * Dedupe por (tipo, cliente, periodo). Permiso `prorrata.gestionar`: Dueño, Administrador y Contador.
 */
export const SOL_DECLARACIONES_DESCARGAR: DefinicionTrabajo<ParametrosDescargarDeclaraciones> = {
  tipo: "sol.declaraciones.descargar",
  cola: "sol",
  canal: "sol",
  credencial: "sol",
  permiso: "prorrata.gestionar",
  idempotente: true,
  parametros: z.object({ periodo: periodoProrrataSchema }).strict(),
};

export interface ParametrosCruzarVentas {
  periodo: string;
}

/**
 * Spec 035 (D-3): cruce de las ventas del cliente con los emitidos que lista SOL. Comparte cola, canal y credencial con el
 * buzón y las declaraciones, así que el bloqueo por RUC de 008 los serializa. Parámetros estrictos `{periodo}`: el cliente
 * sale del trabajo; no hay dónde llevar un secreto ni datos de SOL. Dedupe de 008 por (tipo, cliente, periodo). Permiso
 * `sire.descargar` (P-5), como `sire.propuesta.descargar`.
 */
const DEFINICION_SOL_VENTAS_CRUZAR: DefinicionTrabajo<ParametrosCruzarVentas> = {
  tipo: "sol.ventas.cruzar",
  cola: "sol",
  canal: "sol",
  credencial: "sol",
  permiso: "sire.descargar",
  idempotente: true,
  parametros: z.object({ periodo: periodoProrrataSchema }).strict(),
};

export interface ParametrosReevaluarCompras {
  periodo: string;
}

/**
 * Spec 027 (R-12, CA-12): «Volver a evaluar» las compras vivas de un periodo abierto con el diccionario, el umbral y las
 * categorías vigentes (cola `xml` como `xml.obtener`; sin canal ni credencial: no habla con SUNAT, así que no usa el bloqueo
 * por RUC). Parámetros estrictos `{periodo}`: el cliente sale del trabajo y las compras, del periodo en el worker; no hay
 * dónde llevar un cliente, un secreto ni una lista de compras. Dedupe de 008 por (tipo, cliente, periodo).
 */
export const COMPRAS_REEVALUAR: DefinicionTrabajo<ParametrosReevaluarCompras> = {
  tipo: "compras.reevaluar",
  cola: "xml",
  canal: "ninguno",
  credencial: null,
  permiso: "sire.clasificar",
  idempotente: true,
  parametros: z.object({ periodo: z.string().regex(PERIODO_AAAAMM) }).strict(),
};

export interface ParametrosEnviarNotificacion {
  envioId: string;
}

/**
 * Spec 028 (R-1, R-9, U-16): envío de un correo de aviso, resumen o pendientes. Solo lo encola la BD (`encolar_correo_avisos`
 * y `crear_correo_resumenes`), así que no lleva permiso ni solicitante; sin canal ni credencial (no habla con SUNAT).
 * Parámetros estrictos `{envioId}`: el destinatario, el asunto y el contenido salen de la BD en el worker; no hay dónde
 * llevar un correo, un token ni un tenant. Dedupe de 008 por envío (el trabajo no tiene cliente).
 */
export const NOTIFICACION_ENVIAR: DefinicionTrabajo<ParametrosEnviarNotificacion> =
  {
    tipo: "notificacion.enviar",
    cola: "notificaciones",
    canal: "ninguno",
    credencial: null,
    permiso: null,
    idempotente: true,
    parametros: z.object({ envioId: z.uuid() }).strict(),
  };

export interface ParametrosEnvioSire {
  envioId: string;
}

/**
 * Spec 032 (R-3, R-4, R-6, P-7): envío a SUNAT y seguimiento del ticket. Los cuatro tipos van en la cola y el canal `sire`
 * (el bloqueo por RUC de 008 los serializa con las descargas), con credencial `sire_api` y permiso `sire.enviar`.
 * Parámetros estrictos `{envioId}`: cliente, periodo, libro, versión, nombre y SHA-256 del ZIP y operación salen de la fila
 * `envio_sire`; el payload no lleva secretos, ZIP ni otro cliente. Dedupe de 008 por (tipo, cliente, parámetros).
 * Las tres escrituras (`reemplazo.enviar`, `propuesta.aceptar`, `preliminar.registrar`) son `idempotente: false`: el
 * reconciliador NO las reencola tras un arriendo vencido (como máximo una vez, R-3). La consulta del ticket solo lee.
 */
const PARAMETROS_ENVIO_SIRE = z.object({ envioId: z.uuid() }).strict();
const definirEnvioSire = (tipo: string, idempotente: boolean): DefinicionTrabajo<ParametrosEnvioSire> => ({
  tipo,
  cola: "sire",
  canal: "sire",
  credencial: "sire_api",
  permiso: "sire.enviar",
  idempotente,
  parametros: PARAMETROS_ENVIO_SIRE,
});
const DEFINICION_SIRE_REEMPLAZO_ENVIAR = definirEnvioSire("sire.reemplazo.enviar", false);
const DEFINICION_SIRE_TICKET_CONSULTAR = definirEnvioSire("sire.ticket.consultar", true);
const DEFINICION_SIRE_PROPUESTA_ACEPTAR = definirEnvioSire("sire.propuesta.aceptar", false);
const DEFINICION_SIRE_PRELIMINAR_REGISTRAR = definirEnvioSire("sire.preliminar.registrar", false);

registrarTipo(CLIENTE_CONSULTAR_RUC);
registrarTipo(CREDENCIAL_VERIFICAR_SOL);
registrarTipo(CREDENCIAL_VERIFICAR_SIRE);
registrarTipo(SIRE_PROPUESTA_DESCARGAR);
registrarTipo(SIRE_PROPUESTA_IMPORTAR);
registrarTipo(XML_OBTENER);
registrarTipo(ARCHIVO_GENERAR);
registrarTipo(SOL_BUZON_REVISAR);
registrarTipo(SOL_BUZON_ABRIR);
registrarTipo(REGLAS_HISTORIAL_IMPORTAR);
registrarTipo(SOL_DECLARACIONES_DESCARGAR);
registrarTipo(DEFINICION_SOL_VENTAS_CRUZAR);
/** La definición registrada de `sol.ventas.cruzar` (la misma que devuelve `definicionDe`). */
export const SOL_VENTAS_CRUZAR = definicionDe(DEFINICION_SOL_VENTAS_CRUZAR.tipo) as DefinicionTrabajo<ParametrosCruzarVentas>;
registrarTipo(COMPRAS_REEVALUAR);
registrarTipo(NOTIFICACION_ENVIAR);
registrarTipo(DEFINICION_SIRE_REEMPLAZO_ENVIAR);
registrarTipo(DEFINICION_SIRE_TICKET_CONSULTAR);
registrarTipo(DEFINICION_SIRE_PROPUESTA_ACEPTAR);
registrarTipo(DEFINICION_SIRE_PRELIMINAR_REGISTRAR);
/** Las definiciones registradas de 032 (las mismas que devuelve `definicionDe`). */
export const SIRE_REEMPLAZO_ENVIAR = definicionDe(DEFINICION_SIRE_REEMPLAZO_ENVIAR.tipo) as DefinicionTrabajo<ParametrosEnvioSire>;
export const SIRE_TICKET_CONSULTAR = definicionDe(DEFINICION_SIRE_TICKET_CONSULTAR.tipo) as DefinicionTrabajo<ParametrosEnvioSire>;
export const SIRE_PROPUESTA_ACEPTAR = definicionDe(DEFINICION_SIRE_PROPUESTA_ACEPTAR.tipo) as DefinicionTrabajo<ParametrosEnvioSire>;
export const SIRE_PRELIMINAR_REGISTRAR = definicionDe(DEFINICION_SIRE_PRELIMINAR_REGISTRAR.tipo) as DefinicionTrabajo<ParametrosEnvioSire>;

/** Tipo de pruebas: solo existe con NODE_ENV=test (el worker le programa el comportamiento). */
export const PRUEBA_ECO: DefinicionTrabajo<{ n?: number; rango?: string }> = {
  tipo: "prueba.eco",
  cola: "sire",
  canal: "sire",
  credencial: null,
  permiso: "sire.descargar",
  idempotente: true,
  parametros: z.object({
    n: z.number().int().min(0).max(1_000_000).optional(),
    rango: z.string().max(64).optional(),
  }),
};

if (process.env.NODE_ENV === "test") registrarTipo(PRUEBA_ECO);
