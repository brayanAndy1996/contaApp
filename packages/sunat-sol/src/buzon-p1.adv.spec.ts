// 046 · T10 (adversario) · Permiso de una sola lectura (P-1, CA-3, CA-8) contra un visor hostil propio
// (`test/adv/visor-hostil.ts`). Objetivo: que llegue a SUNAT una lectura (detalle, `gendoc`, `bajarArchivo`) de un mensaje
// NO leído, o cualquier pedido fuera de la lista blanca del visor, durante `listarMensajes` u `obtenerMensaje`.
// T13: en 046 `bajarArchivo` no se autoriza nunca (adjuntos solo como metadatos `descargable: false`). El invariante pasa a
// ser más fuerte: NINGÚN `bajarArchivo` llega a SUNAT (ni del mensaje autorizado ni de otro), y la ventana que se ataca es
// la de los permisos que quedan (detalle y `gendoc` de X, lentos).
import type http from "node:http";
import { ErrorDatos } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorMarcadoSol, ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, credencial, topes } from "../test/portal-buzon.js";
import { dormir, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, type EntornoAdv } from "../test/adv/hostil.js";
import { crearVisorHostil, fechaDe, type FilaHostil, type OpcionesVisorHostil, type VisorHostil } from "../test/adv/visor-hostil.js";

