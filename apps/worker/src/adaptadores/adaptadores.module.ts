// Selección de adaptadores por entorno (spec 009, D8/D15). Cada puerto de `@contapp/sunat` se crea según su variable
// (`SIRE_CLIENT`, `SOL_PORTAL`, `RUC_CLIENT`, `XML_PROVIDER`; ausente = `mock`). Hoy solo existe `mock`: cualquier otro
// valor es un error de arranque que nombra la variable y nunca imprime valores. 041: `SIRE_CLIENT=http` crea los adaptadores reales
// del SIRE (`HttpSireAuth` + `HttpSireApiClient`, URL fijas de SUNAT; ninguna variable las cambia). 045: `SOL_PORTAL=playwright` crea
// `PlaywrightSolAuth` (login real en SOL) y un `PoolNavegador` perezoso; el PDT 621 y los emitidos rechazan con `no_disponible`. 046: el buzón es
// `PlaywrightSolPortal` (en producción solo con la puerta `SOL_PUERTA_BUZON`; sin ella, `no_disponible` y un aviso).
// RUC y XML siguen solo en `mock`. Con `NODE_ENV=production` y algún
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
  MockSolEmitidos,
  MockSolPortal,
  MockXmlProvider,
  type ConsultaRuc,
  type FormaEscrituraSire,
  type FormaExitoSire,
  type FormaRechazoSire,
  type SireApiClient,
  type SireAuth,
  type SireEscritura,
  type CredencialSol,
  type SolAuth,
  type SolEmitidos,
  type SolPortal,
  type XmlProvider,
} from "@contapp/sunat";
import {
  ErrorConfiguracionSol,
  ErrorPortalSol,
  PlaywrightSolAuth,
  PlaywrightSolPortal,
  PoolNavegador,
  SolEmitidosNoDisponible,
  SolPortalSoloAutorizados,
} from "@contapp/sunat-sol";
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
  /** 045: pool de navegador del proceso (el `PoolNavegador`); solo existe con `SOL_PORTAL=playwright`. Lo cierra `iniciarTrabajos.detener`. */
  pool?: { cerrar(): Promise<void> };
}

/**
 * 045: contextos simultáneos del pool = concurrencia de la cola `sol` en el seed de `config_sistema` (2); el pool se crea antes de
 * leer la BD. Cada navegador se recicla tras `SOL_RECICLAR_CADA` contextos (P-6).
 */
export const SOL_MAX_CONTEXTOS = 2;
export const SOL_RECICLAR_CADA = 50;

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

/** `SOL_PORTAL`: `mock` (por defecto) o `playwright` (045, comparación exacta); cualquier otro valor falla nombrando la variable, nunca el valor. */
function modoSol(env: Entorno): "mock" | "playwright" {
  const valor = env.SOL_PORTAL ?? "mock";
  if (valor !== "mock" && valor !== "playwright")
    throw new ConfiguracionAdaptadoresError("SOL_PORTAL no soportado", "SOL_PORTAL");
  return valor;
}

/**
 * 045 P-7: `SOL_NAVEGADOR=con_ventana` (por omisión) o `sin_ventana`. SOL real corta la conexión al modo headless, así que
 * en el servidor el worker `sol` corre con pantalla virtual (Xvfb). Otro valor es un error de arranque sin imprimir el valor.
 */
export function navegadorConVentana(env: Entorno): boolean {
  const v = env.SOL_NAVEGADOR;
  if (v === undefined || v === "" || v === "con_ventana") return true;
  if (v === "sin_ventana") return false;
  throw new ConfiguracionAdaptadoresError("SOL_NAVEGADOR: valor no reconocido (con_ventana | sin_ventana)", "SOL_NAVEGADOR");
}

/**
 * `SOL_NAVEGADOR_CANAL`: navegador instalado (`msedge` o `chrome`) en vez del Chromium de Playwright; ausente o vacío = Chromium.
 * Otro valor es un error de arranque que nombra la variable sin imprimir el valor.
 */
export function canalNavegadorSol(env: Entorno): "msedge" | "chrome" | undefined {
  const v = env.SOL_NAVEGADOR_CANAL;
  if (v === undefined || v === "") return undefined;
  if (v === "msedge" || v === "chrome") return v;
  throw new ConfiguracionAdaptadoresError("SOL_NAVEGADOR_CANAL: valor no reconocido (msedge | chrome)", "SOL_NAVEGADOR_CANAL");
}

