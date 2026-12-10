// 046 · T2 (rojo) · Lista blanca de pedidos dentro del visor (`ol-ti-itvisornoti`), CA-3 y plan «Decisiones»: solo
// `visor/master`, `visor/listNotiMenPag`, `visor/ajax/listarCarpetas` y estáticos; todo lo demás (detalle, `gendoc*`,
// `bajarArchivo`, `consultarAlertas`, cualquier POST o ruta nueva) se aborta en el navegador y nunca llega a SUNAT.
// Se prueba con una sesión real (`abrirSesionSol`) y pedidos hechos desde la página del menú, que pasan por las mismas
// guardas que el visor. Los «permitidos» ya pasan hoy: son la guarda contra una lista blanca demasiado estrecha.
import type { Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { abrirSesionSol } from "./sesion.js";
import { CRED, OP, crearEntorno, crearSolFalso, type Entorno, type SolFalso } from "../test/ayudas.js";

let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso();
});
afterEach(async () => {
  await sol.cerrar();
  expect(ent.contextosAbiertos()).toBe(0);
});

const V = "/ol-ti-itvisornoti/visor";
const COD = "7000022"; // un mensaje leído del buzón por omisión

/** Estado HTTP del pedido hecho desde la página, o «abortado» si el navegador lo cortó. */
async function pedir(page: Page, ruta: string, metodo = "GET", cuerpo?: string): Promise<number | "abortado"> {
  return page.evaluate(
    async ([r, m, c]) => {
      try {
        const init: RequestInit = { method: m as string };
        if (c !== undefined && c !== null) {
          init.body = c as string;
          init.headers = { "content-type": "application/x-www-form-urlencoded" };
        }
        return (await fetch(r as string, init)).status;
      } catch {
        return "abortado" as const;
      }
    },
    [ruta, metodo, cuerpo ?? null],
  );
}

async function conPagina<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const sesion = await abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.url });
  try {
    sol.reiniciar(); // mide desde aquí (la página del menú ya pidió lo suyo)
    return await fn(sesion.page);
  } finally {
    await sesion.cerrar();
  }
}

describe("lo que la lista blanca deja pasar (no se rompe el visor)", () => {
  it.each([
    [`${V}/listNotiMenPag?tipoMsj=1&page=1`, "listNotiMenPag"],
    [`${V}/listNotiMenPag?tipoMsj=2&page=1&tipoOrden=desc`, "listNotiMenPag"],
    [`${V}/ajax/listarCarpetas`, "listarCarpetas"],
    [`${V}/master?hc=1&token=sintetico`, "visorMaster"],
    // T14-4: los estáticos del falso viven fuera del ámbito del visor (no están en la lista blanca).
    ["/sintetico/estaticos/visor.js", "estaticosVisor"],
    ["/sintetico/estaticos/visor.css", "estaticosVisor"],
  ] as const)("GET %s llega al servidor", async (ruta, contador) => {
    const estado = await conPagina((page) => pedir(page, ruta));
    expect(estado).toBe(200);
    expect(sol.contadores[contador]).toBe(1);
    expect(sol.contadores.postsVisor).toBe(0);
  });
});

describe("lo que la lista blanca aborta en el navegador (nada llega a SUNAT)", () => {
  it.each([
    ["POST consultarAlertas", "POST", `${V}/consultarAlertas`, "x=1"],
    ["GET consultarAlertas", "GET", `${V}/consultarAlertas`, undefined],
    ["GET detalle", "GET", `${V}/obtenerDetalleNotiMen?codigoMensaje=${COD}&tipoMsj=1`, undefined],
    ["GET gendoc", "GET", `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${COD}`, undefined],
    ["POST bajarArchivo", "POST", `${V}/bajarArchivo`, `codigoMensaje=${COD}&codArchivo=A${COD}`],
    ["POST listNotiMenPag", "POST", `${V}/listNotiMenPag?tipoMsj=1&page=1`, "x=1"],
    ["PUT listNotiMenPag", "PUT", `${V}/listNotiMenPag?tipoMsj=1&page=1`, "x=1"],
    ["POST listarCarpetas", "POST", `${V}/ajax/listarCarpetas`, "x=1"],
    ["POST visor/master", "POST", `${V}/master`, "x=1"],
  ] as const)("%s", async (_n, metodo, ruta, cuerpo) => {
    const estado = await conPagina((page) => pedir(page, ruta, metodo, cuerpo));
    expect(estado).toBe("abortado");
    expect(sol.contadores).toMatchObject({
      obtenerDetalle: 0,
      gendoc: 0,
      bajarArchivo: 0,
      consultarAlertas: 0,
      postsVisor: 0,
      lecturas: 0,
      marcadosLeido: [],
      rutasInesperadasVisor: [],
    });
    expect(sol.buzon().noLeidos()).toHaveLength(2);
  });

  it.each([
    ["ruta nueva del visor", `${V}/rutaNueva`],
    ["ruta nueva fuera de visor", "/ol-ti-itvisornoti/otra/cosa"],
    ["prefijo de una permitida", `${V}/listNotiMenPagX?tipoMsj=1&page=1`],
    ["sufijo de una permitida", `${V}/listNotiMenPag/extra?tipoMsj=1&page=1`],
    ["listarCarpetas con sufijo", `${V}/ajax/listarCarpetas2`],
    ["mayúsculas en una prohibida", `${V}/CONSULTARALERTAS`],
    ["parámetro de ruta (;jsessionid)", `${V}/consultarAlertas;jsessionid=x`],
    ["porcentaje en una prohibida", `${V}/%63onsultarAlertas`],
    ["doble porcentaje", `${V}/%2563onsultarAlertas`],
    ["punto y punto desde una permitida", `${V}/listNotiMenPag/../consultarAlertas`],
    ["punto y punto desde estáticos", "/ol-ti-itvisornoti/estaticos/../visor/consultarAlertas"],
    ["barra codificada desde estáticos", "/ol-ti-itvisornoti/estaticos/..%2fvisor/consultarAlertas"],
    ["detalle con mayúsculas", `${V}/OBTENERDETALLENOTIMEN?codigoMensaje=${COD}`],
    // T14-4: la lista blanca tiene solo rutas de SOL real; los estáticos del falso dentro del ámbito ya no pasan.
    ["estáticos del falso dentro del ámbito (js)", "/ol-ti-itvisornoti/estaticos/visor.js"],
    ["estáticos del falso dentro del ámbito (css)", "/ol-ti-itvisornoti/estaticos/visor.css"],
  ] as const)("GET %s: abortada y sin llegar al servidor", async (_n, ruta) => {
    const estado = await conPagina((page) => pedir(page, ruta));
    expect(estado).toBe("abortado");
    expect(sol.contadores.rutasInesperadasVisor).toEqual([]);
    expect(sol.contadores).toMatchObject({ obtenerDetalle: 0, gendoc: 0, bajarArchivo: 0, consultarAlertas: 0, postsVisor: 0 });
  });
});
