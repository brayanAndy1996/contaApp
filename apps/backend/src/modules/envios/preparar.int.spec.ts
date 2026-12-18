/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 032 (T5, rojo): POST /clientes/:clienteId/periodos/:periodo/{compras|ventas}/envios/preparar (R-1, R-2, R-4, R-5, R-7; CA-1, CA-2,
// CA-3, CA-9 parte HTTP, CA-10 parte auditoría, CA-12; plan 032 «Contratos: HTTP», D-1, D-4, D-6, P-5, P-11). Contrato:
//  - Cuerpo estricto `prepararEnvioSchema` { versionId, operacion: reemplazar|aceptar|preliminar }; cliente, periodo y libro salen de la
//    ruta, el estudio de la sesión. `versionId` = `archivo_generado.id`. Cualquier clave extra o forma mala = 400 `solicitud_invalida`.
//  - Permiso `sire.enviar` (Dueño y Administrador; Contador, Asistente y Lectura: 403 `permiso_denegado`). `ClienteScopeGuard` ANTES del
//    permiso (precedente 012b/D9): cliente inexistente, de otro estudio o no asignado = 404 `no_encontrado` aunque falte el permiso.
//    `versionId` ajeno (otro cliente, periodo, libro o estudio) o inexistente: el mismo 404. Sin sesión 401.
//  - 200 `prepararEnvioRespuestaSchema` { confirmacionId, expiraEn (5 min), resumen } con `Cache-Control: no-store`. Crea la fila de
//    `envio_confirmacion` (un solo uso, ligada a usuario, versión y SHA-256 de la fila) y NADA más: ni envío, ni trabajo, ni cambio de
//    estado. Audita `envio.preparado` (D-1; lo hace la función de BD, `datos` sin RUC ni SHA-256 completo).
//  - 409 `{ codigo }` en el orden del plan (todos sin crear confirmación ni trabajo): `cliente_archivado`, `escritura_apagada` (bandera del
//    estudio, P-6), `version_no_vigente`, `formato_no_oficial` (versión provisional), `periodo_no_generado`, `envio_en_curso` (uno de los 6
//    estados no finales de P-11; un `incierto` ya verificado sin coincidencia NO cuenta, D-4). Los finales `con_errores`, `rechazado` y
//    `cancelado` no bloquean un «Reenviar».
//  - `aceptar` solo con 0 cambios en el resumen de la versión vigente (409 `hay_cambios_pendientes`); `preliminar` solo si el ÚLTIMO envío
//    final de reemplazo o aceptar del mismo periodo y libro es `sin_errores` y posterior a la versión vigente (409 `sin_ticket_sin_errores`,
//    D-17). Mismo cuerpo y misma forma de respuesta.
//  - T9b (D-17, U-1, U-2, P-5): `preliminar` tras un `sin_errores` de ACEPTAR con periodo `generado` es 200; con un `sin_errores` anterior a la
//    versión vigente es 409. Con el periodo `enviado` reemplazar y aceptar son 409 `periodo_no_generado` (U-1: para enviar otra vez se reabre y se
//    regenera) y solo `preliminar` pasa. Tras `requiere_no_domiciliados` se puede preparar otro `preliminar` (U-2). Un rol propio con `sire.enviar`
//    (sin ser Dueño ni Administrador) puede preparar.
// Rojo: el módulo `envios` aún no existe (T11): toda ruta responde 404 de ruta inexistente (y la siembra de `envio_sire` y de la bandera
// `tenant.escritura_sire` falla hasta la migración de T8).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirEscenarioEnvios,
  cumple,
  ESTADOS_NO_FINALES,
  PERIODO,
  rutaEnvios,
  type EscenarioEnvios,
  type Listo,
} from "../../../test/soporte-envios.js";
import { capturarLogs } from "../../../test/soporte.js";
import { rolConMiembro } from "../../../test/soporte-roles.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

const cuerpo = (l: Listo, o: Record<string, unknown> = {}) => ({ versionId: l.version.id, operacion: "reemplazar", ...o });