/** Pool de navegador de 045 (perezoso: no lanza Chromium hasta el primer contexto). Un error de configuración no arrastra detalles. */
function crearPoolSol(env: Entorno = process.env): PoolNavegador {
  const conVentana = navegadorConVentana(env);
  const canal = canalNavegadorSol(env);
  try {
    return new PoolNavegador({
      maxContextos: SOL_MAX_CONTEXTOS,
      reciclarCada: SOL_RECICLAR_CADA,
      conVentana,
      ...(canal === undefined ? {} : { canal }),
    });
  } catch (e) {
    if (e instanceof ErrorConfiguracionSol)
      throw new ConfiguracionAdaptadoresError("SOL_PORTAL: configuración del navegador inválida", "SOL_PORTAL");
    throw e;
  }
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
 * T22b (D-33): UNA línea `envio_rechazo_forma` por cada 422 de una escritura HTTP, después de su `envio_forma_http`, para ver en el
 * piloto qué forma trae el cuerpo: `operacion`, `fase`, `content_type` (sin parámetros), `bytes`, `json`, `claves`, `claves_item` y
 * `codigos`. `FormaRechazoSire` ya viene sin valores (nombres de clave seguros o `?`, códigos ≤ 10 alfanuméricos): nunca mensajes,
 * textos, URL, token, RUC ni archivo.
 */
export function eventoRechazoForma(f: FormaRechazoSire): EventoLog {
  return {
    evento: "envio_rechazo_forma",
    operacion: f.operacion,
    fase: f.fase,
    content_type: f.contentType,
    bytes: f.bytes,
    json: f.json,
    claves: [...f.claves],
    claves_item: [...f.clavesItem],
    codigos: [...f.codigos],
  };
}

/**
 * T23 (H-T23-1, D-36): UNA línea `envio_exito_forma` por cada 2xx de escritura HTTP que trae el ticket (el `PATCH` de reemplazar, el
 * `POST` de aceptar o de registrar el preliminar), después de su `envio_forma_http`, para ver en el piloto dónde viene el ticket:
 * `operacion`, `fase`, `content_type` (sin parámetros), `bytes`, `json`, `claves` (primer nivel, máx 20) y `cabeceras` (solo
 * NOMBRES, máx 30). `FormaExitoSire` ya viene sin valores: nunca ticket, token, RUC ni archivo.
 */
export function eventoExitoForma(f: FormaExitoSire): EventoLog {
  return {
    evento: "envio_exito_forma",
    operacion: f.operacion,
    fase: f.fase,
    content_type: f.contentType,
    bytes: f.bytes,
    json: f.json,
    claves: [...f.claves],
    cabeceras: [...f.cabeceras],
  };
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
      observarRechazo: (f) => registrar(logger, "info", eventoRechazoForma(f)),
      observarExito: (f) => registrar(logger, "info", eventoExitoForma(f)),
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

/**
 * Seguro de desarrollo (046, prueba de punta a punta): con `SOL_PORTAL=playwright` y `NODE_ENV=development`, el worker solo entra a
 * SOL con los RUC de `SOL_RUCS_PERMITIDOS` (lista separada por comas de RUC de 11 dígitos). Así los clientes del seed (RUC de
 * empresas reales con claves inventadas) nunca generan logins fallidos en SUNAT. Cualquier otro RUC responde `ErrorPortal`
 * `no_disponible` sin abrir el navegador. Ausente o inválida → error de arranque que nombra la variable, sin imprimir valores.
 * En `production` y en pruebas no aplica.
 */
export function rucsPermitidosSol(env: Entorno): ReadonlySet<string> | null {
  if (modoSol(env) !== "playwright" || env.NODE_ENV !== "development") return null;
  const v = env.SOL_RUCS_PERMITIDOS?.trim() ?? "";
  const rucs = v === "" ? [] : v.split(",").map((r) => r.trim());
  if (rucs.length === 0 || rucs.some((r) => !/^\d{11}$/.test(r)))
    throw new ConfiguracionAdaptadoresError(
      "SOL_RUCS_PERMITIDOS: obligatoria en desarrollo con SOL_PORTAL=playwright (RUC de 11 dígitos separados por comas)",
      "SOL_RUCS_PERMITIDOS",
    );
  return new Set(rucs);
}

const rechazarRuc = (): Promise<never> => Promise.reject(new ErrorPortalSol("no_disponible"));

/** `SolAuth` que solo deja pasar los RUC permitidos (seguro de desarrollo). */
export class SolAuthLimitada implements SolAuth {
  constructor(
    private readonly interno: SolAuth,
    private readonly permitidos: ReadonlySet<string>,
  ) {}
  verificar(c: CredencialSol): Promise<void> {
    return this.permitidos.has(c.ruc) ? this.interno.verificar(c) : rechazarRuc();
  }
}

/** `SolPortal` que solo deja pasar los RUC permitidos (seguro de desarrollo). */
export class SolPortalLimitado implements SolPortal {
  constructor(
    private readonly interno: SolPortal,
    private readonly permitidos: ReadonlySet<string>,
  ) {}
  listarMensajes(c: CredencialSol, o: Parameters<SolPortal["listarMensajes"]>[1]): ReturnType<SolPortal["listarMensajes"]> {
    return this.permitidos.has(c.ruc) ? this.interno.listarMensajes(c, o) : rechazarRuc();
  }
  obtenerMensaje(
    c: CredencialSol,
    id: string,
    o: Parameters<SolPortal["obtenerMensaje"]>[2],
  ): ReturnType<SolPortal["obtenerMensaje"]> {
    return this.permitidos.has(c.ruc) ? this.interno.obtenerMensaje(c, id, o) : rechazarRuc();
  }
  obtenerDeclaraciones621(
    c: CredencialSol,
    o: Parameters<SolPortal["obtenerDeclaraciones621"]>[1],
  ): ReturnType<SolPortal["obtenerDeclaraciones621"]> {
    return this.permitidos.has(c.ruc) ? this.interno.obtenerDeclaraciones621(c, o) : rechazarRuc();
  }
  async cerrarSesion(c: CredencialSol): Promise<void> {
    await this.interno.cerrarSesion?.(c);
  }
}

/**
 * `SOL_PORTAL=mock` (007b, por defecto) o `playwright` (045: `PlaywrightSolAuth` sobre `pool`; sin `pool` crea uno propio, perezoso).
 */
export function solAuthDesdeEntorno(env: Entorno, pool?: PoolNavegador): SolAuth {
  if (modoSol(env) === "mock") return new MockSolAuth();
  const permitidos = rucsPermitidosSol(env);
  try {
    const real = new PlaywrightSolAuth(pool ?? crearPoolSol(env));
    return permitidos === null ? real : new SolAuthLimitada(real, permitidos);
  } catch (e) {
    if (e instanceof ErrorConfiguracionSol)
      throw new ConfiguracionAdaptadoresError("SOL_PORTAL: configuración del navegador inválida", "SOL_PORTAL");
    throw e;
  }
}

/** `SolEmitidos` (035) según `SOL_PORTAL`: `mock` o, con `playwright`, un puerto que rechaza `no_disponible` hasta su spec. */
export function solEmitidosDesdeEntorno(env: Entorno): SolEmitidos {
  return modoSol(env) === "mock" ? new MockSolEmitidos() : new SolEmitidosNoDisponible();
}

/** 046 (P-5): `SOL_PUERTA_BUZON` = fecha real `AAAA-MM-DD` (exacta, sin recortar) del acta de la prueba de la puerta en `resultados.md`. */
function puertaBuzonAbierta(env: Entorno): boolean {
  const v = env.SOL_PUERTA_BUZON;
  const m = v === undefined ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m === null) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(anio, mes - 1, dia));
  return f.getUTCFullYear() === anio && f.getUTCMonth() === mes - 1 && f.getUTCDate() === dia;
}

