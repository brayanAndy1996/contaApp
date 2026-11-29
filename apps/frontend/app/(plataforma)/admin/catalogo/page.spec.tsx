import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fechaHoraLima } from "../../../../lib/fechas";
import { reiniciarSesion } from "../../../../lib/sesion";
import { MENSAJES_ACCESO, asentar, esperarFila } from "../../../../pruebas/acceso";
import { anchosFijosMayoresA390, consultaDeLlamada } from "../../../../pruebas/aprendizaje";
import {
  BOLSAS,
  MENSAJES_CATALOGO as M,
  RUC_BOLSAS,
  RUC_NUEVO,
  RUC_SAN_JUAN,
  RUC_SENAL_DNG,
  RUC_SENAL_ICB,
  RUC_SENAL_ISC,
  RUTA_CATALOGO,
  RUTA_CREAR_PROVEEDOR,
  RUTA_SENALES,
  SAN_JUAN,
  SCRIPT_HOSTIL,
  catalogoDe,
  historialDe,
  rutaEditarProveedor,
  rutaHistorialProveedor,
  senalesDe,
} from "../../../../pruebas/catalogo";
import { RUTA_PLATAFORMA_YO } from "../../../../pruebas/gastos";
import { ESTUDIOS, PLANES } from "../../../../pruebas/planes";
import { crearRouterFalso, instalarFetchFalso, sesionDe, type Manejador } from "../../../../pruebas/soporte";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/admin/catalogo",
  useSearchParams: () => new URLSearchParams(),
}));

import AdminEstudios from "../page";
import AdminCatalogo from "./page";

// Spec 033 · T6 (rojo; CA-9, D-3, D-4, D-8). Pantalla /admin/catalogo del super-admin (sin estudio activo: la sesión no trae X-Estudio).
// Contrato (T13): `app/(plataforma)/admin/catalogo/page.tsx` (export por omisión), `components/plataforma/catalogo-*.tsx`, `lib/catalogo.ts`
// (con los textos de `pruebas/catalogo.ts`); como /admin/diccionario de 027. Respuestas `{proveedores}`, `{senales}` e `{items}` (historial) con la forma de los DTOs de shared.
//   - Al montar: GET /api/plataforma/yo. Con 403 muestra MENSAJES_ACCESO.sinPermiso y no pide nada más: sin formulario, tablas ni botones.
//     Con 200: GET /api/plataforma/catalogo (sin `busqueda`) y GET /api/plataforma/catalogo/senales.
//   - Tabla M.tituloCatalogo (role table; role row por proveedor): RUC, razón social, nota, marcas M.marcaIsc / M.marcaIcbper (solo las
//     que tiene), estado M.activa | M.inactiva; botones M.editar(ruc), M.desactivar(ruc) (activa) o M.activar(ruc) (inactiva) y
//     M.verHistorial(ruc). Sin proveedores: M.sinProveedores.
//   - Búsqueda: campo M.campoBusqueda y botón M.buscar → GET …/catalogo?busqueda=<texto>.
//   - Formulario (siempre visible): RUC, Razón social, Emisor de ISC y Emisor de ICBPER (checkbox), Nota. «Agregar proveedor» → POST
//     /api/plataforma/catalogo {ruc, razonSocial, emisorIsc, emisorIcbper, nota} (vacío = null), CSRF de la sesión y sin X-Estudio; 201 →
//     role status M.agregado y vuelve a leer la lista. Sin petición: RUC que no es 20 + 9 dígitos → M.rucInvalido; razón > 200 → M.razonInvalida.
//     409 ruc_existente → role alert M.errores.ruc_existente y conserva lo escrito.
//   - «Editar» carga la fila (RUC no editable) y el botón pasa a M.guardarCambios → PUT …/catalogo/:ruc {razonSocial, emisorIsc,
//     emisorIcbper, nota, activa, version} (reemplazo completo con la versión de la fila). 200 → M.guardado y recarga; 409 version_cambiada →
//     role alert M.errores.version_cambiada y recarga. M.cancelar vuelve al modo de agregar. Desactivar/Activar → PUT con la fila completa,
//     `activa` invertido y su versión.
//   - «Ver historial» → GET …/catalogo/:ruc/historial; tabla M.tituloHistorial con una fila por cambio (acción M.accion, fecha de Lima,
//     texto de `antes` y `despues`), el más reciente primero; sin cambios M.sinHistorial.
//   - «Señales» (tabla M.tituloSenales): una fila por celda {ruc, senal, n}; botón M.marcar(ruc, senal) que PRELLENA el formulario (RUC;
//     R-ISC marca «Emisor de ISC», R-ICB marca «Emisor de ICBPER») y NO manda ninguna petición. Sin señales: M.sinSenales.
//   - Todo texto del servidor (razón social, nota, historial) es texto, nunca HTML. Sin desborde a 390 px.
//   - `/admin` enlaza a /admin/catalogo con el texto M.enlaceCatalogo.

