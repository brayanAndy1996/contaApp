// 046 · T13 · Controles del visor confirmados en SOL real: al abrir, el visor carga solo la bandeja de notificaciones
// (`tipoMsj` 2) y el adaptador la lee primero, luego «Buzón Mensajes» (`tipoMsj` 1). Bandejas por id y `name` exactos;
// «siguiente» (`button.nextCorreo`, sin texto) solo si es exactamente uno, visible, habilitado y con las clases exactas.
// Usa el visor hostil de `test/adv/visor-hostil.ts` (mismo HTML que el SOL falso) para inyectar controles raros.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { OP_BUZON, codigos, conSesion, crearPortal, credencial } from "../test/portal-buzon.js";
import { errorDe } from "../test/ayudas.js";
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

/** Notificaciones (`tipoMsj` 2): 2 páginas; mensajes (`tipoMsj` 1): 1 página, intercalados por fecha. */
const listado = (t: number, p: number): FilaHostil[] | null => {
  if (t === 2 && p === 1) return [0, 2].map((m) => ({ codMensaje: String(7000100 - m), indLeido: "1" as const, fecMensaje: fechaDe(m) }));
  if (t === 2 && p === 2) return [{ codMensaje: "7000090", indLeido: "1", fecMensaje: fechaDe(10) }];
  if (t === 1 && p === 1) return [{ codMensaje: "8000001", indLeido: "0", fecMensaje: fechaDe(1) }];
  return null;
};
const totalPaginas = (t: number): number => (t === 2 ? 2 : t === 1 ? 1 : 0);

async function visor(op: Partial<OpcionesVisorHostil> = {}): Promise<VisorHostil> {
  const s = await crearVisorHostil({ listado, totalPaginas, ...op });
  abiertos.push(s);
  return s;
}

/** `{tipoMsj, page}` de cada listado que llegó al visor, en orden. */
const listados = (s: VisorHostil): string[] =>
  s.pedidos
    .filter((p) => p.rutaDecodificada === "/ol-ti-itvisornoti/visor/listNotiMenPag")
    .map((p) => {
      const q = new URL(p.url, "http://127.0.0.1").searchParams;
      return `${q.get("tipoMsj")}:${q.get("page")}`;
    });

async function listarError(s: VisorHostil): Promise<unknown> {
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
  const c = credencial();
  return conSesion(portal, c, () => errorDe(portal.listarMensajes(c, { cursor: null, limite: 200 })));
}

describe("bandejas y paginación del visor (T13, confirmado en SOL real)", () => {
  it("lee primero la bandeja que el visor ya cargó (2), pasa de página con button.nextCorreo y luego lee la 1; mezcla por fecha", async () => {
    const s = await visor();
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    const p = await conSesion(portal, c, () => portal.listarMensajes(c, { cursor: null, limite: 200 }));
    expect(codigos(p.mensajes)).toEqual(["7000100", "8000001", "7000098", "7000090"]);
    expect(p.mensajes.map((m) => m.leidoEnSunat)).toEqual([true, false, true, true]);
    expect(p.siguiente).toBeNull();
    // El visor carga solo 2:1 al abrir; el adaptador pulsa «siguiente» (2:2) y luego «Buzón Mensajes» (1:1).
    expect(listados(s)).toEqual(["2:1", "2:2", "1:1"]);
  });

  it("dos button.nextCorreo en el visor: pantalla_desconocida y no se pulsa ninguno", async () => {
    const s = await visor({ extraVisor: `<button type="button" class="btn fa fa-chevron-right nextCorreo"></button>` });
    const e = await listarError(s);
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    expect(listados(s)).toEqual(["2:1"]);
  });

  it("button.nextCorreo con una clase de más: pantalla_desconocida y no se pulsa", async () => {
    const s = await visor({ extraVisor: `<script>document.querySelector('button.nextCorreo').classList.add('otra');</script>` });
    const e = await listarError(s);
    expect((e as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    expect(listados(s)).toEqual(["2:1"]);
  });

  it("a#aListMen con otro `name`: pantalla_desconocida y la bandeja 1 no se pide", async () => {
    const s = await visor({
      totalPaginas: (t) => (t === 2 ? 1 : t === 1 ? 1 : 0),
      extraVisor: `<script>document.getElementById('aListMen').setAttribute('name', 'Mis Carpetas');</script>`,
    });
    const e = await listarError(s);
    expect((e as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    expect(listados(s)).toEqual(["2:1"]);
  });

  it("dos a#aListMen (id repetido): pantalla_desconocida y la bandeja 1 no se pide", async () => {
    const s = await visor({
      totalPaginas: (t) => (t === 2 ? 1 : t === 1 ? 1 : 0),
      extraVisor: `<a id="aListMen" name="Buzón Mensajes" href="#" onclick="fListarNotiMen(1,'00','',1,'list','','NADA',true); return false;">Buzón Mensajes</a>`,
    });
    const e = await listarError(s);
    expect((e as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    expect(listados(s)).toEqual(["2:1"]);
  });
});