/** Un rechazo no deja confirmación, envío ni trabajo del cliente. */
async function sinEfectos(l: Listo): Promise<void> {
  expect(await S.X.confirmaciones(l.c.id)).toEqual([]);
  expect(await S.X.enviosDe(l.c.id)).toEqual([]);
  expect(await S.X.trabajos(l.c.id)).toEqual([]);
}
const rechazo = async (r: { status: number; body: any; text: string }, status: number, codigo: string) => {
  expect(r.status, r.text).toBe(status);
  expect(r.body).toEqual({ codigo });
};

describe("CA-1 / R-5 · preparar responde 200 con el resumen y un confirmacionId de un solo uso", () => {
  it.each(["compras", "ventas"] as const)("%s: 200 con la forma de prepararEnvioRespuestaSchema y las claves exactas", async (libro) => {
    const l = await S.listo({ libro });
    const r = await S.preparar(S.dueno, l, cuerpo(l));
    expect(r.status, r.text).toBe(200);
    expect(cumple("prepararEnvioRespuestaSchema", r.body), r.text).toBe(true);
    expect(Object.keys(r.body).sort()).toEqual(["confirmacionId", "expiraEn", "resumen"]);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(r.ms).toBeLessThan(3000);
  });

  it("el resumen trae RUC, razón social, periodo, libro, versión, nombre oficial, filas, cambios e impacto en IGV de 012b", async () => {
    const l = await S.listo({ lineas: 4, modificadas: 2, excluidas: 1, agregadas: 3, impactoTotal: "-18.00" });
    const { resumen } = (await S.preparar(S.dueno, l, cuerpo(l))).body;
    expect(resumen).toMatchObject({
      ruc: l.c.ruc,
      periodo: PERIODO,
      libro: "compras",
      operacion: "reemplazar",
      version: 1,
      nombreArchivo: l.version.nombreZip,
      filas: 4,
      resumen: {
        modificadas: 2,
        excluidas: 1,
        agregadas: 3,
        impactoIgv: { DG: "-18.00", DGNG: "0.00", DNG: "0.00", total: "-18.00" },
        filasSinConvertir: [],
      },
    });
    expect(typeof resumen.razonSocial).toBe("string");
    expect(resumen.razonSocial.length).toBeGreaterThan(0);
    expect(resumen.nombreArchivo).toMatch(/^LE\d{11}20261000080400021[01]12\.zip$/);
  });

  it("ventas: el impacto por destino viaja en null y el nombre lleva el libro 140400", async () => {
    const l = await S.listo({ libro: "ventas", modificadas: 0, impactoTotal: "0.00" });
    const { resumen } = (await S.preparar(S.dueno, l, cuerpo(l))).body;
    expect(resumen.libro).toBe("ventas");
    expect(resumen.resumen.impactoIgv).toEqual({ DG: null, DGNG: null, DNG: null, total: "0.00" });
    expect(resumen.nombreArchivo).toContain("140400");
  });

  it("el SHA-256 sale abreviado: nunca completo, ni en el cuerpo ni en la ruta del almacenamiento", async () => {
    const l = await S.listo();
    const r = await S.preparar(S.dueno, l, cuerpo(l));
    const abreviado = r.body.resumen.sha256Abreviado as string;
    expect(abreviado).toMatch(/^[0-9a-f]{8,16}$/);
    expect(l.version.sha256Zip.startsWith(abreviado)).toBe(true);
    expect(r.text).not.toContain(l.version.sha256Zip);
    expect(r.text).not.toContain(l.version.ruta);
    expect(r.text).not.toMatch(/[0-9a-f]{64}/);
  });

  it("expiraEn es ahora + 5 minutos y la fila de envio_confirmacion queda ligada a usuario, versión y SHA-256", async () => {
    const l = await S.listo();
    const antes = Date.now();
    const r = await S.preparar(S.admin, l, cuerpo(l));
    expect(r.status, r.text).toBe(200);
    const exp = Date.parse(r.body.expiraEn);
    expect(exp).toBeGreaterThan(antes + 4 * 60_000);
    expect(exp).toBeLessThan(Date.now() + 5 * 60_000 + 30_000);
    const filas = await S.X.confirmaciones(l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      id: r.body.confirmacionId,
      tenant_id: S.E.tenantId,
      cliente_id: l.c.id,
      periodo: PERIODO,
      libro: "compras",
      operacion: "reemplazar",
      archivo_id: l.version.id,
      usuario_id: S.admin.id,
      usada_en: null,
      envio_id: null,
    });
    expect(Buffer.from(filas[0].sha256_zip).toString("hex")).toBe(l.version.sha256Zip);
  });

  it("no crea envío ni trabajo, no cambia el estado del periodo y no toca las versiones (solo prepara)", async () => {
    const l = await S.listo();
    const antes = await S.A.versionesBd(l.c.id);
    expect((await S.preparar(S.dueno, l, cuerpo(l))).status).toBe(200);
    expect(await S.X.enviosDe(l.c.id)).toEqual([]);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
    expect(await S.X.estadoPeriodo(l)).toBe("generado");
    expect(await S.A.versionesBd(l.c.id)).toEqual(antes);
  });

  it("preparar dos veces da dos confirmaciones distintas (el uso único es de confirmar)", async () => {
    const l = await S.listo();
    const a = await S.preparar(S.dueno, l, cuerpo(l));
    const b = await S.preparar(S.dueno, l, cuerpo(l));
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.confirmacionId).not.toBe(b.body.confirmacionId);
    expect(await S.X.confirmaciones(l.c.id)).toHaveLength(2);
  });

  it("CA-10: audita envio.preparado con el usuario y el cliente, sin RUC ni SHA-256 completo en `datos`", async () => {
    const l = await S.listo();
    expect((await S.preparar(S.dueno, l, cuerpo(l))).status).toBe(200);
    const filas = await S.X.auditoria(S.E.tenantId, "envio.preparado", l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ usuario_id: S.dueno.id, cliente_id: l.c.id });
    const datos = JSON.stringify(filas[0].datos);
    expect(datos).not.toContain(l.c.ruc);
    expect(datos).not.toContain(l.version.sha256Zip);
  });

  it("los logs de preparar no llevan razón social, RUC, SHA-256 ni rutas del almacenamiento (D10)", async () => {
    const l = await S.listo();
    const { logs } = await capturarLogs(() => S.preparar(S.dueno, l, cuerpo(l)));
    expect(logs).not.toContain(l.version.sha256Zip);
    expect(logs).not.toContain(l.version.ruta);
  });
});

