import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { MENSAJES_ACCESO, asentar, rutaSesion } from "../../pruebas/acceso";
import { TEXTO_HOSTIL } from "../../pruebas/compras";
import { instalarFetchFalso, type Manejador } from "../../pruebas/soporte";
import { EliminarCliente } from "./eliminar-cliente";

// Spec 037 · T6 (rojo; CA-12, D-1). Modal de eliminación definitiva de un cliente archivado.
// Contrato (T12), `components/clientes/eliminar-cliente.tsx`:
//   <EliminarCliente cliente={{id, ruc, razonSocial}} onSolicitada={(e: EliminacionClienteDto) => void} />
//   - Muestra el botón «Eliminar definitivamente». Quién lo ve (solo el Dueño, cliente archivado, sin eliminación pendiente) lo decide
//     la página; el componente solo abre el modal. Al pulsarlo se abre un `role="alertdialog"` con la razón social y el RUC como texto, el aviso
//     del plazo («7 días»), un campo con etiqueta que contiene «RUC» y los botones «Confirmar eliminación» y «Cancelar».
//   - «Confirmar eliminación» está deshabilitado hasta que el campo valga EXACTAMENTE el RUC del cliente (sin recortar espacios).
//   - Al confirmar: POST /api/clientes/:id/eliminacion con cuerpo exacto {ruc} → 200 `{solicitadaEn, purgaEn}` (ISO). Llama
//     `onSolicitada(dto)` una sola vez y cierra el modal. Un doble clic envía una sola petición.
//   - Errores (el modal sigue abierto, el texto es el de la pantalla, nunca el código ni texto del servidor; `role="alert"`):
//     422 {codigo:"ruc_no_coincide"} → «El RUC no coincide con el del cliente.»
//     409 {codigo:"cliente_no_archivado"} → «Solo se puede eliminar un cliente archivado.»
//     403 → «No tienes permiso para realizar esta acción.»  ·  otro → «Ocurrió un error. Inténtalo de nuevo.»
//   - «Cancelar» cierra sin enviar nada; al reabrir el campo está vacío.

const CLIENTE = { id: "c-1", ruc: "20100000001", razonSocial: "Alfa SAC" };
const RUTA = "POST /api/clientes/c-1/eliminacion";
const OK = { solicitadaEn: "2026-11-29T08:00:00.000Z", purgaEn: "2026-12-06T08:00:00.000Z" };

const MENSAJES = {
  noCoincide: "El RUC no coincide con el del cliente.",
  noArchivado: "Solo se puede eliminar un cliente archivado.",
  generico: "Ocurrió un error. Inténtalo de nuevo.",
} as const;

function rutas(eliminacion?: Manejador): Record<string, Manejador> {
  return { ...rutaSesion(), ...(eliminacion ? { [RUTA]: eliminacion } : {}) };
}

async function abrir(onSolicitada = vi.fn(), cliente = CLIENTE) {
  const usuario = userEvent.setup();
  render(<EliminarCliente cliente={cliente} onSolicitada={onSolicitada} />);
  await usuario.click(screen.getByRole("button", { name: "Eliminar definitivamente" }));
  const dialogo = await screen.findByRole("alertdialog");
  return { usuario, dialogo, onSolicitada };
}

const confirmar = (dialogo: HTMLElement) => within(dialogo).getByRole("button", { name: "Confirmar eliminación" });
const campo = (dialogo: HTMLElement) => within(dialogo).getByLabelText(/RUC/) as HTMLInputElement;