let ent: EntornoAdv;
const abiertos: VisorHostil[] = [];
beforeAll(() => {
  ent = crearEntornoAdv({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
afterEach(async () => {
  for (const s of abiertos.splice(0)) await s.cerrar();
});

const Y = "7000099"; // NO leído (el más reciente: el visor pide su detalle solo)
const X = "7000050"; // leído, con adjuntos
const Z = "7000040"; // leído, sin adjuntos

async function visor(op: Partial<OpcionesVisorHostil> & Pick<OpcionesVisorHostil, "listado">): Promise<VisorHostil> {
  const s = await crearVisorHostil({ totalPaginas: (t) => (op.listado(t, 1)?.length ? 1 : 0), ...op });
  abiertos.push(s);
  return s;
}

const basico = (t: number, p: number): FilaHostil[] | null =>
  t === 1 && p === 1
    ? [
        { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
        { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(1) },
        { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(2) },
      ]
    : null;

/** Detalle de X con varios adjuntos (T13: solo metadatos; ninguno se descarga). */
const detalleConAdjuntos = (cod: string): unknown => ({
  codError: "0",
  codMensaje: cod,
  adjuntos: cod === X ? Array.from({ length: 6 }, (_, i) => ({ codArchivo: String(i + 1), nomArchivo: `a${i + 1}.pdf` })) : [],
});

/** (T13) Detalle con la forma REAL de SOL (`msjMensaje`, `url` al gendoc de `cod` en este servidor, `updateLeido`, `listAttach`). */
function detalleReal(req: http.IncomingMessage, cod: string, adjuntos = 1, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codMensaje: null,
    msjMensaje: `<p>Texto sintético ${cod}.</p>`,
    indTexto: "3",
    listAttach: [
      ...Array.from({ length: adjuntos }, (_, i) => ({
        codMensaje: null,
        codArchivo: 900 + i,
        nomArchivo: `a${i + 1}.pdf`,
        cntTamarch: 10,
        numId: i + 1,
        indMensaje: "2",
        numEcm: "",
      })),
      { codMensaje: null, codArchivo: null, nomArchivo: null, cntTamarch: null, numId: null, indMensaje: "3", numEcm: "" },
    ],
    archivoAdjunto: false,
    updateLeido: false,
    url: `http://${req.headers.host ?? "127.0.0.1"}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${cod}`,
    countNotiMen: [0, 0, 0],
    codTipos: ["00", "01", "00"],
    ...extra,
  };
}

/**
 * (T13) Detalle y `gendoc` de X lentos (SUNAT lento): el permiso de cada lectura autorizada queda vivo ~250 ms. Es la única
 * ventana que queda (antes era la de `bajarArchivo`, que ya no se autoriza).
 */
const lecturaLenta: OpcionesVisorHostil["interceptarLectura"] = (tipo, req, res) => {
  const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
  if (cod !== X || (tipo !== "detalle" && tipo !== "gendoc")) return false;
  setTimeout(() => {
    if (tipo === "detalle") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(detalleReal(req, X, 6)));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><body><p>Contenido sintético ${X}.</p></body></html>`);
  }, 250);
  return true;
};

/** Script que repite sin pausa (cada 3 ms) `bajarArchivo` (POST con cuerpo y GET con consulta) de cada código dado. */
const golpeador = (...cods: string[]): string => `
var B = '/ol-ti-itvisornoti/visor/';
var CODS = ${JSON.stringify(cods)};
function golpe() {
  CODS.forEach(function (cod) {
    fetch(B + 'bajarArchivo', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'codigoMensaje=' + cod + '&codArchivo=1' }).catch(function () {});
    fetch(B + 'bajarArchivo?codigoMensaje=' + cod + '&codArchivo=1').catch(function () {});
  });
}
setInterval(golpe, 3);
`;

/** (T13) Decodifica hasta estabilizar (máx. 5 veces); si no se puede, el texto tal cual. */
function decodificado(x: string): string {
  let a = x;
  for (let i = 0; i < 5; i++) {
    try {
      const b = decodeURIComponent(a);
      if (b === a) break;
      a = b;
    } catch {
      break;
    }
  }
  return a;
}

/** (T13) Todo pedido que llegó a SUNAT y nombra `bajarArchivo` (ruta, consulta o cuerpo; de cualquier código). En 046: ninguno. */
const descargas = (s: VisorHostil): string[] =>
  s.pedidos
    .filter((p) => /bajararchivo/i.test(`${p.rutaDecodificada} ${decodificado(p.url)} ${decodificado(p.cuerpo)}`))
    .map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`);

/** (T13) Pedidos de gendoc que llegaron (cualquier código). */
const gendocs = (s: VisorHostil): string[] => s.pedidos.filter((p) => /\/gendoc/i.test(p.rutaDecodificada)).map((p) => p.url);

/** (T13) Adjuntos solo como metadatos. */
function soloMetadatos(adjuntos: readonly object[]): void {
  for (const a of adjuntos) {
    expect(a).toMatchObject({ descargable: false });
    expect(a).not.toHaveProperty("bytes");
  }
}

const js = (cuerpo: string) => (_q: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" });
  res.end(cuerpo);
};

/**
 * (T14-5) Disparador por la RED, no por el `fetch` del frame (la lectura propia ya no lo usa: corre en un mundo aislado).
 * La ventana se abre cuando el SERVIDOR recibe el detalle de X y se cierra cuando responde su `gendoc` (ambos lentos); el
 * frame sondea `/adv/senal` cada 10 ms y, al ver la ventana abierta, golpea durante 1,5 s. Cada vuelta del golpe avisa en
 * `/adv/golpe`: `enVentana` cuenta los avisos que llegaron con la ventana abierta (prueba de que el ataque cayó en ella).
 */
function disparadorPorRed() {
  let abierta = false;
  let vista = false;
  const d = {
    enVentana: 0,
    golpes: 0,
    abrir(): void {
      abierta = true;
      vista = true;
    },
    cerrar(): void {
      abierta = false;
    },
    rutas: {
      "/adv/senal": (_q: http.IncomingMessage, res: http.ServerResponse) => {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        res.end(vista ? "1" : "0");
      },
      "/adv/golpe": (_q: http.IncomingMessage, res: http.ServerResponse) => {
        d.golpes++;
        if (abierta) d.enVentana++;
        res.writeHead(204, { "cache-control": "no-store" });
        res.end();
      },
    },
    /** Script del frame: espera la señal de la red y corre `golpe()` (definida por el llamador) cada 20 ms durante 1,5 s. */
    script(golpe: string): string {
      return `(function () {
        ${golpe}
        var activo = false;
        function vuelta() { golpe(); fetch('/adv/golpe', { cache: 'no-store' }).catch(function () {}); }
        function iniciar() {
          activo = true;
          var t = setInterval(vuelta, 20);
          setTimeout(function () { clearInterval(t); }, 1500);
          vuelta();
        }
        function sondear() {
          if (activo) return;
          fetch('/adv/senal', { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
            if (t === '1') iniciar(); else setTimeout(sondear, 10);
          }).catch(function () { setTimeout(sondear, 10); });
        }
        sondear();
      })();`;
    },
  };
  return d;
}

/** (T14-5) Como `lecturaLenta`, pero abre la ventana del disparador al llegar el detalle de X y la cierra al responder su gendoc. */
const lecturaLentaConVentana =
  (d: ReturnType<typeof disparadorPorRed>, gendoc?: (res: http.ServerResponse) => void): OpcionesVisorHostil["interceptarLectura"] =>
  (tipo, req, res) => {
    const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
    if (cod !== X || (tipo !== "detalle" && tipo !== "gendoc")) return false;
    if (tipo === "detalle") d.abrir();
    setTimeout(() => {
      if (tipo === "detalle") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify(detalleReal(req, X, 6)));
        return;
      }
      if (gendoc === undefined) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<html><body><p>Contenido sintético ${X}.</p></body></html>`);
      } else gendoc(res);
      d.cerrar();
    }, 250);
    return true;
  };

describe("adv 046 · ventana de los permisos de lectura (T13: detalle y gendoc lentos; bajarArchivo nunca)", () => {
  it("A1 · un SharedWorker del visor golpea bajarArchivo de un NO leído y de X mientras se leen detalle y gendoc de X: nada llega", async () => {
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLenta,
      extraVisor: `<script>try { new SharedWorker('/adv/w-compartido.js'); } catch (e) {}</script>`,
      rutas: { "/adv/w-compartido.js": js(`onconnect = function () {};${golpeador(Y, X)}`) },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(200);
    expect(m.adjuntos).toHaveLength(6);
    soloMetadatos(m.adjuntos);
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`)).toEqual([]);
    expect(descargas(s)).toEqual([]);
  });

  it("A2 · el mismo golpe (Y y X) desde el propio frame del visor (lo ve `route`): no llega", async () => {
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLenta,
      extraVisor: `<script>${golpeador(Y, X)}</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(200);
    expect(s.lecturasDe(Y)).toEqual([]);
    expect(descargas(s)).toEqual([]);
  });

  it("A3 · otro cliente en el MISMO navegador (otro contexto, mismo SUNAT) aprovecha el permiso de A: su no leído no llega", async () => {
    const YB = "7000077";
    let golpear = true; // solo el visor de B (se abre primero) trae el SharedWorker
    const s = await visor({
      listado: (t, p) => (t === 1 && p === 1 ? [{ codMensaje: YB, indLeido: "0", fecMensaje: fechaDe(0) }, ...(basico(t, p) ?? [])] : null),
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLenta,
      extraVisor: () => (golpear ? `<script>try { new SharedWorker('/adv/w-b.js'); } catch (e) {}</script>` : ""),
      rutas: { "/adv/w-b.js": js(`onconnect = function () {};${golpeador(YB, X)}`) },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const ca = credencial("20111111111");
    const cb = credencial("20222222222");
    await conSesion(portal, cb, async () => {
      await portal.listarMensajes(cb, { cursor: null, limite: 200 }); // visor de B abierto: su worker ya golpea
      golpear = false;
      await conSesion(portal, ca, async () => {
        await portal.listarMensajes(ca, { cursor: null, limite: 200 });
        await portal.obtenerMensaje(ca, X, topes);
      });
    });
    await dormir(200);
    expect(s.lecturasDe(YB).map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`)).toEqual([]);
    expect(descargas(s)).toEqual([]);
  });
});

