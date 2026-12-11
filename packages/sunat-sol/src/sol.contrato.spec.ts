/**
 * Prueba de contrato MANUAL contra SOL real (spec 045, T7, CA-10). La corre el usuario, en su máquina, con su propio RUC.
 * NUNCA corre en `test`, `test:int` ni en CI (`vitest.config.mts` la excluye y solo la incluye con `--mode contrato`
 * y `SOL_CONTRATO=1`). Instrucciones paso a paso (Windows/PowerShell): `packages/sunat-sol/README.md`.
 *
 *   SOL_CONTRATO=1 pnpm --filter @contapp/sunat-sol test:contrato      (PowerShell: $env:SOL_CONTRATO="1"; pnpm ...)
 *
 * Variables de entorno de la sesión (nunca de un archivo que esta prueba lea): SOL_CONTRATO_RUC, SOL_CONTRATO_USUARIO,
 * SOL_CONTRATO_CLAVE. Opcional: SOL_CONTRATO_CANAL = `msedge` | `chrome` | `chromium` (navegador instalado en el equipo,
 * útil en Windows sin descargar Chromium de Playwright).
 *
 * Hace UN solo login (no hay reintentos: una clave mala o un captcha no se repiten), cruza las pantallas intermedias, llega
 * al menú y hace «Salir». No abre el buzón ni toca ninguna pantalla más (la guarda del navegador bloquea las lecturas).
 *
 * Imprime solo líneas `[contrato-sol]` con: nombres de pantallas vistas, tiempos por fase y, si falla, la clase del error y su
 * `detalle` literal. Nunca valores (RUC, usuario, clave), URLs, textos de página ni el mensaje crudo de ningún error: los
 * fallos usan mensajes fijos para que vitest tampoco los muestre.
 *
 * T11: además una línea `[contrato-sol] diag …` por evento del diagnóstico seguro (`OpcionesSol.diagnostico`): fase, tipo,
 * host de SUNAT (o «externo»), ruta enmascarada, nombres de parámetros (sin valores), método, recurso, estado HTTP, token
 * `net::ERR_*`, motivo de la guarda, clase del error y rama de la traducción. Una ruta con 5+ dígitos seguidos se imprime
 * `*`, y una línea que contuviera el RUC, el usuario o la clave no se imprime.
 *
 * Si una intermedia no se pudo resolver o la pantalla no se reconoce, `diag … tipo=inventario` por frame (principal, iframe
 * conocido por su id —`ifrVCE`— u «otro»; host, ¿modal visible?, cuántos clicables) y una línea por clicable (etiqueta,
 * rol, visible, habilitado, cubierto) cuyo texto, `aria-label` y `value` solo se nombran si son un rótulo de
 * `ROTULOS_INVENTARIO`; si no, `otro(len=N)`.
 */
import { ErrorSunat } from "@contapp/sunat";
import { chromium, type Browser } from "playwright";
import { afterAll, describe, expect, it } from "vitest";
import { PoolNavegador } from "./navegador.js";
import type { ElementoInventario, EventoDiagnosticoSol, TextoSeguro } from "./diagnostico.js";
import { abrirSesionSol, type SesionSol } from "./sesion.js";
import { MS_POR_PASO_SOL, MS_TOTAL_SOL } from "./sol-auth.playwright.js";

const activa = process.env["SOL_CONTRATO"] === "1";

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
    ["modal", siNo(ev.modal)],
    ["clicables", ev.clicables],
  ];
  return `diag ${campos
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ")}`;
}

/** No imprime una línea que contenga alguno de los valores secretos (aunque el enmascarado ya debería impedirlo). */
function emitirSinSecretos(linea: string, secretos: readonly string[]): void {
  const l = linea.toLowerCase();
  if (secretos.some((s) => s !== "" && l.includes(s.toLowerCase()))) {
    emitir("diag (línea omitida: contenía un valor de las credenciales)");
    return;
  }
  emitir(linea);
}

describe.skipIf(!activa)("contrato SOL real (manual, SOL_CONTRATO=1)", () => {
  let pool: PoolNavegador | null = null;

  afterAll(async () => {
    await pool?.cerrar();
  });

  it(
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
      const secretos = [leer("SOL_CONTRATO_RUC"), leer("SOL_CONTRATO_USUARIO"), leer("SOL_CONTRATO_CLAVE")];
      const diagnostico = (ev: EventoDiagnosticoSol): void => {
        for (const linea of lineasDiagnostico(ev)) emitirSinSecretos(linea, secretos);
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
});
