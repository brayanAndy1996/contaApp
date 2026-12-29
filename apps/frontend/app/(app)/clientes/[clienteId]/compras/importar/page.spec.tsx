import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../../lib/sesion";
import { MENSAJES_ACCESO, asentar, celdas } from "../../../../../../pruebas/acceso";
import {
  BASE,
  CLIENTE_ID,
  MENSAJES_COMPRAS,
  PERIODO,
  PERMISOS,
  instalarFetchCompras,
  type FetchCompras,
  type OpcionesCompras,
} from "../../../../../../pruebas/compras";
import { superficieVisible } from "../../../../../../pruebas/credenciales";
import { archivoDe, bytesDe, llamadasCrudas } from "../../../../../../pruebas/importacion";
import {
  BYTES_ZIP,
  CANARIO_ARCHIVO_COMPRAS,
  MENSAJES_IMPORTAR_COMPRAS as M,
  TXT_COMPRAS,
  filaCompraImportadaDe,
  vistaPreviaComprasDe,
} from "../../../../../../pruebas/importar-sire";
import { crearRouterFalso } from "../../../../../../pruebas/soporte";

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
  usePathname: () => "/clientes/c-1/compras/importar",
  useSearchParams: () => busqueda.actual,
  useParams: () => ({ clienteId: "c-1" }),
}));

// La página se importa en cada prueba para que, mientras no exista, cada una falle por su cuenta (rojo de T2).
const RUTA_PAGINA = "./page";
async function cargarPagina(): Promise<ReactElement> {
  const modulo = (await import(/* @vite-ignore */ RUTA_PAGINA)) as { default: () => ReactElement };
  const Pagina = modulo.default;
  return <Pagina />;
}

// Spec 044 · T2 (rojo). Pantalla NUEVA `/clientes/c-1/compras/importar` (RF-060 «o importarla»; A3; CA-2, CA-3, CA-7). Mismo flujo que
// `ventas/importar` (013), con `useParams()` → `clienteId` y el periodo en `?periodo=`:
// - Al montar: GET /api/acceso/yo. Sin `sire.descargar` → sinPermiso y ni selector ni botones. Con permiso: <h1> M.titulo, el periodo
//   (M.etiquetaPeriodo), el selector con etiqueta M.archivo y `accept` con `.txt` y `.zip` (y sin `.xlsx` ni `.csv`: compras no tiene
//   formato provisional) y «Revisar archivo» (deshabilitado sin archivo o con periodo inválido).
// - Revisar: POST <BASE>/importar/vista-previa con el archivo como CUERPO CRUDO (ni JSON ni multipart), con X-CSRF-Token y X-Estudio.
//   200 → región «Vista previa» con M.validas, M.conError y una tabla (primera celda = n, luego M.estadoFila y los motivos de M.motivos).
//   Con filas con error «Confirmar importación» queda DESHABILITADO y se lee M.corregirFilas; sin errores y con válidas, queda habilitado.
// - Cambiar el archivo o el periodo descarta la vista previa. Confirmar: POST <BASE>/importar/confirmar con los mismos bytes crudos →
//   202 { trabajoId }; región «Resultado» con M.enCola y el enlace M.verCompras (href /clientes/c-1/compras?periodo=AAAAMM). El archivo
//   se descarta; su contenido nunca se muestra.
// - Estado del periodo (GET <BASE>/resumen): `generado`, o `revisado` sin `sire.aprobar_generar`, deshabilita «Revisar» y «Confirmar» y
//   muestra el motivo de MENSAJES_COMPRAS.soloLectura. Cliente archivado: solo MENSAJES_COMPRAS.soloLectura.clienteArchivado, sin formulario.
// - Errores (role=alert; sin vista previa ni botón de confirmar): 422 archivo_ajeno → M.archivoAjeno; 400 columnas_faltantes →
//   M.columnasFaltantes; 422 columna_sin_equivalente → M.columnaSinEquivalente; 422 filas_con_errores → M.filasConErrores; 400
//   archivo_invalido → M.archivoInvalido; 413 → M.archivoGrande; 403 → sinPermiso; otro → errorGeneral.

const PREVIA = `POST ${BASE}/importar/vista-previa`;
const CONFIRMAR = `POST ${BASE}/importar/confirmar`;
const URL_PREVIA = `${BASE}/importar/vista-previa`;
const URL_CONFIRMAR = `${BASE}/importar/confirmar`;
const TRABAJO_ID = "00000000-0000-4000-8000-0000000000b7";

const PREVIA_VALIDA = vistaPreviaComprasDe([filaCompraImportadaDe(2), filaCompraImportadaDe(3), filaCompraImportadaDe(4)]);
const PREVIA_CON_ERRORES = vistaPreviaComprasDe([
  filaCompraImportadaDe(2),
  filaCompraImportadaDe(3, ["fila_invalida"]),
  filaCompraImportadaDe(4),
]);

