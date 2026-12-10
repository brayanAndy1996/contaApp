// 046 · T10 (adversario): visor del buzón hostil propio, sobre el SOL hostil de 045 (`hostil.ts`). No es una prueba: solo
// lo importan los `*.adv.spec.ts`. El JSON del listado, el detalle, `gendoc` y `bajarArchivo` los fija cada prueba; el
// servidor registra TODO lo que llega (método, URL, cuerpo), así se ve qué lectura salió y de qué `codigoMensaje`.
// Un mensaje «se marcaría leído» si llega a SUNAT un detalle, `gendoc` o `bajarArchivo` con su código (como el SOL falso).
import type http from "node:http";
import { IND_ESTADO_LEIDO, IND_ESTADO_NO_LEIDO } from "../sol-falso/buzon.js";
import { CSS_VISOR, JS_VISOR, paginaVisor } from "../sol-falso/paginas.js";
import { crearSolHostil, type Manejador, type Pedido, type SolHostil } from "./hostil.js";

/**
 * Fila del listado tal como la fija cada prueba. `indLeido` es la abstracción de la prueba ("1" leído, "0" no leído): sale
 * como `indEstado` con el valor de leído/no leído del SOL falso (T13, forma real). `codMensaje` sale tal cual (texto o número).
 */
export interface FilaHostil {
  codMensaje: string;
  indLeido: "0" | "1";
  fecMensaje?: string;
  desAsunto?: string;
}

export interface OpcionesVisorHostil {
  /** Filas de cada página de cada bandeja (página desde 1). Lo que no esté: bandeja vacía. */
  listado: (tipoMsj: number, pagina: number) => FilaHostil[] | null;
  /** Total de páginas declarado por bandeja. */
  totalPaginas: (tipoMsj: number) => number;
  /** Detalle de un código (por omisión: el mismo código, sin adjuntos). */
  detalle?: (cod: string) => unknown;
  /** Respuesta propia de una lectura (detalle, gendoc o bajarArchivo); si devuelve `true`, ya respondió. */
  interceptarLectura?: (tipo: "detalle" | "gendoc" | "archivo", req: http.IncomingMessage, res: http.ServerResponse, cuerpo: string) => boolean;
  /** HTML extra al final del visor (dentro de `iframe#iframeApplication`); con función, se evalúa en cada carga. */
  extraVisor?: string | (() => string);
  /** Rutas propias adicionales (scripts de workers, etc.). */
  rutas?: Record<string, Manejador>;
}

export interface VisorHostil extends SolHostil {
  /** Lecturas (detalle, gendoc, bajarArchivo) que llegaron, por `codigoMensaje` (consulta o cuerpo). */
  lecturasDe(cod: string): Pedido[];
  /** Pedidos al ámbito del visor fuera de la lista blanca (lo que debió abortarse). */
  fueraDeLista(): Pedido[];
}

const LECTURA = /obtenerdetallenotimen|\/gendoc|bajararchivo/i;
const PERMITIDAS = new Set([
  "/ol-ti-itvisornoti/visor/master",
  "/ol-ti-itvisornoti/visor/listNotiMenPag",
  "/ol-ti-itvisornoti/visor/ajax/listarCarpetas",
  "/ol-ti-itvisornoti/estaticos/visor.js",
  "/ol-ti-itvisornoti/estaticos/visor.css",
]);

