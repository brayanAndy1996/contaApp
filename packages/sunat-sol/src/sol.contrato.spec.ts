/**
 * Prueba de contrato MANUAL contra SOL real (spec 045 T7 CA-10; ampliada en 046 T9, CA-14). La corre el usuario, en su
 * máquina, con su propio RUC. NUNCA corre en `test`, `test:int` ni en CI (`vitest.config.mts` la excluye y solo la incluye con
 * `--mode contrato` y `SOL_CONTRATO=1`). Instrucciones paso a paso (Windows/PowerShell): `packages/sunat-sol/README.md`.
 *
 *   SOL_CONTRATO=1 pnpm --filter @contapp/sunat-sol test:contrato      (PowerShell: $env:SOL_CONTRATO="1"; pnpm ...)
 *
 * Variables (de la sesión o de `packages/sunat-sol/.env.contrato`, que `vitest.config.mts` carga solo en `--mode contrato`;
 * git lo ignora y nunca se lee el `.env` general; las de la sesión tienen prioridad): SOL_CONTRATO_RUC, SOL_CONTRATO_USUARIO,
 * SOL_CONTRATO_CLAVE. Opcionales: SOL_CONTRATO_CANAL = `msedge` | `chrome` | `chromium` (navegador instalado en el equipo,
 * útil en Windows sin descargar Chromium de Playwright); SOL_CONTRATO_VISIBLE = `0` (headless, solo para comparar: SOL real lo
 * corta, 045 P-7; por omisión con ventana, como el worker); SOL_CONTRATO_URL_INICIO (solo para probar ESTA prueba contra el SOL
 * falso: una URL de 127.0.0.1, que `abrirSesionSol` valida).
 *
 * Sin SOL_CONTRATO_BUZON (045): UN solo login (sin reintentos: una clave mala o un captcha no se repiten), cruza las pantallas
 * intermedias, llega al menú y hace «Salir». No abre el buzón.
 *
 * Con SOL_CONTRATO_BUZON (046, `PlaywrightSolPortal` por su puerto público; cada captura = un login y un «Salir»):
 *  - `listar`: UNA captura completa (sigue los cursores hasta el final). Imprime solo conteos, formas y tiempos.
 *  - `puerta` (CA-14 b): exige que el mensaje más reciente sea NO leído; dos capturas completas; compara el conjunto de no leídos
 *    (JSON) y los contadores de no leídos del visor (T13: `span.count-noti` / `span.count-mensj`, solo el número) de cada
 *    captura («iguales»/«distintos», con conteos). Abrir un no leído lo marca leído en SOL (RF-126):
 *    solo con autorización escrita del titular y sobre un no leído que se pueda perder. Nunca abre un mensaje. Exige
 *    `SOL_CONTRATO_AUTORIZACION=AAAA-MM-DD` (fecha de esa autorización) antes de cualquier login.
 *  - `leer` (CA-14 c, P-1 b): abre UN mensaje que SOL ya da por leído (el más reciente de ellos). Si no hay ninguno, falla sin
 *    abrir otro. Un no leído nunca se abre.
 *
 * Imprime solo líneas `[contrato-sol]` con: nombres de pantallas vistas, conteos, tiempos por fase y, si falla, la clase del
 * error y su `detalle` literal. Del buzón: filas, páginas, leídos/no leídos, «iguales/distintos», la FORMA del JSON (nombre de
 * cada campo, su tipo y cuántos valores distintos; nunca el valor) y, de los pedidos que la lista blanca del visor abortó
 * (T5 dejó pendiente confirmar qué estáticos pide el visor real), host, ruta enmascarada, método y tipo de recurso. Nunca
 * asuntos, códigos de mensaje, remitentes, fechas, nombres de adjuntos, contenido, RUC, usuario, clave ni URLs; los fallos usan
 * mensajes fijos para que vitest tampoco muestre nada. Toda línea pasa por un filtro (`test/contrato-salida.ts`): si contuviera
 * el RUC, el usuario o la clave, o algo leído del buzón (código de 5+ dígitos, asunto o nombre de adjunto de 8+ caracteres; no
 * remitentes ni lo que sea parte de un host o ruta de SUNAT), no se imprime.
 *
 * T13 (corrida `leer` del 2026-12-09): en `leer` salen SIEMPRE, también si falla, `leer lecturas_del_visor …`,
 * `leer paso_del_fallo=…` (evento `fallo_lectura` del portal: sesion, validar, buscar, confirmar, autorizar, detalle,
 * parseo_detalle, contenido, archivo), una línea `leer respuesta_lectura …` por lectura que respondió (método, NOMBRES de
 * parámetros, estado, content-type, bytes, clase del cuerpo) y la forma del JSON de `obtenerDetalleNotiMen` si llegó (mismos
 * criterios que `listNotiMenPag`). `contador_visor` toma los contadores AL ENTRAR al visor (vigilados desde su primera
 * respuesta, antes de cambiar de bandeja) y muestra también los del final.
 *
 * T13 (corrida `leer` del 2026-12-10, forma real del detalle): `leer detalle updateLeido=… adjuntos_con_nombre=…
 * msjMensaje_bytes=… countNotiMen=[…] url_contenido=<clase>` (`clasificarUrlContenido`: vacia, invalida, ajena,
 * otro_origen_sunat, otra_ruta, otros_parametros, usable) y `leer mensaje … contenido_bytes=… no_descargables=…`. Con
 * `updateLeido=true` (o el error `marcado_por_sunat`) sale una línea `ALERTA`. `codUsuario`/`nombUsuario` (RUC y nombre del
 * titular) entran al filtro como credenciales en cuanto se ven y de ellos solo se imprime el tipo. `bajarArchivo` no se pide
 * en 046 (`archivo` debe ser 0).
 *
 * T11 (045): además una línea `[contrato-sol] diag …` por evento del diagnóstico seguro (`OpcionesSol.diagnostico`): fase, tipo,
 * host de SUNAT (o «externo»), ruta enmascarada, nombres de parámetros (sin valores), método, recurso, estado HTTP, token
 * `net::ERR_*`, motivo de la guarda, clase del error y rama de la traducción. Una ruta con 5+ dígitos seguidos se imprime `*`.
 * En el buzón se imprimen así solo los errores, las fallas de la barrera y los inventarios; los pedidos abortados y los fallos
 * de red se agrupan en `buzon abortado …`.
 *
 * Si una intermedia no se pudo resolver o la pantalla no se reconoce, `diag … tipo=inventario` por frame (principal, iframe
 * conocido por su id —`ifrVCE`— u «otro»; host, ¿modal visible?, cuántos clicables) y una línea por clicable (etiqueta,
 * rol, visible, habilitado, cubierto) cuyo texto, `aria-label` y `value` solo se nombran si son un rótulo de
 * `ROTULOS_INVENTARIO`; si no, `otro(len=N)`.
 */
import { ErrorSunat, type CredencialSol, type MetadatosMensajeSol } from "@contapp/sunat";
import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright";
import { afterAll, describe, expect, it } from "vitest";
import { PoolNavegador } from "./navegador.js";
import { enmascararSegmento, nombresParametros, type ElementoInventario, type EventoDiagnosticoSol, type TextoSeguro } from "./diagnostico.js";
import { abrirSesionSol, type SesionSol } from "./sesion.js";
import { clasificarUrlContenido, fechaLima } from "./buzon/json.js";
import {
  BANDEJAS,
  BUZON,
  INDICADOR_LEIDO,
  INDICADOR_LEIDO_CONFIRMADO,
  JSON_VISOR,
  PARAMETROS_VISOR,
  PATRON_CONTADOR_BANDEJA,
  RUTAS_VISOR,
  type BandejaVisor,
} from "./selectores.js";
import { MS_POR_PASO_SOL, MS_TOTAL_SOL } from "./sol-auth.playwright.js";
import { MAX_PAGINAS_PORTAL_SOL, MS_TOTAL_CAPTURA_SOL, PlaywrightSolPortal } from "./sol-portal.playwright.js";
import { FiltroSalida } from "../test/contrato-salida.js";
import { capturaPuerta, codigoCanonico, diasVigencia, formaTexto, intentadosNoLeidos, veredictoPuerta } from "../test/puerta.js";

const activa = process.env["SOL_CONTRATO"] === "1";
/** SOL_CONTRATO_BUZON presente: corre la prueba del buzón (046) en lugar de la de solo login (045). */
const hayBuzon = (process.env["SOL_CONTRATO_BUZON"] ?? "") !== "";

/** Canales de navegador permitidos (lista cerrada: el valor de la variable nunca se pasa tal cual ni se imprime). */
const CANALES = ["msedge", "chrome", "chromium"] as const;
type Canal = (typeof CANALES)[number];

/** Detalles literales de `ErrorPortalSol` y `ErrorTransitorioSol`: solo estos se imprimen. */
const DETALLES_CONOCIDOS = [
  "captcha",
  "mfa_obligatorio",
  "pantalla_desconocida",
  "no_disponible",
  "selector",
  "timeout",
  "red",
  "retorno_oauth",
  "navegador",
  // 046
  "formato",
  "no_leido",
  "perfil_insuficiente",
  "marcado_por_sunat",
  "buzon_demasiado_grande",
] as const;

/** Presupuesto del login (P-6) + «Salir» + lanzar el navegador. */
const TIMEOUT_MS = MS_TOTAL_SOL + MS_POR_PASO_SOL + 45_000;

const emitir = (linea: string): void => {
  console.info(`[contrato-sol] ${linea}`);
};