async function montar(o: OpcionesCompras & { periodo?: string | null } = {}): Promise<FetchCompras> {
  const periodo = o.periodo === undefined ? PERIODO : o.periodo;
  busqueda.actual = new URLSearchParams(periodo ? `periodo=${periodo}` : "");
  const f = instalarFetchCompras({ permisos: o.permisos, cliente: o.cliente, estado: o.estado, extra: o.extra });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  return f;
}

const selector = () => screen.findByLabelText(M.archivo);
async function elegir(archivo: File): Promise<void> {
  await userEvent.setup().upload(await selector(), archivo);
}
async function revisar(): Promise<void> {
  await userEvent.setup().click(await screen.findByRole("button", { name: M.revisarArchivo }));
}
const vistaPrevia = () => screen.findByRole("region", { name: "Vista previa" });
const resultado = () => screen.findByRole("region", { name: "Resultado" });
function filaN(region: HTMLElement, n: number): HTMLElement {
  const f = within(region)
    .queryAllByRole("row")
    .find((r) => (celdas(r)[0] ?? "").trim() === String(n));
  if (!f) throw new Error(`no hay fila ${n}`);
  return f;
}
const botonConfirmar = () => screen.getByRole("button", { name: M.confirmarImportacion }) as HTMLButtonElement;
const TXT = () => archivoDe("compras.txt", TXT_COMPRAS, "text/plain");

