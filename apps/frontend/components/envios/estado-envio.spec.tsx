import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrabajoVista } from "@contapp/shared";
import { reiniciarSesion } from "../../lib/sesion";
import type { OpcionesSeguimiento } from "../../lib/trabajos";
import {
  BASE,
  BASE_VENTAS,
  CLIENTE_ID,
  ENVIO_ID,
  JOB_ID,
  MENSAJES_ENVIO as M,
  TEXTO_HOSTIL,
  TICKET,
  detalleDe,
  errorSunat,
  instalarFetchEnvios,
  trabajoEnvio,
  type TipoTrabajoEnvio,
} from "../../pruebas/envios";
import { EstadoEnvio } from "./estado-envio";

// Estado del envío por SSE (spec 032, T6; R-6, R-8, P-11, CA-5, CA-6, CA-11). El stream de 007b trae trabajos, no envíos:
// cada evento de un trabajo de envío del mismo cliente (los 4 tipos de cola de 032) hace que la pantalla vuelva a pedir
// `GET …/envios/:envioId`; el servidor es la única fuente del estado. Contrato:
// <EstadoEnvio clienteId periodo libro envioId puedeEnviar alReenviar? />
//  - Al montar pide el detalle (envioDetalleSchema) y, mientras el estado NO sea final (ESTADOS_ENVIO_NO_FINALES), sigue los
//    trabajos con `seguirTrabajos` de `lib/trabajos`; al llegar a uno final aborta el seguimiento.
//  - `puedeEnviar` (`sire.enviar`) gobierna los botones de acción: «Verificar en SUNAT», «Consultar de nuevo», «Reenviar».
//  - «Reenviar» no envía nada por sí mismo: llama a `alReenviar()` y la página abre el flujo de `BotonEnviar`. Su etiqueta es
//    «Reenviar a SUNAT» (D-13, T9b: igual que la de `BotonEnviar` con `reenvio`).
//  - U-4 (T9b): una verificación AMBIGUA (D-8: varios envíos con el mismo nombre en SUNAT) deja el envío `incierto` SIN `sinCoincidenciaEn`:
//    no habilita «Reenviar» y la pantalla dice «Hay varios envíos con este nombre en SUNAT: revísalo en el portal». La vista no trae un campo
//    para eso, así que la pantalla lo infiere de lo que ella misma hizo: tras «Verificar» y el evento COMPLETADO del trabajo, el detalle
//    sigue `incierto` y sin `sinCoincidenciaEn`. SUPUESTO a confirmar (si el arquitecto prefiere un campo persistido, se ajusta esto).

const seguimiento = vi.hoisted(() => ({ opciones: null as OpcionesSeguimiento | null }));
vi.mock("../../lib/trabajos", async (original) => {
  const real = await original<typeof import("../../lib/trabajos")>();
  return {
    ...real,
    seguirTrabajos: vi.fn(async (o: OpcionesSeguimiento) => {
      seguimiento.opciones = o;
      await new Promise<void>((resolver) => o.senal.addEventListener("abort", () => resolver(), { once: true }));
    }),
  };
});

const GET = `GET ${BASE}/${ENVIO_ID}`;
const VERIFICAR = `POST ${BASE}/${ENVIO_ID}/verificar`;
const emitir = (t: ReturnType<typeof trabajoEnvio>) => seguimiento.opciones?.alEvento(t as unknown as TrabajoVista);