const leer = (nombre: string): string => process.env[nombre] ?? "";

/** Canal pedido, o `null` (Chromium de Playwright). Un valor fuera de la lista falla sin repetirlo. */
function canalDelEntorno(): Canal | null {
  const valor = leer("SOL_CONTRATO_CANAL");
  if (valor === "") return null;
  const canal = CANALES.find((c) => c === valor);
  if (canal === undefined) throw new Error("SOL_CONTRATO_CANAL no válido: use msedge, chrome o chromium");
  return canal;
}

/** Clase del error (solo clases propias de `@contapp/sunat`/`sunat-sol`) y su `detalle` si es uno literal conocido. */
function describirError(e: unknown): { clase: string; detalle: string } {
  if (!(e instanceof ErrorSunat)) return { clase: "ErrorNoClasificado", detalle: "-" };
  const d = (e as { detalle?: unknown }).detalle;
  const detalle = DETALLES_CONOCIDOS.find((x) => x === d) ?? "-";
  return { clase: e.constructor.name, detalle };
}

const ms = (desde: number): string => `${Math.round(performance.now() - desde)} ms`;

/** Segunda red de seguridad sobre el enmascarado del paquete: una ruta con 5+ dígitos seguidos no se imprime. */
function rutaImprimible(ruta: string): string {
  return /\d{5,}/.test(ruta) ? "*" : ruta;
}

const siNo = (b: boolean | undefined): string | undefined => (b === undefined ? undefined : b ? "si" : "no");

/** Texto de un clicable del inventario: el rótulo conocido entre comillas, o `otro(len=N)`. */
function textoImprimible(t: TextoSeguro | undefined): string | undefined {
  if (t === undefined) return undefined;
  return "rotulo" in t ? JSON.stringify(t.rotulo) : `otro(len=${t.largo})`;
}

/** Línea `diag` de un clicable del inventario (`n` = posición en el frame). */
function lineaElemento(ev: EventoDiagnosticoSol, n: number, el: ElementoInventario): string {
  const campos: [string, string | number | undefined][] = [
    ["tipo", ev.tipo],
    ["frame", ev.frame === "principal" ? "principal" : (ev.iframe ?? "otro")],
    ["n", n],
    ["etiqueta", el.etiqueta],
    ["rol", el.rol],
    ["input", el.tipo],
    ["visible", siNo(el.visible)],
    ["habilitado", siNo(el.habilitado)],
    ["cubierto", el.cubierto],
    ["texto", textoImprimible(el.texto)],
    ["aria", textoImprimible(el.aria)],
    ["valor", textoImprimible(el.valor)],
  ];
  return `diag ${campos
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ")}`;
}

/** Líneas `diag` de un evento: la del evento y, en un `inventario`, una por clicable. */
function lineasDiagnostico(ev: EventoDiagnosticoSol): string[] {
  return [lineaDiagnostico(ev), ...(ev.elementos ?? []).map((el, i) => lineaElemento(ev, i + 1, el))];
}

/** Línea `diag` de un evento: solo los campos del diagnóstico seguro, en orden fijo. */
function lineaDiagnostico(ev: EventoDiagnosticoSol): string {
  const campos: [string, string | number | undefined][] = [
    ["ms", ev.ms],
    ["fase", ev.fase],
    ["tipo", ev.tipo],
    ["frame", ev.frame],
    ["barrera", ev.barrera],
    ["host", ev.host],
    ["ruta", ev.ruta === undefined ? undefined : rutaImprimible(ev.ruta)],
    ["params", ev.parametros === undefined ? undefined : ev.parametros.join(",")],
    ["metodo", ev.metodo],
    ["recurso", ev.recurso],
    ["estado", ev.estado],
    ["red", ev.codigoRed],
    ["motivo", ev.motivo],
    ["clase", ev.claseError],
    ["rama", ev.rama],
    ["pista", ev.pista],
    ["etapa", ev.etapa],
    ["causa", ev.causa],
    ["iframe", ev.iframe],
    ["iframe_cubierto", ev.iframeCubierto],
    ["lectura", ev.lectura],
    ["paso", ev.paso],
    ["modal", siNo(ev.modal)],
    ["clicables", ev.clicables],
  ];
  return `diag ${campos
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ")}`;
}

/**
 * No imprime una línea que contenga un valor secreto (aunque el enmascarado ya debería impedirlo): credenciales siempre;
 * del buzón, códigos, asuntos y nombres de adjunto con un mínimo de largo (T13: `test/contrato-salida.ts`).
 */
function emitirSinSecretos(linea: string, filtro: FiltroSalida): void {
  emitir(filtro.aplicar(linea));
}

// ── 046 · Buzón: observación del tráfico, formas y captura ───────────────────────────────────────────────────────────

const MODOS_BUZON = ["listar", "puerta", "leer"] as const;

/**
 * Seguro de `puerta` (decisión del usuario, 2026-12-09): no se hace ningún login sin `SOL_CONTRATO_AUTORIZACION` con la fecha
 * (AAAA-MM-DD, no futura) de la autorización escrita del titular de la empresa. La fecha no es un dato del contribuyente.
 */
function exigirAutorizacionTitular(valor: string, hoy: Date = new Date()): void {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  const fecha = m === null ? null : new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const valida =
    fecha !== null &&
    !Number.isNaN(fecha.getTime()) &&
    fecha.toISOString().slice(0, 10) === valor &&
    fecha.getTime() <= hoy.getTime();
  if (!valida) {
    throw new FalloContrato(
      "puerta: falta SOL_CONTRATO_AUTORIZACION=AAAA-MM-DD con la fecha de la autorización escrita del titular (no futura). No se hizo ningún login.",
    );
  }
}
type ModoBuzon = (typeof MODOS_BUZON)[number];

/** Tope de llamadas a `listarMensajes` por captura (200 mensajes cada una: 20 000 mensajes, mucho más que cualquier buzón). */
const MAX_LLAMADAS_CAPTURA = 100;
/** Topes de `obtenerMensaje` (los de 023: adjunto 20 MiB, mensaje 50 MiB). */
const TOPES_LECTURA = { maxBytesAdjunto: 20 * 1024 * 1024, maxBytesMensaje: 50 * 1024 * 1024 } as const;
/** Una captura completa de un buzón grande (muchas páginas, con las esperas del visor) y su login. */
const TIMEOUT_BUZON_MS = 20 * 60_000;
/** `ajax/listarCarpetas` (solo su forma; el contador de no leídos se lee del visor, T13). */
const RUTA_CARPETAS = "/ol-ti-itvisornoti/visor/ajax/listarCarpetas";
/** Tope de cuerpo JSON que se analiza para la forma (el portal rechaza más de 2 MB). */
const MAX_BYTES_FORMA = 2_000_000;
const MAX_CAMPOS_FORMA = 80;
const MAX_DISTINTOS = 50;

/** Un fallo de las comprobaciones de esta prueba: mensaje fijo, sin valores. */
class FalloContrato extends Error {}

const modoDelEntorno = (): ModoBuzon | null => {
  const v = leer("SOL_CONTRATO_BUZON");
  if (v === "") return null;
  const modo = MODOS_BUZON.find((m) => m === v);
  if (modo === undefined) throw new FalloContrato("SOL_CONTRATO_BUZON no válido: use listar, puerta o leer");
  return modo;
};

/** Franja horaria de Lima de la corrida (la hora entera, nunca la fecha): para comparar «de día» y «de madrugada» (CA-14 a). */
function franjaLima(): string {
  const hora = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Lima", hour: "2-digit", hour12: false }).format(new Date())) % 24;
  return `hora_lima=${String(hora).padStart(2, "0")} franja=${hora < 6 ? "madrugada_00-06" : "dia"}`;
}

/** Nombre de una clave del JSON apto para imprimir: el mismo enmascarado de rutas del diagnóstico (3+ dígitos, > 16, signos → `*`). */
const claveSegura = (k: string): string => enmascararSegmento(k);

const tipoDe = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

interface CampoForma {
  tipos: Set<string>;
  presente: number;
  /** Valores distintos vistos (solo se cuentan; nunca se imprimen), con tope. */
  distintos: Set<string>;
  /**
   * (T13) Conteo por valor de los números y textos CORTOS (≤ 3 caracteres): se imprime solo si TODOS los valores del campo
   * son cortos y hay ≤ 6 distintos (p. ej. `indEstado valores=0:18,1:7`). Un código de mensaje (7 dígitos) nunca entra.
   */
  cortos: Map<string, number>;
  /** Algún valor no entró en `cortos` (largo, otro tipo o sobre el tope): el campo no imprime valores. */
  largos: boolean;
  /** (T13) Textos con forma de fecha: patrón con dígitos → 9 (p. ej. `99/99/9999 99:99:99`) y su conteo. */
  patrones: Map<string, number>;
  /** (T13) Solo `nomCarpeta`: el rótulo si es corto, sin dígitos y ≤ 30 caracteres; si no, `otro(len)`. */
  rotulos: Map<string, number>;
}
type MapaForma = Map<string, CampoForma>;

/** Más de esto en un campo y ya no se imprimen sus valores. */
const MAX_VALORES_CORTOS = 6;
/** Texto con forma de fecha/hora: solo dígitos y separadores, con 4+ dígitos. */
const FORMA_FECHA = /^[0-9/:. TZ+-]{6,30}$/;
/** Campos de rótulos de la interfaz (nombres de carpeta): se imprimen si son rótulos cortos sin dígitos. */
const CAMPOS_ROTULO = new Set(["nomCarpeta"]);
const ROTULO_CORTO = /^[\p{L} ._()-]{1,30}$/u;

