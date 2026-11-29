import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { rutaSesion, yoDe } from "../../pruebas/acceso";
import { MENSAJES_REGLAS as R, RUTA_APORTE, RUTA_MOTOR, rutaFijarMotor } from "../../pruebas/reglas";
import { instalarFetchFalso } from "../../pruebas/soporte";
import { ReglasMotor } from "./reglas-motor";

// Spec 033 · T6 (rojo; CA-9, D-2, D-7; plan: «Origen catálogo del estudio»). Reglas del motor del estudio con R-ICB.
// Contrato (T13), `components/reglas/reglas-motor.tsx` (sin props nuevas; lee lo mismo que en 021/025):
//   - R-ICB sale entre los interruptores, tras R-ISC, con su descripción del servidor, y se apaga y enciende como las demás
//     (PUT /api/estudio/reglas-motor/R-ICB {activa}; anuncio «Regla R-ICB desactivada.»). Ocho reglas + el aporte = nueve interruptores.
//   - R-ISC y R-ICB muestran en su fila el texto ORIGEN_CATALOGO («Marcas del catálogo de ContApp»), también apagadas; ninguna otra regla
//     lo muestra. La descripción de R-ISC no cambia.
//   - El interruptor del aporte conserva su nombre accesible (`MENSAJES_REGLAS.aporte`, ajeno a 033) y suma un texto de ayuda,
//     enlazado con aria-describedby, que dice que se aportan también las «correcciones aceptadas» (D-7).
// El motor se arma aquí (como 025) y no con `motorDe` de `pruebas/reglas.ts`, que sigue con siete reglas para las pruebas ajenas.

const ORIGEN_CATALOGO = "Marcas del catálogo de ContApp";
const AYUDA_APORTE = /correcciones aceptadas/i;
const DESCRIPCIONES: Record<string, string> = {
  "R-ISC": "Sugiere pasar a ISC la base gravada sin IGV de proveedores con ISC.",
  "R-ICB": "Sugiere pasar a ICBPER el impuesto a las bolsas que viene en otro monto.",
  "R-MIX": "Separa lo gravado de lo no gravado cuando el IGV no cuadra.",
  "R-RED": "Sugiere el redondeo de los montos en dólares.",
  "R-NEW": "Avisa de un proveedor nuevo para que elijas su destino.",
  "R-GP": "Marca posibles gastos personales según la glosa.",
  "R-HIS": "Aplica el destino que ya aprendiste para el proveedor.",
  "R-STD": "Sugiere DNG en clientes de la Amazonía con ventas exoneradas y sin ventas mixtas.",
};
const motor = (apagadas: string[] = []) => ({
  reglas: Object.entries(DESCRIPCIONES).map(([codigo, descripcion]) => ({ codigo, descripcion, activa: !apagadas.includes(codigo) })),
  aportarCatalogo: true,
});

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function instalar(opciones: { apagadas?: string[]; rol?: "dueno" | "asistente"; extra?: Parameters<typeof instalarFetchFalso>[0] } = {}) {
  const rol = opciones.rol ?? "dueno";
  return instalarFetchFalso({
    ...rutaSesion(),
    "GET /api/acceso/yo": {
      status: 200,
      cuerpo: yoDe(rol, rol === "dueno" ? ["clientes.ver", "reglas.ver", "reglas.gestionar"] : ["clientes.ver", "reglas.ver"]),
    },
    [RUTA_MOTOR]: { status: 200, cuerpo: motor(opciones.apagadas ?? []) },
    ...opciones.extra,
  });
}
const interruptor = (codigo: string) => screen.findByRole("switch", { name: new RegExp(codigo) }) as Promise<HTMLInputElement>;
const marcado = (el: HTMLElement) => el.getAttribute("aria-checked") === "true";
const filaDe = (el: HTMLElement) => el.closest("li") as HTMLElement;

