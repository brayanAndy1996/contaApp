import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  BASE_VENTAS,
  CLIENTE_ID,
  CONFIRMACION_ID,
  ENVIO_ID,
  JOB_ID,
  MENSAJES_ENVIO as M,
  PERIODO,
  SHA_ZIP,
  VERSION_ID,
  instalarFetchEnvios,
  preparacionDe,
  versionEnviable,
} from "../../pruebas/envios";
import { BotonEnviar } from "./boton-enviar";

// Botón «Enviar a SUNAT» (spec 032, T6; R-1, R-4, R-5, CA-1, CA-2, CA-3, CA-9). Ocultar el botón es comodidad: el
// backend vuelve a validar (RNF-007). Contrato:
// <BotonEnviar clienteId periodo libro version periodoGenerado puedeEnviar escrituraHabilitada operacion? reenvio? alEnviado? />
//  - `puedeEnviar` = permiso `sire.enviar`; `escrituraHabilitada` = bandera del estudio encendida (R-4). Si cualquiera es
//    falso NO se dibuja nada (sin botón ni aviso).
//  - `version` = la vigente de `archivo_generado` ({id, provisional, sha256Zip}) o null si aún no hay; `periodoGenerado` = el
//    periodo está en estado `generado` (R-1). Sin versión, provisional o periodo no generado: botón deshabilitado con el motivo.
//  - `operacion` = "reemplazar" (por omisión) | "aceptar" | "preliminar" (P-7): cambia la etiqueta y el cuerpo de `preparar`.
//  - `reenvio` (D-13, T9b): etiqueta «Reenviar a SUNAT» en lugar de «Enviar a SUNAT»; mismo flujo `preparar` → `confirmar` con operación
//    `reemplazar` (el backend decide si procede: envio_en_curso, periodo_no_generado…). No cambia los motivos de deshabilitado ni quién lo ve.
//  - Al pulsar: POST …/envios/preparar {versionId, operacion}; con el 200 abre el modal de `ConfirmarEnvio`; `alEnviado(envioId)`
//    se llama con el 202 de `confirmar` y el modal se cierra.

const PREPARAR = `POST ${BASE}/preparar`;
const CONFIRMAR = `POST ${BASE}/confirmar`;

function montar(
  o: {
    puedeEnviar?: boolean;
    escrituraHabilitada?: boolean;
    version?: ReturnType<typeof versionEnviable> | null;
    periodoGenerado?: boolean;
    libro?: "compras" | "ventas";
    operacion?: "reemplazar" | "aceptar" | "preliminar";
    reenvio?: boolean;
  } = {},
) {
  const alEnviado = vi.fn();
  const r = render(
    <BotonEnviar
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      libro={o.libro ?? "compras"}
      version={o.version === undefined ? versionEnviable() : o.version}
      periodoGenerado={o.periodoGenerado ?? true}
      puedeEnviar={o.puedeEnviar ?? true}
      escrituraHabilitada={o.escrituraHabilitada ?? true}
      operacion={o.operacion}
      reenvio={o.reenvio}
      alEnviado={alEnviado}
    />,
  );
  return { alEnviado, ...r };
}

const boton = (nombre: string = M.enviar) => screen.getByRole("button", { name: nombre }) as HTMLButtonElement;

