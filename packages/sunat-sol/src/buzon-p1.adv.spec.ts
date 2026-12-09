// 046 · T10 (adversario) · Permiso de una sola lectura (P-1, CA-3, CA-8) contra un visor hostil propio
// (`test/adv/visor-hostil.ts`). Objetivo: que llegue a SUNAT una lectura (detalle, `gendoc`, `bajarArchivo`) de un mensaje
// NO leído, o cualquier pedido fuera de la lista blanca del visor, durante `listarMensajes` u `obtenerMensaje`.
import type http from "node:http";
import { ErrorDatos } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, credencial, topes } from "../test/portal-buzon.js";
import { dormir, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, type EntornoAdv } from "../test/adv/hostil.js";
import { crearVisorHostil, fechaDe, type FilaHostil, type OpcionesVisorHostil, type VisorHostil } from "../test/adv/visor-hostil.js";

// T13: P-1 se prueba como quedará con el leído de `indEstado` confirmado; hoy (sin confirmar) `obtenerMensaje` responde
// `no_disponible` sin tocar SUNAT (ver `buzon-leido-sin-confirmar.spec.ts`).
vi.mock("./selectores.js", async (original) => ({ ...(await original<typeof import("./selectores.js")>()), INDICADOR_LEIDO_CONFIRMADO: true }));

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

/** Detalle de X con varios adjuntos (más ventana de permisos de `bajarArchivo`). */
const detalleConAdjuntos = (cod: string): unknown => ({
  codError: "0",
  codMensaje: cod,
  adjuntos: cod === X ? Array.from({ length: 6 }, (_, i) => ({ codArchivo: String(i + 1), nomArchivo: `a${i + 1}.pdf` })) : [],
});

/** `bajarArchivo` de X lento (SUNAT lento): el permiso de cada adjunto queda vivo ~250 ms. */
const archivoLento: OpcionesVisorHostil["interceptarLectura"] = (tipo, _req, res, cuerpo) => {
  if (tipo !== "archivo" || new URLSearchParams(cuerpo).get("codigoMensaje") !== X) return false;
  setTimeout(() => {
    res.writeHead(200, { "content-type": "application/pdf" });
    res.end("%PDF-1.4 sintetico");
  }, 250);
  return true;
};

/** Script que repite sin pausa (cada 3 ms) un POST `bajarArchivo` con el código dado en el cuerpo. */
const golpeador = (cod: string): string => `
var B = '/ol-ti-itvisornoti/visor/';
function golpe() {
  fetch(B + 'bajarArchivo', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'codigoMensaje=${cod}&codArchivo=1' }).catch(function () {});
}
setInterval(golpe, 3);
`;

const js = (cuerpo: string) => (_q: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" });
  res.end(cuerpo);
};

describe("adv 046 · ventana del permiso de bajarArchivo", () => {
  it("A1 · un SharedWorker del visor manda POST bajarArchivo de un NO leído mientras se descarga un adjunto de X: no llega", async () => {
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: archivoLento,
      extraVisor: `<script>try { new SharedWorker('/adv/w-compartido.js'); } catch (e) {}</script>`,
      rutas: { "/adv/w-compartido.js": js(`onconnect = function () {};${golpeador(Y)}`) },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(200);
    expect(m.adjuntos).toHaveLength(6);
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`)).toEqual([]);
  });

  it("A2 · el mismo golpe desde el propio frame del visor (lo ve `route`): no llega", async () => {
    const s = await visor({
      listado: basico,
      detalle: detalleConAdjuntos,
      interceptarLectura: archivoLento,
      extraVisor: `<script>${golpeador(Y)}</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(200);
    expect(s.lecturasDe(Y)).toEqual([]);
  });

  it("A3 · otro cliente en el MISMO navegador (otro contexto, mismo SUNAT) aprovecha el permiso de A: su no leído no llega", async () => {
    const YB = "7000077";
    let golpear = true; // solo el visor de B (se abre primero) trae el SharedWorker
    const s = await visor({
      listado: (t, p) => (t === 1 && p === 1 ? [{ codMensaje: YB, indLeido: "0", fecMensaje: fechaDe(0) }, ...(basico(t, p) ?? [])] : null),
      detalle: detalleConAdjuntos,
      interceptarLectura: archivoLento,
      extraVisor: () => (golpear ? `<script>try { new SharedWorker('/adv/w-b.js'); } catch (e) {}</script>` : ""),
      rutas: { "/adv/w-b.js": js(`onconnect = function () {};${golpeador(YB)}`) },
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
  it.each(["detalle", "gendoc", "archivo"] as const)(
    "A7 · la lectura autorizada de X (%s) responde 302 hacia la lectura del NO leído: no se sigue",
    async (tipoRedir) => {
      const destino = {
        detalle: `/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?tipoMsj=1&codigoMensaje=${Y}`,
        gendoc: `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${Y}`,
        archivo: `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${Y}&codArchivo=1`,
      }[tipoRedir];
      const s = await visor({
        listado: basico,
        detalle: detalleConAdjuntos,
        interceptarLectura: (tipo, req, res, cuerpo) => {
          const u = new URL(req.url ?? "/", "http://127.0.0.1");
          const cod = u.searchParams.get("codigoMensaje") ?? new URLSearchParams(cuerpo).get("codigoMensaje");
          if (tipo !== tipoRedir || cod !== X) return false;
          res.writeHead(tipo === "archivo" ? 307 : 302, { location: destino });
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
      expect(s.lecturasDe(Y)).toEqual([]);
      expect(e).toBeDefined();
      expect(e).not.toBeInstanceOf(ErrorDatos);
    },
  );
});
