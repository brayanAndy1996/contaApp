/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 032 (T5, rojo): POST /clientes/:clienteId/periodos/:periodo/{compras|ventas}/envios/confirmar (R-1, R-2, R-3, R-4, R-5, R-7; CA-1,
// CA-2, CA-3, CA-8, CA-9 parte HTTP, CA-10 parte auditoría, CA-11, CA-12; plan 032 «Contratos: HTTP», D-1, D-3, D-4, P-5, P-11). Contrato:
//  - Cuerpo estricto `confirmarEnvioSchema` { confirmacionId, sha256Zip (64 hex minúscula), periodoEscrito (AAAAMM que escribe el usuario) }.
//    Permiso `sire.enviar` con `ClienteScopeGuard` antes (igual que `preparar`); sin sesión 401.
//  - 202 `confirmarEnvioRespuestaSchema` { envioId, jobId } y NADA más. En UNA transacción: `envio_sire_confirmar` (consume la confirmación,
//    crea el envío `pendiente`, audita `envio.confirmado`) y el encolado del trabajo `{ envioId }` por operación: reemplazar =
//    `sire.reemplazo.enviar`, aceptar = `sire.propuesta.aceptar`, preliminar = `sire.preliminar.registrar` (cola y canal `sire`, prioridad
//    `interactivo`, `creado_por` = quien confirmó, publicado en Redis). El backend nunca llama a SUNAT ni cambia el estado del periodo.
//  - Rechazos (sin envío, sin trabajo y SIN consumir la confirmación, salvo `confirmacion_usada`): 404 `no_encontrado` (confirmación
//    inexistente, de otro estudio o de OTRO cliente, periodo o libro que el de la ruta), 409 `confirmacion_ajena` (otro usuario del estudio),
//    `confirmacion_usada`, `confirmacion_vencida`, `escritura_apagada`, `version_no_vigente`, `periodo_no_generado`, `envio_en_curso`,
//    `cliente_archivado`, `credencial_no_configurada`, `credencial_invalida` (la de `sire_api`); 422 `sha256_distinto`,
//    `periodo_escrito_distinto`; 400 `solicitud_invalida`; 403 `permiso_denegado`.
//  - Dos `confirmar` del mismo (cliente, periodo, libro), con la misma o con distinta confirmación: un solo envío y un solo trabajo; el otro
//    409 (`confirmacion_usada` o `envio_en_curso`), nunca 500.
//  - «Reenviar» (P-11, D-4): confirmar con un `incierto` ya verificado sin coincidencia lo pasa a `cancelado` en la misma transacción y crea
//    el nuevo `pendiente`; si ese `incierto` ya salió (coincidencia tardía), 409 `envio_en_curso` y la confirmación no se consume.
// Rojo: el módulo `envios` aún no existe (T11): toda ruta responde 404 de ruta inexistente (y la siembra de `envio_sire` y de la bandera
// `tenant.escritura_sire` falla hasta la migración de T8).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirEscenarioEnvios,
  cumple,
  PERIODO,
  rutaEnvios,
  TIPO_TRABAJO,
  type EscenarioEnvios,
  type Listo,
  type OpcionesListo,
  type OperacionEnvio,
} from "../../../test/soporte-envios.js";
import { capturarLogs } from "../../../test/soporte.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

const enRedis = (tenantId: string, id: string) => S.v.b.redis.zscore(S.v.b.claves.pend("sire", tenantId), id) as Promise<string | null>;
const rechazo = (r: { status: number; body: any; text: string }, status: number, codigo: string) => {
  expect(r.status, r.text).toBe(status);
  expect(r.body).toEqual({ codigo });
};
/** Ningún envío ni trabajo del cliente (los de siembra de la prueba se cuentan aparte). */
async function sinEnvio(l: Listo, envios = 0): Promise<void> {
  expect(await S.X.enviosDe(l.c.id)).toHaveLength(envios);
  expect(await S.X.trabajos(l.c.id, "sire.reemplazo.enviar")).toEqual([]);
}
const sinConsumir = async (confirmacionId: string): Promise<void> => {
  const f = await S.X.confirmacion(confirmacionId);
  expect(f?.usada_en ?? null).toBeNull();
  expect(f?.envio_id ?? null).toBeNull();
};