const sesion: Record<string, Manejador> = {
  "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
};

function rutas(extra: Record<string, Manejador> = {}): Record<string, Manejador> {
  return {
    ...sesion,
    [RUTA_PLATAFORMA_YO]: { status: 200, cuerpo: { admin: true } },
    [RUTA_CATALOGO]: { status: 200, cuerpo: catalogoDe() },
    [RUTA_SENALES]: { status: 200, cuerpo: senalesDe() },
    [rutaHistorialProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: historialDe() },
    ...extra,
  };
}

beforeEach(() => {
  Object.assign(router, crearRouterFalso());
  reiniciarSesion();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Fila de la tabla del catálogo con ese RUC (las señales y el historial tienen sus propias tablas). */
const filaProv = (ruc: string): Promise<HTMLElement> =>
  vi.waitFor(() => {
    const tabla = screen.getByRole("table", { name: M.tituloCatalogo });
    const f = within(tabla).queryAllByRole("row").find((r) => r.textContent?.includes(ruc));
    if (!f) throw new Error(`sin fila de ${ruc}`);
    return f;
  });
const filaSenal = (ruc: string): Promise<HTMLElement> =>
  vi.waitFor(() => {
    const tabla = screen.getByRole("table", { name: M.tituloSenales });
    const f = within(tabla).queryAllByRole("row").find((r) => r.textContent?.includes(ruc));
    if (!f) throw new Error(`sin señal de ${ruc}`);
    return f;
  });
const boton = (f: HTMLElement, nombre: string) => within(f).queryByRole("button", { name: nombre });
const campoRuc = () => screen.getByLabelText(M.campoRuc) as HTMLInputElement;
const campoRazon = () => screen.getByLabelText(M.campoRazonSocial) as HTMLInputElement;
const campoNota = () => screen.getByLabelText(M.campoNota) as HTMLInputElement;
const casillaIsc = () => screen.getByRole("checkbox", { name: M.campoIsc }) as HTMLInputElement;
const casillaIcbper = () => screen.getByRole("checkbox", { name: M.campoIcbper }) as HTMLInputElement;

describe("/admin/catalogo · acceso (D-8)", () => {
  it("403 en /plataforma/yo: solo el aviso, sin formulario, sin acciones y sin pedir el catálogo ni las señales", async () => {
    const f = instalarFetchFalso({
      ...sesion,
      [RUTA_PLATAFORMA_YO]: { status: 403, cuerpo: { codigo: "permiso_denegado" } },
    });
    render(<AdminCatalogo />);

    expect(await screen.findByText(MENSAJES_ACCESO.sinPermiso)).toBeTruthy();
    await asentar();
    expect(f.de(RUTA_CATALOGO)).toHaveLength(0);
    expect(f.de(RUTA_SENALES)).toHaveLength(0);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText(M.campoRuc)).toBeNull();
    expect(screen.queryAllByRole("row")).toHaveLength(0);
  });

  it("/admin enlaza a /admin/catalogo", async () => {
    instalarFetchFalso({
      ...sesion,
      [RUTA_PLATAFORMA_YO]: { status: 200, cuerpo: { admin: true } },
      "GET /api/plataforma/estudios": { status: 200, cuerpo: ESTUDIOS },
      "GET /api/plataforma/planes": { status: 200, cuerpo: PLANES },
    });
    render(<AdminEstudios />);
    await esperarFila("Estudio Alfa");
    expect(screen.getByRole("link", { name: M.enlaceCatalogo }).getAttribute("href")).toBe("/admin/catalogo");
  });
});

describe("/admin/catalogo · lista y búsqueda (D-3)", () => {
  it("lista los proveedores con RUC, razón social, nota, marcas y estado; cada fila ofrece sus acciones", async () => {
    const f = instalarFetchFalso(rutas());
    render(<AdminCatalogo />);

    const sanJuan = await filaProv(RUC_SAN_JUAN);
    expect(sanJuan.textContent).toContain("Corporación San Juan SAC");
    expect(sanJuan.textContent).toContain("Bebidas con ISC");
    expect(within(sanJuan).getByText(M.marcaIsc)).toBeTruthy();
    expect(within(sanJuan).queryByText(M.marcaIcbper)).toBeNull();
    expect(within(sanJuan).getByText(M.activa)).toBeTruthy();
    expect(boton(sanJuan, M.editar(RUC_SAN_JUAN))).toBeTruthy();
    expect(boton(sanJuan, M.desactivar(RUC_SAN_JUAN))).toBeTruthy();
    expect(boton(sanJuan, M.activar(RUC_SAN_JUAN))).toBeNull();
    expect(boton(sanJuan, M.verHistorial(RUC_SAN_JUAN))).toBeTruthy();

    const bolsas = await filaProv(RUC_BOLSAS);
    expect(within(bolsas).getByText(M.marcaIcbper)).toBeTruthy();
    expect(within(bolsas).queryByText(M.marcaIsc)).toBeNull();
    expect(within(bolsas).getByText(M.inactiva)).toBeTruthy();
    expect(boton(bolsas, M.activar(RUC_BOLSAS))).toBeTruthy();
    expect(boton(bolsas, M.desactivar(RUC_BOLSAS))).toBeNull();
    // La carga inicial no manda `busqueda`.
    expect(consultaDeLlamada(f.de(RUTA_CATALOGO)[0]!.url).get("busqueda") ?? "").toBe("");
  });

  it("sin proveedores: «Aún no hay proveedores en el catálogo.»", async () => {
    instalarFetchFalso(rutas({ [RUTA_CATALOGO]: { status: 200, cuerpo: catalogoDe([]) } }));
    render(<AdminCatalogo />);
    expect(await screen.findByText(M.sinProveedores)).toBeTruthy();
  });

  it("buscar manda GET …/catalogo?busqueda=<texto> y muestra el resultado", async () => {
    const f = instalarFetchFalso(
      rutas({
        [RUTA_CATALOGO]: (llamada) => ({
          status: 200,
          cuerpo: catalogoDe(consultaDeLlamada(llamada.url).get("busqueda") === "bolsas" ? [BOLSAS] : [SAN_JUAN, BOLSAS]),
        }),
      }),
    );
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    await usuario.type(screen.getByLabelText(M.campoBusqueda), "bolsas");
    await usuario.click(screen.getByRole("button", { name: M.buscar }));

    await vi.waitFor(() => expect(f.de(RUTA_CATALOGO)).toHaveLength(2));
    expect(consultaDeLlamada(f.de(RUTA_CATALOGO)[1]!.url).get("busqueda")).toBe("bolsas");
    await vi.waitFor(() => {
      const tabla = screen.getByRole("table", { name: M.tituloCatalogo });
      expect(within(tabla).queryByText(RUC_SAN_JUAN, { exact: false })).toBeNull();
      expect(within(tabla).getByText(RUC_BOLSAS, { exact: false })).toBeTruthy();
    });
  });

  it("la razón social y la nota con HTML se ven como texto, no como elemento", async () => {
    const hostil = { ...SAN_JUAN, razonSocial: SCRIPT_HOSTIL, nota: "<img src=x onerror=alert(1)>" };
    instalarFetchFalso(rutas({ [RUTA_CATALOGO]: { status: 200, cuerpo: catalogoDe([hostil]) } }));
    const { container } = render(<AdminCatalogo />);

    const f = await filaProv(RUC_SAN_JUAN);
    expect(f.textContent).toContain(SCRIPT_HOSTIL);
    expect(f.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("/admin/catalogo · agregar (D-3)", () => {
  it("feliz: POST con el cuerpo completo, CSRF de la sesión y sin X-Estudio; 201 → «Proveedor agregado al catálogo.» y recarga", async () => {
    const f = instalarFetchFalso(
      rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 201, cuerpo: { ...SAN_JUAN, ruc: RUC_NUEVO, razonSocial: "Nueva Licorera SAC", nota: null } } }),
    );
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    await usuario.type(campoRuc(), RUC_NUEVO);
    await usuario.type(campoRazon(), "Nueva Licorera SAC");
    await usuario.click(casillaIsc());
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    expect(await screen.findByText(M.agregado)).toBeTruthy();
    const [llamada] = f.de(RUTA_CREAR_PROVEEDOR);
    expect(llamada?.body).toEqual({ ruc: RUC_NUEVO, razonSocial: "Nueva Licorera SAC", emisorIsc: true, emisorIcbper: false, nota: null });
    expect(llamada?.headers["x-csrf-token"]).toBe("csrf-admin");
    expect(llamada?.headers["x-estudio"]).toBeUndefined();
    await vi.waitFor(() => expect(f.de(RUTA_CATALOGO)).toHaveLength(2));
  });

  it("razón social y nota vacías se mandan como null", async () => {
    const f = instalarFetchFalso(rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 201, cuerpo: { ...BOLSAS, ruc: RUC_NUEVO } } }));
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    await usuario.type(campoRuc(), RUC_NUEVO);
    await usuario.click(casillaIcbper());
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    await vi.waitFor(() => expect(f.de(RUTA_CREAR_PROVEEDOR)).toHaveLength(1));
    expect(f.de(RUTA_CREAR_PROVEEDOR)[0]!.body).toEqual({ ruc: RUC_NUEVO, razonSocial: null, emisorIsc: false, emisorIcbper: true, nota: null });
  });

  it.each([
    ["un RUC 10 (persona natural)", "10123456789"],
    ["un RUC de menos de 11 dígitos", "2012345678"],
    ["un RUC con letras", "2012345678a"],
    ["un RUC vacío", ""],
  ])("rechaza %s en el formulario, sin petición", async (_caso, ruc) => {
    const f = instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    if (ruc !== "") await usuario.type(campoRuc(), ruc);
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    expect((await screen.findByRole("alert")).textContent).toBe(M.rucInvalido);
    expect(f.de(RUTA_CREAR_PROVEEDOR)).toHaveLength(0);
  });

  it("rechaza una razón social de más de 200 caracteres, sin petición", async () => {
    const f = instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    await usuario.type(campoRuc(), RUC_NUEVO);
    await usuario.click(campoRazon());
    await usuario.paste("a".repeat(201));
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    expect((await screen.findByRole("alert")).textContent).toBe(M.razonInvalida);
    expect(f.de(RUTA_CREAR_PROVEEDOR)).toHaveLength(0);
  });

  it("409 ruc_existente: mensaje en español (sin el código) y el formulario conserva lo escrito", async () => {
    instalarFetchFalso(rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 409, cuerpo: { codigo: "ruc_existente" } } }));
    render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    const usuario = userEvent.setup();

    await usuario.type(campoRuc(), RUC_SAN_JUAN);
    await usuario.click(casillaIsc());
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(M.errores.ruc_existente);
    expect(alerta.textContent).not.toContain("ruc_existente");
    expect(campoRuc().value).toBe(RUC_SAN_JUAN);
    expect(casillaIsc().checked).toBe(true);
  });
});

