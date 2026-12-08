import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrabajoVista } from "@contapp/shared";
import { reiniciarSesion } from "../../lib/sesion";
import type { OpcionesSeguimiento } from "../../lib/trabajos";
import {
  BASE,
  CLIENTE_ID,
  CONFIRMACION_ID,
  ENVIO_ID,
  JOB_ID,
  MENSAJES_ENVIO as M,
  PERIODO,
  RUTA_ESCRITURA_SIRE,
  detalleDe,
  instalarFetchEnvios,
  preparacionDe,
  trabajoEnvio,
  versionEnviable,
} from "../../pruebas/envios";
import { SeccionEnvio } from "./seccion-envio";

// Envío a SUNAT dentro de la pantalla del archivo (spec 032, T12; R-4, D-13, U-1, U-2, CA-1, CA-9). Se prueba la unión: qué
// botones se ofrecen según el envío activo, el permiso y la bandera del estudio, y el historial del periodo. El servidor
// decide todo lo demás; el detalle y el modal tienen sus propias pruebas.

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

// Textos propios de la sección (literales, no importados del código de producción).
const TITULO_HISTORIAL = "Envíos de este periodo";
const PERIODO_ENVIADO = "El periodo ya se envió a SUNAT: reábrelo si necesitas corregirlo.";

const LISTA = `GET ${BASE}`;
const DETALLE = `GET ${BASE}/${ENVIO_ID}`;
const BANDERA = `GET ${RUTA_ESCRITURA_SIRE}`;
const PREPARAR = `POST ${BASE}/preparar`;
const CONFIRMAR = `POST ${BASE}/confirmar`;

const envio = (parcial: Record<string, unknown> = {}) => detalleDe(parcial);

function montar(
  o: {
    puedeEnviar?: boolean;
    estadoPeriodo?: "abierto" | "revisado" | "generado" | "enviado";
    sinCambios?: boolean;
    version?: ReturnType<typeof versionEnviable> | null;
  } = {},
) {
  const alCambio = vi.fn();
  render(
    <SeccionEnvio
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      libro="compras"
      puedeEnviar={o.puedeEnviar ?? true}
      estadoPeriodo={o.estadoPeriodo ?? "generado"}
      version={o.version === undefined ? versionEnviable() : o.version}
      sinCambios={o.sinCambios ?? false}
      alCambio={alCambio}
    />,
  );
  return { alCambio };
}

