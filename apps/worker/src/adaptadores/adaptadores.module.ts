// Selección de adaptadores por entorno (spec 009, D8/D15). Cada puerto de `@contapp/sunat` se crea según su variable
// (`SIRE_CLIENT`, `SOL_PORTAL`, `RUC_CLIENT`, `XML_PROVIDER`; ausente = `mock`). Hoy solo existe `mock`: cualquier otro
// valor es un error de arranque que nombra la variable y nunca imprime valores. 041: `SIRE_CLIENT=http` crea los adaptadores reales
// del SIRE (`HttpSireAuth` + `HttpSireApiClient`, URL fijas de SUNAT; ninguna variable las cambia); los otros tres siguen solo en `mock`. Con `NODE_ENV=production` y algún
// adaptador en `mock`, el arranque falla salvo `PERMITIR_ADAPTADORES_MOCK=1` (entonces avisa con un `warn`).
import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Redis } from "ioredis";
import {
  CorreoConfigInvalidaError,
  crearCorreo,
  type Correo,
} from "@contapp/correo";
import {
  HttpSireApiClient,
  HttpSireAuth,
  HttpSireEscritura,
  MockConsultaRuc,
  MockSireApiClient,
  MockSireAuth,
  MockSireEscritura,
  MockSolAuth,
  MockSolPortal,
  MockXmlProvider,
  type ConsultaRuc,
  type FormaEscrituraSire,
  type SireApiClient,
  type SireAuth,
  type SireEscritura,
  type SolAuth,
  type SolPortal,
  type XmlProvider,
} from "@contapp/sunat";
import { AlmacenTicketsRedis } from "../trabajos/token-sire/almacen-tickets-redis.js";
import { loggerConsola, registrar, type EventoLog, type LoggerTrabajos } from "../trabajos/registro.js";

type Entorno = Record<string, string | undefined>;

/** Error de configuración del worker (008); `trabajos.module.ts` lo reexporta con el mismo nombre. */
export class ConfiguracionTrabajosError extends Error {
  readonly codigo = "configuracion_trabajos";
}

/** Configuración de adaptadores inválida (variable con valor no soportado o guarda de producción). Sin valores. */
export class ConfiguracionAdaptadoresError extends ConfiguracionTrabajosError {
  readonly variable?: string;
  constructor(mensaje: string, variable?: string) {
    super(mensaje);
    this.name = "ConfiguracionAdaptadoresError";
    this.variable = variable;
  }
}

/** Redis y prefijo con que el cliente HTTP del SIRE guarda los tickets pendientes (041); solo se usan con `SIRE_CLIENT=http`. */
export interface OpcionesSireHttp {
  redis: ConstructorParameters<typeof AlmacenTicketsRedis>[0]["redis"];
  prefijo?: string;
}

/** Variables que eligen adaptador, en el orden en que se informan. */
export const VARIABLES_ADAPTADOR = [
  "SIRE_CLIENT",
  "SOL_PORTAL",
  "RUC_CLIENT",
  "XML_PROVIDER",
] as const;
type VariableAdaptador = (typeof VARIABLES_ADAPTADOR)[number];

/** Tokens de inyección de Nest de los 6 puertos (`SireAuth` y `SireApiClient` comparten `SIRE_CLIENT`; `SolAuth` y `SolPortal`, `SOL_PORTAL`). */
export const SIRE_AUTH = "SIRE_AUTH";
export const SIRE_API_CLIENT = "SIRE_API_CLIENT";
export const SOL_AUTH = "SOL_AUTH";
export const SOL_PORTAL = "SOL_PORTAL";
export const CONSULTA_RUC = "CONSULTA_RUC";
export const XML_PROVIDER = "XML_PROVIDER";
/** 028: puerto `Correo` (`CORREO_PROVIDER`) y origen de los enlaces de los correos (`APP_ORIGIN`). */
export const CORREO = "CORREO";
export const APP_ORIGIN = "APP_ORIGIN";
/** 032: puerto `SireEscritura` (`SIRE_ESCRITURA=off|mock|http`); con `off` el valor inyectado es `undefined` (R-4). */
export const SIRE_ESCRITURA = "SIRE_ESCRITURA";
/** Token del conjunto ya creado (y validado) de los 6 puertos. */
export const ADAPTADORES = "ADAPTADORES";

