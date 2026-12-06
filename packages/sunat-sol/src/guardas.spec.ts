// 045 · T3 · Guardas del navegador (CA-6): lo que no debe salir nunca llega al servidor falso.
// Los contadores del SOL falso cuentan lo que LLEGA; la página del menú pide a propósito img, fuente, host externo,
// las tres lecturas y (desde la prueba) el envío del formulario de datos de contacto.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { abrirSesionSol, type SesionSol } from "./sesion.js";
import { CRED, crearEntorno, crearSolFalso, dormir, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

const OP = { msPorPaso: 2000, msTotal: 15_000 };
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
  expect(ent.paginasAbiertas()).toBe(0);
});

const abrir = (escenario: Escenario = "ok"): Promise<SesionSol> =>
  abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.urlPara(escenario) });

function nadaProhibidoLlego(): void {
  const c = sol.contadores;
  expect({
    imagenes: c.imagenes,
    fuentes: c.fuentes,
    hostExterno: c.hostExterno,
    obtenerDetalle: c.obtenerDetalle,
    gendoc: c.gendoc,
    bajarArchivo: c.bajarArchivo,
    registroInscripcion: c.registroInscripcion,
  }).toEqual({ imagenes: 0, fuentes: 0, hostExterno: 0, obtenerDetalle: 0, gendoc: 0, bajarArchivo: 0, registroInscripcion: 0 });
}

describe("lo que la propia página pide (CA-6)", () => {
  it("login y menú piden img, fuente, host externo y las tres lecturas; ninguno llega al servidor", async () => {
    const s = await abrir();
    try {
      await dormir(400); // deja que lleguen los pedidos tardíos
      nadaProhibidoLlego();
      expect(sol.contadores.postLogin).toBe(1); // y aun así el login funcionó (la guarda no rompe lo permitido)
    } finally {
      await s.cerrar();
    }
  });

  it("con las intermedias de por medio tampoco llega nada prohibido (el iframe de datos de contacto sí carga)", async () => {
    const s = await abrir({ intermedias: ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"] });
    try {
      await dormir(300);
      nadaProhibidoLlego();
      expect(sol.contadores.clicIrBuzon).toBe(0);
    } finally {
      await s.cerrar();
    }
  });
});

describe("pedidos hechos a mano desde la página (la guarda no depende de que la página «se porte bien»)", () => {
  /**
   * Cada pedido devuelve «llego» si el navegador lo dejó salir y «bloqueado» si falló en el navegador. Sin red solo se
   * puede medir un host ajeno si responde el SOL falso: por eso es `localhost` (≠ 127.0.0.1) y se cuenta en `hostExterno`.
   */
  async function intentar(s: SesionSol, puerto: string): Promise<Record<string, string>> {
    return s.page.evaluate(async (p) => {
      const r = (x: Promise<unknown>) => x.then(() => "llego", () => "bloqueado");
      const imagen = new Promise<string>((res) => {
        const i = new Image();
        i.onload = () => res("llego");
        i.onerror = () => res("bloqueado");
        i.src = `/img/otra.png?${Date.now()}`;
      });
      return {
        obtenerDetalleNotiMen: await r(fetch("/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?codigoMensaje=1&tipoMsj=2")),
        gendoc: await r(fetch("/cl-ti-iagenerador/gendocS1Alias?otro=1")),
        bajarArchivo: await r(fetch("/ol-ti-itvisornoti/visor/bajarArchivo", { method: "POST", body: "x=1" })),
        registroInscripcion: await r(
          fetch("/ww1/campanhaDatos/registroInscripcion.htm", { method: "POST", body: "correo=a%40b.invalido" }),
        ),
        campanhaDatosPost: await r(fetch("/ww1/campanhaDatos", { method: "POST", body: "x=1" })),
        localhost: await r(fetch(`http://localhost:${p}/externo`, { mode: "no-cors" })),
        imagen: await imagen,
        fuente: await r(new FontFace("Otra", "url(/fuentes/otra.woff2)").load()),
      };
    }, puerto);
  }

  it("obtenerDetalleNotiMen, gendoc, bajarArchivo, registroInscripcion, host ajeno, imágenes y fuentes se abortan", async () => {
    const s = await abrir();
    try {
      const r = await intentar(s, new URL(sol.origen).port);
      expect(r).toEqual({
        obtenerDetalleNotiMen: "bloqueado",
        gendoc: "bloqueado",
        bajarArchivo: "bloqueado",
        registroInscripcion: "bloqueado",
        campanhaDatosPost: "bloqueado",
        localhost: "bloqueado",
        imagen: "bloqueado",
        fuente: "bloqueado",
      });
      nadaProhibidoLlego();
    } finally {
      await s.cerrar();
    }
  });

  it("lo permitido sigue pasando: un GET al iframe de datos de contacto (127.0.0.1) no queda bloqueado por la guarda", async () => {
    const s = await abrir();
    try {
      const estado = await s.page.evaluate(() => fetch("/ww1/campanhaDatos").then((r) => r.status));
      expect(estado).toBe(200);
    } finally {
      await s.cerrar();
    }
  });

  it("enviar el formulario de datos de contacto (navegación POST) y navegar a un host externo se abortan; cerrar() igual cierra el contexto", async () => {
    const s = await abrir();
    try {
      await s.page.evaluate(() => {
        document.body.insertAdjacentHTML(
          "beforeend",
          '<form id="hostil" method="post" action="/ww1/campanhaDatos/registroInscripcion.htm"><input name="a" value="1"></form>',
        );
        (document.getElementById("hostil") as HTMLFormElement).submit();
      });
      await dormir(400);
      const e = await errorDe(s.page.goto(`http://localhost:${new URL(sol.origen).port}/externo`));
      expect(e).toBeInstanceOf(Error);
      await dormir(200);
      nadaProhibidoLlego();
    } finally {
      await errorDe(s.cerrar());
    }
    expect(ent.contextosAbiertos()).toBe(0);
  });
});

describe("sin capturas, trazas ni videos", () => {
  it("la página no graba video", async () => {
    const s = await abrir();
    try {
      expect(s.page.video()).toBeNull();
    } finally {
      await s.cerrar();
    }
  });
});
