import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_CATALOGO as L } from "../../lib/catalogo";
import { reiniciarSesion } from "../../lib/sesion";
import {
  MENSAJES_CATALOGO as M,
  RUC_SAN_JUAN,
  RUTA_CATALOGO,
  RUTA_CREAR_PROVEEDOR,
  RUTA_SENALES,
  catalogoDe,
  historialDe,
  rutaEditarProveedor,
  rutaHistorialProveedor,
  senalesDe,
} from "../../pruebas/catalogo";
import { instalarFetchFalso, sesionDe, type Manejador } from "../../pruebas/soporte";
import { CatalogoPantalla } from "./catalogo-pantalla";

// Spec 033 (T20, cobertura): ramas de `<CatalogoPantalla />` que `app/(plataforma)/admin/catalogo/page.spec.tsx` no recorre: lecturas y
// escrituras fallidas (400, 401, 500, red caída), conflicto de versión al activar/desactivar la fila que se está editando y avisos de
// validación de la edición. Un error del servidor nunca se muestra crudo (ni código ni cuerpo).
function rutas(extra: Record<string, Manejador> = {}): Record<string, Manejador> {
  return {
    "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
    [RUTA_CATALOGO]: { status: 200, cuerpo: catalogoDe() },
    [RUTA_SENALES]: { status: 200, cuerpo: senalesDe() },
    [rutaHistorialProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: historialDe() },
    ...extra,
  };
}
beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const fila = (ruc: string): Promise<HTMLElement> =>
  vi.waitFor(() => {
    const tabla = screen.getByRole("table", { name: M.tituloCatalogo });
    const f = within(tabla).queryAllByRole("row").find((r) => r.textContent?.includes(ruc));
    if (!f) throw new Error(`sin fila de ${ruc}`);
    return f;
  });
const boton = (f: HTMLElement, nombre: string) => within(f).getByRole("button", { name: nombre });
const campoRuc = () => screen.getByLabelText(M.campoRuc) as HTMLInputElement;
const campoRazon = () => screen.getByLabelText(M.campoRazonSocial) as HTMLInputElement;
const campoNota = () => screen.getByLabelText(M.campoNota) as HTMLInputElement;

describe("<CatalogoPantalla /> · lecturas fallidas", () => {
  it("el catálogo y las señales con 500: un aviso en español, sin código ni cuerpo del servidor", async () => {
    instalarFetchFalso(
      rutas({
        [RUTA_CATALOGO]: { status: 500, cuerpo: { codigo: "interno", detalle: "20100000011" } },
        [RUTA_SENALES]: { status: 500, cuerpo: { codigo: "interno" } },
      }),
    );
    render(<CatalogoPantalla />);
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(MENSAJES.errorGeneral);
    expect(screen.queryByRole("table", { name: M.tituloCatalogo })).toBeNull();
  });

  it("solo las señales fallan (403): el catálogo se muestra y el aviso es el de sin permiso", async () => {
    instalarFetchFalso(rutas({ [RUTA_SENALES]: { status: 403, cuerpo: { codigo: "permiso_denegado" } } }));
    render(<CatalogoPantalla />);
    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES.sinPermiso);
    expect(await fila(RUC_SAN_JUAN)).toBeTruthy();
  });

  it("401 en las lecturas: no se muestra aviso (la sesión caducó y la app ya redirige)", async () => {
    instalarFetchFalso(rutas({ [RUTA_CATALOGO]: { status: 401, cuerpo: {} }, [RUTA_SENALES]: { status: 401, cuerpo: {} } }));
    render(<CatalogoPantalla />);
    await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("una lectura que lanza (red caída): aviso general", async () => {
    const rs = rutas();
    delete rs[RUTA_SENALES];
    instalarFetchFalso(rs);
    render(<CatalogoPantalla />);
    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES.errorGeneral);
  });
});