describe("CA-1 · confirmar crea el envío pendiente y encola el trabajo, 202 { envioId, jobId }", () => {
  it.each(["compras", "ventas"] as const)("%s: 202 con la forma de confirmarEnvioRespuestaSchema y solo esas claves", async (libro) => {
    const l = await S.listo({ libro });
    const prep = await S.prepararOk(S.dueno, l);
    const r = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    expect(r.status, r.text).toBe(202);
    expect(cumple("confirmarEnvioRespuestaSchema", r.body), r.text).toBe(true);
    expect(Object.keys(r.body).sort()).toEqual(["envioId", "jobId"]);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(r.ms).toBeLessThan(3000); // nada espera a SUNAT
  });

  it("la fila de envío queda pendiente, con el cliente, periodo, libro, versión, SHA-256, nombre y autor correctos", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    const { body } = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    const filas = await S.X.enviosDe(l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      id: body.envioId,
      tenant_id: S.E.tenantId,
      cliente_id: l.c.id,
      periodo: PERIODO,
      libro: "compras",
      operacion: "reemplazar",
      archivo_id: l.version.id,
      nom_archivo: l.version.nombreZip,
      estado: "pendiente",
      num_ticket: null,
      creado_por: S.dueno.id,
    });
    expect(Buffer.from(filas[0].sha256_zip).toString("hex")).toBe(l.version.sha256Zip);
  });

  it("encola sire.reemplazo.enviar con { envioId } exacto, cola y canal sire, interactivo, a nombre de quien confirmó, y lo publica en Redis", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.admin, l);
    const { body } = await S.confirmar(S.admin, l, S.cuerpoConfirmar(prep, l));
    const trabajos = await S.X.trabajos(l.c.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]).toMatchObject({
      id: body.jobId,
      tenant_id: S.E.tenantId,
      cliente_id: l.c.id,
      tipo: "sire.reemplazo.enviar",
      cola: "sire",
      canal: "sire",
      prioridad: "interactivo",
      estado: "en_cola",
      intentos: 0,
      creado_por: S.admin.id,
      ruc: l.c.ruc,
    });
    expect(trabajos[0].parametros).toEqual({ envioId: body.envioId });
    expect(await enRedis(S.E.tenantId, body.jobId)).not.toBeNull();
  });

  it("consume la confirmación (usada_en y envio_id) y no cambia el estado del periodo ni las versiones", async () => {
    const l = await S.listo();
    const versiones = await S.A.versionesBd(l.c.id);
    const prep = await S.prepararOk(S.dueno, l);
    const { body } = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    const f = await S.X.confirmacion(prep.confirmacionId);
    expect(f?.usada_en).not.toBeNull();
    expect(f?.envio_id).toBe(body.envioId);
    expect(await S.X.estadoPeriodo(l)).toBe("generado");
    expect(await S.A.versionesBd(l.c.id)).toEqual(versiones);
  });

  it("CA-10: audita envio.confirmado con el usuario y el cliente, sin RUC ni SHA-256 completo", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    const filas = await S.X.auditoria(S.E.tenantId, "envio.confirmado", l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ usuario_id: S.dueno.id, cliente_id: l.c.id });
    const datos = JSON.stringify(filas[0].datos);
    expect(datos).not.toContain(l.c.ruc);
    expect(datos).not.toContain(l.version.sha256Zip);
  });

  it("CA-11: ni la respuesta ni los logs llevan el SHA-256 completo, la ruta del almacenamiento ni el token", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    const { resultado, logs } = await capturarLogs(() => S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)));
    expect(resultado.status, resultado.text).toBe(202);
    for (const texto of [resultado.text, logs]) {
      expect(texto).not.toContain(l.version.sha256Zip);
      expect(texto).not.toContain(l.version.ruta);
      expect(texto).not.toMatch(/token/i);
    }
  });

  it.each([
    ["aceptar", { modificadas: 0, excluidas: 0, agregadas: 0, impactoTotal: "0.00" }],
    ["preliminar", { estadoPeriodo: "enviado" as const }],
  ] as [OperacionEnvio, OpcionesListo][])("CA-9 · %s: 202 y el trabajo %s con { envioId }", async (operacion, o) => {
    const l = await S.listo(o);
    if (operacion === "preliminar") await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012345", codEstadoSunat: "04" });
    const prep = await S.prepararOk(S.dueno, l, operacion);
    const r = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    expect(r.status, r.text).toBe(202);
    const fila = (await S.X.enviosDe(l.c.id)).find((f) => f.id === r.body.envioId);
    expect(fila).toMatchObject({ operacion, estado: "pendiente", creado_por: S.dueno.id });
    const trabajos = await S.X.trabajos(l.c.id, TIPO_TRABAJO[operacion]);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]).toMatchObject({ id: r.body.jobId, cola: "sire", canal: "sire", estado: "en_cola" });
    expect(trabajos[0].parametros).toEqual({ envioId: r.body.envioId });
  });
});