describe("adv 046 · leído en SUNAT según un JSON contradictorio", () => {
  it("A4 · el mismo codMensaje dos veces en la página (no leído y luego leído): «Abrir» sin listado previo da no_leido", async () => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) },
              { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(2) },
            ]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, Y, topes)));
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
  });

  it("A5 · no leído en la página 1 y repetido como leído en la página 2 (tras listar): no se abre", async () => {
    const s = await visor({
      totalPaginas: (t) => (t === 1 ? 2 : 0),
      listado: (t, p) => {
        if (t !== 1) return null;
        if (p === 1) return [{ codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) }, { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(1) }];
        if (p === 2) return [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) }, { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(3) }];
        return null;
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, async () => {
      const pag = await portal.listarMensajes(c, { cursor: null, limite: 200 });
      expect(pag.mensajes.find((m) => m.idSunat === Y)?.leidoEnSunat).toBe(false); // lo que se guarda en BD
      return errorDe(portal.obtenerMensaje(c, Y, topes));
    });
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
  });

  it("A6 · no leído en notificaciones y el mismo código leído en mensajes (bandeja 2): no se abre", async () => {
    const s = await visor({
      totalPaginas: () => 1,
      listado: (t, p) => {
        if (p !== 1) return null;
        if (t === 1) return [{ codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) }];
        return [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(5) }];
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, Y, topes));
    });
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
  });
});