describe("/admin/catalogo · editar, activar y desactivar (compare-and-set por versión)", () => {
  it("Editar carga la fila (RUC no editable); Guardar cambios manda el reemplazo completo con su versión", async () => {
    const f = instalarFetchFalso(rutas({ [rutaEditarProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: { ...SAN_JUAN, version: 2 } } }));
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN))!);

    expect(campoRuc().value).toBe(RUC_SAN_JUAN);
    expect(campoRuc().disabled || campoRuc().readOnly).toBe(true);
    expect(campoRazon().value).toBe("Corporación San Juan SAC");
    expect(campoNota().value).toBe("Bebidas con ISC");
    expect(casillaIsc().checked).toBe(true);
    expect(casillaIcbper().checked).toBe(false);
    expect(screen.queryByRole("button", { name: M.agregar })).toBeNull();

    await usuario.click(casillaIcbper());
    await usuario.clear(campoNota());
    await usuario.type(campoNota(), "Bebidas y bolsas");
    await usuario.click(screen.getByRole("button", { name: M.guardarCambios }));

    expect(await screen.findByText(M.guardado)).toBeTruthy();
    const [llamada] = f.de(rutaEditarProveedor(RUC_SAN_JUAN));
    expect(llamada?.body).toEqual({
      razonSocial: "Corporación San Juan SAC",
      emisorIsc: true,
      emisorIcbper: true,
      nota: "Bebidas y bolsas",
      activa: true,
      version: 1,
    });
    expect(llamada?.headers["x-csrf-token"]).toBe("csrf-admin");
    expect(llamada?.headers["x-estudio"]).toBeUndefined();
    await vi.waitFor(() => expect(f.de(RUTA_CATALOGO)).toHaveLength(2));
  });

  it("Cancelar vuelve al modo de agregar con el formulario vacío", async () => {
    instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN))!);
    await usuario.click(screen.getByRole("button", { name: M.cancelar }));

    expect(screen.getByRole("button", { name: M.agregar })).toBeTruthy();
    expect(campoRuc().value).toBe("");
    expect(campoRuc().disabled).toBe(false);
    expect(casillaIsc().checked).toBe(false);
  });

  it("409 version_cambiada al guardar: mensaje en español y vuelve a leer la lista", async () => {
    const f = instalarFetchFalso(rutas({ [rutaEditarProveedor(RUC_SAN_JUAN)]: { status: 409, cuerpo: { codigo: "version_cambiada" } } }));
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.editar(RUC_SAN_JUAN))!);
    await usuario.click(screen.getByRole("button", { name: M.guardarCambios }));

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe(M.errores.version_cambiada);
    expect(alerta.textContent).not.toContain("version_cambiada");
    await vi.waitFor(() => expect(f.de(RUTA_CATALOGO)).toHaveLength(2));
  });

  it("Desactivar manda la fila completa con activa:false y su versión; Activar la inversa", async () => {
    const f = instalarFetchFalso(
      rutas({
        [rutaEditarProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: { ...SAN_JUAN, activa: false, version: 2 } },
        [rutaEditarProveedor(RUC_BOLSAS)]: { status: 200, cuerpo: { ...BOLSAS, activa: true, version: 4 } },
      }),
    );
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.desactivar(RUC_SAN_JUAN))!);
    await vi.waitFor(() => expect(f.de(rutaEditarProveedor(RUC_SAN_JUAN))).toHaveLength(1));
    expect(f.de(rutaEditarProveedor(RUC_SAN_JUAN))[0]!.body).toEqual({
      razonSocial: "Corporación San Juan SAC",
      emisorIsc: true,
      emisorIcbper: false,
      nota: "Bebidas con ISC",
      activa: false,
      version: 1,
    });

    await usuario.click(boton(await filaProv(RUC_BOLSAS), M.activar(RUC_BOLSAS))!);
    await vi.waitFor(() => expect(f.de(rutaEditarProveedor(RUC_BOLSAS))).toHaveLength(1));
    expect(f.de(rutaEditarProveedor(RUC_BOLSAS))[0]!.body).toEqual({
      razonSocial: "Bolsas del Sur SA",
      emisorIsc: false,
      emisorIcbper: true,
      nota: null,
      activa: true,
      version: 3,
    });
  });
});