describe("CA-2 / R-5 · lo que el usuario confirma debe coincidir (422) y la confirmación sigue válida", () => {
  it("SHA-256 distinto: 422 sha256_distinto, sin envío ni trabajo y la confirmación sin consumir; con el correcto, 202", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l, { sha256Zip: "a".repeat(64) })), 422, "sha256_distinto");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
    expect((await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l))).status).toBe(202);
  });

  it.each(["202609", "202611", "201910"])("periodo escrito %s distinto del real: 422 periodo_escrito_distinto", async (periodoEscrito) => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l, { periodoEscrito })), 422, "periodo_escrito_distinto");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it.each([
    ["clave extra: tenantId", { tenantId: randomUUID() }],
    ["clave extra: versionId", { versionId: randomUUID() }],
    ["clave extra: operacion", { operacion: "reemplazar" }],
    ["clave extra: clienteId", { clienteId: randomUUID() }],
    ["sha256Zip en mayúsculas", { sha256Zip: "AB".repeat(32) }],
    ["sha256Zip abreviado", { sha256Zip: "abcd1234" }],
    ["periodoEscrito con guion", { periodoEscrito: "2026-10" }],
    ["periodoEscrito número", { periodoEscrito: 202610 }],
    ["periodoEscrito con mes 13", { periodoEscrito: "202613" }],
    ["confirmacionId que no es uuid", { confirmacionId: "no-es-uuid" }],
  ])("%s: 400 solicitud_invalida y la confirmación sin consumir", async (_n, extra) => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.dueno, l, { ...S.cuerpoConfirmar(prep, l), ...extra }), 400, "solicitud_invalida");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it.each([undefined, {}, [], "texto"])("cuerpo %j: 400 solicitud_invalida", async (cuerpo) => {
    const l = await S.listo();
    rechazo(await S.confirmar(S.dueno, l, cuerpo), 400, "solicitud_invalida");
    await sinEnvio(l);
  });

  it("falta uno de los tres campos: 400", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    for (const clave of ["confirmacionId", "sha256Zip", "periodoEscrito"]) {
      const c: Record<string, unknown> = S.cuerpoConfirmar(prep, l);
      delete c[clave];
      rechazo(await S.confirmar(S.dueno, l, c), 400, "solicitud_invalida");
    }
    await sinEnvio(l);
  });
});

describe("CA-2 / R-5 · la confirmación es de un solo uso, del usuario que la pidió y de esta ruta", () => {
  it("vencida (pasaron 5 minutos): 409 confirmacion_vencida, sin envío ni trabajo", async () => {
    const l = await S.listo();
    const id = await S.X.confirmacionVencida(S.E, l, S.dueno.id);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar({ confirmacionId: id }, l)), 409, "confirmacion_vencida");
    await sinEnvio(l);
  });

  it("ajena (la pidió otro usuario del estudio): 409 confirmacion_ajena; su dueño todavía puede usarla", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.admin, l, S.cuerpoConfirmar(prep, l)), 409, "confirmacion_ajena");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
    expect((await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l))).status).toBe(202);
  });

  it("reusada (doble clic o id guardado): la segunda es 409 confirmacion_usada y queda un solo envío y un solo trabajo", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    const a = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    const b = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    expect(a.status, a.text).toBe(202);
    rechazo(b, 409, "confirmacion_usada");
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
    expect(await S.X.trabajos(l.c.id)).toHaveLength(1);
  });

  it("reusada después de que el envío terminó: sigue siendo 409 y no crea otro envío", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    const a = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    await S.X.sql("update envio_sire set estado = 'cancelado' where id = $1", [a.body.envioId]);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "confirmacion_usada");
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
  });

  it("confirmacionId inexistente: 404 no_encontrado", async () => {
    const l = await S.listo();
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar({ confirmacionId: randomUUID() }, l)), 404, "no_encontrado");
    await sinEnvio(l);
  });

  it("la confirmación de OTRO cliente, periodo o libro del mismo estudio no vale en esta ruta: 404 y sin consumir", async () => {
    const l = await S.listo();
    const otroCliente = await S.listo();
    const otroLibro = await S.listo({ existente: l.c, libro: "ventas" });
    const otroPeriodo = await S.listo({ existente: l.c, periodo: "202609" });
    for (const otra of [otroCliente, otroLibro, otroPeriodo]) {
      const prep = await S.prepararOk(S.dueno, otra);
      rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, otra)), 404, "no_encontrado");
      await sinConsumir(prep.confirmacionId);
    }
    await sinEnvio(l);
  });

  it("CA-12 · la confirmación del estudio F no sirve en E, ni la de E en F: 404 y sin consumir", async () => {
    const l = await S.listo();
    const f = await S.listoF();
    const prepF = await S.prepararOk(S.F.titular, f);
    const prepE = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prepF, f)), 404, "no_encontrado");
    rechazo(await S.confirmar(S.F.titular, f, S.cuerpoConfirmar(prepE, l)), 404, "no_encontrado");
    await sinConsumir(prepF.confirmacionId);
    await sinConsumir(prepE.confirmacionId);
    await sinEnvio(l);
    await sinEnvio(f);
  });
});