describe("P-5 / D-6 · quién puede preparar: Dueño y Administrador", () => {
  it.each(["dueno", "admin"] as const)("%s: 200", async (rol) => {
    const l = await S.listo();
    const r = await S.preparar(S[rol], l, cuerpo(l));
    expect(r.status, r.text).toBe(200);
  });

  it.each(["contador", "asistente", "lectura"] as const)("%s (asignado al cliente) recibe 403 permiso_denegado y no se crea nada", async (rol) => {
    const l = await S.listo();
    await rechazo(await S.preparar(S[rol], l, cuerpo(l)), 403, "permiso_denegado");
    await sinEfectos(l);
  });

  it("un rol propio con sire.enviar (ni Dueño ni Administrador): 200; con otro permiso de archivos pero sin sire.enviar: 403", async () => {
    const l = await S.listo();
    const { miembro: conEnviar } = await rolConMiembro(S.v.b.c.p.b, S.dueno, ["sire.enviar"], "global");
    const r = await S.preparar(conEnviar, l, cuerpo(l));
    expect(r.status, r.text).toBe(200);
    expect((await S.X.confirmaciones(l.c.id))[0]).toMatchObject({ usuario_id: conEnviar.id, operacion: "reemplazar" });

    const otro = await S.listo();
    const { miembro: sinEnviar } = await rolConMiembro(S.v.b.c.p.b, S.dueno, ["sire.aprobar_generar", "sire.descargar"], "global");
    await rechazo(await S.preparar(sinEnviar, otro, cuerpo(otro)), 403, "permiso_denegado");
    await sinEfectos(otro);
  });

  it("sin sesión: 401", async () => {
    const l = await S.listo();
    const r = await S.v.sinSesion("POST", `${rutaEnvios(l.c.id, PERIODO, "compras")}/preparar`, cuerpo(l));
    expect(r.status).toBe(401);
    await sinEfectos(l);
  });
});