const visibleCorto = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) {
    const t = String(v);
    return t.length <= 3 ? t : null;
  }
  if (typeof v === "string" && v.length <= 3 && /^[A-Za-z0-9]*$/.test(v)) return JSON.stringify(v);
  if (typeof v === "boolean" || v === null) return String(v);
  return null;
};

/** (T13) Campos del detalle con datos del titular (RUC, nombre): de ellos solo se imprimen tipo y presencia. */
const CAMPOS_SENSIBLES: ReadonlySet<string> = new Set(JSON_VISOR.camposSensiblesDetalle);

/** Acumula los valores imprimibles de un campo (cortos, patrón de fecha, rótulo). Nunca guarda texto libre. */
function acumularValor(campo: CampoForma, clave: string, v: unknown): void {
  if (typeof v === "object" && v !== null) return;
  if (CAMPOS_SENSIBLES.has(clave)) {
    campo.largos = true;
    return;
  }
  const corto = visibleCorto(v);
  if (corto !== null && !campo.cortos.has(corto) && campo.cortos.size >= MAX_VALORES_CORTOS) campo.largos = true;
  else if (corto !== null) campo.cortos.set(corto, (campo.cortos.get(corto) ?? 0) + 1);
  else campo.largos = true;
  if (typeof v === "string" && FORMA_FECHA.test(v) && (v.match(/\d/g) ?? []).length >= 4 && (campo.patrones.size < 10 || campo.patrones.has(v.replace(/\d/g, "9")))) {
    const patron = v.replace(/\d/g, "9");
    campo.patrones.set(patron, (campo.patrones.get(patron) ?? 0) + 1);
  }
  if (CAMPOS_ROTULO.has(clave) && typeof v === "string") {
    const r = ROTULO_CORTO.test(v) && !/\d/.test(v) ? JSON.stringify(v) : `otro(len=${v.length})`;
    if (campo.rotulos.size < 10 || campo.rotulos.has(r)) campo.rotulos.set(r, (campo.rotulos.get(r) ?? 0) + 1);
  }
}

/** Acumula la forma de `v` (ruta → tipos, presencia y cuántos valores distintos), con topes de profundidad, ancho y campos. */
function acumularForma(v: unknown, ruta: string, prof: number, mapa: MapaForma, clave = ""): void {
  let campo = mapa.get(ruta);
  if (campo === undefined) {
    if (mapa.size >= MAX_CAMPOS_FORMA) return;
    campo = { tipos: new Set(), presente: 0, distintos: new Set(), cortos: new Map(), largos: false, patrones: new Map(), rotulos: new Map() };
    mapa.set(ruta, campo);
  }
  campo.tipos.add(tipoDe(v));
  campo.presente++;
  if ((typeof v === "string" || typeof v === "number" || typeof v === "boolean") && campo.distintos.size < MAX_DISTINTOS) {
    campo.distintos.add(`${typeof v}:${String(v)}`);
  }
  acumularValor(campo, clave, v);
  if (prof >= 4) return;
  if (Array.isArray(v)) {
    for (const x of v.slice(0, 500)) acumularForma(x, `${ruta}[]`, prof + 1, mapa);
    return;
  }
  if (typeof v === "object" && v !== null) {
    for (const k of Object.keys(v).slice(0, 40)) acumularForma((v as Record<string, unknown>)[k], `${ruta}.${claveSegura(k)}`, prof + 1, mapa, k);
  }
}

function lineasForma(nombre: string, mapa: MapaForma, respuestas: number): string[] {
  if (mapa.size === 0) return [`forma ${nombre} sin respuestas analizadas`];
  const lineas = [`forma ${nombre} respuestas=${respuestas}`];
  for (const [ruta, c] of mapa) {
    const distintos = c.distintos.size >= MAX_DISTINTOS ? `${MAX_DISTINTOS}+` : String(c.distintos.size);
    lineas.push(`forma ${nombre} campo=${ruta} tipo=${[...c.tipos].sort().join("|")} presente=${c.presente}` + (c.distintos.size > 0 ? ` distintos=${distintos}` : ""));
    // T13: valores cortos (≤ 3 caracteres, ≤ 6 distintos), patrones de fecha y rótulos de carpeta.
    const lista = (m: Map<string, number>): string => [...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k}:${n}`).join(",");
    if (!c.largos && c.cortos.size > 0) lineas.push(`valores ${nombre} campo=${ruta} valores=${lista(c.cortos)}`);
    if (c.patrones.size > 0) lineas.push(`valores ${nombre} campo=${ruta} patrones_fecha=${lista(c.patrones)}`);
    if (c.rotulos.size > 0) lineas.push(`valores ${nombre} campo=${ruta} rotulos=${lista(c.rotulos)}`);
  }
  return lineas;
}

/** (T13) Contadores de no leídos del visor por bandeja: el número de «(n)», o `null` si no se vio con esa forma. */
type ContadoresVisor = Record<BandejaVisor, number | null>;

/** Tope de espera de los contadores del visor al final de la captura (los pinta el visor tras `listarCarpetas`). */
const MS_CONTADORES_VISOR = 3000;
/** (T13) Tope de la vigilancia de los contadores al entrar al visor (hasta ver los dos o terminar la captura). */
const MS_VIGILANCIA_CONTADORES = 20_000;

const dormir = (n: number): Promise<void> => new Promise((res) => setTimeout(res, n));

/**
 * (T13) Una lectura de los contadores de no leídos del visor (solo DOM, nunca un clic): en cada bandeja (`a#aListNoti` /
 * `a#aListMen` con su `name` exacto, exactamente uno) el `span.count-noti` / `span.count-mensj` único, y de su texto solo el
 * número de «(n)». Cualquier otra forma, o aún no pintado → `null`. Nunca lanza.
 */
async function leerContadoresUnaVez(page: Page, solo: readonly BandejaVisor[] = BANDEJAS): Promise<ContadoresVisor> {
  const r: ContadoresVisor = { 1: null, 2: null };
  if (page.isClosed()) return r;
  const marco = page.frameLocator(BUZON.iframe);
  for (const t of solo) {
    const b = BUZON.bandejas[t];
    const span = marco.locator(`${b.control}[name=${JSON.stringify(b.nombre)}] ${b.contador}`);
    try {
      if ((await marco.locator(b.control).count()) === 1 && (await span.count()) === 1) {
        const m = PATRON_CONTADOR_BANDEJA.exec(await span.innerText({ timeout: 500 }));
        if (m !== null) r[t] = Number(m[1]);
      }
      // 052: si no está dentro de su bandeja pero hay exactamente uno en el visor, ese (el diagnóstico dice `origen`).
      const suelto = marco.locator(b.contador);
      if (r[t] === null && (await span.count()) === 0 && (await suelto.count()) === 1) {
        const m = PATRON_CONTADOR_BANDEJA.exec(await suelto.innerText({ timeout: 500 }));
        if (m !== null) r[t] = Number(m[1]);
      }
    } catch {
      // frame aún no listo, desprendido o cerrado
    }
  }
  return r;
}

/**
 * (052) Diagnóstico de los contadores al final de la captura, sin valores: cuántas bandejas y spans hay (dentro de la
 * bandeja y en todo el visor) y la FORMA enmascarada del texto del primero (dígitos → 9, letras → a). Nunca lanza.
 */
async function diagnosticarContadores(page: Page | undefined): Promise<string[]> {
  const lineas: string[] = [];
  for (const t of BANDEJAS) {
    const b = BUZON.bandejas[t];
    let control = -1;
    let enControl = -1;
    let enMarco = -1;
    let forma = "ninguno";
    let visible = "-";
    try {
      if (page !== undefined && !page.isClosed()) {
        const marco = page.frameLocator(BUZON.iframe);
        control = await marco.locator(`${b.control}[name=${JSON.stringify(b.nombre)}]`).count();
        enControl = await marco.locator(`${b.control}[name=${JSON.stringify(b.nombre)}] ${b.contador}`).count();
        const suelto = marco.locator(b.contador);
        enMarco = await suelto.count();
        if (enMarco > 0) {
          forma = formaTexto(await suelto.first().textContent({ timeout: 500 }));
          visible = (await suelto.first().isVisible()) ? "si" : "no";
        }
      }
    } catch {
      // frame desprendido o cerrado: queda lo que se alcanzó a contar
    }
    lineas.push(`diag contador bandeja=${t} control=${control} en_control=${enControl} en_marco=${enMarco} visible=${visible} texto_forma=${forma}`);
  }
  return lineas;
}

/** Contadores del visor con espera (hasta `MS_CONTADORES_VISOR` por bandeja que falte). Nunca lanza. */
async function leerContadoresVisor(page: Page | undefined): Promise<ContadoresVisor> {
  const r: ContadoresVisor = { 1: null, 2: null };
  if (page === undefined) return r;
  const fin = Date.now() + MS_CONTADORES_VISOR;
  for (;;) {
    const faltan = BANDEJAS.filter((t) => r[t] === null);
    const k = await leerContadoresUnaVez(page, faltan);
    for (const t of faltan) r[t] = k[t];
    if (BANDEJAS.every((t) => r[t] !== null) || Date.now() >= fin || page.isClosed()) return r;
    await dormir(100);
  }
}

const textoContadores = (k: ContadoresVisor | null): string =>
  k === null ? "no_visto" : `notificaciones=${k[2] ?? "no_visto"} mensajes=${k[1] ?? "no_visto"}`;

/**
 * (T13) Contador de la captura: el leído AL ENTRAR al visor (antes de navegar); si una bandeja no se vio al entrar, el del
 * final. SOL real: tras cambiar de bandeja un contador puede dejar de verse (corrida del 2026-12-09: `notificaciones=no_visto`).
 */
const contadoresDeCaptura = (o: Observado): ContadoresVisor | null =>
  o.contadoresFinal === null && BANDEJAS.every((t) => o.contadoresInicio[t] === null)
    ? null
    : { 1: o.contadoresInicio[1] ?? o.contadoresFinal?.[1] ?? null, 2: o.contadoresInicio[2] ?? o.contadoresFinal?.[2] ?? null };

/** `content-type` seguro: tipo MIME con forma y `charset` con forma; si no, «otro». */
function tipoContenidoSeguro(ct: string | undefined): string {
  if (ct === undefined || ct.trim() === "") return "-";
  const [mime = "", ...params] = ct.split(";");
  const m = mime.trim().toLowerCase();
  const base = /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60}$/.test(m) ? m : "otro";
  const cs = params.map((p) => /^\s*charset\s*=\s*"?([A-Za-z0-9_.:-]{1,30})"?\s*$/i.exec(p)?.[1]).find((x) => x !== undefined);
  return cs === undefined ? base : `${base};charset=${cs.toLowerCase()}`;
}