describe("/clientes/:id/compras/importar · importar el archivo real del SIRE (044)", () => {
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

  describe("estructura y permisos", () => {
    it("con sire.descargar: título, periodo de la URL, selector (.txt y .zip) y «Revisar archivo» deshabilitado", async () => {
      await montar();
      expect(await screen.findByRole("heading", { name: M.titulo, level: 1 })).toBeTruthy();
      const periodo = (await screen.findByLabelText(M.etiquetaPeriodo)) as HTMLInputElement;
      expect(periodo.value).toBe(PERIODO);
      const entrada = await selector();
      expect(entrada.getAttribute("type")).toBe("file");
      const acepta = entrada.getAttribute("accept") ?? "";
      for (const ext of [".txt", ".zip"]) expect(acepta).toContain(ext);
      for (const ext of [".xlsx", ".csv"]) expect(acepta).not.toContain(ext);
      expect((screen.getByRole("button", { name: M.revisarArchivo }) as HTMLButtonElement).disabled).toBe(true);
      const volver = screen.getByRole("link", { name: M.volverACompras });
      expect(volver.getAttribute("href")).toBe(`/clientes/${CLIENTE_ID}/compras?periodo=${PERIODO}`);
    });

    it("sin sire.descargar: solo el mensaje de permiso", async () => {
      await montar({ permisos: PERMISOS.lectura });
      expect(await screen.findByText(MENSAJES_ACCESO.sinPermiso)).toBeTruthy();
      expect(screen.queryByLabelText(M.archivo)).toBeNull();
      expect(screen.queryByRole("button", { name: M.revisarArchivo })).toBeNull();
    });

    it("sin periodo válido no se puede revisar: avisa y no llama a la API", async () => {
      const f = await montar({ periodo: null });
      await elegir(TXT());
      const boton = screen.getByRole("button", { name: M.revisarArchivo }) as HTMLButtonElement;
      expect(boton.disabled).toBe(true);
      await userEvent.setup().type(await screen.findByLabelText(M.etiquetaPeriodo), "202613");
      expect(await screen.findByText(M.periodoInvalido)).toBeTruthy();
      expect(boton.disabled).toBe(true);
      await asentar();
      expect(f.de(PREVIA)).toHaveLength(0);
    });

    it("cliente archivado: solo el aviso de solo lectura, sin selector", async () => {
      await montar({ cliente: { archivado: true } });
      expect(await screen.findByText(MENSAJES_COMPRAS.soloLectura.clienteArchivado)).toBeTruthy();
      expect(screen.queryByLabelText(M.archivo)).toBeNull();
    });

    it.each([
      ["generado", PERMISOS.todos, MENSAJES_COMPRAS.soloLectura.generado],
      ["revisado", PERMISOS.sinAprobar, MENSAJES_COMPRAS.soloLectura.revisadoSinAprobar],
    ] as const)("periodo %s sin poder escribir: «Revisar archivo» deshabilitado y se explica por qué", async (estado, permisos, motivo) => {
      const f = await montar({ permisos, estado: { estado }, extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA } } });
      await elegir(TXT());
      expect(await screen.findByText(motivo)).toBeTruthy();
      expect((screen.getByRole("button", { name: M.revisarArchivo }) as HTMLButtonElement).disabled).toBe(true);
      await asentar();
      expect(f.de(PREVIA)).toHaveLength(0);
    });
  });

  describe("vista previa", () => {
    it.each([
      ["TXT", () => TXT(), new TextEncoder().encode(TXT_COMPRAS)],
      ["ZIP", () => archivoDe("compras.zip", BYTES_ZIP, "application/zip"), BYTES_ZIP],
    ] as const)("%s: sube el archivo como cuerpo crudo (no JSON ni multipart) con CSRF y estudio", async (_n, archivo, bytes) => {
      const f = await montar({ extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA } } });
      await elegir(archivo());
      await revisar();
      await vi.waitFor(() => expect(f.de(PREVIA)).toHaveLength(1));
      const llamada = f.de(PREVIA)[0]!;
      expect(llamada.headers["x-csrf-token"]).toBe("csrf-acceso-1");
      expect(llamada.headers["x-estudio"]).toBe("e-a");
      expect(llamada.headers["content-type"] ?? "").not.toMatch(/json|multipart/i);
      const cruda = llamadasCrudas("POST", URL_PREVIA)[0]!;
      expect(cruda.init.body).not.toBeInstanceOf(FormData);
      expect(typeof cruda.init.body).not.toBe("string");
      expect([...(await bytesDe(cruda.init.body))]).toEqual([...bytes]);
    });

    it("muestra el resumen y los motivos por fila; no muestra el contenido del archivo", async () => {
      await montar({ extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_CON_ERRORES } } });
      await elegir(TXT());
      await revisar();
      const region = await vistaPrevia();
      expect(within(region).getByText(M.validas(2))).toBeTruthy();
      expect(within(region).getByText(M.conError(1))).toBeTruthy();
      expect(filaN(region, 2).textContent).toContain(M.estadoFila.valida);
      const f3 = filaN(region, 3);
      expect(f3.textContent).toContain(M.estadoFila.conError);
      expect(f3.textContent).toContain(M.motivos.fila_invalida);
      await asentar();
      expect(superficieVisible()).not.toContain(CANARIO_ARCHIVO_COMPRAS);
    });

    it("con errores «Confirmar importación» queda deshabilitado (todo o nada) y no llama a confirmar", async () => {
      const f = await montar({ extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_CON_ERRORES } } });
      await elegir(TXT());
      await revisar();
      await vistaPrevia();
      expect(botonConfirmar().disabled).toBe(true);
      expect(screen.getByText(M.corregirFilas)).toBeTruthy();
      await userEvent.setup().click(botonConfirmar());
      await asentar();
      expect(f.de(CONFIRMAR)).toHaveLength(0);
    });

    it("sin errores «Confirmar importación» está habilitado; sin filas válidas no", async () => {
      await montar({ extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA } } });
      await elegir(TXT());
      await revisar();
      await vistaPrevia();
      expect(botonConfirmar().disabled).toBe(false);
      expect(screen.queryByText(M.corregirFilas)).toBeNull();
      cleanup();
      await montar({ extra: { [PREVIA]: { status: 200, cuerpo: vistaPreviaComprasDe([]) } } });
      await elegir(TXT());
      await revisar();
      await vistaPrevia();
      expect(botonConfirmar().disabled).toBe(true);
    });

    it("cambiar el archivo o el periodo descarta la vista previa y el botón de confirmar", async () => {
      await montar({ extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA } } });
      await elegir(TXT());
      await revisar();
      await vistaPrevia();
      await elegir(archivoDe("otro.txt", TXT_COMPRAS, "text/plain"));
      expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
      expect(screen.queryByRole("button", { name: M.confirmarImportacion })).toBeNull();
      await revisar();
      await vistaPrevia();
      const user = userEvent.setup();
      const periodo = await screen.findByLabelText(M.etiquetaPeriodo);
      await user.clear(periodo);
      await user.type(periodo, "202609");
      expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
      expect(screen.queryByRole("button", { name: M.confirmarImportacion })).toBeNull();
    });
  });

  describe("confirmar (202 con el trabajo en cola)", () => {
    it("envía los mismos bytes crudos con CSRF y muestra «en cola» con el enlace a las compras; el archivo se descarta", async () => {
      const f = await montar({
        extra: {
          [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA },
          [CONFIRMAR]: { status: 202, cuerpo: { trabajoId: TRABAJO_ID } },
        },
      });
      await elegir(archivoDe("compras.zip", BYTES_ZIP, "application/zip"));
      await revisar();
      await vistaPrevia();
      await userEvent.setup().click(botonConfirmar());
      await vi.waitFor(() => expect(f.de(CONFIRMAR)).toHaveLength(1));
      const llamada = f.de(CONFIRMAR)[0]!;
      expect(llamada.headers["x-csrf-token"]).toBe("csrf-acceso-1");
      expect(llamada.headers["x-estudio"]).toBe("e-a");
      const cruda = llamadasCrudas("POST", URL_CONFIRMAR)[0]!;
      expect(cruda.init.body).not.toBeInstanceOf(FormData);
      expect([...(await bytesDe(cruda.init.body))]).toEqual([...BYTES_ZIP]);

      const res = await resultado();
      expect(within(res).getByText(M.enCola)).toBeTruthy();
      const enlace = within(res).getByRole("link", { name: M.verCompras });
      expect(enlace.getAttribute("href")).toBe(`/clientes/${CLIENTE_ID}/compras?periodo=${PERIODO}`);
      expect(screen.queryByRole("button", { name: M.confirmarImportacion })).toBeNull();
      await asentar();
      expect(superficieVisible()).not.toContain(CANARIO_ARCHIVO_COMPRAS);
    });

    it.each([
      [422, { codigo: "archivo_ajeno" }, M.archivoAjeno],
      [403, { codigo: "permiso_denegado" }, MENSAJES_ACCESO.sinPermiso],
      [500, {}, MENSAJES_ACCESO.errorGeneral],
    ])("el POST de confirmar responde %i (%j): mensaje en un alert y sin resultado", async (status, cuerpo, mensaje) => {
      await montar({
        extra: { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA }, [CONFIRMAR]: { status, cuerpo } },
      });
      await elegir(TXT());
      await revisar();
      await vistaPrevia();
      await userEvent.setup().click(botonConfirmar());
      expect((await screen.findByRole("alert")).textContent).toContain(mensaje);
      expect(screen.queryByRole("region", { name: "Resultado" })).toBeNull();
    });
  });

  describe("errores de la vista previa", () => {
    it.each([
      [422, { codigo: "archivo_ajeno" }, M.archivoAjeno],
      [400, { codigo: "columnas_faltantes" }, M.columnasFaltantes],
      [422, { codigo: "columna_sin_equivalente" }, M.columnaSinEquivalente],
      [422, { codigo: "filas_con_errores" }, M.filasConErrores],
      [400, { codigo: "archivo_invalido" }, M.archivoInvalido],
      [413, { codigo: "archivo_demasiado_grande" }, M.archivoGrande],
      [422, { codigo: "propuesta_demasiado_grande" }, M.propuestaGrande],
      [403, { codigo: "permiso_denegado" }, MENSAJES_ACCESO.sinPermiso],
      [500, {}, MENSAJES_ACCESO.errorGeneral],
    ])("%i %j: mensaje en un alert, sin vista previa ni confirmar", async (status, cuerpo, mensaje) => {
      await montar({ extra: { [PREVIA]: { status, cuerpo } } });
      await elegir(TXT());
      await revisar();
      expect((await screen.findByRole("alert")).textContent).toContain(mensaje);
      expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
      expect(screen.queryByRole("button", { name: M.confirmarImportacion })).toBeNull();
      await asentar();
      expect(superficieVisible()).not.toContain(CANARIO_ARCHIVO_COMPRAS);
    });
  });

  // 060a (T22, decisión del 2026-12-28): el 422 `columna_sin_equivalente` trae `columna` y el texto la nombra.
  describe("columna sin equivalente", () => {
    async function rechazar(paso: "vista previa" | "confirmar", columna: string): Promise<string> {
      const respuesta = { status: 422, cuerpo: { codigo: "columna_sin_equivalente", columna } };
      await montar({
        extra:
          paso === "vista previa"
            ? { [PREVIA]: respuesta }
            : { [PREVIA]: { status: 200, cuerpo: PREVIA_VALIDA }, [CONFIRMAR]: respuesta },
      });
      await elegir(TXT());
      await revisar();
      if (paso === "confirmar") {
        await vistaPrevia();
        await userEvent.setup().click(botonConfirmar());
      }
      return (await screen.findByRole("alert")).textContent ?? "";
    }

    it.each([
      ["vista previa", "IMB"],
      ["vista previa", "Nro Final (Rango)"],
      ["confirmar", "IMB"],
      ["confirmar", "Nro Final (Rango)"],
    ] as const)("al %s, «%s»: el mensaje nombra la columna", async (paso, columna) => {
      expect(await rechazar(paso, columna)).toContain(M.columnaSinEquivalenteDe(columna));
    });

    it("una `columna` que no sea una de esas dos no se muestra: el mismo texto sin nombrarla", async () => {
      expect(await rechazar("vista previa", "CANARIO-COLUMNA")).toContain(M.columnaSinEquivalente);
      expect(superficieVisible()).not.toContain("CANARIO-COLUMNA");
    });
  });
});
