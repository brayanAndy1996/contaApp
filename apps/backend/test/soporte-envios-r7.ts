// Casos R-7 de «reabrir el periodo» compartidos por compras y ventas (spec 032, T5, rojo): `POST …/{libro}/estado/reabrir` con un envío a
// SUNAT no final. Lo registran `compras/envio-en-curso-032.int.spec.ts` y `ventas/envio-en-curso-032.int.spec.ts` con su libro. No es una
// prueba por sí mismo (no termina en .spec.ts). Contrato (spec 032 R-7, CA-8; plan D-2, P-11):
//  - Con un envío en uno de los 6 estados no finales (pendiente, subiendo, en_proceso, incierto, sin_respuesta, estado_desconocido) del
//    (cliente, periodo, libro), reabrir un periodo `generado` es 409 `{ codigo: "envio_en_curso" }` y no cambia nada. Con un envío en un
//    estado final (con_errores, rechazado, cancelado, requiere_no_domiciliados) reabrir sigue como hasta hoy (200, estado abierto).
//  - Un `incierto`, verificado o no (P-11), bloquea reabrir y generar: solo `confirmar` del reenvío lo libera. Otro libro, otro periodo u otro cliente no bloquean.
//  - Carrera `confirmar` ∥ `reabrir` (la cierra el trigger de BD de D-2): exactamente uno gana. O bien confirmar 202 y reabrir 409
//    `envio_en_curso` (periodo `generado`, un envío), o bien reabrir 200 y confirmar 409 `periodo_no_generado` (periodo `abierto`, ningún
//    envío y la confirmación sin consumir). Nunca ambos, nunca 500.
//  - U-3 (T9b): reabrir desde `enviado` (SUNAT ya tiene esa versión) pide `confirmarEnviado: true` en el cuerpo (`reabrirPeriodoSchema`, opcional,
//    solo el literal `true`): sin él 409 `requiere_confirmacion_enviado` y no cambia nada; con él 200 y queda auditado (`periodo.estado_cambiado`
//    de `enviado` a `abierto`, que ya deja el trigger de 0042). SUPUESTO a confirmar en T9/T11: quien reabre desde `enviado` manda
//    `estadoVisto: "enviado"` (DU-23: el estado que vio); si el arquitecto prefiere otro valor, se ajusta SOLO `reabrirEnviado` de este archivo.
import { describe, expect, it } from "vitest";
import {
  ESTADOS_FINALES,
  ESTADOS_NO_FINALES,
  PERIODO,
  type EscenarioEnvios,
  type Libro,
  type Listo,
} from "./soporte-envios.js";

const ESTADO_VISTO = { estadoVisto: "generado" } as const;