export interface Adaptadores {
  sireAuth: SireAuth;
  sireApiClient: SireApiClient;
  solAuth: SolAuth;
  solPortal: SolPortal;
  consultaRuc: ConsultaRuc;
  xmlProvider: XmlProvider;
  /** 032: `undefined` con `SIRE_ESCRITURA=off` (por defecto): el worker no tiene con qué escribir ante SUNAT. */
  sireEscritura?: SireEscritura;
}

/** Lo mínimo del log que usa la guarda (el `Logger` de Nest lo cumple). */
export interface LoggerAdaptadores {
  warn(mensaje: string): void;
}

/** `SIRE_CLIENT`: `mock` (por defecto) o `http`; cualquier otro valor falla nombrando la variable, nunca el valor. */
function modoSire(env: Entorno): "mock" | "http" {
  const valor = env.SIRE_CLIENT ?? "mock";
  if (valor !== "mock" && valor !== "http")
    throw new ConfiguracionAdaptadoresError("SIRE_CLIENT no soportado", "SIRE_CLIENT");
  return valor;
}

function soloMock(env: Entorno, variable: VariableAdaptador): void {
  if ((env[variable] ?? "mock") !== "mock")
    throw new ConfiguracionAdaptadoresError(`${variable} no soportado`, variable);
}

/** `SIRE_CLIENT=mock` (por defecto, 001 CA-8) o `http` (041: `HttpSireAuth`, host de seguridad fijo de SUNAT). */
export function sireAuthDesdeEntorno(env: Entorno): SireAuth {
  return modoSire(env) === "http" ? new HttpSireAuth() : new MockSireAuth();
}

/** Opciones de `sireEscrituraDesdeEntorno`: el logger de la forma (por defecto, JSON en consola) y un `fetch` (solo pruebas). */
export interface OpcionesSireEscritura {
  logger?: LoggerTrabajos;
  fetch?: typeof fetch;
}

/**
 * T21b (D-32): UNA línea `envio_forma_http` por escritura HTTP, para confirmar P-4 y CA-9 en el piloto: la operación, el código
 * HTTP de cada paso (`http_creacion`, `http_parche`, `http_aceptar`, `http_preliminar`; `null` = sin respuesta) y `ticket_origen`
 * (`cuerpo` | `cabecera` | `ninguno`). La forma solo trae enumerados y números: nunca token, cuerpo, URL, RUC, ticket ni archivo.
 */
export function eventoFormaEscritura(f: FormaEscrituraSire): EventoLog {
  const e: EventoLog = { evento: "envio_forma_http", operacion: f.operacion };
  for (const p of f.pasos) e[`http_${p.paso}`] = typeof p.http === "number" && Number.isInteger(p.http) ? p.http : null;
  e["ticket_origen"] = f.ticket;
  return e;
}

/**
 * Escritura ante SUNAT (032, P-6/R-4): variable propia `SIRE_ESCRITURA`, independiente de `SIRE_CLIENT`. Ausente u `off` →
 * `undefined` (no se construye el adaptador); `mock` → `MockSireEscritura`; `http` → `HttpSireEscritura` (URL fijas de SUNAT),
 * que deja en `logger` la forma de cada escritura (T21b). Otro valor falla nombrando la variable, nunca el valor.
 */
export function sireEscrituraDesdeEntorno(env: Entorno, o: OpcionesSireEscritura = {}): SireEscritura | undefined {
  const valor = env.SIRE_ESCRITURA ?? "off";
  if (valor === "off") return undefined;
  if (valor === "mock") return new MockSireEscritura();
  if (valor === "http") {
    const logger = o.logger ?? loggerConsola;
    return new HttpSireEscritura({
      observarForma: (f) => registrar(logger, "info", eventoFormaEscritura(f)),
      ...(o.fetch === undefined ? {} : { fetch: o.fetch }),
    });
  }
  throw new ConfiguracionAdaptadoresError("SIRE_ESCRITURA no soportado", "SIRE_ESCRITURA");
}