export const fechaDe = (minutosAtras: number): string => {
  // Base fija: 08/12/2026 17:00:00 (Lima), cada fila más antigua.
  const ms = Date.UTC(2026, 11, 8, 22, 0, 0) - minutosAtras * 60_000 - 5 * 3600_000;
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

const menuBuzon = (): string => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Menú SOL</title></head><body>
<header><a id="aOpcionBuzon" href="#" class="aOpcionCabecera"><span class="glyphicon glyphicon-envelope"></span> Buzón Electrónico</a> <a id="btnSalir" href="#">Salir</a></header>
<div id="divOpcionesIzquierda"><ul><li class="liOpcion">Opción 1</li></ul></div>
<form id="frmSalir" method="post" action="/cl-ti-itmenu/MenuInternet.htm" style="display:none"></form>
<div id="contenedorApp"></div>
<script>
document.getElementById('btnSalir').onclick=function(ev){ev.preventDefault();document.getElementById('frmSalir').submit();};
document.getElementById('aOpcionBuzon').onclick=function(ev){ev.preventDefault();
  if (document.getElementById('iframeApplication')) return;
  var f=document.createElement('iframe'); f.id='iframeApplication'; f.style.cssText='width:100%;height:640px;border:0';
  f.src='/ol-ti-itvisornoti/visor/master?hc=1&token=sintetico'; document.getElementById('contenedorApp').appendChild(f);};
</script></body></html>`;

function codigoDe(p: Pedido): string | null {
  try {
    const u = new URL(p.url, "http://127.0.0.1");
    const q = u.searchParams.get("codigoMensaje");
    if (q !== null) return q;
  } catch {
    // sigue con el cuerpo
  }
  return new URLSearchParams(p.cuerpo).get("codigoMensaje");
}

/** Todos los `codigoMensaje` del pedido (consulta y cuerpo, repetidos incluidos). */
function codigosDe(p: Pedido): string[] {
  const r: string[] = [];
  try {
    r.push(...new URL(p.url, "http://127.0.0.1").searchParams.getAll("codigoMensaje"));
  } catch {
    // nada
  }
  r.push(...new URLSearchParams(p.cuerpo).getAll("codigoMensaje"));
  return r;
}

/**
 * (T13) Las pruebas fijan el detalle con la forma abstracta de T10 (`{ codError, codMensaje, adjuntos: [{ codArchivo,
 * nomArchivo }] }`): sale con la forma REAL de SOL (`msjMensaje`, `url` al gendoc de ese código, `updateLeido: false`,
 * `listAttach` con un elemento casi vacío). Cualquier otra forma sale tal cual (para atacar el parser).
 */
function formaReal(v: unknown, cod: string, req: http.IncomingMessage): unknown {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  if (!("codError" in o) || "msjMensaje" in o) return v;
  const codigo = typeof o.codMensaje === "string" ? o.codMensaje : cod;
  const adjuntos = Array.isArray(o.adjuntos) ? (o.adjuntos as { codArchivo?: unknown; nomArchivo?: unknown }[]) : [];
  return {
    codMensaje: null,
    msjMensaje: `<p>Texto sintético ${codigo}.</p>`,
    indTexto: "3",
    codUsuario: "20000000001",
    nombUsuario: "CONTRIBUYENTE SINTETICO SAC",
    listAttach: [
      ...adjuntos.map((a, i) => ({ codMensaje: null, codArchivo: 900 + i, nomArchivo: a.nomArchivo ?? null, cntTamarch: 10, numId: i + 1, indMensaje: "2", numEcm: "" })),
      { codMensaje: null, codArchivo: null, nomArchivo: null, cntTamarch: null, numId: null, indMensaje: "3", numEcm: "" },
    ],
    archivoAdjunto: false,
    updateLeido: false,
    url: `http://${req.headers.host ?? "127.0.0.1"}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${encodeURIComponent(codigo)}`,
    countNotiMen: [0, 0, 0],
    codTipos: ["00", "01", "00"],
  };
}