/**
 * Buzón SOL (spec 023, D-2); comparte `SOL_PORTAL` con `SolAuth`. `mock` (por omisión), con `SOL_MOCK_LATENCIA_MS` opcional (entero de
 * ms; un valor inválido falla nombrando la variable y sin imprimir el valor), o `playwright` (046): `PlaywrightSolPortal` sobre el `pool`
 * del proceso (sin `pool` crea uno propio, perezoso). Con `NODE_ENV=production` el buzón real exige la puerta `SOL_PUERTA_BUZON`
 * (P-5; decisión del usuario: bloquea SOLO el buzón): sin ella (ausente o inválida) el portal es `SolPortalSoloAutorizados` sobre el
 * real (075 D-2, P-2: solo los trabajos con `lecturaCompleta: true`, la autorización vigente del cliente, llegan a SUNAT; el resto
 * responde `no_disponible` sin tocar la credencial), se avisa con un `warn` que nombra la variable (nunca su valor) y el arranque y
 * `SolAuth` siguen. Fuera de producción no hace falta.
 */
export function solPortalDesdeEntorno(
  env: Entorno,
  pool?: PoolNavegador,
  logger?: LoggerAdaptadores,
): SolPortal {
  if (modoSol(env) === "playwright") {
    const sinPuerta = env.NODE_ENV === "production" && !puertaBuzonAbierta(env);
    if (sinPuerta)
      logger?.warn(
        "SOL_PORTAL=playwright en producción sin SOL_PUERTA_BUZON válida (AAAA-MM-DD): el buzón SOL responde no_disponible salvo a los clientes autorizados",
      );
    const permitidos = rucsPermitidosSol(env);
    try {
      const real = new PlaywrightSolPortal(pool ?? crearPoolSol(env));
      const portal = permitidos === null ? real : new SolPortalLimitado(real, permitidos);
      return sinPuerta ? new SolPortalSoloAutorizados(portal) : portal;
    } catch (e) {
      if (e instanceof ErrorConfiguracionSol)
        throw new ConfiguracionAdaptadoresError("SOL_PORTAL: configuración del navegador inválida", "SOL_PORTAL");
      throw e;
    }
  }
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
  const pool = modoSol(env) === "playwright" ? crearPoolSol(env) : undefined;
  const adaptadores: Adaptadores = {
    sireAuth: sireAuthDesdeEntorno(env),
    sireApiClient: sireApiClientDesdeEntorno(env, opciones),
    solAuth: solAuthDesdeEntorno(env, pool),
    solPortal: solPortalDesdeEntorno(env, pool, logger),
    consultaRuc: consultaRucDesdeEntorno(env),
    xmlProvider: xmlProviderDesdeEntorno(env),
    ...(pool === undefined ? {} : { pool }),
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