/**
 * T21b (D-32): `SIRE_ESCRITURA=http` exige `SIRE_CLIENT=http`. El token del envío lo pide el mismo `SireAuth` de la lectura: con
 * `mock` el worker mandaría a SUNAT un token falso y el envío quedaría incierto. Nombra las dos variables, nunca sus valores.
 */
function verificarEscrituraConLectura(env: Entorno): void {
  if (env.SIRE_ESCRITURA === "http" && modoSire(env) !== "http")
    throw new ConfiguracionAdaptadoresError(
      "SIRE_ESCRITURA real requiere SIRE_CLIENT real (el token del envío lo pide la lectura del SIRE)",
      "SIRE_ESCRITURA",
    );
}

/** `SIRE_ESCRITURA=mock` nunca arranca en producción (032 CA-13), ni con `PERMITIR_ADAPTADORES_MOCK=1`. */
function verificarEscrituraProduccion(env: Entorno): void {
  if (env.NODE_ENV === "production" && env.SIRE_ESCRITURA === "mock")
    throw new ConfiguracionAdaptadoresError(
      "SIRE_ESCRITURA=mock no se admite con NODE_ENV=production",
      "SIRE_ESCRITURA",
    );
}

/** Solo existe el adaptador `mock` (RUC_CLIENT=mock, 007b). */
export function consultaRucDesdeEntorno(env: Entorno): ConsultaRuc {
  soloMock(env, "RUC_CLIENT");
  return new MockConsultaRuc();
}

/** Solo existe el adaptador `mock` (SOL_PORTAL=mock, 007b). */
export function solAuthDesdeEntorno(env: Entorno): SolAuth {
  soloMock(env, "SOL_PORTAL");
  return new MockSolAuth();
}

/**
 * Buzón SOL (spec 023, D-2); comparte `SOL_PORTAL` con `SolAuth`. Solo `mock`, con `SOL_MOCK_LATENCIA_MS` opcional
 * (entero de ms). Un valor inválido falla nombrando la variable y sin imprimir el valor.
 */
export function solPortalDesdeEntorno(env: Entorno): SolPortal {
  soloMock(env, "SOL_PORTAL");
  const cruda = env.SOL_MOCK_LATENCIA_MS?.trim();
  let latenciaMs: number | undefined;
  if (cruda !== undefined && cruda !== "") {
    if (!/^\d{1,7}$/.test(cruda))
      throw new ConfiguracionAdaptadoresError(
        "SOL_MOCK_LATENCIA_MS inválido: se espera un entero de milisegundos",
        "SOL_MOCK_LATENCIA_MS",
      );
    latenciaMs = Number(cruda);
  }
  return new MockSolPortal(latenciaMs !== undefined ? { latenciaMs } : {});
}

/**
 * Cliente de la API del SIRE; comparte `SIRE_CLIENT` con `SireAuth`. Con `http` guarda los tickets pendientes en Redis
 * (`AlmacenTicketsRedis`); sin `opciones` no los guarda y el siguiente intento exporta de nuevo.
 */
export function sireApiClientDesdeEntorno(
  env: Entorno,
  opciones?: OpcionesSireHttp,
): SireApiClient {
  if (modoSire(env) !== "http") return new MockSireApiClient();
  return new HttpSireApiClient(
    opciones === undefined
      ? {}
      : { almacenTickets: new AlmacenTicketsRedis(opciones) },
  );
}

/** `XML_PROVIDER=mock` con `XML_FIXTURES_DIR` y `XML_MOCK_LATENCIA_MS` opcionales (D5, D6). Solo `mock`. */
export function xmlProviderDesdeEntorno(env: Entorno): XmlProvider {
  soloMock(env, "XML_PROVIDER");
  const dirFixtures = env.XML_FIXTURES_DIR?.trim();
  const crudaLatencia = env.XML_MOCK_LATENCIA_MS?.trim();
  let latenciaMs: number | undefined;
  if (crudaLatencia !== undefined && crudaLatencia !== "") {
    if (!/^\d{1,7}$/.test(crudaLatencia))
      throw new ConfiguracionAdaptadoresError(
        "XML_MOCK_LATENCIA_MS inválido: se espera un entero de milisegundos",
        "XML_MOCK_LATENCIA_MS",
      );
    latenciaMs = Number(crudaLatencia);
  }
  return new MockXmlProvider({
    ...(dirFixtures ? { dirFixtures } : {}),
    ...(latenciaMs !== undefined ? { latenciaMs } : {}),
  });
}