const nombres = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("SeccionEnvio (spec 032 T12)", () => {
  beforeEach(() => {
    seguimiento.opciones = null;
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sin envíos y con sire.enviar y la escritura encendida: ofrece «Enviar a SUNAT»", async () => {
    instalarFetchEnvios({ [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } });
    montar();
    expect(await screen.findByRole("button", { name: M.enviar })).toBeTruthy();
    expect(nombres()).toEqual([M.enviar]);
  });

  it("con la propuesta sin cambios y el periodo generado suma «Aceptar propuesta» (CA-9)", async () => {
    instalarFetchEnvios({ [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } });
    montar({ sinCambios: true });
    await screen.findByRole("button", { name: M.enviar });
    expect(nombres()).toEqual([M.enviar, M.aceptar]);
  });

  it("sin sire.enviar y sin envíos no se dibuja nada ni se pide la bandera", async () => {
    const f = instalarFetchEnvios({ [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } });
    const { alCambio } = montar({ puedeEnviar: false });
    await vi.waitFor(() => expect(f.de(LISTA)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(f.de(BANDERA)).toHaveLength(0);
    expect(alCambio).not.toHaveBeenCalled();
  });

  it("con la escritura apagada no hay botón, pero el envío activo se sigue viendo (R-4)", async () => {
    instalarFetchEnvios({
      [LISTA]: { status: 200, cuerpo: [envio({ estado: "con_errores", codEstadoSunat: "03" })] },
      [DETALLE]: { status: 200, cuerpo: envio({ estado: "con_errores", codEstadoSunat: "03" }) },
      [BANDERA]: { status: 200, cuerpo: { habilitada: false } },
    });
    montar();
    expect(await screen.findByText(M.estados.con_errores)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("button", { name: M.reenviar })).toBeNull();
  });

  it("D-13: con errores se ofrece un solo «Reenviar a SUNAT» (el del botón, no uno repetido en el estado)", async () => {
    instalarFetchEnvios({
      [LISTA]: { status: 200, cuerpo: [envio({ estado: "con_errores", codEstadoSunat: "03" })] },
      [DETALLE]: { status: 200, cuerpo: envio({ estado: "con_errores", codEstadoSunat: "03" }) },
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
    });
    montar();
    await screen.findByText(M.estados.con_errores);
    await screen.findByRole("button", { name: M.reenviar });
    expect(screen.getAllByRole("button", { name: M.reenviar })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: M.enviar })).toBeNull();
  });

  it("U-1 y U-2: tras «sin errores» no se reenvía; se ofrece solo «Registrar preliminar» y el aviso del periodo enviado", async () => {
    instalarFetchEnvios({
      [LISTA]: { status: 200, cuerpo: [envio({ estado: "sin_errores", codEstadoSunat: "04" })] },
      [DETALLE]: { status: 200, cuerpo: envio({ estado: "sin_errores", codEstadoSunat: "04" }) },
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
    });
    montar({ estadoPeriodo: "enviado" });
    await screen.findByText(M.estados.sin_errores);
    await screen.findByRole("button", { name: M.preliminar });
    expect(nombres()).toEqual([M.preliminar]);
    expect((screen.getByRole("button", { name: M.preliminar }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(PERIODO_ENVIADO)).toBeTruthy();
  });

  it("un envío en curso no ofrece enviar ni reenviar; un incierto sin verificar pide verificar (D-4)", async () => {
    instalarFetchEnvios({
      [LISTA]: { status: 200, cuerpo: [envio({ estado: "incierto", numTicket: null })] },
      [DETALLE]: { status: 200, cuerpo: envio({ estado: "incierto", numTicket: null }) },
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
    });
    montar();
    await screen.findByText(M.estados.incierto);
    await new Promise((r) => setTimeout(r, 30));
    expect(nombres()).toEqual([M.verificar]);
  });

  it("F-1 · CA-5, D-13: «Verificar» sin coincidencia deja `incierto` con `sinCoincidenciaEn` y aparece «Reenviar a SUNAT» sin recargar", async () => {
    const SIN_VERIFICAR = envio({ estado: "incierto", numTicket: null, sinCoincidenciaEn: null });
    const VERIFICADO = envio({ estado: "incierto", numTicket: null, sinCoincidenciaEn: "2026-12-08T15:00:00.000Z" });
    let verificado = false;
    instalarFetchEnvios({
      [LISTA]: () => ({ status: 200, cuerpo: [verificado ? VERIFICADO : SIN_VERIFICAR] }),
      [DETALLE]: () => ({ status: 200, cuerpo: verificado ? VERIFICADO : SIN_VERIFICAR }),
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
      [`POST ${BASE}/${ENVIO_ID}/verificar`]: () => {
        verificado = true;
        return { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } };
      },
    });
    montar();
    await userEvent.setup().click(await screen.findByRole("button", { name: M.verificar }));
    await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
    seguimiento.opciones?.alEvento(trabajoEnvio(20, "sire.ticket.consultar", "completado") as unknown as TrabajoVista);

    expect(await screen.findByText(M.sinCoincidencia)).toBeTruthy();
    expect(await screen.findByRole("button", { name: M.reenviar })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: M.reenviar })).toHaveLength(1);
  });

  it("el historial lista los envíos del periodo, el más reciente primero", async () => {
    const viejo = envio({ id: "00000000-0000-4000-8000-0000000000e2", estado: "rechazado", numTicket: null, creadoEn: "2026-12-01T10:00:00.000Z" });
    const nuevo = envio({ estado: "con_errores", creadoEn: "2026-12-08T10:00:00.000Z" });
    instalarFetchEnvios({
      [LISTA]: { status: 200, cuerpo: [viejo, nuevo] },
      [DETALLE]: { status: 200, cuerpo: nuevo },
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
    });
    montar();
    const historial = (await screen.findByRole("heading", { name: TITULO_HISTORIAL })).parentElement!;
    const items = within(historial).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain(`Reemplazo de la propuesta · ${M.estados.con_errores}`);
    expect(items[1]!.textContent).toContain(`Reemplazo de la propuesta · ${M.estados.rechazado}`);
  });

  it("si el historial no se puede leer (404) la sección calla", async () => {
    instalarFetchEnvios({ [LISTA]: { status: 404, cuerpo: { codigo: "no_encontrado" } }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } });
    montar();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("flujo feliz: enviar, escribir el periodo y confirmar vuelve a leer el historial y avisa a la página (CA-1)", async () => {
    const f = instalarFetchEnvios({
      [LISTA]: (_l, vez) =>
        vez === 1
          ? { status: 200, cuerpo: [] }
          : { status: 200, cuerpo: [envio({ estado: "pendiente", numTicket: null, codEstadoSunat: null })] },
      [DETALLE]: { status: 200, cuerpo: envio({ estado: "pendiente", numTicket: null, codEstadoSunat: null }) },
      [BANDERA]: { status: 200, cuerpo: { habilitada: true } },
      [PREPARAR]: { status: 200, cuerpo: preparacionDe() },
      [CONFIRMAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
    });
    const { alCambio } = montar();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: M.enviar }));
    const d = await screen.findByRole("dialog", { name: M.tituloConfirmar });
    await user.type(within(d).getByLabelText(M.etiquetaPeriodo), PERIODO);
    await user.click(within(d).getByRole("button", { name: M.confirmar }));

    expect(await screen.findByText(M.estados.pendiente)).toBeTruthy();
    expect(f.de(LISTA)).toHaveLength(2);
    expect(f.de(CONFIRMAR)[0]!.body).toEqual({ confirmacionId: CONFIRMACION_ID, sha256Zip: "d".repeat(64), periodoEscrito: PERIODO });
    expect(alCambio).toHaveBeenCalledTimes(1);
    // Con un envío en curso ya no se ofrece enviar de nuevo.
    expect(screen.queryByRole("button", { name: M.enviar })).toBeNull();
  });
});