describe("/admin/catalogo · historial (D-3)", () => {
  it("Ver historial lista los cambios del proveedor, el más reciente primero, con acción, fecha de Lima y valores", async () => {
    const f = instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.verHistorial(RUC_SAN_JUAN))!);

    const tabla = within(await screen.findByRole("table", { name: M.tituloHistorial }));
    const filas = tabla.getAllByRole("row");
    const editado = filas.find((r) => r.textContent?.includes(M.accion.editado))!;
    const creado = filas.find((r) => r.textContent?.includes(M.accion.creado))!;
    expect(editado.textContent).toContain(fechaHoraLima("2026-11-21T14:00:00.000Z"));
    expect(editado.textContent).toContain("Bebidas con ISC");
    expect(creado.textContent).toContain(fechaHoraLima("2026-11-20T14:00:00.000Z"));
    expect(filas.indexOf(editado)).toBeLessThan(filas.indexOf(creado));
    expect(f.de(rutaHistorialProveedor(RUC_SAN_JUAN))).toHaveLength(1);
  });

  it("sin cambios: «Este proveedor aún no tiene cambios.»", async () => {
    instalarFetchFalso(rutas({ [rutaHistorialProveedor(RUC_SAN_JUAN)]: { status: 200, cuerpo: historialDe([]) } }));
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.verHistorial(RUC_SAN_JUAN))!);

    expect(await screen.findByText(M.sinHistorial)).toBeTruthy();
  });

  it("los valores del historial con HTML se ven como texto, no como elemento", async () => {
    const base = historialDe().items[0]!;
    instalarFetchFalso(
      rutas({
        [rutaHistorialProveedor(RUC_SAN_JUAN)]: {
          status: 200,
          cuerpo: historialDe([{ ...base, despues: { nota: SCRIPT_HOSTIL, razonSocial: "<img src=x onerror=alert(1)>" } }]),
        },
      }),
    );
    const { container } = render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaProv(RUC_SAN_JUAN), M.verHistorial(RUC_SAN_JUAN))!);

    const tabla = within(await screen.findByRole("table", { name: M.tituloHistorial }));
    await vi.waitFor(() => expect(tabla.getAllByRole("row").some((r) => r.textContent?.includes(SCRIPT_HOSTIL))).toBe(true));
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("/admin/catalogo · señales (D-4, CA-9)", () => {
  it("lista cada celda con RUC, señal y n; no hay más columnas de datos de estudios", async () => {
    instalarFetchFalso(rutas());
    render(<AdminCatalogo />);

    const isc = await filaSenal(RUC_SENAL_ISC);
    expect(isc.textContent).toContain("R-ISC");
    expect(isc.textContent).toContain("4");
    expect(boton(isc, M.marcar(RUC_SENAL_ISC, "R-ISC"))).toBeTruthy();
    const icb = await filaSenal(RUC_SENAL_ICB);
    expect(icb.textContent).toContain("R-ICB");
    expect(icb.textContent).toContain("3");
    const dng = await filaSenal(RUC_SENAL_DNG);
    expect(dng.textContent).toContain("DNG");
    expect(dng.textContent).toContain("5");
  });

  it("sin señales: «Aún no hay señales con suficientes estudios.»", async () => {
    instalarFetchFalso(rutas({ [RUTA_SENALES]: { status: 200, cuerpo: senalesDe([]) } }));
    render(<AdminCatalogo />);
    expect(await screen.findByText(M.sinSenales)).toBeTruthy();
  });

  it("Marcar una señal R-ISC prellena el formulario (RUC y Emisor de ISC) sin mandar ninguna petición", async () => {
    const f = instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaSenal(RUC_SENAL_ISC), M.marcar(RUC_SENAL_ISC, "R-ISC"))!);

    expect(campoRuc().value).toBe(RUC_SENAL_ISC);
    expect(casillaIsc().checked).toBe(true);
    expect(casillaIcbper().checked).toBe(false);
    expect(screen.getByRole("button", { name: M.agregar })).toBeTruthy();
    await asentar();
    expect(f.llamadas.filter((l) => l.method !== "GET")).toHaveLength(0);
  });

  it("Marcar una señal R-ICB prellena el RUC y Emisor de ICBPER; una señal de destino solo el RUC", async () => {
    instalarFetchFalso(rutas());
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaSenal(RUC_SENAL_ICB), M.marcar(RUC_SENAL_ICB, "R-ICB"))!);
    expect(campoRuc().value).toBe(RUC_SENAL_ICB);
    expect(casillaIcbper().checked).toBe(true);
    expect(casillaIsc().checked).toBe(false);

    await usuario.click(boton(await filaSenal(RUC_SENAL_DNG), M.marcar(RUC_SENAL_DNG, "DNG"))!);
    expect(campoRuc().value).toBe(RUC_SENAL_DNG);
  });

  it("tras Marcar, Agregar proveedor manda el POST con lo prellenado", async () => {
    const f = instalarFetchFalso(rutas({ [RUTA_CREAR_PROVEEDOR]: { status: 201, cuerpo: { ...SAN_JUAN, ruc: RUC_SENAL_ISC } } }));
    render(<AdminCatalogo />);
    const usuario = userEvent.setup();

    await usuario.click(boton(await filaSenal(RUC_SENAL_ISC), M.marcar(RUC_SENAL_ISC, "R-ISC"))!);
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    await vi.waitFor(() => expect(f.de(RUTA_CREAR_PROVEEDOR)).toHaveLength(1));
    expect(f.de(RUTA_CREAR_PROVEEDOR)[0]!.body).toEqual({
      ruc: RUC_SENAL_ISC,
      razonSocial: null,
      emisorIsc: true,
      emisorIcbper: false,
      nota: null,
    });
  });
});

describe("/admin/catalogo · 390 px", () => {
  it("la pantalla no fija anchos mayores a la pantalla ni esconde nada tras un scroll interior", async () => {
    instalarFetchFalso(rutas());
    const { container } = render(<AdminCatalogo />);
    await filaProv(RUC_SAN_JUAN);
    await filaSenal(RUC_SENAL_ISC);

    expect(anchosFijosMayoresA390(container)).toEqual([]);
  });
});