/** Clase del cuerpo (sin valores): `vacio`, `json`, `html`, `texto` o `binario`. */
function claseCuerpo(b: Buffer): string {
  if (b.length === 0) return "vacio";
  const t = b.subarray(0, 512).toString("latin1").trimStart();
  if (t.startsWith("{") || t.startsWith("[")) return "json";
  if (t.startsWith("<")) return "html";
  if (t.startsWith("%PDF")) return "binario";
  return /[\u0000-\u0008\u000e-\u001f]/.test(t) ? "binario" : "texto";
}

type NombreLectura = "detalle" | "contenido" | "archivo" | "otras";
interface Bandeja {
  paginas: number;
  filas: number;
  /** (052) Días hasta la `fecVigencia` más próxima de sus filas, y cuántas ya vencieron (diagnóstico de filas faltantes). */
  vigenciaMinDias: number | null;
  vigenciaVencidas: number;
  vigenciaSinForma: number;
  totalRegistros: number | null;
  totalPaginas: number | null;
}
/** Lo observado en la red durante UNA captura (una sesión). */
interface Observado {
  listados: number;
  bandejas: Map<string, Bandeja>;
  /** (T13) Contador de no leídos de la captura: el de la entrada por bandeja; si no se vio al entrar, el del final. */
  contadores: ContadoresVisor | null;
  /** (T13) Contadores de no leídos del visor AL ENTRAR (vigilados desde la primera respuesta del visor, antes de navegar). */
  contadoresInicio: ContadoresVisor;
  /** (T13) Contadores al terminar la captura (antes del «Salir»). */
  contadoresFinal: ContadoresVisor | null;
  /** (T13) La vigilancia de los contadores al entrar ya empezó / debe parar (fin de la captura). */
  vigilancia: "no" | "activa" | "parar";
  /** (T13) Una línea por respuesta de lectura (detalle, contenido, archivo): método, parámetros, estado, tipo y tamaño. */
  respuestasLectura: string[];
  sinCuerpo: number;
  /** Respuestas (no abortadas) de lectura de un mensaje: el visor las pide solo tras cada listado y la guarda las aborta. */
  lecturas: Record<NombreLectura, number>;
  /** (052) Códigos que el visor pidió abrir en esta captura (solo en memoria; nunca se imprimen). */
  intentados: Set<string>;
  /** (052) Diagnóstico de los contadores al final (solo conteos y la forma enmascarada). */
  diagContadores: string[];
  /** (052) Filas cuyo indicador de leído no es 0 ni 1 (número): la puerta no confía en su estado. */
  estadosRaros: number;
  /** (052) Pedidos de detalle que NO salieron del marco del visor (no son «intentados»). */
  otrosPedidosLectura: number;
  /** (T13) Una línea por respuesta del listado (con tope): parámetros de la URL, contadores de la raíz, filas y orden. */
  respuestas: string[];
  /** (T13) Resumen del detalle que llegó (la lectura autorizada de `leer`): solo booleanos, conteos y clases. */
  detalle: ResumenDetalle | null;
}

/** (T13) Lo que `leer` imprime del detalle: nunca valores del mensaje ni del titular. */
interface ResumenDetalle {
  /** `true`/`false`, u «otro(tipo)» si no es booleano. */
  updateLeido: string;
  adjuntosConNombre: number;
  /** Bytes (UTF-8) de `msjMensaje`, o «-» si no es texto. */
  bytesMensaje: number | string;
  /** `countNotiMen` si son enteros pequeños (0–99 999); si no, «otro». */
  countNotiMen: string;
  /** Clase de `url` respecto del visor y del código pedido (`clasificarUrlContenido`). */
  url: string;
}
const observadoNuevo = (): Observado => ({
  listados: 0,
  bandejas: new Map(),
  contadores: null,
  contadoresInicio: { 1: null, 2: null },
  contadoresFinal: null,
  vigilancia: "no",
  respuestasLectura: [],
  sinCuerpo: 0,
  lecturas: { detalle: 0, contenido: 0, archivo: 0, otras: 0 },
  respuestas: [],
  detalle: null,
  intentados: new Set(),
  diagContadores: [],
  estadosRaros: 0,
  otrosPedidosLectura: 0,
});

/** (T13) Resumen seguro del JSON del detalle: registra `codUsuario`/`nombUsuario` como secretos antes de nada. */
function resumirDetalle(json: unknown, url: URL, alSecreto: (v: unknown) => void): ResumenDetalle | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  for (const k of JSON_VISOR.camposSensiblesDetalle) alSecreto(o[k]);
  const c = JSON_VISOR.detalle;
  const act = o[c.actualizaLeido];
  const lista = Array.isArray(o[c.adjuntos]) ? (o[c.adjuntos] as unknown[]) : [];
  const conNombre = lista.filter((a) => {
    const n = typeof a === "object" && a !== null ? (a as Record<string, unknown>)[c.nombreAdjunto] : undefined;
    return typeof n === "string" && n.trim() !== "";
  }).length;
  const msj = o[c.mensaje];
  const cnt = o["countNotiMen"];
  const cuenta =
    Array.isArray(cnt) && cnt.length <= 10 && cnt.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 100_000)
      ? `[${cnt.join(",")}]`
      : cnt === undefined
        ? "-"
        : "otro";
  const raw = o[c.url];
  const cod = url.searchParams.get(PARAMETROS_VISOR.codigo) ?? "";
  const clase = typeof raw === "string" || raw === null ? clasificarUrlContenido(raw, url.origin, cod).clase : `otro(${tipoDe(raw)})`;
  return {
    updateLeido: typeof act === "boolean" ? String(act) : `otro(${tipoDe(act)})`,
    adjuntosConNombre: conNombre,
    bytesMensaje: typeof msj === "string" ? Buffer.byteLength(msj, "utf8") : "-",
    countNotiMen: cuenta,
    url: clase,
  };
}

/** Tope de líneas `listado n=…` por captura. */
const MAX_LINEAS_RESPUESTA = 40;

/** Parámetros de la URL del listado: nombre enmascarado y valor solo si es corto (≤ 3, alfanumérico); si no, `otro(len)`. */
function parametrosImprimibles(url: URL): string {
  const partes: string[] = [];
  for (const [k, v] of [...url.searchParams].slice(0, 15)) {
    const valor = v === "" ? "(vacio)" : v.length <= 3 && /^[A-Za-z0-9]+$/.test(v) ? v : `otro(len=${v.length})`;
    partes.push(`${claveSegura(k)}=${valor}`);
  }
  return partes.length === 0 ? "(ninguno)" : partes.join(",");
}

/** Orden de una página según un campo de fecha: `desc`, `asc`, `mixto`, `igual`, `ilegible` (sin valores). */
function ordenFechas(filas: unknown[], campo: string): string {
  if (filas.length === 0) return "vacia";
  const ms: number[] = [];
  for (const f of filas) {
    const t = typeof f === "object" && f !== null ? (f as Record<string, unknown>)[campo] : undefined;
    const x = typeof t === "string" ? fechaLima(t) : null;
    if (x === null) return "ilegible";
    ms.push(x.ms);
  }
  let baja = false;
  let sube = false;
  for (let i = 1; i < ms.length; i++) {
    if ((ms[i] as number) < (ms[i - 1] as number)) baja = true;
    if ((ms[i] as number) > (ms[i - 1] as number)) sube = true;
  }
  return baja && sube ? "mixto" : baja ? "desc" : sube ? "asc" : "igual";
}

/** Valor numérico de un contador de la raíz (`total`, `records`, `startPage`, `endPage`): no son datos del contribuyente. */
const contadorRaiz = (x: unknown): string => (typeof x === "number" && Number.isFinite(x) ? String(x) : x === null ? "null" : x === undefined ? "-" : tipoDe(x));

/**
 * Mira las respuestas del contexto (nunca pide nada ni toca la página): arma la forma del JSON de `listNotiMenPag` y
 * `ajax/listarCarpetas`, cuenta páginas y filas por bandeja y detecta lecturas de un mensaje. Solo guarda conteos y formas.
 */
