import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as cola from "./index.js";
import { claveDedupe, definicionDe, registrarTipo, rolesPermitidos, TipoInvalidoError } from "./index.js";

// Spec 032 · T3 (rojo). Cuatro tipos nuevos del envío a SUNAT (spec 032 R-3, R-4, R-6, P-7; plan 032, «Archivos» y «Decisiones»; CA-1, CA-3, CA-5, CA-6, CA-9).
// Forma exacta fijada por estas pruebas (packages/queue/src/catalogo.ts; se exportan, como SOL_VENTAS_CRUZAR de 035 (`= definicionDe(tipo)`), como SIRE_REEMPLAZO_ENVIAR, SIRE_TICKET_CONSULTAR,
// SIRE_PROPUESTA_ACEPTAR y SIRE_PRELIMINAR_REGISTRAR, la misma definición que devuelve `definicionDe`). Los cuatro: cola `sire`, canal `sire`
// (el bloqueo por RUC de 008 serializa con las descargas), credencial `sire_api`, permiso `sire.enviar`, parámetros ESTRICTOS `{ envioId: uuid }`.
//  - Todo lo demás (cliente, periodo, libro, versión, nombre y SHA-256 del ZIP, operación) sale de la fila `envio_sire`; el payload no tiene dónde
//    llevar un secreto, un ZIP, un periodo ni otro cliente (la cola nunca transporta el contenido).
//  - `sire.reemplazo.enviar`, `sire.propuesta.aceptar` y `sire.preliminar.registrar` son escrituras ante SUNAT: `idempotente: false`, así el
//    reconciliador de 008 NO los reencola tras un arriendo vencido (R-3: como máximo una vez). `sire.ticket.consultar` solo lee: `idempotente: true`.
//  - Dedupe de 008 (tipo, cliente, parámetros): dos pedidos del mismo envío comparten trabajo; otro envío, otro tipo u otro cliente, no.
//  - `registrarTipo` rechaza cambiar cola, canal, credencial, permiso o idempotencia. Se registran con cualquier NODE_ENV.
//  - Los tipos previos (007b–044) no cambian.
const TIPOS = [
  { tipo: "sire.reemplazo.enviar", constante: "SIRE_REEMPLAZO_ENVIAR", idempotente: false },
  { tipo: "sire.ticket.consultar", constante: "SIRE_TICKET_CONSULTAR", idempotente: true },
  { tipo: "sire.propuesta.aceptar", constante: "SIRE_PROPUESTA_ACEPTAR", idempotente: false },
  { tipo: "sire.preliminar.registrar", constante: "SIRE_PRELIMINAR_REGISTRAR", idempotente: false },
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe.each(TIPOS)("catálogo 032: $tipo", ({ tipo, constante, idempotente }) => {
  const forma = { cola: "sire", canal: "sire", credencial: "sire_api", permiso: "sire.enviar", idempotente };

  it("tiene la forma exacta del plan", () => {
    expect(definicionDe(tipo)).toMatchObject({ tipo, ...forma });
  });

  it(`se exporta como ${constante} y es la misma definición registrada`, () => {
    const exportada = (cola as Record<string, unknown>)[constante];
    expect(exportada, `no implementado: @contapp/queue no exporta ${constante}`).toBeDefined();
    expect(definicionDe(tipo)).toBe(exportada);
  });

  it("lo piden solo quienes pueden enviar: dueno y admin (P-5); ni contador, ni asistente, ni lectura", () => {
    const roles = rolesPermitidos(definicionDe(tipo).permiso);
    expect(roles).not.toBeNull();
    expect([...roles!].sort()).toEqual(["admin", "dueno"]);
  });

  it("no es el permiso de la descarga ni el de generar el archivo", () => {
    expect(definicionDe(tipo).permiso).not.toBe("sire.descargar");
    expect(definicionDe(tipo).permiso).not.toBe("sire.aprobar_generar");
  });

  it.each(["production", "development", "test", ""])("queda registrado con NODE_ENV=%j", async (valor) => {
    vi.stubEnv("NODE_ENV", valor);
    vi.resetModules();
    const m = await import("./index.js");
    expect(m.definicionDe(tipo)).toMatchObject(forma);
  });

  it.each(["cola", "canal", "credencial", "permiso", "permiso a null", "idempotente"])("registrarTipo rechaza cambiar %s", (que) => {
    const d = definicionDe(tipo);
    const cambios = {
      cola: { cola: "sol" },
      canal: { canal: "sol" },
      credencial: { credencial: "sol" },
      permiso: { permiso: "sire.descargar" },
      "permiso a null": { permiso: null },
      idempotente: { idempotente: !idempotente },
    } as Record<string, object>;
    expect(() => registrarTipo({ ...d, ...cambios[que] } as typeof d)).toThrow(TipoInvalidoError);
    expect(definicionDe(tipo)).toMatchObject(forma);
  });

  it("volver a registrar la misma forma no falla", () => {
    expect(() => registrarTipo(definicionDe(tipo))).not.toThrow();
  });

  it("comparte cola, canal y credencial con la descarga de la propuesta: el bloqueo por RUC de 008 los serializa", () => {
    const d = definicionDe("sire.propuesta.descargar");
    expect(definicionDe(tipo)).toMatchObject({ cola: d.cola, canal: d.canal, credencial: d.credencial });
  });
});

describe.each(TIPOS)("catálogo 032: parámetros de $tipo = { envioId } estricto", ({ tipo }) => {
  const ok = (v: unknown) => definicionDe(tipo).parametros.safeParse(v).success;

  it("acepta un uuid y lo devuelve tal cual", () => {
    const envioId = randomUUID();
    const r = definicionDe(tipo).parametros.safeParse({ envioId });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ envioId });
  });

  it.each([
    ["texto", "no-es-uuid"],
    ["vacío", ""],
    ["número", 123],
    ["null", null],
    ["lista", [randomUUID()]],
    ["objeto", {}],
    ["con espacio", ` ${randomUUID()}`],
    ["con salto de línea", `${randomUUID()}\n`],
    ["sin guiones", randomUUID().replaceAll("-", "")],
  ])("rechaza envioId %s", (_c, envioId) => {
    expect(ok({ envioId })).toBe(false);
  });

  it("exige envioId y rechaza lo que no es objeto", () => {
    expect(ok({})).toBe(false);
    for (const malo of [null, undefined, randomUUID(), 1, [], [{ envioId: randomUUID() }], true]) expect(ok(malo)).toBe(false);
  });

  it.each([
    ["clienteId", { clienteId: randomUUID() }],
    ["tenantId", { tenantId: randomUUID() }],
    ["ruc", { ruc: "20100070970" }],
    ["periodo", { periodo: "202610" }],
    ["libro", { libro: "compras" }],
    ["operacion", { operacion: "reemplazar" }],
    ["versionId", { versionId: randomUUID() }],
    ["nombreArchivo", { nombreArchivo: "LE2012345678920261000080400021112.zip" }],
    ["sha256Zip", { sha256Zip: "ab".repeat(32) }],
    ["zip", { zip: "UEsDBA==" }],
    ["numTicket", { numTicket: "20260000012345" }],
    ["token", { token: "CANARIO" }],
    ["claveSol", { claveSol: "CANARIO", usuarioSol: "CANARIO" }],
    ["clientSecret", { clientSecret: "CANARIO" }],
    ["constructor", { constructor: 1 }],
  ])("es estricto: rechaza la clave extra %s (no hay dónde llevar un secreto, el archivo ni otro cliente)", (_c, extra) => {
    expect(ok({ envioId: randomUUID(), ...extra })).toBe(false);
  });
});