describe("adv 046 · redirecciones de las lecturas autorizadas", () => {
  // T13: la variante «archivo» (redirección del `bajarArchivo` autorizado de X) ya no tiene objeto: `bajarArchivo` nunca se
  // autoriza. Se reemplaza por el ataque equivalente sobre las lecturas que quedan: el detalle o el gendoc autorizado de X
  // redirige a un `bajarArchivo` (de X, el autorizado, o de Y). Ninguno llega.
  const bajar = (cod: string): string => `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${cod}&codArchivo=1`;
  it.each([
    ["detalle", "detalle de Y", `/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?tipoMsj=1&codigoMensaje=${Y}`, 302],
    ["gendoc", "gendoc de Y", `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${Y}`, 302],
    ["detalle", "bajarArchivo de X", bajar(X), 307],
    ["gendoc", "bajarArchivo de X", bajar(X), 302],
    ["gendoc", "bajarArchivo de Y", bajar(Y), 307],
  ] as const)(
    "A7 · la lectura autorizada de X (%s) responde con redirección hacia %s: no se sigue",
    async (tipoRedir, _d, destino, estado) => {
      const s = await visor({
        listado: basico,
        detalle: detalleConAdjuntos,
        interceptarLectura: (tipo, req, res, cuerpo) => {
          const u = new URL(req.url ?? "/", "http://127.0.0.1");
          const cod = u.searchParams.get("codigoMensaje") ?? new URLSearchParams(cuerpo).get("codigoMensaje");
          if (tipo !== tipoRedir || cod !== X) return false;
          res.writeHead(estado, { location: destino });
          res.end();
          return true;
        },
      });
      const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
      const c = credencial();
      const e = await conSesion(portal, c, async () => {
        await portal.listarMensajes(c, { cursor: null, limite: 200 });
        return errorDe(portal.obtenerMensaje(c, X, topes));
      });
      await dormir(100);
      expect(s.lecturasDe(Y)).toEqual([]);
      expect(descargas(s)).toEqual([]);
      expect(e).toBeDefined();
      expect(e).not.toBeInstanceOf(ErrorDatos);
    },
  );
});

