import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClienteDto } from "../../lib/clientes";
import { reiniciarSesion } from "../../lib/sesion";
import { MENSAJES_ACCESO, asentar, rutaSesion } from "../../pruebas/acceso";
import { instalarFetchFalso, type Manejador } from "../../pruebas/soporte";
import { BannerEliminacion } from "./banner-eliminacion";

// Spec 037 · T6 (rojo; CA-12, D-1, D-3). Banner de «eliminación programada» de un cliente archivado.
// Contrato (T12), `components/clientes/banner-eliminacion.tsx`:
//   <BannerEliminacion clienteId="c-1" eliminacion={{solicitadaEn, purgaEn}} puedeCancelar={boolean}
//                      onCancelada={(c: ClienteDto) => void} />
//   - Texto visible: «Eliminación programada» y la fecha de purga como día de Lima, formato `fechaCorta` («6/12/2026»). Una fecha ilegible
//     sale «—» (nunca «Invalid Date» ni HTML).
//   - Con `puedeCancelar` (solo el Dueño, lo decide la página) hay un botón «Cancelar eliminación»; sin él, solo el aviso.
//   - Al pulsarlo: DELETE /api/clientes/:id/eliminacion (sin cuerpo) → 200 `ClienteDto` (archivado, SIN `eliminacion`). Llama
//     `onCancelada(cliente)` una sola vez (un doble clic envía una sola petición).
//   - Errores (`role="alert"`, texto propio; no avisa y el banner se queda):
//     409 {codigo:"eliminacion_vencida"} → «El plazo de 7 días ya venció: la eliminación ya no se puede cancelar.»
//     409 {codigo:"eliminacion_inexistente"} → «Esta eliminación ya no está programada.»
//     403 → «No tienes permiso para realizar esta acción.»  ·  otro → «Ocurrió un error. Inténtalo de nuevo.»

const RUTA = "DELETE /api/clientes/c-1/eliminacion";
const ELIMINACION = { solicitadaEn: "2026-11-29T08:00:00.000Z", purgaEn: "2026-12-06T08:00:00.000Z" };
const ARCHIVADO = { id: "c-1", ruc: "20100000001", razonSocial: "Alfa SAC", archivado: true };

const MENSAJES = {
  vencida: "El plazo de 7 días ya venció: la eliminación ya no se puede cancelar.",
  inexistente: "Esta eliminación ya no está programada.",
  generico: "Ocurrió un error. Inténtalo de nuevo.",
} as const;

function montar(
  {
    puedeCancelar = true,
    eliminacion = ELIMINACION,
    respuesta,
    onCancelada = vi.fn<(cliente: ClienteDto) => void>(),
  }: {
    puedeCancelar?: boolean;
    eliminacion?: { solicitadaEn: string; purgaEn: string };
    respuesta?: Manejador;
    onCancelada?: (cliente: ClienteDto) => void;
  } = {},
) {
  const f = instalarFetchFalso({ ...rutaSesion(), ...(respuesta ? { [RUTA]: respuesta } : {}) });
  render(
    <BannerEliminacion
      clienteId="c-1"
      eliminacion={eliminacion}
      puedeCancelar={puedeCancelar}
      onCancelada={onCancelada}
    />,
  );
  return { f, onCancelada };
}

const cancelar = () => screen.getByRole("button", { name: "Cancelar eliminación" });

describe("BannerEliminacion", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("muestra «Eliminación programada» con la fecha de purga en hora de Lima", () => {
    montar();
    expect(document.body.textContent).toContain("Eliminación programada");
    expect(document.body.textContent).toContain("6/12/2026");
  });

  it("la fecha es el día de Lima: 02:00 UTC del 6 es todavía el 5", () => {
    montar({ eliminacion: { ...ELIMINACION, purgaEn: "2026-12-06T02:00:00.000Z" } });
    expect(document.body.textContent).toContain("5/12/2026");
    expect(document.body.textContent).not.toContain("6/12/2026");
  });

  it("una fecha ilegible sale «—» y no inyecta HTML", () => {
    montar({ eliminacion: { ...ELIMINACION, purgaEn: "<img src=x onerror=alert(1)>" } });
    expect(document.body.textContent).toContain("—");
    expect(document.body.textContent).not.toContain("Invalid Date");
    expect(document.querySelector("img")).toBeNull();
  });

  it("sin `puedeCancelar` solo hay aviso: ni botón ni peticiones", async () => {
    const { f } = montar({ puedeCancelar: false });
    expect(document.body.textContent).toContain("Eliminación programada");
    expect(screen.queryByRole("button")).toBeNull();
    await asentar();
    expect(f.llamadas).toHaveLength(0);
  });

  it("«Cancelar eliminación» envía DELETE sin cuerpo una sola vez y avisa con el cliente archivado", async () => {
    const { f, onCancelada } = montar({ respuesta: { status: 200, cuerpo: ARCHIVADO } });
    await userEvent.setup().dblClick(cancelar());

    await vi.waitFor(() => expect(onCancelada).toHaveBeenCalledTimes(1));
    expect(onCancelada).toHaveBeenCalledWith(ARCHIVADO);
    expect(f.de(RUTA)).toHaveLength(1);
    expect(f.de(RUTA)[0]!.body).toBeUndefined();
  });

  it.each([
    ["409 eliminacion_vencida", 409, { codigo: "eliminacion_vencida" }, MENSAJES.vencida],
    ["409 eliminacion_inexistente", 409, { codigo: "eliminacion_inexistente" }, MENSAJES.inexistente],
    ["403", 403, { codigo: "permiso" }, MENSAJES_ACCESO.sinPermiso],
    ["500", 500, { codigo: "error" }, MENSAJES.generico],
  ])("%s: texto propio en una alerta; no avisa y el banner se queda", async (_n, status, cuerpo, texto) => {
    const { onCancelada } = montar({ respuesta: { status, cuerpo } });
    await userEvent.setup().click(cancelar());

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(texto);
    expect(document.body.textContent).not.toContain("eliminacion_vencida");
    expect(onCancelada).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Eliminación programada");
  });
});
