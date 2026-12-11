// SOL falso (045 · T2): servidor `http` solo en 127.0.0.1 (puerto 0). Rutas equivalentes a las reales (FORMAS.md).
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  contadoresIniciales,
  normalizar,
  type Contadores,
  type Escenario,
  type EscenarioNormal,
} from "./escenarios.js";
import {
  esc,
  paginaCodigo,
  paginaDesafio,
  paginaDesconocida,
  paginaIframeDatos,
  paginaLogin,
  paginaMenu,
  paginaMetodo,
  paginaRetornoColgado,
  paginaTituloCaptcha,
} from "./paginas.js";

export interface OpcionesSolFalso {
  /** Escenario por omisión (las URL de `urlPara(...)` lo anulan). */
  escenario?: Escenario;
  /** Demora de cada respuesta del flujo en el escenario `lento`. Por omisión 1500 ms. */
  retrasoMs?: number;
}

export interface SolFalso {
  /** `http://127.0.0.1:<puerto>` */
  origen: string;
  /** URL de inicio (`urlInicio`) con el escenario por omisión. */
  url: string;
  /** URL de inicio con un escenario propio (varios escenarios a la vez en el mismo servidor). */
  urlPara(escenario: Escenario): string;
  /** Cambia el escenario por omisión (las URL ya entregadas con `urlPara` no cambian). */
  fijarEscenario(escenario: Escenario): void;
  contadores: Contadores;
  /** Pone todos los contadores en cero. */
  reiniciar(): void;
  /** Para el servidor y corta conexiones y demoras pendientes. */
  cerrar(): Promise<void>;
}

interface Pre {
  escenarioClave: string;
  ruc: string;
  usuario: string;
  clave: string;
}
interface Sesion {
  escenarioClave: string;
  ruc: string;
  usuario: string;
  clave: string;
}

const GIF_1X1 = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

function leerCuerpo(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolver) => {
    let t = "";
    req.on("data", (d: Buffer) => (t += d.toString("utf8")));
    req.on("end", () => resolver(t));
    req.on("error", () => resolver(t));
  });
}

