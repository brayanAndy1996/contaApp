import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../lib/ventas";
import {
  BASE,
  CLIENTE_ID,
  PERIODO,
  TEXTOS_059 as T,
  TEXTOS_059B,
  V290,
  instalarFetchVentas,
} from "../../pruebas/ventas";
import { ExcluirVenta } from "./excluir-venta";

// Spec 059a (R-1, R-2, R-3, R-5; CA-3): diálogo de «Excluir». Avisa del salto ante SUNAT y de las anuladas (059b, P-5:
// con «Poner en 0.00») y pide un motivo de 1 a 200 caracteres en una línea y con algo visible.

const POST = `POST ${BASE}/${V290.id}/excluir`;

function montar(extra: { alPonerEnCero?: () => void } = {}) {
  const f = instalarFetchVentas({
    extra: {
      [POST]: {
        status: 200,
        cuerpo: {
          ...V290,
          exclusion: {
            motivo: "x",
            por: "00000000-0000-4000-8000-0000000000a1",
            en: "2026-11-05T15:30:00.000Z",
          },
        },
      },
    },
  });
  const alTerminar = vi.fn();
  render(
    <ExcluirVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      ventaId={V290.id}
      clave="B001-290"
      alTerminar={alTerminar}
      alCancelar={vi.fn()}
      {...extra}
    />,
  );
  return { f, alTerminar, usuario: userEvent.setup() };
}

async function enviar(motivo: string) {
  const m = montar();
  const campo = screen.getByLabelText(M.motivoExclusion);
  if (motivo !== "") {
    await m.usuario.click(campo);
    await m.usuario.paste(motivo);
  }
  await m.usuario.click(screen.getByRole("button", { name: M.confirmar }));
  return m;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("<ExcluirVenta /> · avisos del diálogo (059a)", () => {
  it("avisa del salto en la numeración y, aparte, de que una anulada va en 0.00", () => {
    montar();
    expect(screen.getByText(T.avisoSalto)).toBeTruthy();
    expect(screen.getByText(T.avisoAnulada)).toBeTruthy();
  });

  // Spec 059b (P-5): sustituye a «las anuladas llevan solo aviso» (059a, sin el botón): P-5 ya está aprobada y el diálogo
  // ofrece «Poner en 0.00» junto al aviso. La pantalla lo pasa con `alPonerEnCero`; el 0.00 se confirma en otro diálogo.
  it("059b: junto al aviso de anuladas ofrece «Poner en 0.00», que avisa a la pantalla sin excluir ni pedir motivo", async () => {
    const alPonerEnCero = vi.fn();
    const { f, alTerminar, usuario } = montar({ alPonerEnCero });
    await usuario.click(screen.getByRole("button", { name: TEXTOS_059B.cero }));
    expect(alPonerEnCero).toHaveBeenCalledTimes(1);
    expect(alTerminar).not.toHaveBeenCalled();
    expect(f.de(POST)).toHaveLength(0);
    expect(screen.queryByText(T.motivoInvalido)).toBeNull();
  });
});

describe("<ExcluirVenta /> · motivo (CA-3)", () => {
  it.each([
    ["vacío", ""],
    ["solo espacios", "   "],
    ["de ancho cero", "\u200B\u200B\u200D"],
    ["braille vacío", "\u2800\u2800"],
    ["relleno hangul", "\u3164"],
    ["de 201 caracteres", "x".repeat(201)],
  ])("error: un motivo %s no se envía y se explica", async (_caso, motivo) => {
    const { f, alTerminar } = await enviar(motivo);
    expect(await screen.findByText(T.motivoInvalido)).toBeTruthy();
    expect(f.de(POST)).toHaveLength(0);
    expect(alTerminar).not.toHaveBeenCalled();
  });

  it("feliz: un motivo de 200 caracteres se envía recortado", async () => {
    const motivo = "x".repeat(200);
    const { f, alTerminar } = await enviar(`  ${motivo}  `);
    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalledTimes(1));
    expect(f.de(POST)[0]!.body).toEqual({ motivo });
  });
});