const vacio = (v: string | undefined): v is undefined | "" =>
  v === undefined || v.trim() === "";

/**
 * Puerto `Correo` de los avisos y el resumen (028). Misma validación que el backend (`leerEntorno`): `CORREO_PROVIDER` `consola`
 * (por defecto; no se admite en producción) o `smtp` con `SMTP_URL` y `CORREO_REMITENTE`. El error nombra la variable, nunca su valor.
 */
export function correoDesdeEntorno(env: Entorno): Correo {
  const provider = (env.CORREO_PROVIDER ?? "consola").trim().toLowerCase();
  const remitente = vacio(env.CORREO_REMITENTE)
    ? undefined
    : env.CORREO_REMITENTE.trim();
  if (provider === "consola") {
    if (env.NODE_ENV === "production")
      throw new ConfiguracionAdaptadoresError(
        "CORREO_PROVIDER no soportado en producción",
        "CORREO_PROVIDER",
      );
    return crearCorreo({ provider, remitente });
  }
  if (provider !== "smtp")
    throw new ConfiguracionAdaptadoresError(
      "CORREO_PROVIDER no soportado",
      "CORREO_PROVIDER",
    );
  try {
    return crearCorreo({
      provider,
      remitente,
      smtpUrl: vacio(env.SMTP_URL) ? undefined : env.SMTP_URL.trim(),
    });
  } catch (e) {
    // Solo el nombre de la variable que falta: el error del transporte puede traer el SMTP_URL.
    if (e instanceof CorreoConfigInvalidaError)
      throw new ConfiguracionAdaptadoresError(`${e.variable} inválido`, e.variable);
    throw new ConfiguracionAdaptadoresError("SMTP_URL inválido", "SMTP_URL");
  }
}

/** `APP_ORIGIN` de los enlaces de los correos (028): origen http(s) sin ruta ni barra final; por defecto el de desarrollo. */
export function appOriginDesdeEntorno(env: Entorno): string {
  if (vacio(env.APP_ORIGIN)) {
    if (env.NODE_ENV === "production")
      throw new ConfiguracionAdaptadoresError("APP_ORIGIN inválido", "APP_ORIGIN");
    return "http://localhost:3000";
  }
  const valor = env.APP_ORIGIN.trim();
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    throw new ConfiguracionAdaptadoresError("APP_ORIGIN inválido", "APP_ORIGIN");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== valor)
    throw new ConfiguracionAdaptadoresError("APP_ORIGIN inválido", "APP_ORIGIN");
  return valor;
}

/** Variables de adaptador que hoy resuelven a `mock` (ausente cuenta como `mock`). */
export function variablesEnMock(env: Entorno): VariableAdaptador[] {
  return VARIABLES_ADAPTADOR.filter((v) => (env[v] ?? "mock") === "mock");
}

/**
 * Guarda de producción (D15): con `NODE_ENV=production` y algún adaptador en `mock`, falla nombrando las variables;
 * con `PERMITIR_ADAPTADORES_MOCK=1` solo avisa. Fuera de producción no hace nada.
 */
export function verificarGuardaProduccion(
  env: Entorno,
  logger: LoggerAdaptadores,
): void {
  if (env.NODE_ENV !== "production") return;
  verificarEscrituraProduccion(env);
  const enMock = variablesEnMock(env);
  if (enMock.length === 0) return;
  if (env.PERMITIR_ADAPTADORES_MOCK === "1") {
    logger.warn(
      `Adaptadores en mock en producción (PERMITIR_ADAPTADORES_MOCK=1): ${enMock.join(", ")}`,
    );
    return;
  }
  throw new ConfiguracionAdaptadoresError(
    `Adaptadores en mock con NODE_ENV=production: ${enMock.join(", ")}. ` +
      "Configura adaptadores reales o fija PERMITIR_ADAPTADORES_MOCK=1.",
  );
}