describe("CA-2 / P-5 · permisos y alcance", () => {
  it.each(["contador", "asistente", "lectura"] as const)("%s (asignado) con una confirmación válida del Dueño: 403 permiso_denegado y sin consumir", async (rol) => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S[rol], l, S.cuerpoConfirmar(prep, l)), 403, "permiso_denegado");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it("sin el cliente asignado (y sin permiso): 404; de otro estudio: 404; sin sesión: 401", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    rechazo(await S.confirmar(S.asistenteAjeno, l, S.cuerpoConfirmar(prep, l)), 404, "no_encontrado");
    rechazo(await S.confirmar(S.F.titular, l, S.cuerpoConfirmar(prep, l)), 404, "no_encontrado");
    const anon = await S.v.sinSesion("POST", `${rutaEnvios(l.c.id, PERIODO, "compras")}/confirmar`, S.cuerpoConfirmar(prep, l));
    expect(anon.status).toBe(401);
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });
});

describe("CA-3 / R-1 / R-7 · lo que cambió entre preparar y confirmar", () => {
  it("la bandera se apagó: 409 escritura_apagada, sin envío ni trabajo; al encenderla, la misma confirmación sirve", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.bandera(S.E.tenantId, false);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "escritura_apagada");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
    await S.X.bandera(S.E.tenantId, true);
    expect((await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l))).status).toBe(202);
  });

  it("se generó una versión nueva: 409 version_no_vigente", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.otraVersion(S.E, l);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "version_no_vigente");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it("U-1 · el periodo pasó a `enviado` entre preparar y confirmar (otro envío llegó a `sin_errores`): 409 periodo_no_generado y sin consumir", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.fijarPeriodo(S.E, l, "enviado");
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "periodo_no_generado");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it.each(["abierto", "revisado"] as const)("se reabrió el periodo (%s): 409 periodo_no_generado", async (estado) => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.fijarPeriodo(S.E, l, estado);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "periodo_no_generado");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it("apareció otro envío no final: 409 envio_en_curso y la confirmación sigue sin consumir", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: "20260000012345" });
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "envio_en_curso");
    await sinEnvio(l, 1);
    await sinConsumir(prep.confirmacionId);
  });

  it("el cliente se archivó: 409 cliente_archivado", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.sql("update cliente set archivado_at = now() where id = $1", [l.c.id]);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "cliente_archivado");
    await sinEnvio(l);
  });
});

describe("R-3 / atomicidad · sin credencial usable no queda un envío huérfano", () => {
  it("sin la credencial sire_api: 409 credencial_no_configurada, ni envío ni trabajo, y la confirmación sin consumir", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.sql("delete from credencial where cliente_id = $1 and tipo = 'sire_api'", [l.c.id]);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "credencial_no_configurada");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });

  it("con la credencial sire_api inválida: 409 credencial_invalida, ni envío ni trabajo, y la confirmación sin consumir", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.sql("update credencial set estado = 'invalida' where cliente_id = $1 and tipo = 'sire_api'", [l.c.id]);
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "credencial_invalida");
    await sinEnvio(l);
    await sinConsumir(prep.confirmacionId);
  });
});