describe("BotonEnviar (spec 032 T6)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sin el permiso `sire.enviar` no se dibuja nada (R-4, CA-2)", () => {
    instalarFetchEnvios();
    const { container } = montar({ puedeEnviar: false });
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("con el interruptor apagado no hay botón ni aviso (R-4, CA-3)", () => {
    instalarFetchEnvios();
    const { container } = montar({ escrituraHabilitada: false });
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["sin versión generada", { version: null }, M.sinVersion],
    ["versión provisional", { version: versionEnviable({ provisional: true }) }, M.versionProvisional],
    ["periodo no generado", { periodoGenerado: false }, M.periodoNoGenerado],
  ])("%s: botón deshabilitado con su motivo y sin llamar al servidor (R-1)", async (_n, o, motivo) => {
    const f = instalarFetchEnvios();
    montar(o);
    expect(boton().disabled).toBe(true);
    expect(screen.getByText(motivo)).toBeTruthy();
    await userEvent.setup().click(boton());
    expect(f.llamadas.filter((l) => l.method === "POST")).toHaveLength(0);
  });

  it("feliz: «Enviar a SUNAT» prepara con {versionId, operacion} y abre el modal con el resumen (CA-1, R-5)", async () => {
    const f = instalarFetchEnvios({ [PREPARAR]: { status: 200, cuerpo: preparacionDe() } });
    montar();
    await userEvent.setup().click(boton());

    const d = await screen.findByRole("dialog", { name: M.tituloConfirmar });
    expect(within(d).getByText("Estudio Sintético SAC")).toBeTruthy();
    expect(f.de(PREPARAR)).toHaveLength(1);
    // El cuerpo es exactamente el de `prepararEnvioSchema`: ni cliente, ni periodo, ni libro, ni SHA.
    expect(f.de(PREPARAR)[0]!.body).toEqual({ versionId: VERSION_ID, operacion: "reemplazar" });
    expect(f.de(PREPARAR)[0]!.headers["x-csrf-token"]).toBeTruthy();
    expect(f.de(CONFIRMAR)).toHaveLength(0);
  });

  it("ventas: prepara contra la ruta de ventas", async () => {
    const ruta = `POST ${BASE_VENTAS}/preparar`;
    const f = instalarFetchEnvios({
      [ruta]: { status: 200, cuerpo: preparacionDe({ resumen: { ...preparacionDe().resumen, libro: "ventas" } }) },
    });
    montar({ libro: "ventas" });
    await userEvent.setup().click(boton());
    await screen.findByRole("dialog", { name: M.tituloConfirmar });
    expect(f.de(ruta)).toHaveLength(1);
  });

  it.each([
    ["aceptar", M.aceptar],
    ["preliminar", M.preliminar],
  ] as const)("operación %s: su propia etiqueta y su operación en el cuerpo (CA-9)", async (operacion, etiqueta) => {
    const f = instalarFetchEnvios({
      [PREPARAR]: { status: 200, cuerpo: preparacionDe({ resumen: { ...preparacionDe().resumen, operacion } }) },
    });
    montar({ operacion });
    expect(screen.queryByRole("button", { name: M.enviar })).toBeNull();
    await userEvent.setup().click(boton(etiqueta));

    await screen.findByRole("dialog");
    expect(f.de(PREPARAR)[0]!.body).toEqual({ versionId: VERSION_ID, operacion });
  });

  describe("D-13 · modo `reenvio`: «Reenviar a SUNAT»", () => {
    it("la etiqueta es «Reenviar a SUNAT» y no hay «Enviar a SUNAT»", () => {
      instalarFetchEnvios();
      montar({ reenvio: true });
      expect(boton(M.reenviar).textContent).toBe("Reenviar a SUNAT");
      expect(screen.queryByRole("button", { name: M.enviar })).toBeNull();
    });

    it("sin `reenvio` (o `reenvio: false`) sigue siendo «Enviar a SUNAT»", () => {
      instalarFetchEnvios();
      montar({ reenvio: false });
      expect(boton().textContent).toBe(M.enviar);
      expect(screen.queryByRole("button", { name: M.reenviar })).toBeNull();
    });

    it("mismo flujo: prepara con {versionId, operacion: reemplazar}, abre el modal y confirma avisando con el envioId", async () => {
      const f = instalarFetchEnvios({
        [PREPARAR]: { status: 200, cuerpo: preparacionDe() },
        [CONFIRMAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
      });
      const { alEnviado } = montar({ reenvio: true });
      const user = userEvent.setup();
      await user.click(boton(M.reenviar));
      const d = await screen.findByRole("dialog", { name: M.tituloConfirmar });
      expect(f.de(PREPARAR)[0]!.body).toEqual({ versionId: VERSION_ID, operacion: "reemplazar" });
      await user.type(within(d).getByLabelText(M.etiquetaPeriodo), PERIODO);
      await user.click(within(d).getByRole("button", { name: M.confirmar }));
      await vi.waitFor(() => expect(alEnviado).toHaveBeenCalledWith(ENVIO_ID));
      expect(f.de(CONFIRMAR)[0]!.body).toEqual({ confirmacionId: CONFIRMACION_ID, sha256Zip: SHA_ZIP, periodoEscrito: PERIODO });
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("ventas: reenvía por la ruta de ventas", async () => {
      const ruta = `POST ${BASE_VENTAS}/preparar`;
      const f = instalarFetchEnvios({
        [ruta]: { status: 200, cuerpo: preparacionDe({ resumen: { ...preparacionDe().resumen, libro: "ventas" } }) },
      });
      montar({ libro: "ventas", reenvio: true });
      await userEvent.setup().click(boton(M.reenviar));
      await screen.findByRole("dialog", { name: M.tituloConfirmar });
      expect(f.de(ruta)).toHaveLength(1);
    });

    it.each([
      ["sin el permiso `sire.enviar`", { puedeEnviar: false }],
      ["con el interruptor apagado", { escrituraHabilitada: false }],
    ])("%s no se dibuja nada (igual que el botón de enviar)", (_n, o) => {
      instalarFetchEnvios();
      const { container } = montar({ reenvio: true, ...o });
      expect(container.textContent).toBe("");
      expect(screen.queryByRole("button")).toBeNull();
    });

    it.each([
      ["sin versión generada", { version: null }, M.sinVersion],
      ["versión provisional", { version: versionEnviable({ provisional: true }) }, M.versionProvisional],
      ["periodo no generado", { periodoGenerado: false }, M.periodoNoGenerado],
    ])("%s: deshabilitado con su motivo y sin llamar al servidor", async (_n, o, motivo) => {
      const f = instalarFetchEnvios();
      montar({ reenvio: true, ...o });
      expect(boton(M.reenviar).disabled).toBe(true);
      expect(screen.getByText(motivo)).toBeTruthy();
      await userEvent.setup().click(boton(M.reenviar));
      expect(f.llamadas.filter((l) => l.method === "POST")).toHaveLength(0);
    });

    it("doble clic: un solo `preparar`", async () => {
      const f = instalarFetchEnvios({ [PREPARAR]: { status: 200, cuerpo: preparacionDe() } });
      montar({ reenvio: true });
      await userEvent.setup().dblClick(boton(M.reenviar));
      await screen.findByRole("dialog", { name: M.tituloConfirmar });
      expect(f.de(PREPARAR)).toHaveLength(1);
    });

    it.each(["envio_en_curso", "periodo_no_generado", "version_no_vigente"])("409 %s al preparar el reenvío: aviso con su texto, sin modal, y el botón sigue disponible", async (codigo) => {
      instalarFetchEnvios({ [PREPARAR]: { status: 409, cuerpo: { codigo } } });
      montar({ reenvio: true });
      await userEvent.setup().click(boton(M.reenviar));
      expect((await screen.findByRole("alert")).textContent).toBe(M.errores[codigo]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(boton(M.reenviar).disabled).toBe(false);
    });
  });

  it("doble clic: un solo `preparar` (CA-8)", async () => {
    const f = instalarFetchEnvios({ [PREPARAR]: { status: 200, cuerpo: preparacionDe() } });
    montar();
    await userEvent.setup().dblClick(boton());

    await screen.findByRole("dialog", { name: M.tituloConfirmar });
    expect(f.de(PREPARAR)).toHaveLength(1);
  });

  it.each(Object.keys(M.errores).filter((c) => !["sha256_distinto", "periodo_escrito_distinto", "confirmacion_vencida", "confirmacion_ajena", "confirmacion_usada", "estado_no_verificable"].includes(c)))(
    "409 %s al preparar: aviso con su texto, sin modal",
    async (codigo) => {
      instalarFetchEnvios({ [PREPARAR]: { status: 409, cuerpo: { codigo } } });
      montar();
      await userEvent.setup().click(boton());

      expect((await screen.findByRole("alert")).textContent).toBe(M.errores[codigo]);
      expect(screen.queryByRole("dialog")).toBeNull();
      // Tras el error el botón vuelve a estar disponible.
      expect(boton().disabled).toBe(false);
    },
  );

  it.each([
    [403, M.sinPermiso],
    [404, M.noEncontrado],
    [500, M.errorGeneral],
  ])("%i al preparar: aviso genérico sin revelar el cuerpo", async (status, texto) => {
    instalarFetchEnvios({ [PREPARAR]: { status, cuerpo: { codigo: "otro", detalle: "stack canario-secreto" } } });
    montar();
    await userEvent.setup().click(boton());

    expect((await screen.findByRole("alert")).textContent).toBe(texto);
    expect(document.body.textContent).not.toContain("canario-secreto");
  });

  it("respuesta de `preparar` inválida (sin confirmacionId): error general y sin modal", async () => {
    instalarFetchEnvios({ [PREPARAR]: { status: 200, cuerpo: { resumen: preparacionDe().resumen } } });
    montar();
    await userEvent.setup().click(boton());

    expect((await screen.findByRole("alert")).textContent).toBe(M.errorGeneral);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("flujo completo: preparar, escribir el periodo y confirmar avisa con el envioId y cierra el modal (CA-1)", async () => {
    const f = instalarFetchEnvios({
      [PREPARAR]: { status: 200, cuerpo: preparacionDe() },
      [CONFIRMAR]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
    });
    const { alEnviado } = montar();
    const user = userEvent.setup();
    await user.click(boton());
    const d = await screen.findByRole("dialog", { name: M.tituloConfirmar });
    await user.type(within(d).getByLabelText(M.etiquetaPeriodo), PERIODO);
    await user.click(within(d).getByRole("button", { name: M.confirmar }));

    await vi.waitFor(() => expect(alEnviado).toHaveBeenCalledWith(ENVIO_ID));
    expect(f.de(CONFIRMAR)[0]!.body).toEqual({ confirmacionId: CONFIRMACION_ID, sha256Zip: SHA_ZIP, periodoEscrito: PERIODO });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("cancelar el modal lo cierra, no confirma y deja volver a preparar con una confirmación nueva", async () => {
    const f = instalarFetchEnvios({ [PREPARAR]: { status: 200, cuerpo: preparacionDe() } });
    const { alEnviado } = montar();
    const user = userEvent.setup();
    await user.click(boton());
    const d = await screen.findByRole("dialog", { name: M.tituloConfirmar });
    await user.click(within(d).getByRole("button", { name: M.cancelar }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.de(CONFIRMAR)).toHaveLength(0);
    expect(alEnviado).not.toHaveBeenCalled();
    await user.click(boton());
    await screen.findByRole("dialog", { name: M.tituloConfirmar });
    expect(f.de(PREPARAR)).toHaveLength(2);
  });
});