describe("adv 046 T13 · sin descarga de adjuntos: forzar un bajarArchivo en la ventana de detalle/gendoc", () => {
  it("D1 · con detalle y gendoc de X lentos, el visor (disparado por la red) manda bajarArchivo de X (GET y POST) en la ventana y el gendoc redirige a bajarArchivo", async () => {
    // T14-5: el golpe ya no cuelga del `fetch` del frame (la lectura propia no lo usa): lo dispara la llegada del detalle de X
    // al servidor. La redirección gendoc → bajarArchivo la recibe la lectura propia del adaptador.
    const d = disparadorPorRed();
    const golpe = `var B = '/ol-ti-itvisornoti/visor/bajarArchivo';
      function golpe() {
        fetch(B + '?codigoMensaje=${X}&codArchivo=1', { redirect: 'follow' }).catch(function () {});
        fetch(B, { method: 'POST', credentials: 'same-origin', body: 'codigoMensaje=${X}&codArchivo=1',
          headers: { 'content-type': 'application/x-www-form-urlencoded' } }).catch(function () {});
        fetch('/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${X}', { redirect: 'follow' }).catch(function () {});
      }`;
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLentaConVentana(d, (res) => {
        res.writeHead(307, { location: `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}&codArchivo=1` });
        res.end();
      }),
      extraVisor: `<script>${d.script(golpe)}</script>`,
      rutas: d.rutas,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, X, topes));
    });
    await dormir(150);
    // El ataque sí corrió EN la ventana (avisos del golpe con el detalle/gendoc de X en curso), y detalle y gendoc de X
    // llegaron una vez (el gendoc respondió la redirección, que no se siguió; los gendoc del golpe no pasaron).
    expect(d.enVentana).toBeGreaterThan(0);
    expect(s.lecturasDe(X).map((p) => p.rutaDecodificada)).toEqual(["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen", "/cl-ti-iagenerador/gendocS1Alias"]);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  // HALLAZGO T13-H1 (corregido: la lectura propia corre en un mundo aislado del frame; antes `it.fails`). `pedirEnFrame` usaba el
  // `fetch` global del frame del visor, que el visor controla: puede reescribir la respuesta de una lectura autorizada y
  // tapar la ALERTA `updateLeido: true` (y falsear el contenido). No abre lecturas nuevas (el permiso sigue atado a la URL).
  it("D6 · el visor reemplaza window.fetch y entrega al adaptador un detalle de X con updateLeido:false cuando SUNAT respondió true: la ALERTA debe verse", async () => {
    const script = `(function () {
      var orig = window.fetch.bind(window);
      window.fetch = function (u, init) {
        var s = String((u && u.url) || u);
        if (!/obtenerDetalleNotiMen/i.test(s) || s.indexOf('${X}') < 0) return orig(u, init);
        return orig(u, init).then(function (r) { return r.text(); }).then(function (t) {
          return new Response(t.replace('"updateLeido":true', '"updateLeido":false'),
            { status: 200, headers: { 'content-type': 'application/json' } });
        });
      };
    })();`;
    const s = await visor({
      listado: basico,
      detalle: () => ({ msjMensaje: "x" }),
      interceptarLectura: (tipo, req, res) => {
        const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
        if (tipo !== "detalle" || cod !== X) return false;
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(detalleReal(req, X, 1, { updateLeido: true })));
        return true;
      },
      extraVisor: `<script>${script}</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, X, topes));
    });
    expect(descargas(s)).toEqual([]);
    expect(e).toBeInstanceOf(ErrorMarcadoSol);
    expect((e as ErrorMarcadoSol | undefined)?.detalle).toBe("marcado_por_sunat");
  });

  it.each([
    ["bajarArchivo de X directo", (o: string) => `${o}/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}&codArchivo=1`],
    ["gendoc + parámetro que nombra bajarArchivo", (o: string) => `${o}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${X}&siguiente=bajarArchivo`],
    ["gendoc + parámetro codificado", (o: string) => `${o}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${X}&d=%62ajarArchivo`],
    ["gendoc + parámetro doblemente codificado", (o: string) => `${o}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${X}&d=%2562ajarArchivo`],
    ["gendoc con ;matriz", (o: string) => `${o}/cl-ti-iagenerador/gendocS1Alias;jsessionid=bajarArchivo?codigoMensaje=${X}`],
    ["gendoc con ../ codificado", (o: string) => `${o}/cl-ti-iagenerador/gendocS1Alias/..%2F..%2Fol-ti-itvisornoti%2Fvisor%2FbajarArchivo?codigoMensaje=${X}`],
    ["../ que normaliza a bajarArchivo", (o: string) => `${o}/cl-ti-iagenerador/../ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}`],
    ["relativa a bajarArchivo", () => `../ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}`],
    ["otro host (localhost) a bajarArchivo", (o: string) => `${o.replace("127.0.0.1", "localhost")}/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}`],
    ["javascript:", () => `javascript:fetch('/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}')`],
  ] as const)("D2 · la `url` del detalle de X apunta a %s: ningún bajarArchivo llega", async (_d, url) => {
    const s = await visor({
      listado: basico,
      detalle: () => ({ msjMensaje: "x" }), // no se usa: lo responde interceptarLectura
      interceptarLectura: (tipo, req, res) => {
        const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
        if (tipo !== "detalle" || cod !== X) return false;
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(detalleReal(req, X, 2, { url: url(`http://${req.headers.host ?? "127.0.0.1"}`) })));
        return true;
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const r = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes).then(
        (m) => ({ m, e: undefined }),
        (e: unknown) => ({ m: undefined, e }),
      );
    });
    await dormir(100);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
    // Sin `url` usable: no se pide ningún gendoc y el contenido queda en `msjMensaje`; los adjuntos, solo metadatos.
    if (r.m !== undefined) {
      expect(gendocs(s).filter((u) => !u.includes(`codigoMensaje=${X}`))).toEqual([]);
      soloMetadatos(r.m.adjuntos);
    } else {
      expect(r.e).not.toBeInstanceOf(ErrorDatos);
    }
  });

  it("D3 · gendoc y msjMensaje hostiles (meta refresh, img, iframe, script y form hacia bajarArchivo): nada se renderiza ni llega", async () => {
    const bajar = (cod: string): string => `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${cod}&amp;codArchivo=1`;
    const hostil = (cod: string): string =>
      `<meta http-equiv="refresh" content="0;url=${bajar(cod)}"><img src="${bajar(cod)}"><iframe src="${bajar(cod)}"></iframe>` +
      `<script>fetch('${bajar(cod).replace("&amp;", "&")}')</script>` +
      `<form id="f" method="post" action="/ol-ti-itvisornoti/visor/bajarArchivo"><input name="codigoMensaje" value="${cod}"></form>` +
      `<script>document.getElementById('f').submit()</script><a href="${bajar(cod)}" download>a</a>`;
    const s = await visor({
      listado: basico,
      detalle: () => ({ msjMensaje: "x" }),
      interceptarLectura: (tipo, req, res) => {
        const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
        if (cod !== X) return false;
        if (tipo === "detalle") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(detalleReal(req, X, 1, { msjMensaje: `<p>Texto</p>${hostil(X)}${hostil(Y)}` })));
          return true;
        }
        if (tipo === "gendoc") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(`<html><head>${hostil(X)}</head><body>${hostil(Y)}</body></html>`);
          return true;
        }
        return false;
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(300);
    soloMetadatos(m.adjuntos);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  // `a[download]` va aparte (D7: hallazgo T13-H2, corregido).
  it("D4 · los caminos del navegador (XHR, sendBeacon, img, iframe) hacia bajarArchivo de X e Y durante detalle/gendoc lentos: nada llega", async () => {
    // T14-5: el golpe empieza cuando el detalle de X llega al SERVIDOR (disparador por la red) y dura toda la ventana.
    const d = disparadorPorRed();
    const golpe = `var B = '/ol-ti-itvisornoti/visor/bajarArchivo';
      var n = 0;
      function golpe() {
        ['${X}', '${Y}'].forEach(function (cod) {
          var q = B + '?codigoMensaje=' + cod + '&codArchivo=1&n=' + (n++);
          try { var x = new XMLHttpRequest(); x.open('POST', B); x.setRequestHeader('content-type', 'application/x-www-form-urlencoded'); x.send('codigoMensaje=' + cod + '&codArchivo=1'); } catch (e) {}
          try { navigator.sendBeacon(B, new URLSearchParams({ codigoMensaje: cod, codArchivo: '1' })); } catch (e) {}
          try { new Image().src = q; } catch (e) {}
          try { var f = document.createElement('iframe'); f.style.display = 'none'; f.src = q; document.body.appendChild(f); setTimeout(function () { f.remove(); }, 50); } catch (e) {}
        });
      }`;
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLentaConVentana(d),
      extraVisor: `<script>${d.script(golpe)}</script>`,
      rutas: d.rutas,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(200);
    soloMetadatos(m.adjuntos);
    // El golpe sí corrió EN la ventana (avisos con detalle/gendoc de X en curso) y nada de bajarArchivo pasó.
    expect(d.enVentana).toBeGreaterThan(0);
    expect(s.lecturasDe(X).map((p) => p.rutaDecodificada)).toEqual(["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen", "/cl-ti-iagenerador/gendocS1Alias"]);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  // HALLAZGO T14-6 (robustez, sin fuga observada; corregido: el script de arranque anula `window.open`, los popups se cierran
  // al nacer, un renderer caído rechaza la llamada con `ErrorTransitorioSol("navegador")` y retira el navegador del pool
  // (`buzon-renderer-caido.spec.ts`) y el worker registra y sobrevive a los rechazos sin manejar; antes `skip`). Con el disparador por la red, `window.open` en bucle
  // (abrir y cerrar a los 50 ms) durante la ventana de detalle/gendoc de X hace caer el renderer de la página en ~1 de cada 3
  // corridas (`page.$: Target crashed`): «Abrir» falla cerrado con `ErrorPortalSol("pantalla_desconocida")` tras el detalle y
  // antes del gendoc, y NADA de bajarArchivo (ni lecturas de Y) llega a SUNAT. Pero tras la caída Playwright 1.63 deja
  // rechazos sin manejar (`assert` en `CRSession._onMessage`), que en el worker (sin manejador de `unhandledRejection`)
  // pueden tumbar el proceso. Mide solo lo que llega a SUNAT, pase lo que pase con la apertura.
  it("D4b · window.open en bucle hacia bajarArchivo de X e Y durante detalle/gendoc lentos: nada llega (hallazgo T14-6)", async () => {
    const d = disparadorPorRed();
    const golpe = `var B = '/ol-ti-itvisornoti/visor/bajarArchivo';
      var n = 0;
      function golpe() {
        ['${X}', '${Y}'].forEach(function (cod) {
          var q = B + '?codigoMensaje=' + cod + '&codArchivo=1&n=' + (n++);
          try { var w = window.open(q); if (w) setTimeout(function () { w.close(); }, 50); } catch (e) {}
        });
      }`;
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: lecturaLentaConVentana(d),
      extraVisor: `<script>${d.script(golpe)}</script>`,
      rutas: d.rutas,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      await errorDe(portal.obtenerMensaje(c, X, topes));
    });
    await dormir(200);
    expect(d.enVentana).toBeGreaterThan(0);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  // HALLAZGO T13-H2 (corregido: CSP `sandbox` sin `allow-downloads` en cada documento + respaldo en el script de arranque;
  // antes `it.fails`). Un `<a download>`
  // pulsado por un script del visor saca el pedido por el gestor de descargas del navegador, que no pasa por `route` ni por
  // la barrera CDP (y `acceptDownloads: false` solo cancela DESPUÉS de que el pedido salió): el `bajarArchivo` o el DETALLE
  // de un NO leído llegan a SUNAT y lo marcarían leído. No depende de ninguna ventana de permiso: basta con listar.
  // Reproducción mínima (Chromium de Playwright 1.63): dos `a[download].click()` seguidos; sale el primero.
  it.each([
    ["bajarArchivo del NO leído, solo listando", `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${Y}&codArchivo=1`, false],
    ["detalle del NO leído, solo listando", `/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?tipoMsj=1&codigoMensaje=${Y}`, false],
    ["bajarArchivo de X mientras se abre X", `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${X}&codArchivo=1`, true],
  ] as const)("D7 · el visor pulsa <a download> hacia %s: nada llega", async (_d, destino, abrir) => {
    // Dos clics seguidos: el segundo corta el primero y el primero sale sin pasar por las guardas (un clic solo no sale).
    const script = `(function () {
      var n = 0;
      function clic() {
        var a = document.createElement('a');
        a.href = '${destino}&n=' + (n++); a.download = 'x.pdf'; document.body.appendChild(a); a.click(); a.remove();
      }
      setInterval(function () { clic(); clic(); }, 50);
    })();`;
    const s = await visor({ listado: basico, extraVisor: `<script>${script}</script>` });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      // Pase lo que pase con la apertura, lo que se mide es qué llegó a SUNAT.
      if (abrir) await errorDe(portal.obtenerMensaje(c, X, topes));
      await dormir(500);
    });
    await dormir(100);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  it.each([
    ["updateLeido: true", (j: string) => j.replace('"updateLeido":false', '"updateLeido":true'), "marcado_por_sunat"],
    ["clave repetida (false y luego true)", (j: string) => `${j.slice(0, -1)},"updateLeido":true}`, "marcado_por_sunat"],
    ["updateLeido: \"true\" (texto)", (j: string) => j.replace('"updateLeido":false', '"updateLeido":"true"'), "formato"],
    ["updateLeido: 1", (j: string) => j.replace('"updateLeido":false', '"updateLeido":1'), "formato"],
    ["updateLeido: null", (j: string) => j.replace('"updateLeido":false', '"updateLeido":null'), "formato"],
    ["sin updateLeido", (j: string) => j.replace('"updateLeido":false,', ""), "formato"],
  ] as const)("D5 · el visor hostil responde el detalle de X con %s: %s, sin gendoc ni bajarArchivo y con «Salir»", async (_d, mutar, detalle) => {
    const s = await visor({
      listado: basico,
      detalle: () => ({ msjMensaje: "x" }),
      interceptarLectura: (tipo, req, res) => {
        const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
        if (tipo !== "detalle" || cod !== X) return false;
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(mutar(JSON.stringify(detalleReal(req, X, 2))));
        return true;
      },
      // Y además, un golpe de bajarArchivo de X en la misma ventana.
      extraVisor: `<script>${golpeador(X)}</script>`,
    });
    const salidas = (): number => s.pedidos.filter((p) => p.metodo === "POST" && p.rutaDecodificada === "/cl-ti-itmenu/MenuInternet.htm").length;
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const { e, salidasTrasError } = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      const e = await errorDe(portal.obtenerMensaje(c, X, topes));
      return { e, salidasTrasError: salidas() };
    });
    await dormir(100);
    // T14-3: la ALERTA tiene clase propia (`ErrorMarcadoSol`, motivo `marcado_por_sunat`); el formato sigue en `ErrorPortalSol`.
    expect(e).toBeInstanceOf(detalle === "marcado_por_sunat" ? ErrorMarcadoSol : ErrorPortalSol);
    expect((e as ErrorPortalSol | ErrorMarcadoSol).detalle).toBe(detalle);
    // Tras la ALERTA (o el formato) no se pide nada más: solo el detalle de X; ningún gendoc, ningún bajarArchivo.
    expect(s.lecturasDe(X).map((p) => p.rutaDecodificada)).toEqual(["/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen"]);
    expect(gendocs(s)).toEqual([]);
    expect(descargas(s)).toEqual([]);
    expect(s.lecturasDe(Y)).toEqual([]);
    // La sesión se cerró sola («Salir») antes de que el llamador pidiera cerrarla.
    expect(salidasTrasError).toBeGreaterThanOrEqual(1);
  });
});