describe("catálogo 032: deduplicación (008 D8; CA-8: un solo trabajo por envío)", () => {
  const cliente = randomUUID();
  const otro = randomUUID();
  const envio = randomUUID();
  // `definicionDe` exige que el tipo esté registrado: la clave se calcula con el nombre que devuelve el catálogo.
  const clave = (tipo: string, c: string, p: unknown) => claveDedupe(definicionDe(tipo).tipo, c, p).toString("hex");

  it.each(TIPOS)("dos pedidos de $tipo para el mismo envío comparten clave", ({ tipo }) => {
    const p1 = definicionDe(tipo).parametros.parse({ envioId: envio });
    const p2 = definicionDe(tipo).parametros.parse({ envioId: envio });
    expect(clave(tipo, cliente, p1)).toBe(clave(tipo, cliente, p2));
  });
  it.each(TIPOS)("$tipo: otro envío tiene otra clave", ({ tipo }) => {
    expect(clave(tipo, cliente, { envioId: envio })).not.toBe(clave(tipo, cliente, { envioId: randomUUID() }));
  });
  it.each(TIPOS)("$tipo: el mismo envío de otro cliente tiene otra clave", ({ tipo }) => {
    expect(clave(tipo, cliente, { envioId: envio })).not.toBe(clave(tipo, otro, { envioId: envio }));
  });
  it("los cuatro tipos tienen claves distintas para el mismo envío y cliente", () => {
    const claves = TIPOS.map(({ tipo }) => clave(tipo, cliente, { envioId: envio }));
    expect(new Set(claves).size).toBe(4);
  });
  it("no comparte clave con la descarga de la propuesta del mismo cliente", () => {
    expect(clave("sire.reemplazo.enviar", cliente, { envioId: envio })).not.toBe(clave("sire.propuesta.descargar", cliente, { periodo: "202610", libro: "compras" }));
  });
});

describe("catálogo 032: no toca a los tipos previos", () => {
  it.each([
    ["cliente.consultar_ruc", "xml", "ninguno", null, "clientes.crear"],
    ["credencial.verificar_sol", "sol", "sol", null, "credenciales.editar"],
    ["credencial.verificar_sire", "sire", "sire", null, "credenciales.editar"],
    ["sire.propuesta.descargar", "sire", "sire", "sire_api", "sire.descargar"],
    ["sire.propuesta.importar", "sire", "ninguno", null, "sire.descargar"],
    ["xml.obtener", "xml", "ninguno", null, "sire.clasificar"],
    ["archivo.generar", "archivos", "ninguno", null, "sire.aprobar_generar"],
    ["sol.buzon.revisar", "sol", "sol", "sol", "buzon.ver"],
    ["sol.buzon.abrir", "sol", "sol", "sol", "buzon.marcar_leido"],
    ["reglas.historial.importar", "sire", "sire", "sire_api", "reglas.gestionar"],
    ["sol.declaraciones.descargar", "sol", "sol", "sol", "prorrata.gestionar"],
    ["sol.ventas.cruzar", "sol", "sol", "sol", "sire.descargar"],
    ["compras.reevaluar", "xml", "ninguno", null, "sire.clasificar"],
  ])("%s conserva su forma", (tipo, colaEsperada, canal, credencial, permiso) => {
    expect(definicionDe(tipo)).toMatchObject({ cola: colaEsperada, canal, credencial, permiso, idempotente: true });
  });
  it("notificacion.enviar sigue sin permiso", () => {
    expect(definicionDe("notificacion.enviar")).toMatchObject({ cola: "notificaciones", canal: "ninguno", credencial: null, permiso: null, idempotente: true });
  });
});