describe("CA-2 / CA-12 · 404 con el mismo cuerpo para lo ajeno, inexistente o no visible", () => {
  it("un usuario sin el cliente asignado y sin permiso recibe 404 (el alcance va antes que el permiso, 012b D9)", async () => {
    const l = await S.listo();
    await rechazo(await S.preparar(S.asistenteAjeno, l, cuerpo(l)), 404, "no_encontrado");
    await sinEfectos(l);
  });

  it("el Dueño de OTRO estudio no puede preparar sobre un cliente de este: 404 y nada cambia", async () => {
    const l = await S.listo();
    await rechazo(await S.preparar(S.F.titular, l, cuerpo(l)), 404, "no_encontrado");
    await sinEfectos(l);
  });

  it("cliente inexistente o con id mal formado: 404", async () => {
    const l = await S.listo();
    for (const id of [randomUUID(), "no-es-uuid"]) {
      await rechazo(await S.preparar(S.dueno, { ...l, c: { id, ruc: l.c.ruc } }, cuerpo(l)), 404, "no_encontrado");
    }
  });

  it("versionId inexistente, de otro cliente, de otro periodo o de otro libro: el mismo 404", async () => {
    const l = await S.listo();
    const otroCliente = await S.listo();
    const otroLibro = await S.listo({ existente: l.c, libro: "ventas" });
    const otroPeriodo = await S.listo({ existente: l.c, periodo: "202609" });
    for (const versionId of [randomUUID(), otroCliente.version.id, otroLibro.version.id, otroPeriodo.version.id]) {
      await rechazo(await S.preparar(S.dueno, l, { versionId, operacion: "reemplazar" }), 404, "no_encontrado");
    }
    await sinEfectos(l);
  });

  it("versionId de un cliente del estudio F, usado con un cliente de E por el Dueño de E: 404", async () => {
    const l = await S.listo();
    const f = await S.listoF();
    await rechazo(await S.preparar(S.dueno, l, { versionId: f.version.id, operacion: "reemplazar" }), 404, "no_encontrado");
    await sinEfectos(l);
  });
});

describe("CA-2 · 400 solicitud_invalida: cuerpo estricto y periodo", () => {
  it.each<[string, (l: Listo) => unknown]>([
    ["sin cuerpo", () => undefined],
    ["cuerpo vacío", () => ({})],
    ["sin operacion", (l) => ({ versionId: l.version.id })],
    ["sin versionId", () => ({ operacion: "reemplazar" })],
    ["versionId que no es uuid", () => ({ versionId: "no-es-uuid", operacion: "reemplazar" })],
    ["operacion desconocida", (l) => cuerpo(l, { operacion: "enviar" })],
    ["operacion en mayúsculas", (l) => cuerpo(l, { operacion: "REEMPLAZAR" })],
    ["clave extra: clienteId", (l) => cuerpo(l, { clienteId: randomUUID() })],
    ["clave extra: tenantId", (l) => cuerpo(l, { tenantId: randomUUID() })],
    ["clave extra: libro", (l) => cuerpo(l, { libro: "ventas" })],
    ["clave extra: periodo", (l) => cuerpo(l, { periodo: "202609" })],
    ["clave extra: sha256Zip", (l) => cuerpo(l, { sha256Zip: "a".repeat(64) })],
    ["clave extra: nombreArchivo", (l) => cuerpo(l, { nombreArchivo: "LE.zip" })],
    ["arreglo", (l) => [cuerpo(l)]],
  ])("%s: 400 sin crear nada", async (_n, hacer) => {
    const l = await S.listo();
    await rechazo(await S.preparar(S.dueno, l, hacer(l)), 400, "solicitud_invalida");
    await sinEfectos(l);
  });

  it.each(["202613", "202600", "2026-10", "abcdef", "20261"])("periodo %s en la ruta: 400", async (periodo) => {
    const l = await S.listo();
    await rechazo(await S.preparar(S.dueno, { ...l, periodo }, cuerpo(l)), 400, "solicitud_invalida");
    await sinEfectos(l);
  });
});