class Observador {
  readonly capturas: Observado[] = [];
  readonly formaListado: MapaForma = new Map();
  readonly formaCarpetas: MapaForma = new Map();
  /** (T13) Forma del JSON de `obtenerDetalleNotiMen` (solo la lectura autorizada de `leer` llega a responder). */
  readonly formaDetalle: MapaForma = new Map();
  respuestasListado = 0;
  respuestasCarpetas = 0;
  respuestasDetalle = 0;
  private readonly pendientes = new Set<Promise<void>>();
  /** Último contexto observado (el de la sesión en curso: el pool usa uno a la vez). */
  private contexto: BrowserContext | null = null;

  /** `alSecreto`: (T13) recibe `codUsuario`/`nombUsuario` del detalle para el filtro de salida. */
  constructor(private readonly alSecreto: (v: unknown) => void = () => undefined) {}

  /** Las respuestas siguientes cuentan en una captura nueva (otra sesión). */
  nuevaCaptura(): Observado {
    const o = observadoNuevo();
    this.capturas.push(o);
    return o;
  }

  get actual(): Observado {
    return this.capturas[this.capturas.length - 1] ?? this.nuevaCaptura();
  }

  observar(ctx: BrowserContext): void {
    this.contexto = ctx;
    ctx.on("response", (r) => this.alResponder(r, this.actual));
    // 052: el código que el visor pide abrir (el primero de cada listado; la guarda lo aborta). Solo en memoria: nunca sale.
    ctx.on("request", (q) => {
      try {
        const u = new URL(q.url());
        if (u.pathname !== RUTAS_VISOR.detalle) return;
        const cod = u.searchParams.get(PARAMETROS_VISOR.codigo);
        if (cod === null) return;
        // Solo cuenta como «intentado» lo que pide el marco del VISOR (el primero de cada listado). Otro pedido de
        // lectura (p. ej. la página del menú) se cuenta aparte: la guarda lo aborta igual y `lecturas_del_visor` lo vigila.
        let delVisor = false;
        try {
          delVisor = new URL(q.frame().url()).pathname.toLowerCase().includes(RUTAS_VISOR.ambitos[0]);
        } catch {
          delVisor = false;
        }
        if (!delVisor) {
          this.actual.otrosPedidosLectura++;
          return;
        }
        // Canónico como `idSunat` (sin ceros a la izquierda); uno que no lo es cuenta igual (queda «fuera del listado»).
        this.actual.intentados.add(codigoCanonico(cod) ?? `?${this.actual.intentados.size}`);
      } catch {
        // URL inválida: no es del visor
      }
    });
  }

  /**
   * (T13) Al final de la captura (antes del «Salir»): para la vigilancia de la entrada y lee los contadores del visor de la
   * sesión en curso (solo DOM). Devuelve el contador de la captura (el de la entrada; si faltó, el del final).
   */
  async contadoresVisor(o: Observado): Promise<ContadoresVisor | null> {
    o.vigilancia = "parar";
    const page = this.contexto?.pages().find((p) => !p.isClosed());
    o.contadoresFinal = await leerContadoresVisor(page);
    o.diagContadores = await diagnosticarContadores(page);
    return contadoresDeCaptura(o);
  }

  /**
   * (T13) Desde la primera respuesta del visor (listado o carpetas) y en paralelo con la navegación del portal, mira los
   * contadores hasta ver los dos (o hasta el tope o el fin de la captura): así quedan los de la ENTRADA, antes de cambiar
   * de bandeja. Solo DOM; nunca un clic ni un pedido. Nunca lanza.
   */
  private vigilarContadores(r: Response, o: Observado): void {
    if (o.vigilancia !== "no") return;
    let page: Page;
    try {
      page = r.frame().page();
    } catch {
      return;
    }
    o.vigilancia = "activa";
    void (async () => {
      const fin = Date.now() + MS_VIGILANCIA_CONTADORES;
      while (o.vigilancia === "activa" && Date.now() < fin && !page.isClosed()) {
        const faltan = BANDEJAS.filter((t) => o.contadoresInicio[t] === null);
        if (faltan.length === 0) return;
        const k = await leerContadoresUnaVez(page, faltan);
        for (const t of faltan) if (o.vigilancia === "activa" && k[t] !== null) o.contadoresInicio[t] = k[t];
        await dormir(100);
      }
    })().catch(() => undefined);
  }

  /** Espera las lecturas de cuerpo en curso (sin lanzar). */
  async vaciar(): Promise<void> {
    while (this.pendientes.size > 0) await Promise.allSettled([...this.pendientes]);
  }

  private alResponder(r: Response, o: Observado): void {
    let url: URL;
    try {
      url = new URL(r.url());
    } catch {
      return;
    }
    const ruta = url.pathname;
    const pendiente = (trabajo: Promise<void>): void => {
      this.pendientes.add(trabajo);
      void trabajo.finally(() => this.pendientes.delete(trabajo));
    };
    if (ruta === RUTAS_VISOR.listado || ruta === RUTA_CARPETAS) {
      this.vigilarContadores(r, o);
      pendiente(this.leerJson(r, o, ruta, url));
      return;
    }
    const baja = ruta.toLowerCase();
    let nombre: NombreLectura | null = null;
    if (ruta === RUTAS_VISOR.detalle) nombre = "detalle";
    else if (ruta === RUTAS_VISOR.archivo) nombre = "archivo";
    else if (baja.startsWith("/cl-ti-iagenerador/")) nombre = "contenido";
    else if (RUTAS_VISOR.ambitos.some((a) => baja.includes(a)) && !(RUTAS_VISOR.permitidas as readonly string[]).includes(ruta)) nombre = "otras";
    if (nombre === null) return;
    o.lecturas[nombre]++;
    pendiente(this.leerLectura(r, o, nombre, url));
  }

  /**
   * (T13) Una respuesta de lectura que llegó: método, NOMBRES de parámetros (enmascarados), estado, `content-type` seguro,
   * tamaño y clase del cuerpo; del detalle además su forma (`formaDetalle`: mismos criterios que `listNotiMenPag`). Nunca
   * valores, códigos ni texto del cuerpo.
   */
  private async leerLectura(r: Response, o: Observado, nombre: NombreLectura, url: URL): Promise<void> {
    let cuerpo: Buffer | null = null;
    try {
      cuerpo = await r.body();
    } catch {
      cuerpo = null;
    }
    const clase = cuerpo === null ? "ilegible" : claseCuerpo(cuerpo);
    if (o.respuestasLectura.length < MAX_LINEAS_RESPUESTA) {
      o.respuestasLectura.push(
        `respuesta_lectura recurso=${nombre} metodo=${r.request().method()} params=${nombresParametros(url).join(",") || "(ninguno)"} ` +
          `estado=${r.status()} content_type=${tipoContenidoSeguro(r.headers()["content-type"])} bytes=${cuerpo?.length ?? "-"} cuerpo=${clase}`,
      );
    }
    if (nombre !== "detalle" || cuerpo === null || clase !== "json" || cuerpo.length > MAX_BYTES_FORMA) return;
    try {
      const ct = r.headers()["content-type"] ?? "";
      const latin = /charset\s*=\s*"?(iso-8859-1|latin1|windows-1252)/i.test(ct);
      const json: unknown = JSON.parse(cuerpo.toString(latin ? "latin1" : "utf8"));
      o.detalle = resumirDetalle(json, url, this.alSecreto);
      acumularForma(json, "$", 0, this.formaDetalle);
      this.respuestasDetalle++;
    } catch {
      o.respuestasLectura.push(`respuesta_lectura recurso=detalle json=invalido`);
    }
  }

  private async leerJson(r: Response, o: Observado, ruta: string, url: URL): Promise<void> {
    let json: unknown;
    try {
      const texto = await r.text();
      if (texto.length > MAX_BYTES_FORMA) throw new Error("grande");
      json = JSON.parse(texto);
    } catch {
      o.sinCuerpo++;
      return;
    }
    if (ruta === RUTA_CARPETAS) {
      this.respuestasCarpetas++;
      acumularForma(json, "$", 0, this.formaCarpetas);
      return;
    }
    this.respuestasListado++;
    o.listados++;
    acumularForma(json, "$", 0, this.formaListado);
    const c = JSON_VISOR.campos;
    const tipo = url.searchParams.get(PARAMETROS_VISOR.tipo);
    const bandeja = tipo === "1" || tipo === "2" ? tipo : "?";
    const b = o.bandejas.get(bandeja) ?? {
      paginas: 0,
      filas: 0,
      totalRegistros: null,
      totalPaginas: null,
      vigenciaMinDias: null,
      vigenciaVencidas: 0,
      vigenciaSinForma: 0,
    };
    const raiz = typeof json === "object" && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
    const lista = raiz[c.filas];
    const filas = Array.isArray(lista) ? (lista as unknown[]) : [];
    b.paginas++;
    b.filas += filas.length;
    const ahora = new Date();
    for (const f of filas) {
      const ind = typeof f === "object" && f !== null ? (f as Record<string, unknown>)[c.leido] : undefined;
      if (ind !== 0 && ind !== 1) o.estadosRaros++;
      const d = diasVigencia(typeof f === "object" && f !== null ? (f as Record<string, unknown>)["fecVigencia"] : undefined, ahora);
      if (d === null) b.vigenciaSinForma++;
      else {
        if (d < 0) b.vigenciaVencidas++;
        b.vigenciaMinDias = b.vigenciaMinDias === null ? d : Math.min(b.vigenciaMinDias, d);
      }
    }
    const entero = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
    b.totalRegistros = entero(raiz[c.totalRegistros]) ?? b.totalRegistros;
    b.totalPaginas = entero(raiz[c.totalPaginas]) ?? b.totalPaginas;
    o.bandejas.set(bandeja, b);
    // T13: una línea por respuesta, en orden: parámetros (cortos), contadores de la raíz, filas, leídos según el valor
    // provisional de `INDICADOR_LEIDO` y orden de las dos fechas candidatas. Nunca códigos, asuntos ni fechas.
    if (o.respuestas.length < MAX_LINEAS_RESPUESTA) {
      const leidas = filas.filter((f) => typeof f === "object" && f !== null && (f as Record<string, unknown>)[c.leido] === INDICADOR_LEIDO).length;
      o.respuestas.push(
        `listado n=${o.listados} metodo=${r.request().method()} estado=${r.status()} params=${parametrosImprimibles(url)} ` +
          `page=${contadorRaiz(raiz[c.pagina])} total=${contadorRaiz(raiz[c.totalPaginas])} records=${contadorRaiz(raiz[c.totalRegistros])} ` +
          `startPage=${contadorRaiz(raiz[c.paginaInicio])} endPage=${contadorRaiz(raiz[c.paginaFin])} filas=${filas.length} ` +
          `leidos_si_${c.leido}_es_${INDICADOR_LEIDO}=${leidas} orden_fecPublica=${ordenFechas(filas, "fecPublica")} orden_fecEnvio=${ordenFechas(filas, "fecEnvio")}`,
      );
    }
  }
}