const NO_FINALES = ["pendiente", "subiendo", "en_proceso", "incierto", "sin_respuesta", "estado_desconocido"] as const;
const FINALES = ["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const;

function montar(o: { libro?: "compras" | "ventas"; puedeEnviar?: boolean; alReenviar?: () => void } = {}) {
  render(
    <EstadoEnvio
      clienteId={CLIENTE_ID}
      periodo="202610"
      libro={o.libro ?? "compras"}
      envioId={ENVIO_ID}
      puedeEnviar={o.puedeEnviar ?? true}
      alReenviar={o.alReenviar}
    />,
  );
}
const botones = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("EstadoEnvio · estado y acciones (spec 032 T6)", () => {
  beforeEach(() => {
    seguimiento.opciones = null;
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("muestra «Cargando» y luego el estado con su ticket (CA-1)", async () => {
    instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe() } });
    montar();
    expect(screen.getByText(M.cargando)).toBeTruthy();
    expect(await screen.findByText(M.estados.en_proceso)).toBeTruthy();
    expect(screen.getByText(M.ticket(TICKET))).toBeTruthy();
    expect(screen.queryByText(M.cargando)).toBeNull();
  });

  it("sin ticket aún (pendiente) no inventa uno", async () => {
    instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "pendiente", numTicket: null, codEstadoSunat: null }) } });
    montar();
    expect(await screen.findByText(M.estados.pendiente)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Ticket/);
  });

  it.each([...NO_FINALES, ...FINALES])("el estado %s tiene su texto", async (estado) => {
    instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado }) } });
    montar();
    expect(await screen.findByText(M.estados[estado]!)).toBeTruthy();
  });

  it("ventas: pide el detalle a la ruta de ventas", async () => {
    const ruta = `GET ${BASE_VENTAS}/${ENVIO_ID}`;
    const f = instalarFetchEnvios({ [ruta]: { status: 200, cuerpo: detalleDe({ libro: "ventas" }) } });
    montar({ libro: "ventas" });
    expect(await screen.findByText(M.estados.en_proceso)).toBeTruthy();
    expect(f.de(ruta)).toHaveLength(1);
  });

  it("no deja salir lo que el esquema descarta: ruta del reporte, token, cuerpo de SUNAT (CA-11)", async () => {
    instalarFetchEnvios({
      [GET]: { status: 200, cuerpo: detalleDe({ rutaReporte: "t/envios/x/reporte.zip", token: "canario-token", cuerpo: "canario-cuerpo" }) },
    });
    montar();
    await screen.findByText(M.estados.en_proceso);
    for (const c of ["canario-token", "canario-cuerpo", "reporte.zip"]) expect(document.body.textContent).not.toContain(c);
  });

  describe("seguimiento por SSE (CA-6)", () => {
    it("un evento de trabajo de envío del mismo cliente vuelve a pedir el detalle y la pantalla cambia sin recargar", async () => {
      const f = instalarFetchEnvios({
        [GET]: (_l, vez) =>
          vez === 1
            ? { status: 200, cuerpo: detalleDe() }
            : { status: 200, cuerpo: detalleDe({ estado: "sin_errores", codEstadoSunat: "04" }) },
      });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
      expect(f.de(GET)).toHaveLength(1);

      emitir(trabajoEnvio(7, "sire.ticket.consultar", "completado"));

      expect(await screen.findByText(M.estados.sin_errores)).toBeTruthy();
      expect(f.de(GET)).toHaveLength(2);
      expect(screen.queryByText(M.estados.en_proceso)).toBeNull();
    });

    it.each<TipoTrabajoEnvio>([
      "sire.reemplazo.enviar",
      "sire.ticket.consultar",
      "sire.propuesta.aceptar",
      "sire.preliminar.registrar",
    ])("el tipo %s también dispara la relectura", async (tipo) => {
      const f = instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe() } });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());

      emitir(trabajoEnvio(8, tipo, "ejecutando"));
      await vi.waitFor(() => expect(f.de(GET)).toHaveLength(2));
    });

    it("los eventos de otro cliente o de otro tipo de trabajo no vuelven a pedir nada", async () => {
      const f = instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe() } });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());

      emitir(trabajoEnvio(9, "sire.ticket.consultar", "completado", "00000000-0000-4000-8000-0000000000c2"));
      emitir({ ...trabajoEnvio(10), tipo: "archivo.generar" });
      emitir({ ...trabajoEnvio(11), tipo: "sire.propuesta.descargar" });
      await new Promise((r) => setTimeout(r, 50));
      expect(f.de(GET)).toHaveLength(1);
    });

    it("al reconectar (alListar) vuelve a pedir el detalle: el stream no trae estado inicial", async () => {
      const f = instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe() } });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());

      seguimiento.opciones!.alListar([]);
      await vi.waitFor(() => expect(f.de(GET)).toHaveLength(2));
    });

    it("al llegar a un estado final aborta el seguimiento", async () => {
      instalarFetchEnvios({
        [GET]: (_l, vez) =>
          vez === 1 ? { status: 200, cuerpo: detalleDe() } : { status: 200, cuerpo: detalleDe({ estado: "sin_errores" }) },
      });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
      expect(seguimiento.opciones!.senal.aborted).toBe(false);

      emitir(trabajoEnvio(12));
      await screen.findByText(M.estados.sin_errores);
      await vi.waitFor(() => expect(seguimiento.opciones!.senal.aborted).toBe(true));
    });

    it.each(FINALES)("si ya es final al abrir (%s) no sigue trabajos", async (estado) => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado }) } });
      montar();
      await screen.findByText(M.estados[estado]!);
      await vi.waitFor(() => expect(seguimiento.opciones === null || seguimiento.opciones.senal.aborted).toBe(true));
    });

    it("al desmontar aborta el seguimiento", async () => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe() } });
      montar();
      await screen.findByText(M.estados.en_proceso);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
      cleanup();
      expect(seguimiento.opciones!.senal.aborted).toBe(true);
    });
  });

  describe("errores de la lectura", () => {
    it.each([
      [404, M.noEncontrado],
      [403, M.sinPermiso],
      [500, M.errorGeneral],
    ])("%i: aviso genérico y sin estado", async (status, texto) => {
      instalarFetchEnvios({ [GET]: { status, cuerpo: { codigo: "x", detalle: "canario-secreto" } } });
      montar();
      expect((await screen.findByRole("alert")).textContent).toBe(texto);
      expect(document.body.textContent).not.toContain("canario-secreto");
    });

    it("un detalle que no cumple el esquema (estado inventado) da error general y no se pinta", async () => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "enviado" }) } });
      montar();
      expect((await screen.findByRole("alert")).textContent).toBe(M.errorGeneral);
      expect(screen.queryByText(M.estados.en_proceso)).toBeNull();
    });
  });

  describe("errores de SUNAT en el estado (R-8, CA-6)", () => {
    it("con_errores: lista los errores con código, mensaje y línea, y avisa cuántos faltan", async () => {
      instalarFetchEnvios({
        [GET]: {
          status: 200,
          cuerpo: detalleDe({
            estado: "con_errores",
            codEstadoSunat: "03",
            errores: [errorSunat({ cod: "1026", mensaje: "Periodo inválido", linea: 3 }), errorSunat({ cod: "1044", mensaje: "Nombre de archivo inválido" })],
            erroresOmitidos: 35,
          }),
        },
      });
      montar();
      expect(await screen.findByText(M.estados.con_errores)).toBeTruthy();
      expect(screen.getByRole("heading", { name: M.tituloErrores })).toBeTruthy();
      expect(screen.getByText(M.error("1026", "Periodo inválido"))).toBeTruthy();
      expect(screen.getByText(M.linea(3))).toBeTruthy();
      expect(screen.getByText(M.error("1044", "Nombre de archivo inválido"))).toBeTruthy();
      expect(screen.getByText(M.erroresOmitidos(35))).toBeTruthy();
    });

    it("rechazado (422 al subir) también muestra sus errores", async () => {
      instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: detalleDe({ estado: "rechazado", numTicket: null, codEstadoSunat: null, errores: [errorSunat()] }) },
      });
      montar();
      expect(await screen.findByText(M.estados.rechazado)).toBeTruthy();
      expect(screen.getByText(M.error("1024", "El archivo fue previamente enviado"))).toBeTruthy();
    });

    it("sin errores no hay sección de errores", async () => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "sin_errores" }) } });
      montar();
      await screen.findByText(M.estados.sin_errores);
      expect(screen.queryByRole("heading", { name: M.tituloErrores })).toBeNull();
    });
  });

  describe("acciones por estado (P-11, CA-5)", () => {
    it.each([
      ["incierto", [M.verificar]],
      ["sin_respuesta", [M.consultarDeNuevo]],
      ["estado_desconocido", [M.consultarDeNuevo]],
      ["con_errores", [M.reenviar]],
      ["rechazado", [M.reenviar]],
      ["pendiente", []],
      ["subiendo", []],
      ["en_proceso", []],
      ["sin_errores", []],
      ["cancelado", []],
      ["requiere_no_domiciliados", []],
    ])("con permiso, %s ofrece exactamente %j", async (estado, esperados) => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado, numTicket: estado === "incierto" ? null : TICKET }) } });
      montar();
      await screen.findByText(M.estados[estado]!);
      expect(botones()).toEqual(esperados);
    });

    it.each(["incierto", "sin_respuesta", "estado_desconocido", "con_errores", "rechazado"])(
      "sin `sire.enviar` %s no ofrece ninguna acción",
      async (estado) => {
        instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado, sinCoincidenciaEn: "2026-12-08T15:00:00.000Z" }) } });
        montar({ puedeEnviar: false });
        await screen.findByText(M.estados[estado]!);
        expect(botones()).toEqual([]);
      },
    );

    it("incierto sin verificar: pide verificar antes de reenviar y no ofrece «Reenviar» (P-9, P-11)", async () => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: null }) } });
      montar();
      await screen.findByText(M.estados.incierto);
      expect(screen.getByText(M.verificarAntesDeReenviar)).toBeTruthy();
      expect(screen.queryByRole("button", { name: M.reenviar })).toBeNull();
    });

    it("U-4 · «Verificar» con varios envíos de ese nombre: tras el trabajo completado sigue `incierto` sin `sinCoincidenciaEn` y avisa «revísalo en el portal», sin «Reenviar»", async () => {
      const incierto = detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: null });
      const f = instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: incierto }, // siempre igual: la verificación no halló UN solo envío
        [VERIFICAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      const alReenviar = vi.fn();
      montar({ alReenviar });
      await screen.findByText(M.estados.incierto);
      expect(screen.queryByText(M.variosEnvios)).toBeNull(); // antes de verificar no se afirma nada
      await userEvent.setup().click(screen.getByRole("button", { name: M.verificar }));
      await screen.findByText(M.verificando);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());

      emitir(trabajoEnvio(30, "sire.ticket.consultar", "ejecutando")); // todavía consultando: nada que decir
      await vi.waitFor(() => expect(f.de(GET).length).toBeGreaterThanOrEqual(2)); // el evento hizo volver a pedir el detalle
      expect(screen.queryByText(M.variosEnvios)).toBeNull();
      expect(screen.getByText(M.verificando)).toBeTruthy();

      emitir(trabajoEnvio(30, "sire.ticket.consultar", "completado"));
      expect(await screen.findByText(M.variosEnvios)).toBeTruthy();
      expect(screen.queryByText(M.verificando)).toBeNull();
      expect(screen.queryByText(M.sinCoincidencia)).toBeNull();
      expect(screen.queryByRole("button", { name: M.reenviar })).toBeNull();
      expect(alReenviar).not.toHaveBeenCalled();
      // Se puede volver a verificar (p. ej. tras revisar el portal), pero no reenviar.
      expect((screen.getByRole("button", { name: M.verificar }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("U-4 · el aviso de «varios envíos» no sale si la verificación sí halló coincidencia (en_proceso) ni si halló «sin coincidencia» (Reenviar)", async () => {
      instalarFetchEnvios({
        [GET]: (_l, vez) =>
          vez === 1
            ? { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: null }) }
            : { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: "2026-12-08T15:00:00.000Z" }) },
        [VERIFICAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      montar();
      await screen.findByText(M.estados.incierto);
      await userEvent.setup().click(screen.getByRole("button", { name: M.verificar }));
      await screen.findByText(M.verificando);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
      emitir(trabajoEnvio(31, "sire.ticket.consultar", "completado"));
      expect(await screen.findByText(M.sinCoincidencia)).toBeTruthy();
      expect(screen.queryByText(M.variosEnvios)).toBeNull();
      expect(screen.getByRole("button", { name: M.reenviar })).toBeTruthy();
    });

    it("U-4 · un `incierto` recién cargado sin `sinCoincidenciaEn` (nadie verificó) sigue pidiendo verificar y no habla de varios envíos", async () => {
      instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: null }) } });
      montar();
      await screen.findByText(M.estados.incierto);
      expect(screen.getByText(M.verificarAntesDeReenviar)).toBeTruthy();
      expect(screen.queryByText(M.variosEnvios)).toBeNull();
    });

    it("incierto con `sinCoincidenciaEn` (verificado sin coincidencia): ofrece «Reenviar» y lo explica (D-4)", async () => {
      instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null, sinCoincidenciaEn: "2026-12-08T15:00:00.000Z" }) },
      });
      const alReenviar = vi.fn();
      montar({ alReenviar });
      await screen.findByText(M.estados.incierto);
      expect(screen.getByText(M.sinCoincidencia)).toBeTruthy();
      expect(screen.queryByText(M.verificarAntesDeReenviar)).toBeNull();
      await userEvent.setup().click(screen.getByRole("button", { name: M.reenviar }));
      expect(alReenviar).toHaveBeenCalledTimes(1);
    });

    it("«Reenviar» tras con_errores avisa a la página y no llama al servidor por sí mismo", async () => {
      const f = instalarFetchEnvios({ [GET]: { status: 200, cuerpo: detalleDe({ estado: "con_errores" }) } });
      const alReenviar = vi.fn();
      montar({ alReenviar });
      await screen.findByText(M.estados.con_errores);
      await userEvent.setup().click(screen.getByRole("button", { name: M.reenviar }));
      expect(alReenviar).toHaveBeenCalledTimes(1);
      expect(f.llamadas.filter((l) => l.method === "POST")).toHaveLength(0);
    });

    it("«Verificar en SUNAT»: POST …/verificar, avisa que consulta y no se puede pulsar dos veces (CA-5)", async () => {
      const f = instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null }) },
        [VERIFICAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      montar();
      await screen.findByText(M.estados.incierto);
      await userEvent.setup().dblClick(screen.getByRole("button", { name: M.verificar }));

      expect(await screen.findByText(M.verificando)).toBeTruthy();
      expect(f.de(VERIFICAR)).toHaveLength(1);
      expect(f.de(VERIFICAR)[0]!.headers["x-csrf-token"]).toBeTruthy();
      expect((screen.getByRole("button", { name: M.verificar }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("«Consultar de nuevo» (sin_respuesta) usa la misma ruta de verificar", async () => {
      const f = instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: detalleDe({ estado: "sin_respuesta" }) },
        [VERIFICAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      montar();
      await screen.findByText(M.estados.sin_respuesta);
      await userEvent.setup().click(screen.getByRole("button", { name: M.consultarDeNuevo }));
      expect(await screen.findByText(M.verificando)).toBeTruthy();
      expect(f.de(VERIFICAR)).toHaveLength(1);
    });

    it("tras verificar, el siguiente evento del trabajo actualiza el estado", async () => {
      instalarFetchEnvios({
        [GET]: (_l, vez) =>
          vez === 1
            ? { status: 200, cuerpo: detalleDe({ estado: "incierto", numTicket: null }) }
            : { status: 200, cuerpo: detalleDe({ estado: "en_proceso" }) },
        [VERIFICAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      montar();
      await screen.findByText(M.estados.incierto);
      await userEvent.setup().click(screen.getByRole("button", { name: M.verificar }));
      await screen.findByText(M.verificando);
      await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());

      emitir(trabajoEnvio(20, "sire.ticket.consultar", "completado"));
      expect(await screen.findByText(M.estados.en_proceso)).toBeTruthy();
      expect(screen.queryByText(M.verificando)).toBeNull();
      expect(screen.getByText(M.ticket(TICKET))).toBeTruthy();
    });

    it.each([
      [409, "estado_no_verificable", M.errores.estado_no_verificable!],
      [403, "permiso_denegado", M.sinPermiso],
      [404, "no_encontrado", M.noEncontrado],
      [500, "x", M.errorGeneral],
    ])("verificar %i %s: aviso y el botón vuelve a estar disponible", async (status, codigo, texto) => {
      instalarFetchEnvios({
        [GET]: { status: 200, cuerpo: detalleDe({ estado: "sin_respuesta" }) },
        [VERIFICAR]: { status, cuerpo: { codigo } },
      });
      montar();
      await screen.findByText(M.estados.sin_respuesta);
      await userEvent.setup().click(screen.getByRole("button", { name: M.consultarDeNuevo }));

      expect((await screen.findByRole("alert")).textContent).toBe(texto);
      expect(screen.queryByText(M.verificando)).toBeNull();
      expect((screen.getByRole("button", { name: M.consultarDeNuevo }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("la lista de errores hostil de SUNAT se muestra como texto (R-8)", async () => {
    instalarFetchEnvios({
      [GET]: { status: 200, cuerpo: detalleDe({ estado: "con_errores", errores: [errorSunat({ mensaje: TEXTO_HOSTIL })] }) },
    });
    montar();
    await screen.findByText(M.estados.con_errores);
    expect(document.querySelector("img")).toBeNull();
    expect(within(document.body).getByText(M.error("1024", TEXTO_HOSTIL))).toBeTruthy();
  });
});