describe("EliminarCliente", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("al inicio solo hay el botón «Eliminar definitivamente»; sin modal ni peticiones", async () => {
    const f = instalarFetchFalso(rutas());
    render(<EliminarCliente cliente={CLIENTE} onSolicitada={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Eliminar definitivamente" })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await asentar();
    expect(f.llamadas).toHaveLength(0);
  });

  it("el modal muestra la razón social, el RUC y el plazo de 7 días; confirmar está deshabilitado", async () => {
    const f = instalarFetchFalso(rutas());
    const { dialogo } = await abrir();
    expect(dialogo.textContent).toContain("Alfa SAC");
    expect(dialogo.textContent).toContain("20100000001");
    expect(dialogo.textContent).toMatch(/7 días/);
    expect(campo(dialogo).value).toBe("");
    expect((confirmar(dialogo) as HTMLButtonElement).disabled).toBe(true);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("confirmar se habilita solo con el RUC exacto: parcial, ajeno o con espacios no valen", async () => {
    instalarFetchFalso(rutas());
    const { usuario, dialogo } = await abrir();
    const entrada = campo(dialogo);
    const boton = confirmar(dialogo) as HTMLButtonElement;

    await usuario.type(entrada, "2010000000");
    expect(boton.disabled).toBe(true);

    await usuario.clear(entrada);
    await usuario.type(entrada, "20100000002");
    expect(boton.disabled).toBe(true);

    await usuario.clear(entrada);
    await usuario.type(entrada, " 2010000000");
    expect(boton.disabled).toBe(true);

    await usuario.clear(entrada);
    await usuario.type(entrada, "20100000001");
    expect(boton.disabled).toBe(false);

    await usuario.type(entrada, "{Backspace}");
    expect(boton.disabled).toBe(true);
  });

  it("confirmar envía {ruc} una sola vez, avisa con el DTO y cierra el modal (aun con doble clic)", async () => {
    const f = instalarFetchFalso(rutas({ status: 200, cuerpo: OK }));
    const { usuario, dialogo, onSolicitada } = await abrir();
    await usuario.type(campo(dialogo), "20100000001");
    await usuario.dblClick(confirmar(dialogo));

    await vi.waitFor(() => expect(onSolicitada).toHaveBeenCalledTimes(1));
    expect(onSolicitada).toHaveBeenCalledWith(OK);
    expect(f.de(RUTA)).toHaveLength(1);
    expect(f.de(RUTA)[0]!.body).toEqual({ ruc: "20100000001" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("422 ruc_no_coincide: mensaje propio en una alerta, el modal sigue abierto y no avisa", async () => {
    instalarFetchFalso(
      rutas({ status: 422, cuerpo: { codigo: "ruc_no_coincide", mensaje: "<script>alert(1)</script>" } }),
    );
    const { usuario, dialogo, onSolicitada } = await abrir();
    await usuario.type(campo(dialogo), "20100000001");
    await usuario.click(confirmar(dialogo));

    const alerta = await within(dialogo).findByRole("alert");
    expect(alerta.textContent).toBe(MENSAJES.noCoincide);
    expect(dialogo.textContent).not.toContain("ruc_no_coincide");
    expect(dialogo.textContent).not.toContain("<script>");
    expect(dialogo.querySelector("script")).toBeNull();
    expect(onSolicitada).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it.each([
    ["409 cliente_no_archivado", 409, { codigo: "cliente_no_archivado" }, MENSAJES.noArchivado],
    ["403", 403, { codigo: "permiso" }, MENSAJES_ACCESO.sinPermiso],
    ["500", 500, { codigo: "error" }, MENSAJES.generico],
  ])("%s: muestra el texto propio y no avisa", async (_n, status, cuerpo, texto) => {
    instalarFetchFalso(rutas({ status, cuerpo }));
    const { usuario, dialogo, onSolicitada } = await abrir();
    await usuario.type(campo(dialogo), "20100000001");
    await usuario.click(confirmar(dialogo));

    const alerta = await within(dialogo).findByRole("alert");
    expect(alerta.textContent).toBe(texto);
    expect(onSolicitada).not.toHaveBeenCalled();
  });

  it("«Cancelar» cierra sin enviar nada y al reabrir el campo está vacío", async () => {
    const f = instalarFetchFalso(rutas());
    const { usuario, dialogo } = await abrir();
    await usuario.type(campo(dialogo), "20100000001");
    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await usuario.click(screen.getByRole("button", { name: "Eliminar definitivamente" }));
    const otra = await screen.findByRole("alertdialog");
    expect(campo(otra).value).toBe("");
    expect((confirmar(otra) as HTMLButtonElement).disabled).toBe(true);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("una razón social hostil se ve como texto, nunca como HTML", async () => {
    instalarFetchFalso(rutas());
    const { dialogo } = await abrir(vi.fn(), { ...CLIENTE, razonSocial: TEXTO_HOSTIL });
    expect(dialogo.textContent).toContain(TEXTO_HOSTIL);
    expect(dialogo.querySelector("img")).toBeNull();
  });
});