export function casosReabrirR7(obtener: () => EscenarioEnvios, libro: Libro): void {
  const S = (): EscenarioEnvios => obtener();
  const reabrir = (l: Pick<Listo, "c" | "periodo">, a = S().contador) =>
    S().v.llamar(a, "POST", `/clientes/${l.c.id}/periodos/${l.periodo}/${libro}/estado/reabrir`, ESTADO_VISTO);
  const conTicket = (estado: string) => (estado === "pendiente" || estado === "subiendo" || estado === "incierto" ? null : "20260000012345");

  describe(`R-7 · reabrir el periodo de ${libro} mientras hay un envío no final`, () => {
    it.each(ESTADOS_NO_FINALES)("con un envío %s: 409 envio_en_curso y el periodo sigue generado", async (estado) => {
      const l = await S().listo({ libro });
      await S().X.envio(S().E, l, { estado, numTicket: conTicket(estado) });
      const r = await reabrir(l);
      expect(r.status, r.text).toBe(409);
      expect(r.body).toEqual({ codigo: "envio_en_curso" });
      expect(await S().X.estadoPeriodo(l)).toBe("generado");
    });

    it.each(ESTADOS_FINALES.filter((e) => e !== "sin_errores"))("con un envío %s (final): reabrir sigue siendo 200 y deja el periodo abierto", async (estado) => {
      const l = await S().listo({ libro });
      await S().X.envio(S().E, l, { estado, numTicket: estado === "con_errores" ? "20260000012345" : null });
      const r = await reabrir(l);
      expect(r.status, r.text).toBe(200);
      expect(r.body.estado).toBe("abierto");
      expect(await S().X.estadoPeriodo(l)).toBe("abierto");
    });

    it("un incierto ya verificado sin coincidencia sigue bloqueando (P-11): 409 envio_en_curso; solo `confirmar` del reenvío lo libera", async () => {
      const l = await S().listo({ libro });
      await S().X.envio(S().E, l, { estado: "incierto", sinCoincidencia: true });
      const r = await reabrir(l);
      expect(r.status, r.text).toBe(409);
      expect(r.body).toEqual({ codigo: "envio_en_curso" });
      expect(await S().X.estadoPeriodo(l)).toBe("generado");
    });

    it("sin envíos, reabrir es 200 como hasta hoy", async () => {
      const l = await S().listo({ libro });
      expect((await reabrir(l)).status).toBe(200);
    });

    it("un envío no final de otro periodo, de otro cliente o del otro libro no bloquea", async () => {
      const l = await S().listo({ libro });
      const otroLibro: Libro = libro === "compras" ? "ventas" : "compras";
      const delOtroLibro = await S().listo({ existente: l.c, libro: otroLibro });
      const otroPeriodo = await S().listo({ existente: l.c, libro, periodo: "202609" });
      const otroCliente = await S().listo({ libro });
      await S().X.envio(S().E, delOtroLibro, { estado: "en_proceso", numTicket: "20260000000001" });
      await S().X.envio(S().E, otroPeriodo, { estado: "en_proceso", numTicket: "20260000000002" });
      await S().X.envio(S().E, otroCliente, { estado: "en_proceso", numTicket: "20260000000003" });
      const r = await reabrir(l);
      expect(r.status, r.text).toBe(200);
      expect(await S().X.estadoPeriodo(delOtroLibro)).toBe("generado");
      expect(await S().X.estadoPeriodo(otroPeriodo)).toBe("generado");
    });

    it("el 409 no deja operaciones, cambios de estado ni auditoría de periodo (un rechazo no cambia nada)", async () => {
      const l = await S().listo({ libro });
      await S().X.envio(S().E, l, { estado: "en_proceso", numTicket: "20260000012345" });
      const antes = await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id);
      expect((await reabrir(l)).status).toBe(409);
      expect(await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id)).toEqual(antes);
    });
  });

  describe(`U-3 · reabrir el periodo de ${libro} desde \`enviado\` pide confirmación`, () => {
    const reabrirEnviado = (l: Pick<Listo, "c" | "periodo">, cuerpo: unknown = { estadoVisto: "enviado" }, a = S().contador) =>
      S().v.llamar(a, "POST", `/clientes/${l.c.id}/periodos/${l.periodo}/${libro}/estado/reabrir`, cuerpo);
    const enviado = async (): Promise<Listo> => {
      const l = await S().listo({ libro, estadoPeriodo: "enviado" });
      await S().X.envio(S().E, l, { estado: "sin_errores", numTicket: "20260000012345", codEstadoSunat: "04" });
      return l;
    };

    it("sin confirmarEnviado: 409 requiere_confirmacion_enviado, el periodo sigue enviado y no se audita ningún cambio", async () => {
      const l = await enviado();
      const antes = await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id);
      const r = await reabrirEnviado(l);
      expect(r.status, r.text).toBe(409);
      expect(r.body).toEqual({ codigo: "requiere_confirmacion_enviado" });
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
      expect(await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id)).toEqual(antes);
    });

    it("con confirmarEnviado: true: 200, el periodo queda abierto y el cambio enviado -> abierto queda auditado", async () => {
      const l = await enviado();
      const antes = await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id);
      const r = await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: true });
      expect(r.status, r.text).toBe(200);
      expect(r.body.estado).toBe("abierto");
      expect(await S().X.estadoPeriodo(l)).toBe("abierto");
      const filas = await S().X.auditoria(S().E.tenantId, "periodo.estado_cambiado", l.c.id);
      expect(filas).toHaveLength(antes.length + 1);
      expect(filas[0]).toMatchObject({ usuario_id: S().contador.id, cliente_id: l.c.id });
      expect(filas[0].datos).toMatchObject({ libro, periodo: l.periodo, de: "enviado", a: "abierto" });
    });

    it("el envío `sin_errores` anterior no se toca: reabrir no borra el historial", async () => {
      const l = await enviado();
      const antes = await S().X.enviosDe(l.c.id);
      expect((await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: true })).status).toBe(200);
      expect(await S().X.enviosDe(l.c.id)).toEqual(antes);
    });

    it("confirmarEnviado no salta R-7: con un preliminar en curso sobre el periodo enviado, 409 envio_en_curso y sigue enviado", async () => {
      const l = await enviado();
      await S().X.envio(S().E, l, { operacion: "preliminar", estado: "en_proceso", numTicket: "20260000012346" });
      const r = await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: true });
      expect(r.status, r.text).toBe(409);
      expect(r.body).toEqual({ codigo: "envio_en_curso" });
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
    });

    it("confirmarEnviado no sustituye el permiso: sin sire.aprobar_generar (asistente) 403 permiso_denegado y sigue enviado", async () => {
      const l = await enviado();
      const r = await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: true }, S().asistente);
      expect(r.status, r.text).toBe(403);
      expect(r.body).toEqual({ codigo: "permiso_denegado" });
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
    });

    it.each([[false], ["true"], [1], [null], ["si"]])("confirmarEnviado = %j no es el literal true: 400 solicitud_invalida y nada cambia", async (valor) => {
      const l = await enviado();
      const r = await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: valor });
      expect(r.status, r.text).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
    });

    it("otro cliente del estudio o de otro estudio: el periodo enviado ajeno no se reabre (404/403, nunca 200)", async () => {
      const l = await enviado();
      const r = await reabrirEnviado(l, { estadoVisto: "enviado", confirmarEnviado: true }, S().asistenteAjeno);
      expect([403, 404], r.text).toContain(r.status);
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
      const ajeno = await S().v.llamar(S().F.titular, "POST", `/clientes/${l.c.id}/periodos/${l.periodo}/${libro}/estado/reabrir`, { estadoVisto: "enviado", confirmarEnviado: true });
      expect(ajeno.status, ajeno.text).toBe(404);
      expect(await S().X.estadoPeriodo(l)).toBe("enviado");
    });

    it("un periodo `generado` se reabre como hasta hoy, sin pedir confirmación (la pide solo `enviado`)", async () => {
      const l = await S().listo({ libro });
      const r = await reabrirEnviado(l, { estadoVisto: "generado" });
      expect(r.status, r.text).toBe(200);
      expect(r.body.estado).toBe("abierto");
    });
  });

  describe(`CA-8 / R-7 · carrera confirmar ∥ reabrir en ${libro}: exactamente uno gana`, () => {
    it.each([1, 2, 3])("intento %i: o hay envío y el periodo sigue generado, o el periodo se reabrió y no hay envío", async () => {
      const l = await S().listo({ libro });
      const prep = await S().prepararOk(S().dueno, l);
      const [c, r] = await Promise.all([
        S().confirmar(S().dueno, l, S().cuerpoConfirmar(prep, l)),
        reabrir(l),
      ]);
      const par = `${c.status}/${r.status}`;
      expect(["202/409", "409/200"], `${par}: ${c.text} | ${r.text}`).toContain(par);
      const envios = await S().X.enviosDe(l.c.id);
      if (par === "202/409") {
        expect(r.body).toEqual({ codigo: "envio_en_curso" });
        expect(envios).toHaveLength(1);
        expect(await S().X.estadoPeriodo(l)).toBe("generado");
        expect(await S().X.trabajos(l.c.id)).toHaveLength(1);
      } else {
        expect(c.body).toEqual({ codigo: "periodo_no_generado" });
        expect(envios).toEqual([]);
        expect(await S().X.estadoPeriodo(l)).toBe("abierto");
        expect(await S().X.trabajos(l.c.id)).toEqual([]);
        const f = await S().X.confirmacion(prep.confirmacionId);
        expect(f?.usada_en ?? null).toBeNull();
      }
    });

    it("tras un envío con errores el contador puede reabrir y volver a generar sin que el envío viejo estorbe", async () => {
      const l = await S().listo({ libro });
      const id = await S().X.envio(S().E, l, { estado: "con_errores", numTicket: "20260000012345", codEstadoSunat: "03" });
      const r = await reabrir(l);
      expect(r.status, r.text).toBe(200);
      expect((await S().X.filaEnvio(id))?.estado).toBe("con_errores");
      expect(await S().X.estadoPeriodo({ c: l.c, libro, periodo: PERIODO })).toBe("abierto");
    });
  });
}
