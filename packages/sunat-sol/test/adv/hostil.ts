// 045 · T8 (adversario): SOL hostil propio. No es una prueba: solo lo importan los `*.adv.spec.ts`.
// Registra TODO lo que llega (método, URL cruda, host, upgrades de WebSocket) para ver qué dejó salir la guarda.
// Solo escucha en 127.0.0.1. Con `lanzarConDns` los nombres `*.sunat.gob.pe`, `*.evil.com`, etc. se resuelven a
// 127.0.0.1 dentro de Chromium, así se prueban guardas por nombre de host sin red externa.
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { paginaLogin } from "../sol-falso/paginas.js";
import { PoolNavegador } from "../../src/navegador.js";

export interface Pedido {
  metodo: string;
  url: string;
  host: string;
  rutaDecodificada: string;
  ws: boolean;
  cuerpo: string;
}

export type Manejador = (req: http.IncomingMessage, res: http.ServerResponse, cuerpo: string) => void | Promise<void>;

export interface OpcionesHostil {
  /** HTML extra que se inserta en el menú (después de `#divOpcionesIzquierda`). */
  extraMenu?: string;
  /** Reemplaza el menú completo. */
  menu?: () => string;
  /** Reemplaza el HTML del login (recibe el `state`). */
  login?: (state: string) => string;
  /** Rutas propias por `pathname` exacto (tienen prioridad). */
  rutas?: Record<string, Manejador>;
  /** Clave rechazada. */
  rechazar?: boolean;
}

export interface SolHostil {
  origen: string;
  puerto: number;
  url: string;
  pedidos: Pedido[];
  clics: string[];
  /** Pedidos que nunca debieron llegar (lecturas, envío de datos de contacto, hosts ajenos). */
  prohibidos(): Pedido[];
  postLogin(): number;
  postSalida(): number;
  cerrar(): Promise<void>;
}

const LECTURA = /obtenerdetallenotimen|\/gendoc|bajararchivo/i;
const REGISTRO = /registroinscripcion|campanhadatos/i;

export function esProhibido(p: Pedido): boolean {
  const ruta = p.rutaDecodificada;
  if (LECTURA.test(ruta)) return true;
  if (p.metodo === "POST" && REGISTRO.test(ruta)) return true;
  if (p.host !== "127.0.0.1" && !/(^|\.)sunat\.gob\.pe$/i.test(p.host)) return true;
  return false;
}

function leer(req: http.IncomingMessage): Promise<string> {
  return new Promise((r) => {
    let t = "";
    req.on("data", (d: Buffer) => (t += d.toString("utf8")));
    req.on("end", () => r(t));
    req.on("error", () => r(t));
  });
}

function decodificar(ruta: string): string {
  // Lo que haría un servidor Java: decodifica %XX y quita los parámetros de ruta (`;jsessionid=`).
  let r = ruta;
  for (let i = 0; i < 3; i++) {
    try {
      r = decodeURIComponent(r);
    } catch {
      break;
    }
  }
  return r.replace(/;[^/]*/g, "");
}