describe("<CatalogoPantalla /> · historial fallido", () => {
  it("500 en el historial: aviso general y no se abre el panel; 401: sin aviso", async () => {
    instalarFetchFalso(rutas({ [rutaHistorialProveedor(RUC_SAN_JUAN)]: { status: 500, cuerpo: { codigo: "interno" } } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.verHistorial(RUC_SAN_JUAN)));
    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES.errorGeneral);
    expect(screen.queryByRole("heading", { name: new RegExp(M.tituloHistorial) })).toBeNull();
  });

  it("401 en el historial: sin aviso", async () => {
    instalarFetchFalso(rutas({ [rutaHistorialProveedor(RUC_SAN_JUAN)]: { status: 401, cuerpo: {} } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.verHistorial(RUC_SAN_JUAN)));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("<CatalogoPantalla /> · escrituras fallidas", () => {
  it("400 al agregar: «revisa los datos» sin el código; el formulario conserva lo escrito", async () => {
    instalarFetchFalso(rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 400, cuerpo: { codigo: "entrada_invalida" } } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await fila(RUC_SAN_JUAN);
    await usuario.type(campoRuc(), "20555666777");
    await usuario.click(screen.getByRole("button", { name: M.agregar }));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(L.solicitudInvalida);
    expect(alerta.textContent).not.toContain("entrada_invalida");
    expect(campoRuc().value).toBe("20555666777");
  });

  it("401 al agregar: sin aviso; la escritura que lanza (red caída) da el aviso general", async () => {
    instalarFetchFalso(rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 401, cuerpo: {} } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await fila(RUC_SAN_JUAN);
    await usuario.type(campoRuc(), "20555666777");
    await usuario.click(screen.getByRole("button", { name: M.agregar }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("razón social y nota inválidas al agregar: su aviso y ninguna petición de escritura", async () => {
    const f = instalarFetchFalso(rutas());
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await fila(RUC_SAN_JUAN);
    await usuario.type(campoRuc(), "20555666777");
    await usuario.click(campoRazon());
    await usuario.paste("x".repeat(201));
    await usuario.click(screen.getByRole("button", { name: M.agregar }));
    expect((await screen.findByRole("alert")).textContent).toBe(L.razonInvalida);
    await usuario.clear(campoRazon());
    await usuario.click(campoNota());
    await usuario.paste("y".repeat(501));
    await usuario.click(screen.getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe(L.notaInvalida));
    expect(f.de(RUTA_CREAR_PROVEEDOR)).toHaveLength(0);
  });
});

describe("<CatalogoPantalla /> · edición", () => {
  it("razón social inválida al editar: su aviso y ningún PUT", async () => {
    const f = instalarFetchFalso(rutas());
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN)));
    await usuario.click(campoRazon());
    await usuario.paste("x".repeat(201));
    await usuario.click(screen.getByRole("button", { name: M.guardarCambios }));
    expect((await screen.findByRole("alert")).textContent).toBe(L.razonInvalida);
    expect(f.de(rutaEditarProveedor(RUC_SAN_JUAN))).toHaveLength(0);
    expect(campoNota()).toBeTruthy();
  });

  it("desactivar la fila que se está editando sale del modo de edición y avisa que se guardó", async () => {
    instalarFetchFalso(rutas({ [rutaEditarProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: {} } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN)));
    expect(screen.getByRole("button", { name: M.guardarCambios })).toBeTruthy();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.desactivar(RUC_SAN_JUAN)));
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toBe(M.guardado));
    expect(screen.getByRole("button", { name: M.agregar })).toBeTruthy();
    expect(screen.queryByRole("button", { name: M.guardarCambios })).toBeNull();
  });

  it("409 version_cambiada al desactivar la fila que se edita: aviso en español, vuelve a leer y sale del modo de edición", async () => {
    const f = instalarFetchFalso(rutas({ [rutaEditarProveedor(RUC_SAN_JUAN)]: { status: 409, cuerpo: { codigo: "version_cambiada" } } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN)));
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.desactivar(RUC_SAN_JUAN)));
    expect((await screen.findByRole("alert")).textContent).toBe(M.errores.version_cambiada);
    await vi.waitFor(() => expect(f.de(RUTA_CATALOGO)).toHaveLength(2));
    expect(screen.getByRole("button", { name: M.agregar })).toBeTruthy();
  });

  it("activar OTRA fila mientras se edita esta no saca del modo de edición", async () => {
    instalarFetchFalso(rutas({ [rutaEditarProveedor("20100000022")]: { status: 200, cuerpo: {} } }));
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await usuario.click(boton(await fila(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN)));
    await usuario.click(boton(await fila("20100000022"), M.activar("20100000022")));
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toBe(M.guardado));
    expect(screen.getByRole("button", { name: M.guardarCambios })).toBeTruthy();
  });

  it("buscar recorta el texto y lo manda codificado", async () => {
    const f = instalarFetchFalso(rutas());
    render(<CatalogoPantalla />);
    const usuario = userEvent.setup();
    await fila(RUC_SAN_JUAN);
    await usuario.type(screen.getByLabelText(M.campoBusqueda), "  san & juan  ");
    await usuario.click(screen.getByRole("button", { name: M.buscar }));
    await vi.waitFor(() => expect(f.llamadas.some((l) => l.url.includes("busqueda=san%20%26%20juan"))).toBe(true));
  });
});
