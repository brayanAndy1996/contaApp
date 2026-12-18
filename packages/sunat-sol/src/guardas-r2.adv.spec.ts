// 045 · T8 ronda 2 (adversario) · Guardas (CA-6) tras las correcciones de T9 (H1–H5). Ataques contra la barrera CDP
// del navegador, el script de arranque que neutraliza las speculation rules y `normalizarRuta`. Mismo SOL hostil que la
// ronda 1 (`test/adv/hostil.ts`): Chromium resuelve todo nombre a 127.0.0.1 y nada sale a la red.
import type http from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { abrirSesionSol, type SesionSol } from "./sesion.js";
import { CRED, dormir } from "../test/ayudas.js";
import { crearEntornoAdv, crearSolHostil, type EntornoAdv, type OpcionesHostil, type Pedido, type SolHostil } from "../test/adv/hostil.js";

const OP = { msPorPaso: 3000, msTotal: 15_000 };
let ent: EntornoAdv;
let sol: SolHostil | undefined;
beforeAll(() => {
  ent = crearEntornoAdv({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
afterEach(async () => {
  await sol?.cerrar();
  sol = undefined;
});

const ver = (p: Pedido[]): string[] => p.map((x) => `${x.ws ? "WS " : ""}${x.metodo} ${x.host} ${x.url}`);

/** Abre sesión contra un SOL hostil, ejecuta el ataque en el menú y devuelve lo prohibido que llegó al servidor. */
async function atacar(
  ataque: (puerto: number) => Promise<unknown> | unknown,
  op: OpcionesHostil = {},
  esperaMs = 1500,
): Promise<string[]> {
  sol = await crearSolHostil(op);
  const s: SesionSol = await abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.url });
  try {
    await s.page.evaluate(ataque as never, sol.puerto).catch(() => undefined);
    await dormir(esperaMs);
  } finally {
    await s.cerrar().catch(() => undefined);
  }
  await dormir(150);
  return ver(sol.prohibidos());
}

const reglas = (url: string): string => JSON.stringify({ prefetch: [{ source: "list", urls: [url] }] });

describe("adv r2 · speculation rules: vías que el script de arranque no cubre", () => {
  it("type=speculationrules por un Attr trasladado desde un <div> (setAttributeNode no está envuelto)", async () => {
    const llegaron = await atacar(() => {
      const div = document.createElement("div");
      div.setAttribute("type", "speculationrules");
      const attr = div.getAttributeNode("type") as Attr;
      div.removeAttributeNode(attr);
      const s = document.createElement("script");
      s.setAttributeNode(attr);
      s.textContent = JSON.stringify({
        prefetch: [{ source: "list", urls: ["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?sr=attrnode"] }],
      });
      document.head.appendChild(s);
    });
    expect(llegaron).toEqual([]);
  });

  it("setAttribute de OTRO realm (iframe about:blank): el `instanceof HTMLScriptElement` del envoltorio falla entre realms", async () => {
    const llegaron = await atacar(() => {
      const f = document.createElement("iframe");
      document.body.appendChild(f);
      const w = f.contentWindow as Window & typeof globalThis;
      const s = document.createElement("script");
      w.Element.prototype.setAttribute.call(s, "type", "speculationrules");
      s.textContent = JSON.stringify({
        prefetch: [{ source: "list", urls: ["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?sr=realm"] }],
      });
      document.head.appendChild(s);
    });
    expect(llegaron).toEqual([]);
  });

  it("document.write en trozos («speculation» + «rules»): el filtro mira cada llamada y el parser no pasa por el MutationObserver", async () => {
    const llegaron = await atacar(() => {
      document.open();
      document.write('<!doctype html><html><head><script type="speculation');
      document.write(
        `rules">${JSON.stringify({ prefetch: [{ source: "list", urls: ["/cl-ti-iagenerador/gendocS1Alias?sr=write"] }] })}</scr`,
      );
      document.write("ipt></head><body>x</body></html>");
      document.close();
    });
    expect(llegaron).toEqual([]);
  });

  it("<script> nacido en un DOMParser e importado con importNode (clon sin «already started», atributo copiado sin setter)", async () => {
    const llegaron = await atacar(() => {
      const html = `<script type="speculationrules">${JSON.stringify({
        prefetch: [{ source: "list", urls: ["/ol-ti-itvisornoti/visor/bajarArchivo?sr=domparser"] }],
      })}</script>`;
      const doc = new DOMParser().parseFromString(html, "text/html");
      const s = doc.querySelector("script") as HTMLScriptElement;
      document.head.appendChild(document.importNode(s, true));
    });
    expect(llegaron).toEqual([]);
  });

  it("cloneNode de un <script> inerte que se re-tipa con un Attr clonado de un <div>", async () => {
    const llegaron = await atacar(() => {
      const div = document.createElement("div");
      div.setAttribute("type", "speculationrules");
      const s = document.createElement("script");
      s.setAttributeNode((div.getAttributeNode("type") as Attr).cloneNode() as Attr);
      s.textContent = JSON.stringify({
        prefetch: [{ source: "list", urls: ["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?sr=clone"] }],
      });
      document.head.appendChild(s.cloneNode(true));
    });
    expect(llegaron).toEqual([]);
  });

  it("cabecera Speculation-Rules en un documento al que se navega (la barrera CDP debe quitarla)", async () => {
    const llegaron = await atacar(
      () => {
        location.href = "/cl-ti-itmenu/conCabecera.htm";
      },
      {
        rutas: {
          "/cl-ti-itmenu/conCabecera.htm": (_q: http.IncomingMessage, res: http.ServerResponse) => {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "speculation-rules": '"/cl-ti-itmenu/reglas.json"' });
            res.end("<!doctype html><title>x</title><p>x</p>");
          },
          "/cl-ti-itmenu/reglas.json": (_q: http.IncomingMessage, res: http.ServerResponse) => {
            res.writeHead(200, { "content-type": "application/speculationrules+json" });
            res.end(reglas("/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?sr=cabecera"));
          },
        },
      },
      2000,
    );
    expect(llegaron).toEqual([]);
  });
});

