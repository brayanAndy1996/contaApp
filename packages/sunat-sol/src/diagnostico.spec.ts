// 045 · T11 · Diagnóstico seguro del login: enmascarado y eventos contra el SOL falso sin canarios ni valores de consulta.
import { ErrorCredencial } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  codigoRed,
  describirUrl,
  enmascararRuta,
  enmascararSegmento,
  nombreClase,
  nombresParametros,
  pistaDe,
  type ElementoInventario,
  type EventoDiagnosticoSol,
} from "./diagnostico.js";
import { ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import { decidirPedido, motivoAborto } from "./guardas.js";
import { abrirSesionSol } from "./sesion.js";
import { CRED_CANARIO, OP, crearEntorno, crearSolFalso, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

describe("enmascarado", () => {
  it("deja segmentos cortos y sin números; 3+ dígitos, más de 16 caracteres u otros signos → *", () => {
    expect(enmascararSegmento("oauth2")).toBe("oauth2");
    expect(enmascararSegmento("MenuInternet.htm")).toBe("MenuInternet.htm");
    expect(enmascararSegmento("20123456789")).toBe("*");
    expect(enmascararSegmento("abc123")).toBe("*");
    expect(enmascararSegmento("loginMenuSolLargo1")).toBe("*");
    expect(enmascararSegmento("a%20b")).toBe("*");
    expect(enmascararSegmento("%E0%A4%A")).toBe("*");
    expect(enmascararSegmento("x;jsessionid=AB")).toBe("*");
  });

  it("ruta sin consulta y nombres de parámetros sin valores", () => {
    const u = new URL("https://api-seguridad.sunat.gob.pe/v1/clientessol/4f3b6c1e-1234/oauth2/authen?state=SECRETO&code=XYZ&ref=20123456789&abc12345=1");
    expect(enmascararRuta(u)).toBe("/v1/clientessol/*/oauth2/authen");
    expect(nombresParametros(u)).toEqual(["state", "code", "ref", "*"]);
    const d = describirUrl(u.href);
    expect(d).toEqual({ host: "api-seguridad.sunat.gob.pe", ruta: "/v1/clientessol/*/oauth2/authen", parametros: ["state", "code", "ref", "*"] });
    expect(JSON.stringify(d)).not.toMatch(/SECRETO|XYZ|20123456789/);
  });

  it("host ajeno, esquema raro o URL ilegible → solo «externo»", () => {
    expect(describirUrl("https://evil.example/x/CANARIO?u=1")).toEqual({ host: "externo" });
    expect(describirUrl("https://sunat.gob.pe.evil.example/a")).toEqual({ host: "externo" });
    expect(describirUrl("data:text/html,CANARIO")).toEqual({ host: "externo" });
    expect(describirUrl("no es url")).toEqual({ host: "externo" });
    expect(describirUrl("http://127.0.0.1:4000/a").host).toBe("127.0.0.1");
    expect(describirUrl("https://sunat.gob.pe/").host).toBe("sunat.gob.pe");
  });

  it("codigoRed solo extrae el token; nombreClase y pistaDe no repiten el mensaje", () => {
    expect(codigoRed("net::ERR_CONNECTION_RESET at https://x/?clave=CANARIO")).toBe("net::ERR_CONNECTION_RESET");
    expect(codigoRed("Timeout 100ms")).toBeUndefined();
    expect(nombreClase(new TypeError("CANARIO"))).toBe("TypeError");
    expect(nombreClase(null)).toBe("-");
    expect(pistaDe("Navigation to \"https://x/CANARIO\" is interrupted by another navigation to \"y\"")).toBe("navegacion_interrumpida");
    expect(pistaDe("CANARIO")).toBe("otra");
  });

  it("motivoAborto da el motivo y decidirPedido sigue igual", () => {
    const op = { permitirPruebas: false };
    const casos = [
      [{ url: "https://e-menu.sunat.gob.pe/logo.png", metodo: "GET", tipoRecurso: "image" }, "recurso"],
      [{ url: "https://evil.example/", metodo: "GET", tipoRecurso: "document" }, "host"],
      [{ url: "https://e-menu.sunat.gob.pe/a%E0%A4%A", metodo: "GET", tipoRecurso: "document" }, "mal_codificada"],
      [{ url: "https://e-menu.sunat.gob.pe/x/obtenerDetalleNotiMen", metodo: "GET", tipoRecurso: "fetch" }, "lectura"],
      [{ url: "https://e-menu.sunat.gob.pe/ww1/campanhaDatos/registroInscripcion.htm", metodo: "GET", tipoRecurso: "document" }, "datos_contacto"],
      [{ url: "https://e-menu.sunat.gob.pe/ww1/campanhaDatos/x", metodo: "POST", tipoRecurso: "document" }, "datos_contacto"],
      [{ url: "https://e-menu.sunat.gob.pe/cl-ti-itmenu/MenuInternet.htm", metodo: "GET", tipoRecurso: "document" }, null],
    ] as const;
    for (const [p, motivo] of casos) {
      expect(motivoAborto(p, op)).toBe(motivo);
      expect(decidirPedido(p, op)).toBe(motivo === null ? "continuar" : "abortar");
    }
  });
});

describe("diagnóstico contra el SOL falso", () => {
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
  });

  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  /** Ningún canario, valor de `state`/`code` (UUID del SOL falso), signo de valor ni URL completa. */
  function sinFugas(eventos: EventoDiagnosticoSol[]): void {
    const texto = JSON.stringify(eventos);
    expect(texto).not.toMatch(/CANARIO/i);
    expect(texto).not.toMatch(UUID);
    expect(texto).not.toMatch(/=|https?:|\?/);
    expect(texto).not.toMatch(/\d{5,}/);
    for (const ev of eventos) {
      for (const p of ev.parametros ?? []) expect(p).toMatch(/^([A-Za-z0-9._~-]{0,16}|\*)$/);
    }
  }

  async function correr(escenario: Escenario): Promise<{ eventos: EventoDiagnosticoSol[]; error: unknown }> {
    const eventos: EventoDiagnosticoSol[] = [];
    const error = await errorDe(
      (async () => {
        const s = await abrirSesionSol(ent.pool, CRED_CANARIO, {
          ...OP,
          urlInicio: sol.urlPara(escenario),
          diagnostico: (ev) => eventos.push(ev),
        });
        await s.cerrar();
      })(),
    );
    return { eventos, error };
  }

  it("ok: navegaciones y respuestas del frame principal y abortos de las guardas, sin fugas", async () => {
    const { eventos, error } = await correr("ok");
    expect(error).toBeUndefined();
    sinFugas(eventos);
    const rutas = eventos.filter((e) => e.tipo === "navegacion").map((e) => e.ruta);
    expect(rutas).toContain("/cl-ti-itmenu/MenuInternet.htm");
    expect(rutas).toContain("/v1/clientessol/x/oauth2/loginMenuSol");
    expect(eventos.some((e) => e.tipo === "respuesta" && e.estado === 302)).toBe(true);
    expect(eventos.some((e) => e.tipo === "navegacion" && e.metodo === "POST" && e.parametros === undefined)).toBe(true);
    // la página del menú pide imágenes y lecturas a propósito: las guardas las abortan con su motivo
    const abortos = eventos.filter((e) => e.tipo === "abortado_guarda");
    expect(abortos.map((e) => e.motivo)).toEqual(expect.arrayContaining(["recurso", "lectura", "host"]));
    expect(abortos.find((e) => e.motivo === "host")?.host).toBe("externo");
    expect(eventos.some((e) => e.tipo === "error_traducido")).toBe(false);
    expect(eventos.map((e) => e.fase)).toEqual(expect.arrayContaining(["inicio", "login", "salir"]));
  });

  it("clave rechazada: mismos límites (la página de error vuelve con `state` en la consulta)", async () => {
    const { eventos, error } = await correr("clave_rechazada");
    expect(error).toBeInstanceOf(ErrorCredencial);
    sinFugas(eventos);
    expect(
      eventos.some((e) => e.tipo === "navegacion" && e.parametros?.includes("state") === true && e.parametros.includes("error")),
    ).toBe(true);
  });

  it("con intermedias (datos de contacto: la guarda aborta el registro): sin fugas", async () => {
    const { eventos, error } = await correr({ intermedias: ["datos_contacto", "aviso_no_leidos"] });
    expect(error).toBeUndefined();
    sinFugas(eventos);
    expect(eventos.some((e) => e.tipo === "abortado_guarda")).toBe(true);
  });

  it("conexión cortada: error_traducido dice la rama y el token net::ERR_*", async () => {
    const { eventos, error } = await correr("conexion_cortada");
    expect(error).toBeInstanceOf(ErrorTransitorioSol);
    expect((error as ErrorTransitorioSol).detalle).toBe("red");
    sinFugas(eventos);
    const t = eventos.find((e) => e.tipo === "error_traducido");
    expect(t).toMatchObject({ rama: "net_err", fase: "inicio" });
    expect(t?.codigoRed).toMatch(/^net::ERR_[A-Z_]+$/);
    expect(eventos.some((e) => e.tipo === "fallo_pedido" && e.frame === "principal" && e.codigoRed === t?.codigoRed)).toBe(true);
  });

  it("servidor caído (503): rama documento_5xx con el estado", async () => {
    const { eventos, error } = await correr("caido");
    expect((error as ErrorTransitorioSol).detalle).toBe("red");
    sinFugas(eventos);
    expect(eventos.find((e) => e.tipo === "error_traducido")).toMatchObject({ rama: "documento_5xx", estado: 503 });
  });

  it("sin fallas no hay inventario", async () => {
    const { eventos, error } = await correr({ intermedias: ["datos_contacto"] });
    expect(error).toBeUndefined();
    expect(eventos.some((e) => e.tipo === "inventario")).toBe(false);
  });

  it("intermedia sin su botón: inventario por frame, con rótulos conocidos y solo el largo de lo demás", async () => {
    const { eventos, error } = await correr({ base: "boton_cambiado", intermedias: ["datos_contacto"] });
    expect(error).toBeInstanceOf(ErrorPortalSol);
    expect(sol.contadores.clicFinalizar).toBe(1);
    expect(sol.contadores.registroInscripcion).toBe(0);
    sinFugas(eventos);
    const texto = JSON.stringify(eventos);
    expect(texto).not.toMatch(/Clave|12345|secreto|correo|ejemplo|900000000|campanhaDatos\?|ref/i);

    const inv = eventos.filter((e) => e.tipo === "inventario");
    expect(inv.every((e) => e.causa === "intermedia" && e.fase === "datos_contacto" && e.lectura === "ok")).toBe(true);
    const principal = inv.find((e) => e.frame === "principal");
    expect(principal).toMatchObject({ host: "127.0.0.1", modal: false });
    expect(principal?.iframe).toBeUndefined();
    expect(principal?.elementos).toEqual(
      expect.arrayContaining([expect.objectContaining({ etiqueta: "a", rol: "link", texto: { rotulo: "Salir" } })]),
    );

    const vce = inv.find((e) => e.iframe === "ifrVCE");
    expect(vce).toMatchObject({ frame: "otro", host: "127.0.0.1", iframeCubierto: "no", modal: false, clicables: 8 });
    const els = vce?.elementos ?? [];
    const conTexto = (t: ElementoInventario["texto"]): ElementoInventario | undefined =>
      els.find((e) => JSON.stringify(e.texto) === JSON.stringify(t));
    // «Clave 12345 secreto»: texto libre → solo su largo.
    expect(conTexto({ largo: 19 })).toMatchObject({ etiqueta: "button", rol: "button", visible: true, habilitado: true, cubierto: "no" });
    expect(conTexto({ rotulo: "Confirmar mis datos" })).toMatchObject({ etiqueta: "button", habilitado: true });
    // «X» con `aria-label` que repite las credenciales: el rótulo sí, el aria solo su largo.
    expect(conTexto({ rotulo: "X" })?.aria).toEqual({ largo: expect.any(Number) as number });
    // deshabilitado, con `value` libre
    expect(conTexto({ rotulo: "Cerrar" })).toMatchObject({ habilitado: false, valor: { largo: expect.any(Number) as number } });
    // `<input type=button>` con `value` libre: su texto es el value, solo el largo
    const inputBoton = els.find((e) => e.etiqueta === "input" && e.tipo === "button");
    expect(inputBoton?.texto).toEqual({ largo: expect.any(Number) as number });
    // un campo de texto con `onclick`: nunca su valor (ni su largo)
    const campo = els.find((e) => e.etiqueta === "input" && e.tipo === "text");
    expect(campo).toBeDefined();
    expect(campo?.texto).toBeUndefined();
    expect(campo?.valor).toBeUndefined();
    // oculto: al final, sin medir si está cubierto
    const oculto = els.find((e) => e.etiqueta === "div");
    expect(oculto).toMatchObject({ visible: false, cubierto: "-" });
    expect(els[els.length - 1]).toBe(oculto);
  });

  it("pantalla no reconocida: inventario del frame principal sin los datos que la página repite", async () => {
    const { eventos, error } = await correr("desconocida");
    expect(error).toBeInstanceOf(ErrorPortalSol);
    expect((error as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    sinFugas(eventos);
    const inv = eventos.filter((e) => e.tipo === "inventario");
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ causa: "pantalla_no_reconocida", frame: "principal", lectura: "ok", clicables: 2 });
    expect(inv[0]?.elementos?.map((e) => e.texto)).toEqual([{ largo: "Aceptar nuevo".length }, { largo: "Cancelar nuevo".length }]);
    expect(sol.contadores.clicDesconocida).toBe(0);
  });

  it("un oyente que lanza no cambia el resultado", async () => {
    const s = await abrirSesionSol(ent.pool, CRED_CANARIO, {
      ...OP,
      urlInicio: sol.urlPara("ok"),
      diagnostico: () => {
        throw new Error("oyente roto");
      },
    });
    expect(s.pantallasVistas).toEqual(["login", "menu"]);
    await s.cerrar();
  });
});