describe("CA-8 · doble clic y confirmaciones simultáneas: un solo envío", () => {
  it("la MISMA confirmación enviada a la vez dos veces: un 202 y un 409 confirmacion_usada, un envío y un trabajo", async () => {
    const l = await S.listo();
    const prep = await S.prepararOk(S.dueno, l);
    const rs = await Promise.all([
      S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)),
      S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)),
    ]);
    expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" | ")).toEqual([202, 409]);
    expect(rs.find((r) => r.status === 409)!.body).toEqual({ codigo: "confirmacion_usada" });
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
    expect(await S.X.trabajos(l.c.id)).toHaveLength(1);
  });

  it("dos confirmaciones DISTINTAS a la vez del mismo (cliente, periodo, libro): un 202 y un 409 envio_en_curso", async () => {
    const l = await S.listo();
    const [a, b] = [await S.prepararOk(S.dueno, l), await S.prepararOk(S.admin, l)];
    const rs = await Promise.all([
      S.confirmar(S.dueno, l, S.cuerpoConfirmar(a, l)),
      S.confirmar(S.admin, l, S.cuerpoConfirmar(b, l)),
    ]);
    expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" | ")).toEqual([202, 409]);
    expect(rs.find((r) => r.status === 409)!.body).toEqual({ codigo: "envio_en_curso" });
    const ganador = rs.find((r) => r.status === 202)!;
    const filas = await S.X.enviosDe(l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0].id).toBe(ganador.body.envioId);
    const trabajos = await S.X.trabajos(l.c.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0].id).toBe(ganador.body.jobId);
    // La perdedora no se consumió: sigue disponible para cuando el envío termine.
    const perdedora = rs[0]!.status === 409 ? a : b;
    await sinConsumir(perdedora.confirmacionId);
  });

  it("cinco confirmaciones a la vez: exactamente un 202 y cuatro 409 envio_en_curso, sin 500", async () => {
    const l = await S.listo();
    const preps = await Promise.all([1, 2, 3, 4, 5].map(() => S.prepararOk(S.dueno, l)));
    const rs = await Promise.all(preps.map((p) => S.confirmar(S.dueno, l, S.cuerpoConfirmar(p, l))));
    expect(rs.filter((r) => r.status === 202)).toHaveLength(1);
    for (const r of rs.filter((x) => x.status !== 202)) expect(r.body, r.text).toEqual({ codigo: "envio_en_curso" });
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
    expect(await S.X.trabajos(l.c.id)).toHaveLength(1);
  });

  it("clientes distintos, o libros distintos del mismo cliente, no se bloquean entre sí", async () => {
    const a = await S.listo();
    const b = await S.listo();
    const ventas = await S.listo({ existente: a.c, libro: "ventas" });
    const preps = await Promise.all([S.prepararOk(S.dueno, a), S.prepararOk(S.dueno, b), S.prepararOk(S.dueno, ventas)]);
    const rs = await Promise.all([a, b, ventas].map((l, i) => S.confirmar(S.dueno, l, S.cuerpoConfirmar(preps[i]!, l))));
    expect(rs.map((r) => r.status), rs.map((r) => r.text).join(" | ")).toEqual([202, 202, 202]);
  });

  it("un envío ya iniciado bloquea otro del mismo libro hasta que llegue a un estado final", async () => {
    const l = await S.listo();
    const primero = await S.enviarOk(S.dueno, l);
    // `preparar` ya lo rechaza (409 envio_en_curso): no hay segunda confirmación que confirmar.
    rechazo(await S.preparar(S.dueno, l, { versionId: l.version.id, operacion: "reemplazar" }), 409, "envio_en_curso");
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
    await S.X.sql("update envio_sire set estado = 'con_errores' where id = $1", [primero.envioId]);
    expect((await S.preparar(S.dueno, l, { versionId: l.version.id, operacion: "reemplazar" })).status).toBe(200);
  });
});