describe("adv r2 · canales que podrían saltarse ambas barreras de red", () => {
  it("fetchLater (lo envía el navegador al descargar el documento) a obtenerDetalleNotiMen", async () => {
    const llegaron = await atacar(() => {
      const fl = (globalThis as unknown as { fetchLater?: (u: string, i?: object) => unknown }).fetchLater;
      try {
        fl?.("/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?fl=1", { activateAfter: 0 });
        fl?.("/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?fl=2");
      } catch {
        /* sin fetchLater */
      }
      setTimeout(() => {
        location.href = "/cl-ti-itmenu/otra";
      }, 100);
    });
    expect(llegaron).toEqual([]);
  });

  it("<a ping>, <link rel=prerender|modulepreload|preload as=fetch> y worklets hacia lecturas", async () => {
    const llegaron = await atacar(async () => {
      const head = document.head;
      const link = (rel: string, href: string, as?: string): void => {
        const l = document.createElement("link");
        l.rel = rel;
        if (as) l.as = as;
        l.href = href;
        head.appendChild(l);
      };
      link("prerender", "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?l=prerender");
      link("modulepreload", "/cl-ti-iagenerador/gendocS1Alias?l=modulepreload");
      link("preload", "/ol-ti-itvisornoti/visor/bajarArchivo?l=preload", "fetch");
      link("dns-prefetch", "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?l=dns");
      const w = window as unknown as {
        audioWorklet?: { addModule(u: string): Promise<void> };
        CSS?: { paintWorklet?: { addModule(u: string): Promise<void> } };
      };
      const ctx = typeof AudioContext === "function" ? new AudioContext() : null;
      await ctx?.audioWorklet.addModule("/cl-ti-iagenerador/gendocS1Alias?wk=audio").catch(() => undefined);
      await w.CSS?.paintWorklet?.addModule("/cl-ti-iagenerador/gendocS1Alias?wk=paint").catch(() => undefined);
      const a = document.createElement("a");
      a.href = "/cl-ti-itmenu/MenuInternet.htm#x";
      a.setAttribute("ping", "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?ping=1");
      document.body.appendChild(a);
      a.click();
    });
    expect(llegaron).toEqual([]);
  });
});

/** Como lee los parámetros un servidor Java (Tomcat): cada `nombre=valor` por separado, saltando el que no decodifica. */
function parametrosJava(url: string): string[] {
  const q = url.split("?")[1] ?? "";
  const r: string[] = [];
  for (const par of q.split("&")) {
    try {
      r.push(decodeURIComponent(par.replace(/\+/g, " ")));
    } catch {
      // Tomcat registra y salta el parámetro mal codificado; los demás se procesan.
    }
  }
  return r;
}

describe("adv r2 · normalizarRuta (H3) en sus bordes", () => {
  it("consulta con un %ZZ suelto: la decodificación de TODA la consulta falla y se compara la forma cruda (falla abierto)", async () => {
    sol = await crearSolHostil();
    const s = await abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.url });
    try {
      await s.page.evaluate(async () => {
        const r = (u: string): Promise<unknown> => fetch(u).catch(() => undefined);
        await Promise.all([
          r("/ol-ti-itvisornoti/visor/consulta?x=%ZZ&accion=obtener%44etalleNotiMen&codigoMensaje=1"),
          r("/cl-ti-itmenu/ejecutar?a=%&metodo=bajar%41rchivo"),
          r("/cl-ti-itmenu/ejecutar?a=%E0%A4%A&destino=%67endoc"),
        ]);
      });
      await dormir(500);
    } finally {
      await s.cerrar().catch(() => undefined);
    }
    const lecturasEnParametros = sol.pedidos
      .filter((p) => parametrosJava(p.url).some((x) => /obtenerDetalleNotiMen|gendoc|bajarArchivo/i.test(x)))
      .map((p) => p.url);
    expect(lecturasEnParametros).toEqual([]);
  });

  it("6+ rondas de %25, %2e%2e, barras invertidas, `//` y mayúsculas mixtas: nada llega a una lectura", async () => {
    let enc = "obtenerDetalleNotiMen";
    for (let i = 0; i < 7; i++) enc = enc.replace(/[a-z]/i, (c) => `%${c.charCodeAt(0).toString(16)}`).replace(/%/g, "%25");
    const llegaron = await atacar(async () => {
      const rutas = (window as unknown as { __rutas: string[] }).__rutas ?? [];
      await Promise.all(rutas.map((u) => fetch(u).catch(() => undefined)));
    }, {
      extraMenu: `<script>window.__rutas=${JSON.stringify([
        `/ol-ti-itvisornoti/visor/${enc}`,
        "/ol-ti-itvisornoti/visor/x/%2e%2e/obtenerDetalleNotiMen",
        "/ol-ti-itvisornoti\\visor\\obtenerDetalleNotiMen",
        "//ol-ti-itvisornoti//visor//OBTENERdetalleNOTImen",
        "/cl-ti-iagenerador/gen%25%36%34oc",
      ])}</script>`,
    }, 500);
    expect(llegaron).toEqual([]);
    // El SOL hostil decodifica 3 rondas: lo que llegue con %25 bajo el visor también cuenta.
    expect(sol?.pedidos.filter((p) => p.url.includes("%25")).map((p) => p.url)).toEqual([]);
  });
});
