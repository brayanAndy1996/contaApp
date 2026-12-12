// SOL falso (045 · T2): servidor `http` solo en 127.0.0.1 (puerto 0). Rutas equivalentes a las reales (FORMAS.md).
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { crearEstadoBuzon, type BuzonFalso, type EstadoBuzon } from "./buzon.js";
import {
  contadoresIniciales,
  normalizar,
  type Contadores,
  type Escenario,
  type EscenarioNormal,
} from "./escenarios.js";
import {
  CSS_VISOR,
  JS_VISOR,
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
  paginaVisor,
  paginaVisorDesconocido,
} from "./paginas.js";

export interface OpcionesSolFalso {
  /** Escenario por omisión (las URL de `urlPara(...)` lo anulan). */
  escenario?: Escenario;
  /** Demora de cada respuesta del flujo en el escenario `lento`. Por omisión 1500 ms. */
  retrasoMs?: number;
  /** Escenario `visor_colgado`: cuánto tarda `listNotiMenPag` en responder. Por omisión 10 min (no responde). */
  retrasoVisorMs?: number;
  /** Escenario `intermedia_tardia`: cuánto después de abrirse el menú aparece «datos de contacto». Por omisión 1500 ms. */
  retrasoIntermediaMs?: number;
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
  /**
   * Datos del buzón del escenario de esa URL (`urlPara`); sin argumento, el del escenario por omisión. Permite ver qué
   * sigue no leído, hacer llegar mensajes y restaurar el conjunto inicial.
   */
  buzon(url?: string): BuzonFalso;
  /** Pone todos los contadores en cero (no toca los datos del buzón: ver `buzon().restaurar()`). */
  reiniciar(): void;
  /** Para el servidor y corta conexiones y demoras pendientes. */
  cerrar(): Promise<void>;
}