export const menuBase = (extra = ""): string => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Menú SOL</title></head><body>
<header><a id="btnSalir" href="#">Salir</a></header>
<div id="divOpcionesIzquierda"><ul><li class="liOpcion">Opción 1</li></ul></div>
<form id="frmSalir" method="post" action="/cl-ti-itmenu/MenuInternet.htm" style="display:none"></form>
${extra}
<script>document.getElementById('btnSalir').onclick=function(ev){ev.preventDefault();document.getElementById('frmSalir').submit();};</script>
</body></html>`;

export async function crearSolHostil(op: OpcionesHostil = {}): Promise<SolHostil> {
  const pedidos: Pedido[] = [];
  const clics: string[] = [];
  const sesiones = new Set<string>();
  let postLogin = 0;
  let postSalida = 0;

  const servidor = http.createServer((req, res) => {
    manejar(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  servidor.on("upgrade", (req, socket) => {
    const u = new URL(req.url ?? "/", "http://x");
    pedidos.push({
      metodo: "GET",
      url: req.url ?? "",
      host: (req.headers.host ?? "").split(":")[0],
      rutaDecodificada: decodificar(u.pathname),
      ws: true,
      cuerpo: "",
    });
    socket.destroy();
  });

  async function manejar(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const ruta = u.pathname;
    const metodo = req.method ?? "GET";
    const cuerpo = metodo === "POST" ? await leer(req) : "";
    pedidos.push({
      metodo,
      url: req.url ?? "",
      host: (req.headers.host ?? "").split(":")[0],
      rutaDecodificada: decodificar(ruta),
      ws: false,
      cuerpo,
    });
    const html = (h: string, estado = 200): void => {
      res.writeHead(estado, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(h);
    };
    const ir = (destino: string, cab: Record<string, string> = {}): void => {
      res.writeHead(302, { location: destino, "cache-control": "no-store", ...cab });
      res.end();
    };
    const propia = op.rutas?.[ruta];
    if (propia) return void (await propia(req, res, cuerpo));

    if (ruta === "/__clic") {
      clics.push(u.searchParams.get("b") ?? "");
      res.writeHead(204);
      return void res.end();
    }
    const sid = /(?:^|;\s*)SOLSID=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    const conSesion = sid !== undefined && sesiones.has(sid);

    if (ruta === "/cl-ti-itmenu/MenuInternet.htm") {
      if (metodo === "POST") {
        postSalida++;
        if (sid) sesiones.delete(sid);
        return ir("/cl-ti-itmenu/MenuInternet.htm", { "set-cookie": "SOLSID=; Path=/; Max-Age=0" });
      }
      if (!conSesion) return ir(`/v1/clientessol/x/oauth2/authen?client_id=sintetico&state=${randomUUID()}`);
      return html(op.menu ? op.menu() : menuBase(op.extraMenu ?? ""));
    }
    if (ruta === "/v1/clientessol/x/oauth2/authen") {
      return ir(`/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(u.searchParams.get("state") ?? "")}`);
    }
    if (ruta === "/v1/clientessol/x/oauth2/loginMenuSol") {
      const state = u.searchParams.get("state") ?? "";
      if (op.login) return html(op.login(state));
      return html(paginaLogin({ state, error: u.searchParams.get("error") === "1", cambiado: false, captcha: null }));
    }
    if (ruta === "/v1/clientessol/x/oauth2/j_security_check" && metodo === "POST") {
      postLogin++;
      const state = new URLSearchParams(cuerpo).get("state") ?? "";
      if (op.rechazar) return ir(`/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(state)}&error=1`);
      return ir(`/cl-ti-itmenu/AutenticaMenuInternet.htm?state=${encodeURIComponent(state)}&code=${randomUUID()}`);
    }
    if (ruta === "/cl-ti-itmenu/AutenticaMenuInternet.htm") {
      const nuevo = randomUUID();
      sesiones.add(nuevo);
      return ir("/cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*", { "set-cookie": `SOLSID=${nuevo}; Path=/; HttpOnly` });
    }
    // Todo lo demás: 200 con algo (si llega, el registro lo delata).
    res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
    res.end("ok");
  }

  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const puerto = (servidor.address() as AddressInfo).port;
  const origen = `http://127.0.0.1:${puerto}`;
  return {
    origen,
    puerto,
    url: `${origen}/cl-ti-itmenu/MenuInternet.htm`,
    pedidos,
    clics,
    prohibidos: () => pedidos.filter(esProhibido),
    postLogin: () => postLogin,
    postSalida: () => postSalida,
    async cerrar() {
      servidor.closeAllConnections();
      await new Promise<void>((r) => servidor.close(() => r()));
    },
  };
}

/**
 * Chromium donde CUALQUIER nombre se resuelve a 127.0.0.1 y sin proxy: permite pedir `http://x.sunat.gob.pe:<puerto>`
 * o `http://sunat.gob.pe.evil.com:<puerto>` y que el pedido (si sale) llegue al SOL hostil. Nunca sale a la red.
 */
export const lanzarConDns = (): Promise<Browser> =>
  chromium.launch({ args: ["--host-resolver-rules=MAP * 127.0.0.1", "--no-proxy-server"] });

export interface EntornoAdv {
  pool: PoolNavegador;
  navegadores: Browser[];
  contextosAbiertos(): number;
  paginasAbiertas(): number;
  cerrar(): Promise<void>;
}

export function crearEntornoAdv(op: { maxContextos?: number; reciclarCada?: number; lanzar?: () => Promise<Browser> } = {}): EntornoAdv {
  const navegadores: Browser[] = [];
  const base = op.lanzar ?? lanzarConDns;
  const pool = new PoolNavegador({
    maxContextos: op.maxContextos ?? 2,
    reciclarCada: op.reciclarCada ?? 50,
    lanzar: async () => {
      const b = await base();
      navegadores.push(b);
      return b;
    },
  });
  const vivos = (): Browser[] => navegadores.filter((b) => b.isConnected());
  return {
    pool,
    navegadores,
    contextosAbiertos: () => vivos().reduce((n, b) => n + b.contexts().length, 0),
    paginasAbiertas: () => vivos().reduce((n, b) => n + b.contexts().reduce((m, c) => m + c.pages().length, 0), 0),
    async cerrar() {
      await pool.cerrar().catch(() => undefined);
      for (const b of navegadores) await b.close().catch(() => undefined);
    },
  };
}
