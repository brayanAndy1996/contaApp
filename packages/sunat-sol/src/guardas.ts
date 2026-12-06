// 045 · Guardas del navegador (CA-6): lista blanca de hosts, sin imágenes/fuentes/medios, sin lecturas que marquen un
// mensaje como leído y sin envío del formulario de datos de contacto. Se instalan en el contexto (cubren iframes).
import type { BrowserContext, Request, Route } from "playwright";
import {
  DOMINIO_SUNAT,
  HOST_PRUEBAS,
  METODOS_LECTURA,
  PATRON_ENVIO_DATOS_CONTACTO,
  PATRON_LECTURAS,
  PATRON_REGISTRO_DATOS_CONTACTO,
  PROTOCOLO_SUNAT,
  PROTOCOLOS_PRUEBAS,
  RECURSOS_BLOQUEADOS,
} from "./selectores.js";

export interface OpcionesGuardas {
  /** Permite además `127.0.0.1` (solo cuando `urlInicio` es de 127.0.0.1). */
  permitirPruebas: boolean;
}

export interface PedidoGuarda {
  url: string;
  metodo: string;
  tipoRecurso: string;
}

const abortadas = new WeakSet<Request>();

/** ¿La guarda abortó este pedido? (para no confundirlo con una falla de red). */
export function fueAbortadaPorGuarda(r: Request): boolean {
  return abortadas.has(r);
}

/** Host de SUNAT por HTTPS, o 127.0.0.1 si se permiten las pruebas. Sin usuario ni clave en la URL. */
export function urlPermitida(url: string, permitirPruebas: boolean): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username !== "" || u.password !== "") return false;
  const host = u.hostname.toLowerCase();
  if (u.protocol === PROTOCOLO_SUNAT && (host === DOMINIO_SUNAT || host.endsWith(`.${DOMINIO_SUNAT}`))) return true;
  return permitirPruebas && host === HOST_PRUEBAS && PROTOCOLOS_PRUEBAS.includes(u.protocol);
}

/** Decide si un pedido sale. Falla cerrado: lo que no se puede leer se aborta. */
export function decidirPedido(p: PedidoGuarda, op: OpcionesGuardas): "continuar" | "abortar" {
  if (RECURSOS_BLOQUEADOS.includes(p.tipoRecurso)) return "abortar";
  if (!urlPermitida(p.url, op.permitirPruebas)) return "abortar";
  let ruta: string;
  try {
    const u = new URL(p.url);
    ruta = `${u.pathname}${u.search}`;
  } catch {
    return "abortar";
  }
  if (PATRON_LECTURAS.test(ruta)) return "abortar";
  if (PATRON_REGISTRO_DATOS_CONTACTO.test(ruta)) return "abortar";
  if (PATRON_ENVIO_DATOS_CONTACTO.test(ruta) && !METODOS_LECTURA.includes(p.metodo.toUpperCase())) return "abortar";
  return "continuar";
}

/** Instala las guardas en el contexto antes de abrir cualquier página. */
export async function instalarGuardas(ctx: BrowserContext, op: OpcionesGuardas): Promise<void> {
  await ctx.route(
    () => true,
    async (route: Route) => {
      const r = route.request();
      const decision = decidirPedido({ url: r.url(), metodo: r.method(), tipoRecurso: r.resourceType() }, op);
      if (decision === "abortar") {
        abortadas.add(r);
        await route.abort("blockedbyclient").catch(() => undefined);
      } else {
        await route.continue().catch(() => undefined);
      }
    },
  );
  // WebSockets: ninguno sale (no se conecta al servidor).
  await ctx.routeWebSocket(
    () => true,
    (ws) => {
      void ws.close().catch(() => undefined);
    },
  );
}