/**
 * Diagnóstico del buzón: los errores traducidos, las fallas de la barrera y los inventarios salen enseguida (como en el
 * contrato de 045); los pedidos abortados por las guardas y los fallos de red se agrupan por forma (host, ruta enmascarada,
 * método, recurso): ahí se ve qué estáticos del visor real aborta la lista blanca. El resto solo se cuenta por tipo.
 */
class DiagnosticoBuzon {
  private readonly porTipo = new Map<string, number>();
  private readonly agrupados = new Map<string, { linea: string; n: number }>();
  private sinAgrupar = 0;
  /** (T13) Paso de `obtenerMensaje` donde se lanzó el error (evento `fallo_lectura`), si lo hubo. */
  pasoFallo: string | null = null;

  constructor(
    private readonly emitirLinea: (linea: string) => void,
    private readonly filtro: FiltroSalida,
  ) {}

  alEvento = (ev: EventoDiagnosticoSol): void => {
    this.porTipo.set(ev.tipo, (this.porTipo.get(ev.tipo) ?? 0) + 1);
    // T13: hosts y rutas (ya enmascaradas) de SUNAT son públicos: un valor del buzón que sea parte de ellos no los omite.
    this.filtro.agregarPublico(ev.host);
    this.filtro.agregarPublico(ev.ruta);
    if (ev.tipo === "abortado_guarda" || ev.tipo === "fallo_pedido") {
      const campos: [string, string | number | undefined][] = [
        ["tipo", ev.tipo],
        ["motivo", ev.motivo],
        ["barrera", ev.barrera],
        ["host", ev.host],
        ["ruta", ev.ruta === undefined ? undefined : rutaImprimible(ev.ruta)],
        ["params", ev.parametros === undefined ? undefined : ev.parametros.join(",")],
        ["metodo", ev.metodo],
        ["recurso", ev.recurso],
        ["red", ev.codigoRed],
      ];
      const linea = campos
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(" ");
      const previo = this.agrupados.get(linea);
      if (previo !== undefined) previo.n++;
      else if (this.agrupados.size < 60) this.agrupados.set(linea, { linea, n: 1 });
      else this.sinAgrupar++;
      return;
    }
    if (ev.tipo === "fallo_lectura") this.pasoFallo = ev.paso ?? "-";
    if (ev.tipo === "error_traducido" || ev.tipo === "fallo_barrera" || ev.tipo === "inventario" || ev.tipo === "fallo_lectura") {
      for (const l of lineasDiagnostico(ev)) this.emitirLinea(l);
    }
  };

  resumen(): string[] {
    const tipos = [...this.porTipo].map(([t, n]) => `${t}=${n}`).join(" ");
    const lineas = [`buzon eventos_diagnostico ${tipos === "" ? "ninguno" : tipos}`];
    for (const { linea, n } of this.agrupados.values()) lineas.push(`buzon abortado n=${n} ${linea}`);
    if (this.sinAgrupar > 0) lineas.push(`buzon abortado otros=${this.sinAgrupar} (sobre el tope de formas distintas)`);
    if (this.agrupados.size === 0) lineas.push("buzon abortado ninguno");
    return lineas;
  }
}

interface Captura {
  mensajes: MetadatosMensajeSol[];
  /** Se siguieron los cursores hasta `siguiente = null`. */
  completa: boolean;
  msLlamadas: number[];
  msTotal: number;
}

/**
 * Sigue los cursores de `listarMensajes` (200 por llamada) hasta el final o hasta `parar(mensajes)`. No cierra la sesión (lo
 * hace quien llama, con `cerrarSesion`). Un error del portal sube tal cual (quien llama lo describe sin valores).
 */
async function capturar(
  portal: PlaywrightSolPortal,
  cred: CredencialSol,
  alRecibir: (m: MetadatosMensajeSol[]) => void,
  parar: (m: MetadatosMensajeSol[]) => boolean = () => false,
): Promise<Captura> {
  const t0 = performance.now();
  const mensajes: MetadatosMensajeSol[] = [];
  const msLlamadas: number[] = [];
  let cursor: string | null = null;
  let completa = false;
  for (let i = 0; i < MAX_LLAMADAS_CAPTURA; i++) {
    const t = performance.now();
    const pagina = await portal.listarMensajes(cred, { cursor, limite: 200 });
    msLlamadas.push(Math.round(performance.now() - t));
    alRecibir(pagina.mensajes);
    mensajes.push(...pagina.mensajes);
    cursor = pagina.siguiente;
    if (cursor === null) {
      completa = true;
      break;
    }
    if (parar(mensajes)) break;
  }
  return { mensajes, completa, msLlamadas, msTotal: Math.round(performance.now() - t0) };
}

const nuevaCredencial = (): CredencialSol => ({ ruc: leer("SOL_CONTRATO_RUC"), usuarioSol: leer("SOL_CONTRATO_USUARIO"), claveSol: leer("SOL_CONTRATO_CLAVE") });

/** Corre `fn` y hace «Salir» siempre; devuelve cuánto tardó el cierre. */
async function conSesion<T>(portal: PlaywrightSolPortal, cred: CredencialSol, fn: () => Promise<T>): Promise<{ valor: T; msCierre: number }> {
  let valor: T;
  let msCierre = 0;
  try {
    valor = await fn();
  } finally {
    // `cerrarSesion` no lanza; si `fn` falló, el error de `fn` es el que sube.
    const t = performance.now();
    await portal.cerrarSesion(cred);
    msCierre = Math.round(performance.now() - t);
  }
  return { valor, msCierre };
}

/** Líneas de resumen de una captura: solo conteos, «si/no» y tiempos. */
function lineasCaptura(n: number, c: Captura, o: Observado, msCierre: number): string[] {
  const idsUnicos = new Set(c.mensajes.map((m) => m.idSunat));
  const leidos = c.mensajes.filter((m) => m.leidoEnSunat).length;
  const fechasIso = c.mensajes.filter((m) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(m.fecha)).length;
  const descendente = c.mensajes.every((m, i) => i === 0 || (c.mensajes[i - 1] as MetadatosMensajeSol).fecha >= m.fecha || !/^\d{4}-/.test(m.fecha));
  const lineas = [
    `captura ${n} llamadas=${c.msLlamadas.length} mensajes=${c.mensajes.length} leidos=${leidos} no_leidos=${c.mensajes.length - leidos} ` +
      `sin_duplicados=${idsUnicos.size === c.mensajes.length ? "si" : "no"} fechas_iso=${fechasIso}/${c.mensajes.length} ` +
      `orden_descendente=${descendente ? "si" : "no"} completa=${c.completa ? "si" : "no"}`,
    `captura ${n} tiempos_ms llamadas=[${c.msLlamadas.join(",")}] total=${c.msTotal} salir=${msCierre}`,
  ];
  const bandejas = [...o.bandejas].sort(([a], [b]) => a.localeCompare(b));
  const totalDeclarado = bandejas.reduce((s, [, b]) => s + (b.totalRegistros ?? 0), 0);
  lineas.push(`captura ${n} visor listados=${o.listados} sin_cuerpo=${o.sinCuerpo} bandejas=${bandejas.length}`);
  for (const [nombre, b] of bandejas) {
    lineas.push(`captura ${n} bandeja=${nombre} paginas_pedidas=${b.paginas} filas_vistas=${b.filas} total_registros=${b.totalRegistros ?? "-"} total_paginas=${b.totalPaginas ?? "-"}`);
    // 052: si faltan filas (filas_vistas < total_registros), ¿las que llegan están por vencer? (la vigencia vencida es la hipótesis)
    lineas.push(
      `captura ${n} bandeja=${nombre} faltan=${Math.max(0, (b.totalRegistros ?? b.filas) - b.filas)} ` +
        `vigencia_dias_min=${b.vigenciaMinDias ?? "-"} vigencia_vencidas=${b.vigenciaVencidas} vigencia_sin_forma=${b.vigenciaSinForma}`,
    );
  }
  lineas.push(`captura ${n} mensajes_vs_total_declarado=${c.mensajes.length}/${totalDeclarado} coherente=${c.mensajes.length === totalDeclarado ? "si" : "no"}`);
  lineas.push(
    `captura ${n} contador_visor ${textoContadores(o.contadores)} ` +
      `(al_entrar ${textoContadores(o.contadoresInicio)} al_final ${textoContadores(o.contadoresFinal)})`,
  );
  for (const l of o.diagContadores) lineas.push(`captura ${n} ${l}`);
  lineas.push(`captura ${n} lecturas_del_visor detalle=${o.lecturas.detalle} contenido=${o.lecturas.contenido} archivo=${o.lecturas.archivo} otras_del_ambito=${o.lecturas.otras}`);
  return lineas;
}