export async function crearVisorHostil(op: OpcionesVisorHostil): Promise<VisorHostil> {
  const json = (res: http.ServerResponse, v: unknown, estado = 200): void => {
    res.writeHead(estado, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(v));
  };
  const lectura =
    (tipo: "detalle" | "gendoc" | "archivo"): Manejador =>
    (req, res, cuerpo) => {
      if (op.interceptarLectura?.(tipo, req, res, cuerpo) === true) return;
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      const cod = u.searchParams.get("codigoMensaje") ?? new URLSearchParams(cuerpo).get("codigoMensaje") ?? "";
      if (tipo === "detalle") return json(res, formaReal(op.detalle?.(cod) ?? { codError: "0", codMensaje: cod, adjuntos: [] }, cod, req));
      if (tipo === "gendoc") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return void res.end(`<html><body><p>Contenido sintético ${cod}.</p></body></html>`);
      }
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end("%PDF-1.4 sintetico");
    };
  const visor = (): string => {
    const extra = typeof op.extraVisor === "function" ? op.extraVisor() : (op.extraVisor ?? "");
    return paginaVisor().replace("</body>", `${extra}</body>`);
  };
  const sol = await crearSolHostil({
    menu: menuBuzon,
    rutas: {
      "/ol-ti-itvisornoti/visor/master": (_q, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(visor());
      },
      "/ol-ti-itvisornoti/estaticos/visor.js": (_q, res) => {
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
        res.end(JS_VISOR);
      },
      "/ol-ti-itvisornoti/estaticos/visor.css": (_q, res) => {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        res.end(CSS_VISOR);
      },
      "/ol-ti-itvisornoti/visor/listNotiMenPag": (req, res) => {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        const tipo = Number(u.searchParams.get("tipoMsj") ?? "1");
        const pagina = Number(u.searchParams.get("page") ?? "1");
        const filas = op.listado(tipo, pagina) ?? [];
        const total = op.totalPaginas(tipo);
        // Forma de SOL real (T13): `rows`, `total` = páginas (convención jqGrid, [I]), `page: null`.
        json(res, {
          estadoRespuesta: null,
          page: null,
          startPage: total === 0 ? 0 : 1,
          endPage: total,
          total,
          records: total * 25,
          rows: filas.map((f, i) => {
            const fecha = f.fecMensaje ?? fechaDe((pagina - 1) * 100 + i);
            return {
              numPag: pagina,
              codMensaje: f.codMensaje,
              indEstado: f.indLeido === "1" ? IND_ESTADO_LEIDO : IND_ESTADO_NO_LEIDO,
              indTipmsj: tipo,
              desAsunto: f.desAsunto ?? `Asunto sintético ${f.codMensaje}`,
              fecEnvio: fecha,
              fecPublica: fecha,
              codUsremisor: "SUNAT (sintético)",
              cantidadArchAdj: 0,
            };
          }),
        });
      },
      "/ol-ti-itvisornoti/visor/ajax/listarCarpetas": (_q, res) =>
        json(res, [
          { codCarpeta: "01", codMensaje: 0, numRuc: null, nomCarpeta: "Notificaciones", codUsumodif: null, codUsuregis: null, cantMensajes: 1 },
          { codCarpeta: "02", codMensaje: 0, numRuc: null, nomCarpeta: "Mensajes", codUsumodif: null, codUsuregis: null, cantMensajes: 0 },
        ]),
      "/ol-ti-itvisornoti/visor/consultarAlertas": (_q, res) => json(res, { codError: "0", alertas: [] }),
      "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen": lectura("detalle"),
      "/cl-ti-iagenerador/gendocS1Alias": lectura("gendoc"),
      "/ol-ti-itvisornoti/visor/bajarArchivo": lectura("archivo"),
      ...(op.rutas ?? {}),
    },
  });
  return {
    ...sol,
    lecturasDe: (cod) => sol.pedidos.filter((p) => LECTURA.test(p.rutaDecodificada) && codigosDe(p).includes(cod)),
    fueraDeLista: () =>
      sol.pedidos.filter((p) => {
        const r = p.rutaDecodificada;
        if (!/ol-ti-itvisornoti|cl-ti-iagenerador/i.test(r)) return false;
        return p.metodo !== "GET" || !PERMITIDAS.has(r);
      }),
  };
}

export { codigoDe };
