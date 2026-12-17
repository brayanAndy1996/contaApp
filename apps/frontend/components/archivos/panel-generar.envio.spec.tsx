import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import type { OpcionesSeguimiento } from "../../lib/trabajos";
import { CLIENTE_ID, MENSAJES_ARCHIVO as M, PERIODO, instalarFetchArchivos, previoDe, versionDe } from "../../pruebas/archivos";
import { PanelGenerar } from "./panel-generar";

// «Envío a SUNAT» dentro del panel «Generar archivo» (spec 032, T12; R-4, CA-1, U-1). El botón solo aparece con `sire.enviar`
// y la escritura del estudio encendida; el periodo `enviado` no se vuelve a generar. Los textos son literales.

vi.mock("../../lib/trabajos", async (original) => {
  const real = await original<typeof import("../../lib/trabajos")>();
  return {
    ...real,
    seguirTrabajos: vi.fn(async (o: OpcionesSeguimiento) => {
      await new Promise<void>((resolver) => o.senal.addEventListener("abort", () => resolver(), { once: true }));
    }),
  };
});

const ENVIOS = `/api/clientes/${CLIENTE_ID}/periodos/${PERIODO}/compras/envios`;
const LISTA = `GET ${ENVIOS}`;
const BANDERA = "GET /api/acceso/escritura-sire";

function montar(o: { puedeEnviar?: boolean } = {}) {
  render(
    <PanelGenerar clienteId={CLIENTE_ID} periodo={PERIODO} libro="compras" puedeVer puedeGenerar puedeEnviar={o.puedeEnviar} />,
  );
}
const abrir = async () => {
  await userEvent.setup().click(screen.getByRole("button", { name: M.abrir }));
  return screen.findByRole("complementary", { name: M.titulo });
};

describe("PanelGenerar · envío a SUNAT (spec 032 T12)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("con sire.enviar y la escritura encendida ofrece «Enviar a SUNAT» con la versión vigente", async () => {
    instalarFetchArchivos({
      previo: () => ({ status: 200, cuerpo: previoDe({ estado: { estado: "generado", por: null, autor: null, en: null } }) }),
      versiones: () => ({ status: 200, cuerpo: [versionDe(1)] }),
      extra: { [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } },
    });
    montar({ puedeEnviar: true });
    const panel = await abrir();
    const boton = await within(panel).findByRole("button", { name: "Enviar a SUNAT" });
    expect((boton as HTMLButtonElement).disabled).toBe(false);
    expect(within(panel).getByRole("region", { name: "Envío a SUNAT" })).toBeTruthy();
  });

  it("sin sire.enviar no hay botón de envío y no se pide la bandera", async () => {
    const f = instalarFetchArchivos({
      versiones: () => ({ status: 200, cuerpo: [versionDe(1)] }),
      extra: { [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } },
    });
    montar({ puedeEnviar: false });
    const panel = await abrir();
    await within(panel).findByText(M.generable);
    await new Promise((r) => setTimeout(r, 30));
    expect(within(panel).queryByRole("button", { name: /SUNAT/ })).toBeNull();
    expect(f.de(BANDERA)).toHaveLength(0);
  });

  it("U-1: con el periodo enviado «Generar» queda deshabilitado", async () => {
    instalarFetchArchivos({
      previo: () => ({ status: 200, cuerpo: previoDe({ estado: { estado: "enviado", por: null, autor: null, en: null } }) }),
      versiones: () => ({ status: 200, cuerpo: [versionDe(1)] }),
      extra: { [LISTA]: { status: 200, cuerpo: [] }, [BANDERA]: { status: 200, cuerpo: { habilitada: true } } },
    });
    montar({ puedeEnviar: true });
    const panel = await abrir();
    const generar = await within(panel).findByRole("button", { name: M.generar });
    expect((generar as HTMLButtonElement).disabled).toBe(true);
  });

  it("si el panel se abre sin la API de envíos (404) todo lo demás sigue funcionando", async () => {
    instalarFetchArchivos({ extra: { [LISTA]: { status: 404, cuerpo: { codigo: "no_encontrado" } } } });
    montar({ puedeEnviar: true });
    const panel = await abrir();
    expect(await within(panel).findByText(M.generable)).toBeTruthy();
    expect(within(panel).queryByRole("alert")).toBeNull();
  });
});