/** (T13) Líneas de `leer` que salen siempre, también si falló. Solo conteos, nombres de campos, tipos y estados. */
function lineasLeer(observador: Observador, diag: DiagnosticoBuzon): string[] {
  const o = observador.capturas[observador.capturas.length - 1];
  const l = o?.lecturas ?? { detalle: 0, contenido: 0, archivo: 0, otras: 0 };
  const d = o?.detalle ?? null;
  return [
    `leer lecturas_del_visor detalle=${l.detalle} contenido=${l.contenido} archivo=${l.archivo} otras_del_ambito=${l.otras}`,
    `leer paso_del_fallo=${diag.pasoFallo ?? "ninguno"}`,
    d === null
      ? "leer detalle ninguno"
      : `leer detalle updateLeido=${d.updateLeido} adjuntos_con_nombre=${d.adjuntosConNombre} msjMensaje_bytes=${d.bytesMensaje} ` +
        `countNotiMen=${d.countNotiMen} url_contenido=${d.url}`,
    ...(d?.updateLeido === "true" ? [ALERTA_MARCADO] : []),
    ...(o === undefined || o.respuestasLectura.length === 0 ? ["leer respuesta_lectura ninguna"] : o.respuestasLectura.map((x) => `leer ${x}`)),
    ...lineasForma("obtenerDetalleNotiMen", observador.formaDetalle, observador.respuestasDetalle),
  ];
}

/** (T13) `updateLeido: true` en el detalle: SUNAT acaba de marcar leído el mensaje abierto. */
const ALERTA_MARCADO =
  "ALERTA updateLeido=true: SUNAT marcó leído el mensaje al pedir su detalle (la regla de leído falló): NO use la puerta ni abra producción";

/** Una captura en la que el visor no leyó nada (listar y puerta): si alguna lectura llegó a la red, la guarda no la frenó. */
function exigirSinLecturas(o: Observado, n: number): void {
  const l = o.lecturas;
  if (l.detalle + l.contenido + l.archivo + l.otras > 0) {
    emitir(`ALERTA captura ${n}: el visor leyó un mensaje (la guarda no abortó la lectura): NO use la puerta ni abra producción`);
    throw new FalloContrato("el visor pidió el detalle de un mensaje: ver la línea ALERTA y lecturas_del_visor");
  }
}