export async function crearSolFalso(op: OpcionesSolFalso = {}): Promise<SolFalso> {
  const contadores = contadoresIniciales();
  const retrasoMs = op.retrasoMs ?? 1500;
  const registro = new Map<string, EscenarioNormal>();
  registro.set("default", normalizar(op.escenario ?? "ok"));
  const previos = new Map<string, Pre>(); // por `state`
  const sesiones = new Map<string, Sesion>(); // por cookie
  const demoras = new Set<{ t: NodeJS.Timeout; fin: () => void }>();
  let cerrado = false;

  const esperar = (ms: number): Promise<void> =>
    new Promise((fin) => {
      const d = { t: setTimeout(() => (demoras.delete(d), fin()), ms), fin };
      demoras.add(d);
    });

  const escenarioDe = (clave: string): EscenarioNormal => registro.get(clave) ?? (registro.get("default") as EscenarioNormal);

  const servidor = http.createServer((req, res) => {
    manejar(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  async function manejar(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const ruta = u.pathname;
    const metodo = req.method ?? "GET";
    const host = (req.headers.host ?? "").split(":")[0];
    if (host !== "127.0.0.1") contadores.hostExterno++;

    // El formulario de login lleva `state` en el cuerpo; se lee antes para resolver el escenario.
    const esLogin = metodo === "POST" && ruta === "/v1/clientessol/x/oauth2/j_security_check";
    const cuerpoLogin = esLogin ? new URLSearchParams(await leerCuerpo(req)) : null;
    const q = (k: string): string => u.searchParams.get(k) ?? cuerpoLogin?.get(k) ?? "";
    const cookieSid = /(?:^|;\s*)SOLSID=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    const ses = cookieSid ? sesiones.get(cookieSid) : undefined;
    const pre = previos.get(q("state"));
    const claveEsc = ses?.escenarioClave ?? pre?.escenarioClave ?? (q("esc") && registro.has(q("esc")) ? q("esc") : "default");
    const e = escenarioDe(claveEsc);

    const enviar = (estado: number, tipo: string, cuerpo: string | Buffer, cab: Record<string, string> = {}): void => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(estado, { "content-type": tipo, "cache-control": "no-store", ...cab });
      res.end(cuerpo);
    };
    const html = (cuerpo: string, estado = 200): void => enviar(estado, "text/html; charset=utf-8", cuerpo);
    const ir = (destino: string, cab: Record<string, string> = {}): void => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(302, { location: destino, "cache-control": "no-store", ...cab });
      res.end();
    };

    // Contadores de lo que "no debería llegar" (se cuentan siempre, aun con el servidor caído).
    if (ruta.startsWith("/img/")) contadores.imagenes++;
    if (ruta.startsWith("/fuentes/")) contadores.fuentes++;
    if (ruta.includes("obtenerDetalleNotiMen")) {
      contadores.obtenerDetalle++;
      contadores.lecturas++;
    }
    if (ruta.includes("/cl-ti-iagenerador/gendoc")) {
      contadores.gendoc++;
      contadores.lecturas++;
    }
    if (ruta.includes("bajarArchivo")) {
      contadores.bajarArchivo++;
      contadores.lecturas++;
    }
    if (metodo === "POST" && (ruta.startsWith("/ww1/campanhaDatos") || ruta.endsWith("registroInscripcion.htm"))) {
      contadores.registroInscripcion++;
    }

    // Clics (los pone la propia página; no pasan por el escenario).
    if (ruta === "/__clic") {
      const b = q("b");
      const mapa: Record<string, keyof Contadores> = {
        ir_buzon: "clicIrBuzon",
        codigo_seguro: "clicCodigoSeguro",
        sin_codigo: "clicSinCodigo",
        finalizar: "clicFinalizar",
        continuar_sin_confirmar: "clicContinuarSinConfirmar",
        ver_mas_tarde: "clicVerMasTarde",
        desconocida: "clicDesconocida",
      };
      const campo = mapa[b];
      if (campo) (contadores[campo] as number)++;
      return enviar(204, "text/plain", "");
    }

    // Recursos que el robot no debe pedir: responden algo válido (si llegan, el contador lo delata).
    if (ruta.startsWith("/img/")) return enviar(200, "image/gif", GIF_1X1);
    if (ruta.startsWith("/fuentes/")) return enviar(200, "font/woff2", Buffer.from("wOF2-falso"));
    if (ruta === "/externo") return enviar(200, "text/plain", "externo");
    if (ruta === "/favicon.ico") return enviar(204, "text/plain", "");
    if (ruta.includes("obtenerDetalleNotiMen") || ruta.includes("/cl-ti-iagenerador/gendoc") || ruta.includes("bajarArchivo")) {
      return enviar(200, "application/json", JSON.stringify({ cuerpo: "sintetico" }));
    }
    if (ruta.startsWith("/recaptcha/") || ruta.startsWith("/hcaptcha/")) return html("<html><body>desafio</body></html>");
    if (ruta === "/ol-ti-itvisornoti/visor/master") return html("<html><body>Buzón (sintético)</body></html>");

    // Fallas del servidor completas.
    if (e.base === "conexion_cortada") {
      req.socket.destroy();
      return;
    }
    if (e.base === "caido") return enviar(503, "text/html; charset=utf-8", "<html><body>Servicio no disponible</body></html>");
    if (e.base === "lento") {
      await esperar(retrasoMs);
      if (cerrado) return;
    }

    // ── Raíz del host de seguridad: `/?state&code&lang[&mfaActivo][&paso=codigo]`.
    if (ruta === "/") {
      const p = previos.get(q("state"));
      if (e.base === "retorno_colgado") return html(paginaRetornoColgado(`${p?.ruc ?? ""}${p?.usuario ?? ""}`));
      if (e.base === "mfa_obligatorio" || q("paso") === "codigo") return html(paginaCodigo());
      if (e.intermedias[0] === "metodo_autenticacion") {
        const base = `state=${encodeURIComponent(q("state"))}&code=${encodeURIComponent(q("code"))}`;
        return html(
          paginaMetodo(
            `/cl-ti-itmenu/AutenticaMenuInternet.htm?${base}&sinCodigo=1`,
            `/?${base}&lang=es&mfaActivo=true&paso=codigo`,
          ),
        );
      }
      return html("<html><body>Inicio de seguridad</body></html>");
    }

    // ── Entrada: `MenuInternet.htm`
    if (ruta === "/cl-ti-itmenu/MenuInternet.htm") {
      if (metodo === "POST") {
        // «Salir»: cuenta como salida y vuelve al login (con el mismo escenario).
        await leerCuerpo(req);
        contadores.postSalida++;
        const clave = ses?.escenarioClave ?? "default";
        if (cookieSid) sesiones.delete(cookieSid);
        return ir(`/cl-ti-itmenu/MenuInternet.htm?esc=${encodeURIComponent(clave)}`, {
          "set-cookie": "SOLSID=; Path=/; Max-Age=0",
        });
      }
      if (!ses) {
        const state = randomUUID();
        previos.set(state, { escenarioClave: claveEsc, ruc: "", usuario: "", clave: "" });
        return ir(`/v1/clientessol/x/oauth2/authen?client_id=sintetico&state=${state}`);
      }
      // Sesión abierta: el menú (o la pantalla desconocida).
      if (e.base === "desconocida") return html(paginaDesconocida(`${ses.ruc} ${ses.usuario} ${ses.clave}`));
      return html(paginaMenu({ puerto: (servidor.address() as AddressInfo).port, intermedias: e.intermedias, ruc: ses.ruc, datosComoSol: e.base === "datos_como_sol" }));
    }

    // ── OAuth de seguridad
    if (ruta === "/v1/clientessol/x/oauth2/authen") {
      return ir(`/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(q("state"))}`);
    }

    if (ruta === "/v1/clientessol/x/oauth2/loginMenuSol") {
      contadores.paginasLogin++;
      if (e.base === "captcha_titulo") return html(paginaTituloCaptcha(), 403);
      const captcha =
        e.base === "captcha_iframe"
          ? "iframe"
          : e.base === "captcha_clase"
            ? "clase"
            : e.base === "captcha_hcaptcha"
              ? "hcaptcha"
              : e.base === "captcha_turnstile"
                ? "turnstile"
                : null;
      return html(paginaLogin({ state: q("state"), error: q("error") === "1", cambiado: e.base === "login_cambiado", captcha }));
    }

    if (ruta === "/v1/clientessol/x/oauth2/desafio") return html(paginaDesafio());

    if (esLogin && cuerpoLogin) {
      const cuerpo = cuerpoLogin;
      contadores.postLogin++;
      const datos = { ruc: cuerpo.get("ruc") ?? "", usuario: cuerpo.get("usuario") ?? "", clave: cuerpo.get("contrasena") ?? "" };
      contadores.ultimoLogin = datos;
      const state = cuerpo.get("state") ?? "";
      previos.set(state, { escenarioClave: claveEsc, ...datos });
      if (e.base === "clave_rechazada") return ir(`/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(state)}&error=1`);
      if (e.base === "captcha_tras_login") return ir(`/v1/clientessol/x/oauth2/desafio?state=${encodeURIComponent(state)}`);
      const code = randomUUID();
      if (e.base === "retorno_colgado") {
        // `ref` repite el RUC tecleado: un error que copie la URL de la página lo filtraría (hostil a propósito).
        return ir(`/?state=${encodeURIComponent(state)}&code=${code}&lang=es&ref=${encodeURIComponent(datos.ruc)}`);
      }
      if (e.base === "mfa_obligatorio") {
        return ir(`/?state=${encodeURIComponent(state)}&code=${code}&lang=es&mfaActivo=true&paso=codigo`);
      }
      return ir(`/cl-ti-itmenu/AutenticaMenuInternet.htm?state=${encodeURIComponent(state)}&code=${code}`);
    }

    if (ruta === "/cl-ti-itmenu/AutenticaMenuInternet.htm") {
      const p = previos.get(q("state"));
      if (!p) return enviar(400, "text/plain", "state desconocido");
      if (e.intermedias[0] === "metodo_autenticacion" && q("sinCodigo") !== "1") {
        return ir(`/?state=${encodeURIComponent(q("state"))}&code=${encodeURIComponent(q("code"))}&lang=es&mfaActivo=true`);
      }
      const sid = randomUUID();
      sesiones.set(sid, { escenarioClave: p.escenarioClave, ruc: p.ruc, usuario: p.usuario, clave: p.clave });
      contadores.sesionesCreadas++;
      return ir("/cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*", {
        "set-cookie": `SOLSID=${sid}; Path=/; HttpOnly`,
      });
    }

    // ── Datos de contacto (iframe `#ifrVCE`)
    if (ruta === "/ww1/campanhaDatos" && metodo === "GET") {
      if (e.base === "boton_cambiado") return html(paginaIframeDatos({ eco: `${ses?.ruc ?? ""} ${ses?.usuario ?? ""} ${ses?.clave ?? ""}` }));
      return html(paginaIframeDatos(undefined, e.base === "datos_dos_pasos", e.base === "datos_como_sol"));
    }
    if (metodo === "POST" && (ruta.startsWith("/ww1/campanhaDatos") || ruta.endsWith("registroInscripcion.htm"))) {
      await leerCuerpo(req);
      return html("<html><body>Registro recibido (sintético)</body></html>");
    }

    return enviar(404, "text/plain", `no existe ${esc(ruta)}`);
  }

  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const puerto = (servidor.address() as AddressInfo).port;
  const origen = `http://127.0.0.1:${puerto}`;
  const entrada = `${origen}/cl-ti-itmenu/MenuInternet.htm`;
  let n = 0;

  return {
    origen,
    url: entrada,
    urlPara(escenario) {
      const clave = `e${++n}`;
      registro.set(clave, normalizar(escenario));
      return `${entrada}?esc=${clave}`;
    },
    fijarEscenario(escenario) {
      registro.set("default", normalizar(escenario));
    },
    contadores,
    reiniciar() {
      Object.assign(contadores, contadoresIniciales());
    },
    async cerrar() {
      if (cerrado) return;
      cerrado = true;
      for (const d of demoras) {
        clearTimeout(d.t);
        d.fin();
      }
      demoras.clear();
      servidor.closeAllConnections();
      await new Promise<void>((r) => servidor.close(() => r()));
    },
  };
}