/**
 * Crea los 6 puertos del entorno. Primero valida cada variable, luego la combinación `SIRE_ESCRITURA`/`SIRE_CLIENT` (T21b) y al
 * final la guarda de producción.
 */
export function crearAdaptadores(
  env: Entorno,
  logger: LoggerAdaptadores = new Logger("Adaptadores"),
  opciones?: OpcionesSireHttp,
): Adaptadores {
  const adaptadores: Adaptadores = {
    sireAuth: sireAuthDesdeEntorno(env),
    sireApiClient: sireApiClientDesdeEntorno(env, opciones),
    solAuth: solAuthDesdeEntorno(env),
    solPortal: solPortalDesdeEntorno(env),
    consultaRuc: consultaRucDesdeEntorno(env),
    xmlProvider: xmlProviderDesdeEntorno(env),
  };
  const sireEscritura = sireEscrituraDesdeEntorno(env);
  verificarEscrituraConLectura(env);
  if (sireEscritura !== undefined) adaptadores.sireEscritura = sireEscritura;
  verificarGuardaProduccion(env, logger);
  return adaptadores;
}

/** Token de la conexión Redis propia del módulo (solo existe con `SIRE_CLIENT=http`: guarda los tickets pendientes). */
export const REDIS_ADAPTADORES = "REDIS_ADAPTADORES";

/** Exporta los 6 puertos por token (D9: hoy solo los consume `TrabajosService`). Falla el arranque si el entorno es inválido. */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_ADAPTADORES,
      // Valida antes el valor de SIRE_CLIENT; la conexión (lazy: no habla con Redis hasta el primer comando) solo se abre con `http`.
      useFactory: (): Redis | undefined =>
        modoSire(process.env) === "http"
          ? new Redis(String(process.env.REDIS_URL), { lazyConnect: true })
          : undefined,
    },
    {
      provide: ADAPTADORES,
      useFactory: (redis: Redis | undefined) =>
        crearAdaptadores(
          process.env,
          undefined,
          redis === undefined ? undefined : { redis },
        ),
      inject: [REDIS_ADAPTADORES],
    },
    {
      provide: SIRE_AUTH,
      useFactory: (a: Adaptadores) => a.sireAuth,
      inject: [ADAPTADORES],
    },
    {
      provide: SIRE_API_CLIENT,
      useFactory: (a: Adaptadores) => a.sireApiClient,
      inject: [ADAPTADORES],
    },
    {
      provide: SOL_AUTH,
      useFactory: (a: Adaptadores) => a.solAuth,
      inject: [ADAPTADORES],
    },
    {
      provide: SOL_PORTAL,
      useFactory: (a: Adaptadores) => a.solPortal,
      inject: [ADAPTADORES],
    },
    {
      provide: CONSULTA_RUC,
      useFactory: (a: Adaptadores) => a.consultaRuc,
      inject: [ADAPTADORES],
    },
    {
      provide: XML_PROVIDER,
      useFactory: (a: Adaptadores) => a.xmlProvider,
      inject: [ADAPTADORES],
    },
    {
      provide: SIRE_ESCRITURA,
      useFactory: (a: Adaptadores) => a.sireEscritura,
      inject: [ADAPTADORES],
    },
    { provide: CORREO, useFactory: () => correoDesdeEntorno(process.env) },
    { provide: APP_ORIGIN, useFactory: () => appOriginDesdeEntorno(process.env) },
  ],
  exports: [
    ADAPTADORES,
    SIRE_AUTH,
    SIRE_API_CLIENT,
    SOL_AUTH,
    SOL_PORTAL,
    CONSULTA_RUC,
    XML_PROVIDER,
    SIRE_ESCRITURA,
    CORREO,
    APP_ORIGIN,
  ],
})
export class AdaptadoresModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS_ADAPTADORES) private readonly redis: Redis | undefined,
  ) {}

  onApplicationShutdown(): void {
    this.redis?.disconnect();
  }
}