describe.skipIf(!activa)("contrato SOL real (manual, SOL_CONTRATO=1)", () => {
  let pool: PoolNavegador | null = null;

  afterAll(async () => {
    await pool?.cerrar();
  });

  it.skipIf(hayBuzon)(
    "login, pantallas intermedias, menú y salida",
    async () => {
      // Sin valores en los mensajes: solo los nombres de las variables que faltan.
      const faltan = ["SOL_CONTRATO_RUC", "SOL_CONTRATO_USUARIO", "SOL_CONTRATO_CLAVE"].filter((n) => leer(n) === "");
      expect(faltan, `faltan variables de entorno: ${faltan.join(", ")}`).toEqual([]);
      const canal = canalDelEntorno();
      const urlInicio = leer("SOL_CONTRATO_URL_INICIO"); // solo pruebas de esta misma prueba: 127.0.0.1 (lo valida abrirSesionSol)

      // SOL_CONTRATO_VISIBLE=0: sin ventana (headless), solo para comparar; SOL real lo corta (P-7). Por omisión con
      // ventana, como el pool del worker (SOL_NAVEGADOR). No cambia la identificación del navegador.
      const visible = leer("SOL_CONTRATO_VISIBLE") !== "0"; // P-7: con ventana por omisión; "0" = headless
      const lanzar = (): Promise<Browser> =>
        chromium.launch({ headless: !visible, ...(canal === null ? {} : { channel: canal }) });
      pool = new PoolNavegador({ maxContextos: 1, reciclarCada: 1, lanzar });
      emitir(`canal=${canal ?? "chromium-playwright"} visible=${visible} msPorPaso=${MS_POR_PASO_SOL} msTotal=${MS_TOTAL_SOL}`);

      let sesion: SesionSol | null = null;
      const filtro = new FiltroSalida([leer("SOL_CONTRATO_RUC"), leer("SOL_CONTRATO_USUARIO"), leer("SOL_CONTRATO_CLAVE")]);
      const diagnostico = (ev: EventoDiagnosticoSol): void => {
        for (const linea of lineasDiagnostico(ev)) emitirSinSecretos(linea, filtro);
      };
      const t0 = performance.now();
      try {
        sesion = await abrirSesionSol(
          pool,
          { ruc: leer("SOL_CONTRATO_RUC"), usuarioSol: leer("SOL_CONTRATO_USUARIO"), claveSol: leer("SOL_CONTRATO_CLAVE") },
          { msPorPaso: MS_POR_PASO_SOL, msTotal: MS_TOTAL_SOL, diagnostico, ...(urlInicio === "" ? {} : { urlInicio }) },
        );
      } catch (e) {
        const { clase, detalle } = describirError(e);
        emitir(`FALLO en login tras ${ms(t0)}: clase=${clase} detalle=${detalle}`);
        if (clase === "ErrorCredencial" || detalle === "captcha") {
          emitir("NO reintentar: puede bloquear la clave SOL o activar más desafíos. Revise la clave o espere.");
        }
        throw new Error("el login contra SOL falló: ver la línea [contrato-sol] FALLO (clase y detalle)");
      }

      const tLogin = ms(t0);
      const vistas = sesion.pantallasVistas;
      emitir(`pantallas vistas (${vistas.length}): ${vistas.join(" > ")}`);
      emitir(`login hasta menú: ${tLogin}`);

      const t1 = performance.now();
      await sesion.cerrar();
      emitir(`salir y cerrar contexto: ${ms(t1)} salida=${sesion.salida ?? "-"}`);
      emitir("resultado: OK (login, intermedias, menú y salida)");

      expect(vistas[vistas.length - 1], "la última pantalla vista es el menú").toBe("menu");
    },
    TIMEOUT_MS,
  );

  it.skipIf(!hayBuzon)(
    "buzón (SOL_CONTRATO_BUZON): listar, puerta o leer",
    async () => {
      const faltan = ["SOL_CONTRATO_RUC", "SOL_CONTRATO_USUARIO", "SOL_CONTRATO_CLAVE"].filter((n) => leer(n) === "");
      expect(faltan, `faltan variables de entorno: ${faltan.join(", ")}`).toEqual([]);
      const modo = modoDelEntorno();
      if (modo === null) throw new FalloContrato("SOL_CONTRATO_BUZON no válido: use listar, puerta o leer");
      if (modo === "puerta") exigirAutorizacionTitular(leer("SOL_CONTRATO_AUTORIZACION"));
      const canal = canalDelEntorno();
      const urlInicio = leer("SOL_CONTRATO_URL_INICIO");
      const visible = leer("SOL_CONTRATO_VISIBLE") !== "0";

      // Todo lo que se imprime pasa por el filtro anti-canarios (T13, `test/contrato-salida.ts`): las credenciales siempre y,
      // en cuanto se leen, los códigos (5+ dígitos), asuntos y nombres de adjunto (8+) del buzón; no los remitentes ni lo
      // que sea parte de un host o ruta de SUNAT (sobrecoincidían: corrida 1 de T13).
      const filtro = new FiltroSalida([leer("SOL_CONTRATO_RUC"), leer("SOL_CONTRATO_USUARIO"), leer("SOL_CONTRATO_CLAVE")]);
      const linea = (l: string): void => emitirSinSecretos(l, filtro);
      const registrar = (ms: readonly MetadatosMensajeSol[]): void => filtro.agregarMensajes(ms);

      const observador = new Observador((v) => filtro.agregarSecreto(v));
      const diag = new DiagnosticoBuzon(linea, filtro);
      const lanzar = async (): Promise<Browser> => {
        const b = await chromium.launch({ headless: !visible, ...(canal === null ? {} : { channel: canal }) });
        // Cada contexto que abre el pool se observa (solo lectura de lo que ya viaja por la red).
        const crear = b.newContext.bind(b);
        b.newContext = (async (...args: Parameters<Browser["newContext"]>) => {
          const ctx = await crear(...args);
          observador.observar(ctx);
          return ctx;
        }) as Browser["newContext"];
        return b;
      };
      pool = new PoolNavegador({ maxContextos: 1, reciclarCada: 1, lanzar });
      const portal = new PlaywrightSolPortal(pool, {
        msPorPaso: MS_POR_PASO_SOL,
        msTotal: MS_TOTAL_SOL,
        diagnostico: diag.alEvento,
        ...(urlInicio === "" ? {} : { urlInicio }),
      });
      emitir(
        `canal=${canal ?? "chromium-playwright"} visible=${visible} modo=${modo} ${franjaLima()} msPorPaso=${MS_POR_PASO_SOL} msTotal=${MS_TOTAL_SOL} ` +
          `msTotalCaptura=${MS_TOTAL_CAPTURA_SOL} maxPaginasPortal=${MAX_PAGINAS_PORTAL_SOL} ` +
          `indicador_leido=${JSON_VISOR.campos.leido}==${INDICADOR_LEIDO} confirmado=${INDICADOR_LEIDO_CONFIRMADO ? "si" : "no"}`,
      );

      /** Una captura completa en una sesión nueva (un login y un «Salir»): sus líneas y que el visor no leyó nada. */
      const capturaCompleta = async (n: number): Promise<Captura> => {
        const o = observador.nuevaCaptura();
        const cred = nuevaCredencial();
        const { valor: c, msCierre } = await conSesion(portal, cred, async () => {
          const c = await capturar(portal, cred, registrar);
          // T13: contadores de no leídos del visor (solo el número): los de la entrada (si faltó uno, el del final), antes del «Salir».
          o.contadores = await observador.contadoresVisor(o);
          return c;
        });
        await observador.vaciar();
        for (const l of lineasCaptura(n, c, o, msCierre)) linea(l);
        exigirSinLecturas(o, n);
        if (!c.completa) throw new FalloContrato("la captura no llegó al final (tope de llamadas): ver completa=no");
        return c;
      };

      const t0 = performance.now();
      try {
        if (modo === "listar") {
          await capturaCompleta(1);
          emitir("resultado: OK (listar: captura completa sin leer ningún mensaje)");
        } else if (modo === "puerta") {
          // 052: el objetivo es lo que el visor intentó abrir solo (el primero de cada listado), no el más reciente del buzón.
          const c1 = await capturaCompleta(1);
          const o1 = observador.capturas[observador.capturas.length - 1] as Observado;
          const aPuerta = (c: Captura, o: Observado) => capturaPuerta(c.mensajes, o.contadores, o.estadosRaros);
          const p1 = aPuerta(c1, o1);
          const objetivo = intentadosNoLeidos(o1.intentados, p1);
          emitir(
            `puerta intentados=${o1.intentados.size} intentados_no_leidos=${objetivo.size} no_leidos=${p1.noLeidos.size} ` +
              `mensajes=${c1.mensajes.length} otros_pedidos_de_lectura=${o1.otrosPedidosLectura}`,
          );
          if (objetivo.size === 0) {
            throw new FalloContrato("puerta: ningún mensaje que el visor intentó abrir está no leído; no se hizo la segunda captura");
          }
          const c2 = await capturaCompleta(2);
          const o2 = observador.capturas[observador.capturas.length - 1] as Observado;
          const v = veredictoPuerta(o1.intentados, p1, aPuerta(c2, o2));
          linea(
            `puerta intentados_no_leidos=${v.intentadosNoLeidos} siguen_no_leidos=${v.siguenNoLeidos} ` +
              `conjunto_no_leidos=${v.perdidos === 0 && v.nuevos === 0 ? "iguales" : "distintos"} captura1=${p1.noLeidos.size} ` +
              `captura2=${c2.mensajes.filter((m) => !m.leidoEnSunat).length} perdidos=${v.perdidos} nuevos=${v.nuevos} ` +
              `intentados_fuera_del_listado=${v.intentadosFueraDelListado} indicador_raro=${v.estadosRaros}`,
          );
          linea(
            `puerta contador_visor comparados=${v.contadoresComparados} coherentes=${v.contadoresCoherentes ? "si" : "no"} ` +
              `captura1 ${textoContadores(o1.contadores)} captura2 ${textoContadores(o2.contadores)}`,
          );
          emitir(`PUERTA ${v.resultado === "INCONCLUSA" ? "INCONCLUSA (sin contador comparable, llegadas sin los dos contadores, intentado fuera del listado o indicador raro: repetir)" : v.resultado}`);
          emitir(
            v.resultado === "FAVORABLE"
              ? "Anote este resultado en resultados.md; la fecha de la autorización es la de SOL_PUERTA_BUZON."
              : "No abra producción (SOL_PUERTA_BUZON) con este resultado; no abra el mensaje en SOL y avise.",
          );
          if (v.resultado !== "FAVORABLE") throw new FalloContrato("puerta: ver las líneas puerta … (no favorable o inconclusa)");
          emitir("resultado: OK (puerta: los intentados no leídos siguen no leídos y no se perdió ningún no leído)");
        } else {
          const o = observador.nuevaCaptura();
          const cred = nuevaCredencial();
          const { valor: r, msCierre } = await conSesion(portal, cred, async () => {
            // Lista solo hasta encontrar un mensaje que SOL ya da por leído (en esta misma sesión: P-1).
            const c = await capturar(portal, cred, registrar, (ms) => ms.some((m) => m.leidoEnSunat));
            const leido = c.mensajes.find((m) => m.leidoEnSunat);
            if (leido === undefined) return { c, msObtener: 0, mensaje: null };
            exigirSinLecturas(o, 1); // antes de abrir nada: el listado no debe haber leído
            const t = performance.now();
            const mensaje = await portal.obtenerMensaje(cred, leido.idSunat, TOPES_LECTURA);
            return { c, msObtener: Math.round(performance.now() - t), mensaje };
          });
          await observador.vaciar();
          linea(
            `leer listado_hasta_leido llamadas=${r.c.msLlamadas.length} mensajes=${r.c.mensajes.length} ` +
              `leidos=${r.c.mensajes.filter((m) => m.leidoEnSunat).length} completa=${r.c.completa ? "si" : "no"}`,
          );
          if (r.mensaje === null) {
            emitir("leer: no hay ningún mensaje leído en el buzón: no se abrió ninguno (un no leído nunca se abre)");
            throw new FalloContrato("leer: no hay un mensaje leído para abrir; no se abrió otro");
          }
          const m = r.mensaje;
          for (const a of m.adjuntos) filtro.agregarTexto(a.nombre);
          // T13: en 046 los adjuntos salen solo como metadatos (`descargable: false`): `bajarArchivo` nunca se pide.
          const conBytes = m.adjuntos.filter((a) => "bytes" in a);
          const noDescargables = m.adjuntos.filter((a) => "descargable" in a).length;
          linea(
            `leer mensaje formato=${m.contenido.formato} contenido_bytes=${Buffer.byteLength(m.contenido.cuerpo, "utf8")} adjuntos=${m.adjuntos.length} ` +
              `con_bytes=${conBytes.length} no_descargables=${noDescargables} marcaLeido=${String(m.marcaLeido)}`,
          );
          linea(`leer tiempos_ms obtener=${r.msObtener} listar=${r.c.msTotal} salir=${msCierre}`);
          const l = o.lecturas;
          const conUrl = o.detalle?.url === "usable" ? 1 : 0;
          const esperado = l.detalle === 1 && l.contenido === conUrl && l.archivo === 0 && l.otras === 0;
          linea(`leer lecturas_del_visor detalle=${l.detalle} contenido=${l.contenido} archivo=${l.archivo} otras_del_ambito=${l.otras} esperado=${esperado ? "si" : "no"}`);
          if (o.detalle?.updateLeido === "true") {
            emitir(ALERTA_MARCADO);
            throw new FalloContrato("leer: updateLeido=true: ver la línea ALERTA");
          }
          if (l.detalle > 1 || l.contenido > 1 || l.archivo > 0 || l.otras > 0) {
            emitir("ALERTA: se leyó más de lo autorizado (un mensaje, una vez)");
            throw new FalloContrato("leer: el visor leyó más de lo autorizado: ver lecturas_del_visor");
          }
          if (m.marcaLeido) throw new FalloContrato("leer: marcaLeido debía ser false");
          emitir("resultado: OK (leer: un mensaje ya leído, una sola lectura)");
        }
      } catch (e) {
        if (e instanceof FalloContrato) throw e;
        const { clase, detalle } = describirError(e);
        emitir(`FALLO en buzón (${modo}) tras ${ms(t0)}: clase=${clase} detalle=${detalle}`);
        if (detalle === "marcado_por_sunat") emitir(ALERTA_MARCADO);
        if (modo === "leer" && detalle === "no_disponible" && !INDICADOR_LEIDO_CONFIRMADO) {
          emitir("leer: P-1 sigue cerrado hasta confirmar qué valor de indEstado es «leído» (INDICADOR_LEIDO_CONFIRMADO=false); no se abrió nada");
        }
        if (clase === "ErrorCredencial" || detalle === "captcha") {
          emitir("NO reintentar: puede bloquear la clave SOL o activar más desafíos. Revise la clave o espere.");
        }
        throw new Error("la prueba del buzón falló: ver la línea [contrato-sol] FALLO (clase y detalle)");
      } finally {
        // Formas y pedidos abortados: también si falló (es cuando más sirven).
        await observador.vaciar();
        for (const l of [
          // T13: cada respuesta del listado (parámetros, contadores de la raíz, filas, orden), también si falló.
          ...observador.capturas.flatMap((o, i) => o.respuestas.map((r) => `captura ${i + 1} ${r}`)),
          ...lineasForma("listNotiMenPag", observador.formaListado, observador.respuestasListado),
          ...lineasForma("listarCarpetas", observador.formaCarpetas, observador.respuestasCarpetas),
          // T13: en `leer`, SIEMPRE (también si falló): lecturas que llegaron, paso del fallo, respuestas de lectura (método,
          // nombres de parámetros, estado, content-type, tamaño) y la forma del JSON del detalle si llegó.
          ...(modo === "leer" ? lineasLeer(observador, diag) : []),
          ...diag.resumen(),
        ]) {
          linea(l);
        }
      }
    },
    TIMEOUT_BUZON_MS,
  );
});
