import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../../lib/sesion";
import { MENSAJES_ACCESO, asentar } from "../../../../../../pruebas/acceso";
import { archivoDe, bytesDe, llamadasCrudas } from "../../../../../../pruebas/importacion";
import {
  BYTES_ZIP,
  MENSAJES_ARCHIVO_SIRE as S,
} from "../../../../../../pruebas/importar-sire";
import { crearRouterFalso } from "../../../../../../pruebas/soporte";
import {
  BASE,
  MENSAJES_VENTAS as M,
  PERIODO,
  filaImportadaDe,
  instalarFetchVentas,
  propuestaDe,
  vistaPreviaVentasDe,
  type FetchVentas,
} from "../../../../../../pruebas/ventas";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));
const busqueda = vi.hoisted(() => ({ actual: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/clientes/c-1/ventas/importar",
  useSearchParams: () => busqueda.actual,
  useParams: () => ({ clienteId: "c-1" }),
}));

const RUTA_PAGINA = "./page";
async function cargarPagina(): Promise<ReactElement> {
  const modulo = (await import(/* @vite-ignore */ RUTA_PAGINA)) as { default: () => ReactElement };
  const Pagina = modulo.default;
  return <Pagina />;
}

// Spec 044 · T2 (rojo). «Importar propuesta» de ventas acepta el archivo real del SIRE (A2):
//  - el selector acepta también `.zip` (además de .xlsx, .csv y .txt); el archivo viaja crudo, igual que antes;
//  - los códigos nuevos del archivo real se leen en un alert, sin vista previa ni confirmar: 422 archivo_ajeno → S.archivoAjeno; 400
//    columnas_faltantes → S.columnasFaltantes; 422 columna_sin_equivalente → S.columnaSinEquivalente; 422 filas_con_errores → S.filasConErrores
//    (el último ya existía, pero hoy cae en el error general en la vista previa y en confirmar).
//  El resto del flujo (vista previa por fila, todo o nada, 201 `{ propuesta }`) NO cambia: lo cubren `page.spec.tsx` y las otras de 013.
const PREVIA = `POST ${BASE}/importar/vista-previa`;
const CONFIRMAR = `POST ${BASE}/importar/confirmar`;
const PREVIA_VALIDA = vistaPreviaVentasDe([filaImportadaDe(2), filaImportadaDe(3)]);

async function montar(extra: Record<string, { status: number; cuerpo: unknown }> = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({ extra });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  return f;
}
const ZIP = () => archivoDe("ventas.zip", BYTES_ZIP, "application/zip");
async function elegir(archivo: File): Promise<void> {
  await userEvent.setup().upload(await screen.findByLabelText(M.archivo), archivo);
}
async function revisar(): Promise<void> {
  await userEvent.setup().click(await screen.findByRole("button", { name: M.revisarArchivo }));
}

describe("/clientes/:id/ventas/importar · archivo real del SIRE (044)", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    busqueda.actual = new URLSearchParams();
    reiniciarSesion();
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      // Sin almacenamiento: nada que limpiar.
    }
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("el selector acepta .zip además de .xlsx, .csv y .txt", async () => {
    await montar();
    const acepta = (await screen.findByLabelText(M.archivo)).getAttribute("accept") ?? "";
    for (const ext of [".xlsx", ".csv", ".txt", ".zip"]) expect(acepta).toContain(ext);
  });

  it("un .zip se sube como cuerpo crudo en la vista previa y al confirmar, con los mismos bytes", async () => {
    const f = await montar({
      [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA },
      [CONFIRMAR]: { status: 201, cuerpo: { propuesta: propuestaDe(7, { fuente: "importacion", filasNuevas: 2 }) } },
    });
    await elegir(ZIP());
    await revisar();
    await screen.findByRole("region", { name: "Vista previa" });
    await userEvent.setup().click(screen.getByRole("button", { name: M.confirmarImportacion }));
    await vi.waitFor(() => expect(f.de(CONFIRMAR)).toHaveLength(1));
    for (const ruta of [`${BASE}/importar/vista-previa`, `${BASE}/importar/confirmar`]) {
      const cruda = llamadasCrudas("POST", ruta)[0]!;
      expect(cruda.init.body).not.toBeInstanceOf(FormData);
      expect([...(await bytesDe(cruda.init.body))]).toEqual([...BYTES_ZIP]);
    }
    expect(await screen.findByRole("region", { name: "Resultado" })).toBeTruthy();
  });

  const ERRORES = [
    [422, { codigo: "archivo_ajeno" }, S.archivoAjeno],
    [400, { codigo: "columnas_faltantes" }, S.columnasFaltantes],
    [422, { codigo: "columna_sin_equivalente" }, S.columnaSinEquivalente],
    [422, { codigo: "filas_con_errores" }, S.filasConErrores],
    // Spec 060a (R-9): comprobantes agrupados por rango.
    [422, { codigo: "rango_no_soportado" }, S.rangoNoSoportado],
  ] as const;

  it.each(ERRORES)("vista previa %i %j: mensaje claro en un alert, sin vista previa ni confirmar", async (status, cuerpo, mensaje) => {
    await montar({ [PREVIA]: { status, cuerpo } });
    await elegir(ZIP());
    await revisar();
    expect((await screen.findByRole("alert")).textContent).toContain(mensaje);
    expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
    expect(screen.queryByRole("button", { name: M.confirmarImportacion })).toBeNull();
    await asentar();
  });

  it.each(ERRORES)("confirmar %i %j: mensaje claro en un alert y sin resultado", async (status, cuerpo, mensaje) => {
    await montar({ [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA }, [CONFIRMAR]: { status, cuerpo } });
    await elegir(ZIP());
    await revisar();
    await screen.findByRole("region", { name: "Vista previa" });
    await userEvent.setup().click(screen.getByRole("button", { name: M.confirmarImportacion }));
    expect((await screen.findByRole("alert")).textContent).toContain(mensaje);
    expect(screen.queryByRole("region", { name: "Resultado" })).toBeNull();
  });

  it("un error que no es de archivo sigue siendo el mensaje general", async () => {
    await montar({ [PREVIA]: { status: 500, cuerpo: {} } });
    await elegir(ZIP());
    await revisar();
    expect((await screen.findByRole("alert")).textContent).toContain(MENSAJES_ACCESO.errorGeneral);
  });
});