describe("CA-2 / CA-3 · 409 con código y sin crear confirmación", () => {
  it("cliente archivado: 409 cliente_archivado", async () => {
    const l = await S.listo({ cliente: { archivado: true } });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "cliente_archivado");
    await sinEfectos(l);
  });

  it("CA-3 · bandera del estudio apagada (P-6): 409 escritura_apagada; al encenderla, 200", async () => {
    const l = await S.listo({ bandera: false });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "escritura_apagada");
    await sinEfectos(l);
    await S.X.bandera(S.E.tenantId, true);
    expect((await S.preparar(S.dueno, l, cuerpo(l))).status).toBe(200);
  });

  it("CA-3 · la bandera es por estudio: la del estudio F no abre la de E", async () => {
    const l = await S.listo({ bandera: false });
    const f = await S.listoF({ bandera: true });
    expect((await S.preparar(S.F.titular, f, cuerpo(f))).status).toBe(200);
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "escritura_apagada");
    await S.X.bandera(S.E.tenantId, true);
  });

  it("R-1 · solo la versión vigente: la 1 con una 2 ya generada es 409 version_no_vigente y la 2 es 200", async () => {
    const l = await S.listo();
    const v2 = await S.X.otraVersion(S.E, l);
    expect(v2.version).toBe(2);
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "version_no_vigente");
    await sinEfectos(l);
    expect((await S.preparar(S.dueno, l, { versionId: v2.id, operacion: "reemplazar" })).status).toBe(200);
  });

  it("R-1 · una versión provisional (formato no oficial) es 409 formato_no_oficial", async () => {
    const l = await S.listo({ provisional: true });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "formato_no_oficial");
    await sinEfectos(l);
  });

  it.each(["abierto", "revisado", "enviado"] as const)("R-1 · periodo %s (no generado): 409 periodo_no_generado", async (estadoPeriodo) => {
    const l = await S.listo({ estadoPeriodo });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "periodo_no_generado");
    await sinEfectos(l);
  });

  it.each(ESTADOS_NO_FINALES)("R-2 / R-7 · con un envío %s del mismo cliente, periodo y libro: 409 envio_en_curso", async (estado) => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado, numTicket: estado === "pendiente" || estado === "subiendo" ? null : "20260000012345" });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l)), 409, "envio_en_curso");
    expect(await S.X.confirmaciones(l.c.id)).toEqual([]);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });

  it.each(["con_errores", "rechazado", "cancelado"] as const)("R-2 · «Reenviar» tras un envío %s de la misma versión: 200", async (estado) => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado, numTicket: estado === "con_errores" ? "20260000012345" : null });
    const r = await S.preparar(S.dueno, l, cuerpo(l));
    expect(r.status, r.text).toBe(200);
  });

  it("P-11 / D-4 · un incierto ya verificado sin coincidencia NO bloquea (se puede Reenviar); uno sin verificar sí", async () => {
    const sinVerificar = await S.listo();
    await S.X.envio(S.E, sinVerificar, { estado: "incierto" });
    await rechazo(await S.preparar(S.dueno, sinVerificar, cuerpo(sinVerificar)), 409, "envio_en_curso");

    const verificado = await S.listo();
    await S.X.envio(S.E, verificado, { estado: "incierto", sinCoincidencia: true });
    const r = await S.preparar(S.dueno, verificado, cuerpo(verificado));
    expect(r.status, r.text).toBe(200);
  });

  it("un envío no final de OTRO libro, periodo o cliente no bloquea", async () => {
    const l = await S.listo();
    const ventas = await S.listo({ existente: l.c, libro: "ventas" });
    const otroPeriodo = await S.listo({ existente: l.c, periodo: "202609" });
    const otroCliente = await S.listo();
    await S.X.envio(S.E, ventas, { estado: "en_proceso", numTicket: "20260000000001" });
    await S.X.envio(S.E, otroPeriodo, { estado: "en_proceso", numTicket: "20260000000002" });
    await S.X.envio(S.E, otroCliente, { estado: "en_proceso", numTicket: "20260000000003" });
    expect((await S.preparar(S.dueno, l, cuerpo(l))).status).toBe(200);
  });

  it("los 409 no cambian ni el estado del periodo ni las versiones", async () => {
    const l = await S.listo({ bandera: false });
    const antes = await S.A.versionesBd(l.c.id);
    expect((await S.preparar(S.dueno, l, cuerpo(l))).status).toBe(409);
    expect(await S.X.estadoPeriodo(l)).toBe("generado");
    expect(await S.A.versionesBd(l.c.id)).toEqual(antes);
  });
});