describe("<ReglasMotor /> · R-ICB (D-2)", () => {
  it("feliz: R-ICB sale con su descripción, encendida y tras R-ISC; ocho reglas y el aporte son nueve interruptores", async () => {
    instalar();
    render(<ReglasMotor />);

    const icb = await interruptor("R-ICB");
    expect(marcado(icb)).toBe(true);
    expect(within(filaDe(icb)).getByText(DESCRIPCIONES["R-ICB"]!, { exact: false })).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(9);
    const ids = screen.getAllByRole("switch").map((el) => el.id);
    expect(ids.slice(0, 2)).toEqual(["regla-motor-R-ISC", "regla-motor-R-ICB"]);
  });

  it("apagar R-ICB manda PUT {activa: false}, cambia al responder, se anuncia y no toca las demás", async () => {
    const f = instalar({ extra: { [rutaFijarMotor("R-ICB")]: { status: 200, cuerpo: { codigo: "R-ICB", activa: false } } } });
    render(<ReglasMotor />);
    const icb = await interruptor("R-ICB");
    const usuario = userEvent.setup();

    await usuario.click(icb);

    await vi.waitFor(() => expect(marcado(icb)).toBe(false));
    expect(f.de(rutaFijarMotor("R-ICB"))[0]!.body).toEqual({ activa: false });
    expect(f.de(rutaFijarMotor("R-ICB"))[0]!.headers["x-csrf-token"]).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Regla R-ICB desactivada.");
    expect(marcado(await interruptor("R-ISC"))).toBe(true);
    expect(f.llamadas.filter((l) => l.method === "PUT")).toHaveLength(1);
  });

  it("un asistente (sin alcance global) ve R-ICB apagada pero no puede cambiarla", async () => {
    instalar({ apagadas: ["R-ICB"], rol: "asistente" });
    render(<ReglasMotor />);

    const icb = await interruptor("R-ICB");
    expect(marcado(icb)).toBe(false);
    expect(icb.disabled).toBe(true);
  });
});

describe("<ReglasMotor /> · origen «catálogo» (plan 033)", () => {
  it("R-ISC y R-ICB muestran «Marcas del catálogo de ContApp»; ninguna otra regla", async () => {
    instalar();
    render(<ReglasMotor />);

    const isc = filaDe(await interruptor("R-ISC"));
    const icb = filaDe(await interruptor("R-ICB"));
    expect(within(isc).getByText(ORIGEN_CATALOGO, { exact: false })).toBeTruthy();
    expect(within(icb).getByText(ORIGEN_CATALOGO, { exact: false })).toBeTruthy();
    for (const codigo of ["R-MIX", "R-RED", "R-NEW", "R-GP", "R-HIS", "R-STD"]) {
      expect(within(filaDe(await interruptor(codigo))).queryByText(ORIGEN_CATALOGO, { exact: false })).toBeNull();
    }
    expect(screen.getAllByText(ORIGEN_CATALOGO, { exact: false })).toHaveLength(2);
  });

  it("el origen se ve también con R-ISC y R-ICB apagadas, y la descripción de R-ISC no cambia", async () => {
    instalar({ apagadas: ["R-ISC", "R-ICB"] });
    render(<ReglasMotor />);

    const isc = filaDe(await interruptor("R-ISC"));
    const icb = filaDe(await interruptor("R-ICB"));
    expect(within(isc).getByText(ORIGEN_CATALOGO, { exact: false })).toBeTruthy();
    expect(within(icb).getByText(ORIGEN_CATALOGO, { exact: false })).toBeTruthy();
    expect(within(isc).getByText(DESCRIPCIONES["R-ISC"]!, { exact: false })).toBeTruthy();
  });
});

describe("<ReglasMotor /> · aporte al catálogo (D-7)", () => {
  it("el interruptor conserva su nombre y su ayuda dice que también se aportan las correcciones aceptadas", async () => {
    instalar();
    render(<ReglasMotor />);

    const aporte = (await screen.findByRole("switch", { name: R.aporte })) as HTMLInputElement;
    expect(screen.getAllByText(AYUDA_APORTE).length).toBeGreaterThan(0);
    const ids = (aporte.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    expect(ids.some((id) => AYUDA_APORTE.test(document.getElementById(id)?.textContent ?? ""))).toBe(true);
    // La ayuda no es un interruptor más.
    expect(screen.getAllByRole("switch")).toHaveLength(9);
  });

  it("apagar el aporte sigue mandando PUT …/aporte {aportar: false}", async () => {
    const f = instalar({ extra: { [RUTA_APORTE]: { status: 200, cuerpo: { aportarCatalogo: false } } } });
    render(<ReglasMotor />);
    const usuario = userEvent.setup();

    await usuario.click(await screen.findByRole("switch", { name: R.aporte }));

    await vi.waitFor(() => expect(f.de(RUTA_APORTE)).toHaveLength(1));
    expect(f.de(RUTA_APORTE)[0]!.body).toEqual({ aportar: false });
  });
});