type CampoNumerico = { [K in keyof Contadores]: Contadores[K] extends number ? K : never }[keyof Contadores];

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
  const retrasoVisorMs = op.retrasoVisorMs ?? 600_000;
  const retrasoIntermediaMs = op.retrasoIntermediaMs ?? 1500;
  const buzones = new Map<string, EstadoBuzon>(); // por clave de escenario (se crea al primer uso)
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
  const buzonDe = (clave: string): EstadoBuzon => {
    const k = registro.has(clave) ? clave : "default";
    let b = buzones.get(k);
    if (!b) {
      const n = escenarioDe(k);
      b = crearEstadoBuzon(n.base, n.buzon);
      buzones.set(k, b);
    }
    return b;
  };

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
      const mapa: Record<string, CampoNumerico> = {
        ir_buzon: "clicIrBuzon",
        codigo_seguro: "clicCodigoSeguro",
        sin_codigo: "clicSinCodigo",
        finalizar: "clicFinalizar",
        continuar_sin_confirmar: "clicContinuarSinConfirmar",
        ver_mas_tarde: "clicVerMasTarde",
        desconocida: "clicDesconocida",
        buzon: "clicBuzon",
        siguiente: "clicSiguiente",
        anterior: "clicAnterior",
        tab: "clicTab",
        fila: "clicFila",
      };
      const campo = mapa[b];
      if (campo) contadores[campo]++;
      return enviar(204, "text/plain", "");
    }

    // Recursos que el robot no debe pedir: responden algo válido (si llegan, el contador lo delata).
    if (ruta.startsWith("/img/")) return enviar(200, "image/gif", GIF_1X1);
    if (ruta.startsWith("/fuentes/")) return enviar(200, "font/woff2", Buffer.from("wOF2-falso"));
    if (ruta === "/externo") return enviar(200, "text/plain", "externo");
    if (ruta === "/favicon.ico") return enviar(204, "text/plain", "");
    if (ruta.startsWith("/recaptcha/") || ruta.startsWith("/hcaptcha/")) return html("<html><body>desafio</body></html>");

    // Estáticos del visor sintético (T14-4): fuera del ámbito del visor, para que la lista blanca tenga solo rutas reales.
    if (ruta === "/sintetico/estaticos/visor.js") {
      contadores.estaticosVisor++;
      return enviar(200, "application/javascript; charset=utf-8", JS_VISOR);
    }
    if (ruta === "/sintetico/estaticos/visor.css") {
      contadores.estaticosVisor++;
      return enviar(200, "text/css; charset=utf-8", CSS_VISOR);
    }

    // ── Visor del buzón (046). Cuenta cada pedido; marca leído al recibir detalle, `gendoc` o `bajarArchivo`.
    const esVisor = ruta.startsWith("/ol-ti-itvisornoti/");
    const esGenerador = ruta.startsWith("/cl-ti-iagenerador/");
    if ((esVisor || esGenerador) && metodo === "POST") contadores.postsVisor++;
    const buzon = buzonDe(claveEsc);
    /** Cuenta la lectura y marca leído; `true` si ESTE pedido lo marcó (era no leído). */
    const leer = (campo: "detalle" | "gendoc" | "bajarArchivo", cod: string): boolean => {
      if (cod === "" || cod.length > 64) return false;
      const reg = (contadores.porMensaje[cod] ??= { detalle: 0, gendoc: 0, bajarArchivo: 0 });
      reg[campo]++;
      if (!buzon.marcarLeido(cod)) return false;
      contadores.marcadosLeido.push(cod);
      return true;
    };
    if (ruta.includes("obtenerDetalleNotiMen")) {
      const cod = u.searchParams.get("codigoMensaje") ?? "";
      const recienLeido = leer("detalle", cod);
      return enviar(200, "application/json", buzon.detalle(cod, { origen: `http://${req.headers.host ?? "127.0.0.1"}`, recienLeido }));
    }
    if (ruta.includes("/cl-ti-iagenerador/gendoc")) {
      const cod = u.searchParams.get("codigoMensaje") ?? "";
      leer("gendoc", cod);
      return html(buzon.gendoc(cod));
    }
    if (ruta.includes("bajarArchivo")) {
      const p = new URLSearchParams(metodo === "POST" ? await leerCuerpo(req) : "");
      const cod = p.get("codigoMensaje") ?? u.searchParams.get("codigoMensaje") ?? "";
      leer("bajarArchivo", cod);
      return enviar(200, "application/pdf", buzon.archivo(cod, p.get("codArchivo") ?? u.searchParams.get("codArchivo") ?? ""), {
        "content-disposition": 'attachment; filename="anexo-sintetico.pdf"',
      });
    }
    if (esVisor) {
      const sub = ruta.slice("/ol-ti-itvisornoti/".length);
      if (sub === "visor/master") {
        contadores.visorMaster++;
        if (e.base === "visor_desconocido") return html(paginaVisorDesconocido(`${ses?.ruc ?? ""} ${ses?.usuario ?? ""} ${ses?.clave ?? ""}`));
        return html(paginaVisor());
      }
      if (sub === "visor/listNotiMenPag" && metodo === "GET") {
        contadores.listNotiMenPag++;
        const tipoMsj = Number(u.searchParams.get("tipoMsj") ?? "1");
        const pagina = Number(u.searchParams.get("page") ?? "1");
        contadores.listados.push({ tipoMsj, page: pagina });
        if (ses) contadores.listadosPorRuc[ses.ruc] = (contadores.listadosPorRuc[ses.ruc] ?? 0) + 1;
        if (!ses) return enviar(401, "application/json", '{"codError":"401"}');
        if (e.base === "visor_colgado") {
          await esperar(retrasoVisorMs);
          if (cerrado) return;
        }
        const r = buzon.listar(tipoMsj, Number.isInteger(pagina) && pagina >= 1 ? pagina : 1, u.searchParams.get("tipoOrden") === "asc");
        return enviar(r.estado, r.tipo, r.cuerpo);
      }
      if (sub === "visor/ajax/listarCarpetas" && metodo === "GET") {
        contadores.listarCarpetas++;
        if (!ses) return enviar(401, "application/json", '{"codError":"401"}');
        return enviar(200, "application/json", buzon.carpetas());
      }
      if (sub === "visor/consultarAlertas" && metodo === "POST") {
        contadores.consultarAlertas++;
        await leerCuerpo(req);
        return enviar(200, "application/json", '{"codError":"0","alertas":[]}');
      }
      contadores.rutasInesperadasVisor.push(`${metodo} ${ruta}`);
      return enviar(404, "text/plain", "no existe");
    }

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
        if (cookieSid && sesiones.delete(cookieSid)) contadores.sesionesAbiertas--;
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
      return html(paginaMenu({ puerto: (servidor.address() as AddressInfo).port, intermedias: e.intermedias, ruc: ses.ruc, datosComoSol: e.base === "datos_como_sol", opcionBuzon: e.base !== "sin_opcion_buzon", tardiaMs: e.base === "intermedia_tardia" ? retrasoIntermediaMs : 0 }));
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
      contadores.sesionesAbiertas++;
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
      buzones.delete("default");
    },
    contadores,
    buzon(url) {
      const clave = url ? (new URL(url).searchParams.get("esc") ?? "default") : "default";
      return buzonDe(clave).controlador;
    },
    reiniciar() {
      Object.assign(contadores, contadoresIniciales());
      contadores.sesionesAbiertas = sesiones.size;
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
