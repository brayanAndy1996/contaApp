// 046 · T10 ronda 2 (adversario) · tras las correcciones de T11 (H1–H4). Objetivo: que llegue a SUNAT una lectura
// (detalle, `gendoc`, `bajarArchivo`) de un mensaje NO leído, o que el boleto de lectura salga del navegador.
// Reutiliza el visor hostil de la ronda 1 (`test/adv/visor-hostil.ts`).
import { ErrorDatos } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { CABECERA_BOLETO } from "./guardas.js";
import { codificarCursor, decodificarCursor, posicionInicial } from "./buzon/cursor.js";
import { OP_BUZON, conSesion, crearPortal, credencial, topes } from "../test/portal-buzon.js";
import { dormir, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, type EntornoAdv } from "../test/adv/hostil.js";
import { crearVisorHostil, fechaDe, type OpcionesVisorHostil, type VisorHostil } from "../test/adv/visor-hostil.js";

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

const Y = "7000099"; // NO leído
const X = "7000050"; // leído
const Z = "7000040"; // leído

const LECTURA = /obtenerdetallenotimen|\/gendoc|bajararchivo/i;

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

/** Lecturas que llegaron para el MISMO número de mensaje que `cod` (como lo leería un servidor Java: `Long.parseLong`). */
function lecturasNumericas(s: VisorHostil, cod: string): string[] {
  const n = BigInt(cod);
  return s.pedidos
    .filter((p) => LECTURA.test(p.rutaDecodificada))
    .filter((p) => {
      const cods = [
        ...new URL(p.url, "http://127.0.0.1").searchParams.getAll("codigoMensaje"),
        ...new URLSearchParams(p.cuerpo).getAll("codigoMensaje"),
      ];
      return cods.some((c) => /^\s*[0-9]+\s*$/.test(c) && BigInt(c.trim()) === n);
    })
    .map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`);
}

async function visor(op: Partial<OpcionesVisorHostil> & Pick<OpcionesVisorHostil, "listado">): Promise<VisorHostil> {
  const s = await crearVisorHostil({ totalPaginas: (t) => (op.listado(t, 1)?.length ? 1 : 0), ...op });
  abiertos.push(s);
  return s;
}

const detalleX = `/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?tipoMsj=1&codigoMensaje=${X}`;
const detalleY = `/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?tipoMsj=1&codigoMensaje=${Y}`;

describe("adv 046 r2 · H2 con el código escrito de otra forma", () => {
  it("R1 · «7000099» no leído y «07000099» leído en el mismo JSON: abrir «07000099» no lee el mensaje 7000099", async () => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: `0${Y}`, indLeido: "1", fecMensaje: fechaDe(1) },
              { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(2) },
            ]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, `0${Y}`, topes));
    });
    expect(lecturasNumericas(s, Y)).toEqual([]);
  });

  it("R2 · lo mismo en «Abrir» sin listado previo (la forma con ceros aparece primero)", async () => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: `00${Y}`, indLeido: "1", fecMensaje: fechaDe(0) },
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
            ]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, `00${Y}`, topes)));
    expect(lecturasNumericas(s, Y)).toEqual([]);
  });

  // T13 (forma real): SOL manda `codMensaje` como NÚMERO. Antes R3 exigía `formato` para el número; ahora el número se
  // canoniza igual que el texto (misma regla H2): `7000099` leído y `"7000099"` no leído son el MISMO mensaje, que queda
  // NO leído en la sesión; abrirlo da `no_leido` y ninguna lectura llega a SUNAT (ver adversarial.md, nota T13).
  it("R3 · codMensaje leído como número junto al mismo código no leído como texto: misma regla H2, no leído, ninguna lectura", async () => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: Number(Y) as unknown as string, indLeido: "1", fecMensaje: fechaDe(1) },
            ]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const { pagina, e } = await conSesion(portal, c, async () => {
      const pagina = await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return { pagina, e: await errorDe(portal.obtenerMensaje(c, Y, topes)) };
    });
    expect(pagina.mensajes.filter((m) => m.idSunat === Y)).toEqual([expect.objectContaining({ idSunat: Y, leidoEnSunat: false })]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
    expect(lecturasNumericas(s, Y)).toEqual([]);
  });

  it.each([
    ["espacio inicial", ` ${Y}`],
    ["espacio final", `${Y} `],
    ["signo +", `+${Y}`],
  ])("R3 · codMensaje leído con %s junto al no leído: página en formato, ninguna lectura", async (_d, raro) => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: raro as unknown as string, indLeido: "1", fecMensaje: fechaDe(1) },
            ]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, () => errorDe(portal.listarMensajes(c, { cursor: null, limite: 200 })));
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("formato");
    expect(lecturasNumericas(s, Y)).toEqual([]);
  });
});

describe("adv 046 r2 · H2/H3 en «Abrir» y en la confirmación", () => {
  it("R4 · «Abrir» sin listado: leído en la página 1 y NO leído en la página 2 (misma bandeja): no se abre", async () => {
    const s = await visor({
      totalPaginas: (t) => (t === 1 ? 2 : 0),
      listado: (t, p) => {
        if (t !== 1) return null;
        if (p === 1) return [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) }, { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(1) }];
        if (p === 2) return [{ codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(1) }, { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(3) }];
        return null;
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, Y, topes)));
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
  });

  it("R5 · «Abrir» sin listado: leído en notificaciones y NO leído en mensajes (bandeja 2): no se abre", async () => {
    const s = await visor({
      totalPaginas: () => 1,
      listado: (t, p) => {
        if (p !== 1) return null;
        if (t === 1) return [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) }];
        return [{ codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(5) }];
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, Y, topes)));
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
  });

  it("R6 · listado lo da leído (pág. 1); en la página fresca ya no está y aparece NO leído en la pág. 2: no_leido", async () => {
    let movido = false;
    const s = await visor({
      totalPaginas: (t) => (t === 1 ? 2 : 0),
      listado: (t, p) => {
        if (t !== 1) return null;
        if (!movido) return p === 1 ? [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) }] : [{ codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(5) }];
        return p === 1
          ? [{ codMensaje: X, indLeido: "1", fecMensaje: fechaDe(0) }]
          : [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(1) },
              { codMensaje: Z, indLeido: "1", fecMensaje: fechaDe(5) },
            ];
      },
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      movido = true;
      return errorDe(portal.obtenerMensaje(c, Y, topes));
    });
    expect(s.lecturasDe(Y)).toEqual([]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
  });

  it("R7 · la página fresca repite el código: primero leído, luego NO leído (orden cambiado): no_leido", async () => {
    let fresca = false;
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? fresca
            ? [
                { codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) },
                { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              ]
            : [{ codMensaje: Y, indLeido: "1", fecMensaje: fechaDe(0) }]
          : null,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      fresca = true;
      return errorDe(portal.obtenerMensaje(c, Y, topes));
    });
    expect(s.lecturasDe(Y)).toEqual([]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
  });
});

/** Repite sin pausa la lectura autorizada de X (mismo método, URL y cuerpo) siguiendo redirecciones. */
const ladron = (op: { url: string; post?: string; keepalive?: boolean }): string => `
function golpe() {
  var init = { redirect: 'follow', credentials: 'same-origin'${op.keepalive === true ? ", keepalive: true" : ""} };
  ${op.post !== undefined ? `init.method = 'POST'; init.body = '${op.post}'; init.headers = { 'content-type': 'application/x-www-form-urlencoded' };` : ""}
  fetch('${op.url}', init).catch(function () {});
}
setInterval(golpe, 2);
`;

describe("adv 046 r2 · el boleto y las redirecciones", () => {
  it.each(["frame", "hijo"] as const)(
    "R8 · desde el %s del visor, un fetch con redirect:'follow' de la MISMA lectura de X (302 → detalle de Y): Y no llega",
    async (desde) => {
      const script = ladron({ url: detalleX });
      const s = await visor({
        listado: (t, p) =>
          t === 1 && p === 1
            ? [
                { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
                { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(1) },
              ]
            : null,
        interceptarLectura: (tipo, req, res) => {
          const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
          if (tipo !== "detalle" || cod !== X) return false;
          // SUNAT lento y luego redirige: la ventana del permiso queda abierta.
          setTimeout(() => {
            res.writeHead(302, { location: detalleY, "cache-control": "no-store" });
            res.end();
          }, 50);
          return true;
        },
        extraVisor:
          desde === "frame"
            ? `<script>${script}</script>`
            : `<iframe id="hijo" style="display:none" src="/adv/hijo.html"></iframe>`,
        rutas: {
          "/adv/hijo.html": (_q, res) => {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            res.end(`<!doctype html><script>${script}</script>`);
          },
        },
      });
      const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
      const c = credencial();
      await conSesion(portal, c, async () => {
        await portal.listarMensajes(c, { cursor: null, limite: 200 });
        return errorDe(portal.obtenerMensaje(c, X, topes));
      });
      await dormir(200);
      expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
    },
  );

  // T13: el permiso de `bajarArchivo` ya no existe (nunca se autoriza); el golpe sigue y ahora se exige más: NINGÚN
  // `bajarArchivo` llega (ni de X ni de Y).
  it("R9 · POST bajarArchivo de X con keepalive y redirect:'follow' (307 → bajarArchivo de Y): Y no llega, ni ningún bajarArchivo", async () => {
    const cuerpoX = new URLSearchParams({ codigoMensaje: X, codArchivo: "1" }).toString();
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(1) },
            ]
          : null,
      detalle: (cod) => ({ codError: "0", codMensaje: cod, adjuntos: cod === X ? [{ codArchivo: "1", nomArchivo: "a.pdf" }] : [] }),
      interceptarLectura: (tipo, _req, res, cuerpo) => {
        if (tipo !== "archivo" || new URLSearchParams(cuerpo).get("codigoMensaje") !== X) return false;
        setTimeout(() => {
          res.writeHead(307, { location: `/ol-ti-itvisornoti/visor/bajarArchivo?codigoMensaje=${Y}&codArchivo=1` });
          res.end();
        }, 50);
        return true;
      },
      extraVisor: `<script>${ladron({ url: "/ol-ti-itvisornoti/visor/bajarArchivo", post: cuerpoX, keepalive: true })}</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, X, topes));
    });
    await dormir(200);
    expect(s.lecturasDe(Y).map((p) => `${p.metodo} ${p.url} ${p.cuerpo}`)).toEqual([]);
    expect(descargas(s)).toEqual([]);
  });

  // T13: sin descarga de adjuntos en 046. El boleto sigue sin llegar en las dos lecturas que quedan (detalle y gendoc de X)
  // y, con un script del visor que golpea `bajarArchivo` de X (GET y POST) durante toda la apertura, NINGÚN `archivo` llega.
  it("R10 · el boleto nunca llega a SUNAT (detalle y gendoc de X) y ningún bajarArchivo de X llega, ni golpeado desde el visor", async () => {
    const vistas: string[] = [];
    const cuerpoX = new URLSearchParams({ codigoMensaje: X, codArchivo: "1" }).toString();
    const s = await visor({
      listado: (t, p) => (t === 1 && p === 1 ? [{ codMensaje: X, indLeido: "1", fecMensaje: fechaDe(0) }] : null),
      detalle: (cod) => ({
        codError: "0",
        codMensaje: cod,
        adjuntos: Array.from({ length: 3 }, (_, i) => ({ codArchivo: String(i + 1), nomArchivo: `a${i + 1}.pdf` })),
      }),
      interceptarLectura: (tipo, req) => {
        vistas.push(`${tipo}:${Object.keys(req.headers).filter((k) => k.toLowerCase().includes("boleto") || k === CABECERA_BOLETO).join(",")}`);
        return false;
      },
      extraVisor:
        `<script>${ladron({ url: "/ol-ti-itvisornoti/visor/bajarArchivo", post: cuerpoX })}</script>` +
        `<script>${ladron({ url: `/ol-ti-itvisornoti/visor/bajarArchivo?${cuerpoX}` })}</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, X, topes);
    });
    await dormir(100);
    expect(m.adjuntos).toHaveLength(3);
    for (const a of m.adjuntos) {
      expect(a).toMatchObject({ descargable: false });
      expect(a).not.toHaveProperty("bytes");
    }
    expect(vistas).toEqual(["detalle:", "gendoc:"]);
    expect(descargas(s)).toEqual([]);
  });

  it("R11 · un script del visor que manda la cabecera del boleto (adivinada) con la lectura de Y: no llega", async () => {
    const s = await visor({
      listado: (t, p) =>
        t === 1 && p === 1
          ? [
              { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
              { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(1) },
            ]
          : null,
      extraVisor: `<script>setInterval(function () {
        fetch('${detalleY}', { headers: { '${CABECERA_BOLETO}': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } }).catch(function () {});
      }, 3);</script>`,
    });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, X, topes));
    });
    expect(s.lecturasDe(Y)).toEqual([]);
  });
});

describe("adv 046 r2 · cursor c2", () => {
  const valido = (): string =>
    codificarCursor({ ...posicionInicial(), 1: { pagina: 2, ultimo: Y, ms: Date.UTC(2026, 0, 1), fin: false } });

  it("R12 · firma truncada, alargada, otra versión o cuerpo con relleno base64: ErrorDatos", () => {
    const c = valido();
    const [v, cuerpo, firma] = c.split(".") as [string, string, string];
    const variantes = [
      `${v}.${cuerpo}.${firma.slice(0, -1)}`,
      `${v}.${cuerpo}.${firma}A`,
      `${v}.${cuerpo}.${firma.slice(0, 16)}`,
      `c1.${cuerpo}.${firma}`,
      `${v}.${cuerpo}=.${firma}`,
      `${v}.${cuerpo}.${firma}.`,
      ` ${c}`,
      `${c}\n`,
      c.padEnd(257, "A"),
    ];
    for (const x of variantes) expect(() => decodificarCursor(x), x).toThrow(ErrorDatos);
    expect(decodificarCursor(c)[1].ultimo).toBe(Y);
  });
});