describe("CA-5 / P-11 / D-4 · Reenviar desde un incierto verificado sin coincidencia", () => {
  it("confirmar pasa el incierto a cancelado y crea el nuevo pendiente en la misma transacción; queda un solo no final", async () => {
    const l = await S.listo();
    const viejo = await S.X.envio(S.E, l, { estado: "incierto", sinCoincidencia: true });
    const prep = await S.prepararOk(S.dueno, l);
    const r = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    expect(r.status, r.text).toBe(202);
    expect((await S.X.filaEnvio(viejo))?.estado).toBe("cancelado");
    const nuevo = await S.X.filaEnvio(r.body.envioId);
    expect(nuevo).toMatchObject({ estado: "pendiente", cliente_id: l.c.id, creado_por: S.dueno.id });
    const filas = await S.X.enviosDe(l.c.id);
    expect(filas).toHaveLength(2);
    expect(filas.filter((f) => ["pendiente", "subiendo", "en_proceso", "incierto", "sin_respuesta", "estado_desconocido"].includes(f.estado))).toHaveLength(1);
    const trabajos = await S.X.trabajos(l.c.id, "sire.reemplazo.enviar");
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0].parametros).toEqual({ envioId: r.body.envioId });
  });

  it("D-1: la cancelación del incierto queda auditada como envio.finalizado { estado: cancelado, motivo: reenvio }", async () => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado: "incierto", sinCoincidencia: true });
    const prep = await S.prepararOk(S.dueno, l);
    expect((await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l))).status).toBe(202);
    const filas = await S.X.auditoria(S.E.tenantId, "envio.finalizado", l.c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0].datos).toMatchObject({ estado: "cancelado", motivo: "reenvio" });
  });

  it("coincidencia tardía: si el incierto ya salió (en_proceso con ticket) entre preparar y confirmar, 409 envio_en_curso y sin consumir", async () => {
    const l = await S.listo();
    const viejo = await S.X.envio(S.E, l, { estado: "incierto", sinCoincidencia: true });
    const prep = await S.prepararOk(S.dueno, l);
    await S.X.sql(
      "update envio_sire set estado = 'en_proceso', num_ticket = '20260000099999', sin_coincidencia_en = null where id = $1",
      [viejo],
    );
    rechazo(await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l)), 409, "envio_en_curso");
    expect((await S.X.filaEnvio(viejo))?.estado).toBe("en_proceso");
    expect(await S.X.enviosDe(l.c.id)).toHaveLength(1);
    await sinConsumir(prep.confirmacionId);
  });
});

describe("U-2 / D-17 · repetir «Registrar preliminar» tras `requiere_no_domiciliados`", () => {
  it.each(["generado", "enviado"] as const)("con el periodo %s: preparar y confirmar otro preliminar da 202, un envío `pendiente` nuevo y el trabajo sire.preliminar.registrar", async (estadoPeriodo) => {
    const l = await S.listo({ estadoPeriodo });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012360", codEstadoSunat: "04" });
    const previo = await S.X.envio(S.E, l, { operacion: "preliminar", estado: "requiere_no_domiciliados" });
    const prep = await S.prepararOk(S.dueno, l, "preliminar");
    const r = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
    expect(r.status, r.text).toBe(202);
    expect(cumple("confirmarEnvioRespuestaSchema", r.body), r.text).toBe(true);
    expect(await S.X.filaEnvio(r.body.envioId)).toMatchObject({ operacion: "preliminar", estado: "pendiente", cliente_id: l.c.id, creado_por: S.dueno.id });
    expect((await S.X.filaEnvio(previo))?.estado).toBe("requiere_no_domiciliados"); // el final anterior no se toca
    const trabajos = await S.X.trabajos(l.c.id, TIPO_TRABAJO.preliminar);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0].parametros).toEqual({ envioId: r.body.envioId });
    expect(await S.X.estadoPeriodo(l)).toBe(estadoPeriodo);
  });

  it("se puede repetir varias veces: cada intento termina en `requiere_no_domiciliados` y el siguiente se confirma sin 409", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { estado: "sin_errores", numTicket: "20260000012361", codEstadoSunat: "04" });
    for (let i = 0; i < 2; i++) {
      const prep = await S.prepararOk(S.dueno, l, "preliminar");
      const r = await S.confirmar(S.dueno, l, S.cuerpoConfirmar(prep, l));
      expect(r.status, `intento ${i + 1}: ${r.text}`).toBe(202);
      await S.X.sql("update envio_sire set estado = 'requiere_no_domiciliados' where id = $1", [r.body.envioId]);
    }
    expect(await S.X.trabajos(l.c.id, TIPO_TRABAJO.preliminar)).toHaveLength(2);
  });
});