describe("CA-9 (parte HTTP) / P-7 · aceptar propuesta y registrar preliminar se preparan con su propia confirmación", () => {
  it("aceptar con 0 cambios en el resumen: 200, operacion aceptar y confirmación ligada a la operación", async () => {
    const l = await S.listo({ modificadas: 0, excluidas: 0, agregadas: 0, impactoTotal: "0.00" });
    const r = await S.preparar(S.dueno, l, cuerpo(l, { operacion: "aceptar" }));
    expect(r.status, r.text).toBe(200);
    expect(cumple("prepararEnvioRespuestaSchema", r.body), r.text).toBe(true);
    expect(r.body.resumen.operacion).toBe("aceptar");
    expect((await S.X.confirmaciones(l.c.id))[0]).toMatchObject({ operacion: "aceptar", usuario_id: S.dueno.id });
  });

  it.each([
    ["modificadas", { modificadas: 1, excluidas: 0, agregadas: 0 }],
    ["excluidas", { modificadas: 0, excluidas: 1, agregadas: 0 }],
    ["agregadas", { modificadas: 0, excluidas: 0, agregadas: 1 }],
  ])("aceptar con %s > 0: 409 hay_cambios_pendientes", async (_n, cambios) => {
    const l = await S.listo(cambios);
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l, { operacion: "aceptar" })), 409, "hay_cambios_pendientes");
    await sinEfectos(l);
  });

  it("preliminar tras un envío sin_errores del mismo periodo y libro (periodo enviado): 200 con operacion preliminar", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012345", codEstadoSunat: "04" });
    const r = await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" }));
    expect(r.status, r.text).toBe(200);
    expect(r.body.resumen.operacion).toBe("preliminar");
    expect((await S.X.confirmaciones(l.c.id))[0]).toMatchObject({ operacion: "preliminar" });
  });

  it("preliminar sin ningún envío, o tras uno con errores, o con un sin_errores de otro libro: 409 sin_ticket_sin_errores", async () => {
    const sin = await S.listo({ estadoPeriodo: "enviado" });
    await rechazo(await S.preparar(S.dueno, sin, cuerpo(sin, { operacion: "preliminar" })), 409, "sin_ticket_sin_errores");

    const conErrores = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, conErrores, { estado: "con_errores", numTicket: "20260000012346", codEstadoSunat: "03" });
    await rechazo(await S.preparar(S.dueno, conErrores, cuerpo(conErrores, { operacion: "preliminar" })), 409, "sin_ticket_sin_errores");

    const l = await S.listo({ estadoPeriodo: "enviado" });
    const ventas = await S.listo({ existente: l.c, libro: "ventas", estadoPeriodo: "enviado" });
    await S.X.envio(S.E, ventas, { estado: "sin_errores", numTicket: "20260000012347", codEstadoSunat: "04" });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" })), 409, "sin_ticket_sin_errores");
    for (const x of [sin, conErrores, l]) expect(await S.X.confirmaciones(x.c.id)).toEqual([]);
  });

  // D-17: el preliminar mira el ÚLTIMO envío final de reemplazar o aceptar y que sea posterior a la versión vigente.
  it("D-17 · preliminar tras un `sin_errores` de ACEPTAR con el periodo `generado`: 200 (cuenta el ticket de aceptar, no solo el de reemplazo)", async () => {
    const l = await S.listo({ modificadas: 0, excluidas: 0, agregadas: 0, impactoTotal: "0.00" });
    await S.X.envio(S.E, l, { operacion: "aceptar", estado: "sin_errores", numTicket: "20260000012350", codEstadoSunat: "04" });
    const r = await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" }));
    expect(r.status, r.text).toBe(200);
    expect(r.body.resumen.operacion).toBe("preliminar");
    expect((await S.X.confirmaciones(l.c.id))[0]).toMatchObject({ operacion: "preliminar", archivo_id: l.version.id });
  });

  it("D-17 · preliminar con un `sin_errores` ANTERIOR a la versión vigente: 409 sin_ticket_sin_errores; con uno posterior a ella: 200", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012351", codEstadoSunat: "04" }); // de la versión 1
    const v2 = await S.X.otraVersion(S.E, l);
    expect(v2.version).toBe(2);
    await rechazo(await S.preparar(S.dueno, l, { versionId: v2.id, operacion: "preliminar" }), 409, "sin_ticket_sin_errores");
    expect(await S.X.confirmaciones(l.c.id)).toEqual([]);

    await S.X.envio(S.E, l, { operacion: "aceptar", estado: "sin_errores", numTicket: "20260000012352", codEstadoSunat: "04", archivoId: v2.id });
    const r = await S.preparar(S.dueno, l, { versionId: v2.id, operacion: "preliminar" });
    expect(r.status, r.text).toBe(200);
  });

  it("D-17 · preliminar cuando el ÚLTIMO final de reemplazar/aceptar no es `sin_errores` (un `con_errores` posterior al `sin_errores`): 409 sin_ticket_sin_errores", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012353", codEstadoSunat: "04" });
    await S.X.envio(S.E, l, { operacion: "aceptar", estado: "con_errores", numTicket: "20260000012354", codEstadoSunat: "03" });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" })), 409, "sin_ticket_sin_errores");
    expect(await S.X.confirmaciones(l.c.id)).toEqual([]);
  });

  // U-1: tras un `sin_errores` el periodo queda `enviado`; no se reenvía sin reabrir (P-10) y regenerar.
  it.each(["reemplazar", "aceptar"] as const)("U-1 · %s con el periodo `enviado` tras un `sin_errores`: 409 periodo_no_generado y no se crea nada", async (operacion) => {
    const l = await S.listo({ estadoPeriodo: "enviado", modificadas: 0, excluidas: 0, agregadas: 0, impactoTotal: "0.00" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012355", codEstadoSunat: "04" });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l, { operacion })), 409, "periodo_no_generado");
    expect(await S.X.confirmaciones(l.c.id)).toEqual([]);
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1); // solo el sembrado
    expect(await S.X.estadoPeriodo(l)).toBe("enviado");
  });

  // U-2: `requiere_no_domiciliados` es un final: no bloquea y el contador repite SOLO «Registrar preliminar» tras completar el portal.
  it.each(["generado", "enviado"] as const)("U-2 · tras `requiere_no_domiciliados` (periodo %s) se puede preparar otro preliminar: 200", async (estadoPeriodo) => {
    const l = await S.listo({ estadoPeriodo });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012356", codEstadoSunat: "04" });
    await S.X.envio(S.E, l, { operacion: "preliminar", estado: "requiere_no_domiciliados" });
    const r = await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" }));
    expect(r.status, r.text).toBe(200);
    expect(r.body.resumen.operacion).toBe("preliminar");
    expect(await S.X.confirmaciones(l.c.id)).toHaveLength(1);
  });

  it("U-2 · un preliminar anterior todavía en curso (`incierto` sin verificar) sí bloquea: 409 envio_en_curso", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012357", codEstadoSunat: "04" });
    await S.X.envio(S.E, l, { operacion: "preliminar", estado: "incierto" });
    await rechazo(await S.preparar(S.dueno, l, cuerpo(l, { operacion: "preliminar" })), 409, "envio_en_curso");
  });

  it("aceptar y preliminar exigen sire.enviar igual que reemplazar: el contador recibe 403", async () => {
    const l = await S.listo({ modificadas: 0 });
    await rechazo(await S.preparar(S.contador, l, cuerpo(l, { operacion: "aceptar" })), 403, "permiso_denegado");
    await rechazo(await S.preparar(S.contador, l, cuerpo(l, { operacion: "preliminar" })), 403, "permiso_denegado");
    await sinEfectos(l);
  });
});
