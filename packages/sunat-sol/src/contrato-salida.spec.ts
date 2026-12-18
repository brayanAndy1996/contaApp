// 046 · T13 · Filtro de salida de la prueba de contrato (`test/contrato-salida.ts`): sigue bloqueando credenciales y lo
// sensible del buzón (códigos, asuntos, adjuntos) con canarios, sin sobrecoincidir con remitentes ni con hosts/rutas de SUNAT.
import type { MetadatosMensajeSol } from "@contapp/sunat";
import { describe, expect, it } from "vitest";
import { FiltroSalida, LINEA_OMITIDA } from "../test/contrato-salida.js";

const CRED = ["20999999991", "CANARIOUSU", "Canario-Clave-9"] as const;

const mensaje = (m: Partial<MetadatosMensajeSol> & { adjuntosNombres?: string[] }): MetadatosMensajeSol => ({
  idSunat: m.idSunat ?? "7000123",
  asunto: m.asunto ?? "CANARIO-ASUNTO resolución de intendencia",
  remitente: m.remitente ?? "SUNAT",
  fecha: "2026-12-09T10:00:00-05:00",
  codigoTipo: null,
  leidoEnSunat: true,
  adjuntos: (m.adjuntosNombres ?? []).map((nombre, i) => ({ idSunat: `A${i}`, nombre, bytes: new Uint8Array() })),
});

const LINEA_DIAG = "diag ms=120 fase=menu tipo=abortado_guarda host=e-menu.sunat.gob.pe ruta=/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen metodo=GET";

describe("filtro de salida del contrato: sigue bloqueando lo secreto", () => {
  it.each([
    ["RUC", `linea con ${CRED[0]} dentro`],
    ["usuario (sin distinguir mayúsculas)", "usuario canariousu en la línea"],
    ["clave", `x=Canario-Clave-9`],
  ])("credencial: %s", (_n, linea) => {
    const f = new FiltroSalida(CRED);
    expect(f.contiene(linea)).toBe(true);
    expect(f.aplicar(linea)).toBe(LINEA_OMITIDA);
  });

  it("asunto (8+), código (5+ dígitos) y nombre de adjunto (8+) leídos del buzón", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ idSunat: "7000123", asunto: "  CANARIO-ASUNTO  ", adjuntosNombres: ["canario-anexo.pdf"] })]);
    expect(f.contiene("algo 7000123 algo")).toBe(true);
    expect(f.contiene("asunto=canario-asunto")).toBe(true);
    expect(f.contiene("archivo CANARIO-ANEXO.PDF")).toBe(true);
    f.agregarTexto("Otro-Anexo-Canario.zip");
    expect(f.contiene("otro-anexo-canario.zip")).toBe(true);
  });

  it("una credencial corta o que sea parte de un host sigue bloqueada (las credenciales no tienen mínimo ni excepción)", () => {
    const f = new FiltroSalida(["20999999991", "sunat", "k1"]);
    expect(f.contiene(LINEA_DIAG)).toBe(true);
    expect(f.contiene("valor k1")).toBe(true);
  });
});

describe("filtro de salida del contrato: no sobrecoincide (corrida 1 de T13)", () => {
  it("los remitentes no son secretos: una línea con host de SUNAT sale", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ remitente: "SUNAT" }), mensaje({ idSunat: "7000124", remitente: "sunat.gob.pe" })]);
    expect(f.contiene(LINEA_DIAG)).toBe(false);
    expect(f.aplicar(LINEA_DIAG)).toBe(LINEA_DIAG);
  });

  it("valores cortos (asunto < 8, código < 5 dígitos) no son secretos", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ idSunat: "1234", asunto: "Visor" })]);
    expect(f.contiene("diag ruta=/ol-ti-itvisornoti/visor/master ms=1234")).toBe(false);
  });

  it("un valor del buzón que es parte de un host, ruta o campo de SUNAT no omite la línea", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ asunto: "itvisornoti" }), mensaje({ idSunat: "7000125", asunto: "listNotiMenPag" })]);
    expect(f.contiene(LINEA_DIAG)).toBe(false);
    expect(f.contiene("forma listNotiMenPag campo=$.rows tipo=array")).toBe(false);
  });

  it("hosts y rutas vistos en el diagnóstico cuentan como públicos (aunque se agreguen después)", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ asunto: "api-seguridad" })]);
    const linea = "diag host=api-seguridad.sunat.gob.pe ruta=/v1/clientessol";
    expect(f.contiene(linea)).toBe(true);
    f.agregarPublico("api-seguridad.sunat.gob.pe");
    expect(f.contiene(linea)).toBe(false);
  });

  it("un código de mensaje nunca se vuelve público (un texto con 5+ dígitos no se acepta como público)", () => {
    const f = new FiltroSalida(CRED);
    f.agregarMensajes([mensaje({ idSunat: "7000126" })]);
    f.agregarPublico("/ruta/7000126");
    expect(f.contiene("ruta /ruta/7000126")).toBe(true);
  });
});

describe("filtro de salida del contrato: datos del titular del detalle (T13)", () => {
  it("codUsuario y nombUsuario, una vez vistos, se tratan como credenciales (también si son parte de un texto público)", () => {
    const f = new FiltroSalida(CRED);
    f.agregarSecreto(20123456789);
    f.agregarSecreto("  Canario Titular SAC ");
    expect(f.contiene("forma x 20123456789")).toBe(true);
    expect(f.aplicar("nombre=CANARIO TITULAR SAC")).toBe(LINEA_OMITIDA);
    f.agregarSecreto("sunat");
    expect(f.contiene(LINEA_DIAG)).toBe(true);
  });

  it("valores vacíos, cortos (< 3) o de otro tipo no se registran", () => {
    const f = new FiltroSalida(CRED);
    for (const v of [null, undefined, "", "  ", "ab", { x: 1 }, ["abc"], true]) f.agregarSecreto(v);
    expect(f.contiene("linea ab con abc true")).toBe(false);
  });
});
