import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrabajoVista } from "@contapp/shared";
import { MENSAJES_CREDENCIALES } from "../../lib/credenciales";
import { MENSAJES_VENTAS as ML } from "../../lib/ventas";
import { reiniciarSesion } from "../../lib/sesion";
import type { OpcionesSeguimiento } from "../../lib/trabajos";
import {
  CLIENTE_ID,
  E291,
  EJECUTADO_EN,
  E_ANULADO,
  E_HOSTIL,
  E_NC,
  E_USD,
  MENSAJES_CRUCE as C,
  NOMBRE_HOSTIL,
  PERIODO,
  RUTA_AGREGAR,
  RUTA_CRUZAR,
  RUTA_LEER_CRUCE,
  SIN_CRUCE,
  TIPO_TRABAJO_CRUCE,
  TRABAJO_CRUCE_ID,
  VENTA_CREADA,
  cruceDe,
  instalarFetchCruce,
  type OpcionesCruce,
} from "../../pruebas/cruce-ventas";
import { trabajoN } from "../../pruebas/trabajos";
import { MENSAJES_VENTAS as M, TEXTOS_059 } from "../../pruebas/ventas";
import { CruceSol } from "./cruce-sol";

// Spec 035 · T6 (rojo; CA-1, CA-2, CA-5, CA-6, CA-8 UI; D-7, D-8). Tarjeta «Cruce con SOL» del periodo de ventas.
// Contrato (T12), `components/ventas/cruce-sol.tsx`:
//   <CruceSol clienteId="c-1" periodo="202610" puedeCruzar={boolean} puedeAgregar={boolean} alAgregar={() => void} />
//   - `puedeCruzar` = `sire.descargar` y cliente activo; `puedeAgregar` = `sire.clasificar` y cliente activo. Sin ellos no hay botones.
//   - Es una `region` con nombre C.titulo. Lee GET …/ventas/cruce-sol al montar. `sin_cruce` → C.sinCruce; `listo` → C.ultimoCruce(iso),
//     la lista C.listaFaltantes (un `listitem` por faltante: «SERIE-NUMERO», fecha, receptor y total, como texto) y la lista
//     C.listaAnulados (solo informativa, sin «Agregar»). Sin faltantes → C.todoEnPropuesta (y no se pinta la lista de faltantes).
//   - «Cruzar con SOL» (C.cruzar) → POST …/cruce-sol. 202 {trabajoId} → role status C.cruzando, botón deshabilitado y seguimiento con
//     `seguirTrabajos` de 008 (solo el trabajo con ese id); al completarse vuelve a leer el cruce. Trabajo con error → C.cruceFallido
//     (role alert, sin el motivo técnico). 409 cliente_archivado | credencial_no_configurada | credencial_invalida y 403 → role alert.
//     El cruce corre en cualquier estado del periodo (CA-6): no hay `bloqueo`.
//   - «Agregar» (nombre accesible exacto C.agregar) abre <AgregarVenta> con `prellenado` armado desde el emitido (D-7); al guardar (201)
//     la tarjeta vuelve a leer el cruce (el emitido sale de la lista) y llama `alAgregar` para que la pantalla recargue grilla,
//     resumen y correlatividad.

const seguimiento = vi.hoisted(() => ({ opciones: null as OpcionesSeguimiento | null }));
vi.mock("../../lib/trabajos", async (original) => {
  const real = await original<typeof import("../../lib/trabajos")>();
  return {
    ...real,
    seguirTrabajos: vi.fn(async (o: OpcionesSeguimiento) => {
      seguimiento.opciones = o;
      await new Promise<void>((resolver) => o.senal.addEventListener("abort", () => resolver(), { once: true }));
    }),
  };
});

const emitir = (estado: "en_cola" | "ejecutando" | "completado" | "error", motivo: string | null = null, id = TRABAJO_CRUCE_ID) =>
  seguimiento.opciones?.alEvento({
    ...trabajoN(1, TIPO_TRABAJO_CRUCE, estado, motivo),
    id,
  } as unknown as TrabajoVista);

beforeEach(() => {
  seguimiento.opciones = null;
  reiniciarSesion();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ACEPTADA = { status: 202, cuerpo: { trabajoId: TRABAJO_CRUCE_ID } };

function montar(
  o: OpcionesCruce = {},
  props: { puedeCruzar?: boolean; puedeAgregar?: boolean; alAgregar?: () => void } = {},
) {
  const f = instalarFetchCruce(o);
  const alAgregar = props.alAgregar ?? vi.fn();
  const r = render(
    <CruceSol
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      puedeCruzar={props.puedeCruzar ?? true}
      puedeAgregar={props.puedeAgregar ?? true}
      alAgregar={alAgregar}
      recarga={0}
    />,
  );
  return { f, r, alAgregar, usuario: userEvent.setup() };
}
const tarjeta = () => screen.findByRole("region", { name: C.titulo });
const botonCruzar = () => screen.findByRole("button", { name: C.cruzar }) as Promise<HTMLButtonElement>;
const lista = async (nombre: string) => within(await screen.findByRole("list", { name: nombre }));
const item = async (nombre: string, texto: string): Promise<HTMLElement> => {
  const l = await lista(nombre);
  const hallado = l.getAllByRole("listitem").find((i) => i.textContent?.includes(texto));
  if (!hallado) throw new Error(`no hay un elemento con «${texto}» en «${nombre}»`);
  return hallado;
};

describe("<CruceSol /> · lectura (D-8)", () => {
  it("sin cruce previo: lo dice, ofrece «Cruzar con SOL» y no pinta listas", async () => {
    const { f } = montar({ cruce: SIN_CRUCE });
    const t = await tarjeta();
    expect(await within(t).findByText(C.sinCruce)).toBeTruthy();
    expect(await botonCruzar()).toBeTruthy();
    expect(screen.queryByRole("list", { name: C.listaFaltantes })).toBeNull();
    expect(screen.queryByRole("list", { name: C.listaAnulados })).toBeNull();
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(1);
    expect(f.de(RUTA_CRUZAR)).toHaveLength(0);
  });

  it("CA-1: B001-291 sale como faltante con fecha, receptor, total y «Agregar»; muestra la fecha del cruce", async () => {
    montar({ cruce: cruceDe([E291]) });
    expect(await screen.findByText(C.ultimoCruce(EJECUTADO_EN))).toBeTruthy();
    const fila = await item(C.listaFaltantes, "B001-291");
    expect(fila.textContent).toContain("2026-10-12");
    expect(fila.textContent).toContain("Rosa Quispe");
    expect(fila.textContent).toContain("118.00");
    expect(within(fila).getByRole("button", { name: C.agregar })).toBeTruthy();
    expect(screen.queryByText(C.todoEnPropuesta)).toBeNull();
  });

  it("CA-2: la nota de crédito 07 sale como faltante con su total en negativo tal cual", async () => {
    montar({ cruce: cruceDe([E291, E_NC]) });
    const fila = await item(C.listaFaltantes, "FC01-7");
    expect(fila.textContent).toContain("-118.00");
    expect(within(fila).getByRole("button", { name: C.agregar })).toBeTruthy();
    expect(await lista(C.listaFaltantes).then((l) => l.getAllByRole("listitem"))).toHaveLength(2);
  });

  it("todo está en la propuesta: lo dice y no hay lista de faltantes ni «Agregar»", async () => {
    montar({ cruce: cruceDe([], [E_ANULADO]) });
    expect(await screen.findByText(C.todoEnPropuesta)).toBeTruthy();
    expect(screen.queryByRole("list", { name: C.listaFaltantes })).toBeNull();
    expect(screen.queryByRole("button", { name: C.agregar })).toBeNull();
  });

  it("P-3: los anulados van en su propia lista, sin «Agregar», y no se mezclan con los faltantes", async () => {
    montar({ cruce: cruceDe([E291], [E_ANULADO]) });
    const anulado = await item(C.listaAnulados, "F001-9");
    expect(anulado.textContent).toContain("Ferretería Lima SAC");
    expect(within(anulado).queryByRole("button")).toBeNull();
    const faltantes = await lista(C.listaFaltantes);
    expect(faltantes.queryByText(/F001-9/)).toBeNull();
    const anulados = await lista(C.listaAnulados);
    expect(anulados.queryByText(/B001-291/)).toBeNull();
    expect(screen.getAllByRole("button", { name: C.agregar })).toHaveLength(1);
  });

  it("sin anulados lo dice y no pinta la lista", async () => {
    montar({ cruce: cruceDe([E291], []) });
    await tarjeta();
    expect(await screen.findByText(C.sinAnulados)).toBeTruthy();
    expect(screen.queryByRole("list", { name: C.listaAnulados })).toBeNull();
  });

  it("CA-8: un <script> del nombre del receptor sale como texto y no se ejecuta", async () => {
    const { r } = montar({ cruce: cruceDe([E_HOSTIL], [{ ...E_ANULADO, nombreReceptor: NOMBRE_HOSTIL }]) });
    const fila = await item(C.listaFaltantes, "B001-293");
    expect(fila.textContent).toContain(NOMBRE_HOSTIL);
    expect(r.container.querySelector("script")).toBeNull();
    expect((await item(C.listaAnulados, "F001-9")).textContent).toContain(NOMBRE_HOSTIL);
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
  });

  it("un error de lectura muestra C.errorCarga (role alert) y no pinta listas", async () => {
    montar({ extra: { [RUTA_LEER_CRUCE]: { status: 500, cuerpo: {} } } });
    expect((await screen.findByRole("alert")).textContent).toContain(C.errorCarga);
    expect(screen.queryByRole("list")).toBeNull();
  });
});

describe("<CruceSol /> · permisos (CA-6)", () => {
  it("sin sire.descargar no hay «Cruzar con SOL», pero la lista se ve", async () => {
    montar({ cruce: cruceDe([E291]) }, { puedeCruzar: false });
    await item(C.listaFaltantes, "B001-291");
    expect(screen.queryByRole("button", { name: C.cruzar })).toBeNull();
  });

  it("sin sire.clasificar no hay «Agregar» (ni en faltantes ni en anulados), pero la lista se ve", async () => {
    montar({ cruce: cruceDe([E291, E_NC], [E_ANULADO]) }, { puedeAgregar: false });
    await item(C.listaFaltantes, "B001-291");
    expect(screen.queryByRole("button", { name: C.agregar })).toBeNull();
    expect(await botonCruzar()).toBeTruthy();
  });

  it("solo lectura: ni «Cruzar con SOL» ni «Agregar»", async () => {
    montar({ cruce: cruceDe([E291]) }, { puedeCruzar: false, puedeAgregar: false });
    await item(C.listaFaltantes, "B001-291");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("<CruceSol /> · cruzar y seguir el trabajo (D-8)", () => {
  it("POST, role status mientras corre (botón deshabilitado), y al completarse vuelve a leer y muestra los faltantes", async () => {
    const { f, usuario } = montar({
      cruce: (vez) => (vez === 1 ? SIN_CRUCE : cruceDe([E291])),
      extra: { [RUTA_CRUZAR]: ACEPTADA },
    });
    const boton = await botonCruzar();
    await usuario.click(boton);
    await vi.waitFor(() => expect(f.de(RUTA_CRUZAR)).toHaveLength(1));
    expect(f.de(RUTA_CRUZAR)[0]!.method).toBe("POST");

    await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
    emitir("ejecutando");
    const estado = await screen.findByRole("status");
    expect(estado.textContent).toContain(C.cruzando);
    expect((screen.getByRole("button", { name: C.cruzar }) as HTMLButtonElement).disabled).toBe(true);

    emitir("completado");
    await item(C.listaFaltantes, "B001-291");
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(2);
    expect(screen.queryByText(C.cruzando)).toBeNull();
    expect((screen.getByRole("button", { name: C.cruzar }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("solo atiende el trabajo con ese id: el evento de otro trabajo se ignora", async () => {
    const { f, usuario } = montar({ extra: { [RUTA_CRUZAR]: ACEPTADA } });
    await usuario.click(await botonCruzar());
    await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
    emitir("completado", null, "00000000-0000-4000-8000-0000000000ff");
    await new Promise((r) => setTimeout(r, 20));
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(1);
  });

  it("trabajo con error: C.cruceFallido (role alert), sin el motivo técnico, y se puede reintentar", async () => {
    const { usuario } = montar({ extra: { [RUTA_CRUZAR]: ACEPTADA } });
    await usuario.click(await botonCruzar());
    await vi.waitFor(() => expect(seguimiento.opciones).not.toBeNull());
    emitir("error", "sunat_no_responde");
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain(C.cruceFallido);
    expect(alerta.textContent).not.toContain("sunat_no_responde");
    expect((screen.getByRole("button", { name: C.cruzar }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ["credencial_no_configurada", MENSAJES_CREDENCIALES.noConfigurada],
    ["cliente_archivado", ML.clienteArchivado],
  ])("409 %s: role alert con su texto y no sigue ningún trabajo", async (codigo, texto) => {
    const { usuario } = montar({ extra: { [RUTA_CRUZAR]: { status: 409, cuerpo: { codigo } } } });
    await usuario.click(await botonCruzar());
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain(texto);
    expect(alerta.textContent).not.toContain(codigo);
    expect(seguimiento.opciones).toBeNull();
  });

  it("409 credencial_invalida y 403: role alert sin el código y sin seguir trabajo", async () => {
    const { usuario } = montar({ extra: { [RUTA_CRUZAR]: { status: 409, cuerpo: { codigo: "credencial_invalida" } } } });
    await usuario.click(await botonCruzar());
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).not.toContain("credencial_invalida");
    expect(seguimiento.opciones).toBeNull();
    cleanup();

    const otra = montar({ extra: { [RUTA_CRUZAR]: { status: 403, cuerpo: { codigo: "sin_permiso" } } } });
    await otra.usuario.click(await botonCruzar());
    expect((await screen.findByRole("alert")).textContent).not.toContain("sin_permiso");
    expect(seguimiento.opciones).toBeNull();
  });
});

describe("<CruceSol /> · Agregar con el formulario de 013 prellenado (CA-1, CA-2, CA-5, CA-6, D-7)", () => {
  it("«Agregar» abre el formulario «Agregar venta» con los datos de SOL; al guardar, recarga, el emitido sale de la lista y avisa a la pantalla", async () => {
    const { f, usuario, alAgregar } = montar({
      cruce: (vez) => (vez === 1 ? cruceDe([E291, E_NC]) : cruceDe([E_NC])),
      extra: { [RUTA_AGREGAR]: { status: 201, cuerpo: VENTA_CREADA } },
    });
    const fila = await item(C.listaFaltantes, "B001-291");
    await usuario.click(within(fila).getByRole("button", { name: C.agregar }));

    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    const valor = (etiqueta: string) => (within(form).getByLabelText(etiqueta) as HTMLInputElement).value;
    expect(valor(M.campos.tipo)).toBe("03");
    expect(valor(M.campos.serie)).toBe("B001");
    expect(valor(M.campos.numero)).toBe("291");
    expect(valor(M.campos.fecha)).toBe("2026-10-12");
    expect(valor(M.campos.tipoDoc)).toBe("1");
    expect(valor(M.campos.documento)).toBe("12345678");
    expect(valor(M.campos.baseGravada)).toBe("100.00");
    expect(valor(M.campos.igv)).toBe("18.00");
    expect(valor(M.campos.total)).toBe("118.00");

    await usuario.click(within(form).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(f.de(RUTA_AGREGAR)).toHaveLength(1));
    expect(f.de(RUTA_AGREGAR)[0]!.body).toEqual({
      tipo: "03",
      serie: "B001",
      numero: "291",
      fechaEmision: "2026-10-12",
      moneda: "PEN",
      tipoDocContraparte: "1",
      docContraparte: "12345678",
      baseGravada: "100.00",
      igv: "18.00",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
      total: "118.00",
    });

    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(2));
    await vi.waitFor(() => expect(screen.queryByRole("form", { name: M.formularioAgregar })).toBeNull());
    const restantes = await lista(C.listaFaltantes);
    expect(restantes.queryByText(/B001-291/)).toBeNull();
    expect(restantes.getByText(/FC01-7/)).toBeTruthy();
  });

  it("CA-2: la nota de crédito se prellena en negativo y los componentes que SOL no da quedan en «0.00»", async () => {
    const { usuario } = montar({ cruce: cruceDe([E_NC]) });
    await usuario.click(within(await item(C.listaFaltantes, "FC01-7")).getByRole("button", { name: C.agregar }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    const valor = (etiqueta: string) => (within(form).getByLabelText(etiqueta) as HTMLInputElement).value;
    expect(valor(M.campos.tipo)).toBe("07");
    expect(valor(M.campos.baseGravada)).toBe("-100.00");
    expect(valor(M.campos.igv)).toBe("-18.00");
    expect(valor(M.campos.total)).toBe("-118.00");
    for (const c of ["exonerada", "inafecta", "isc", "icbper", "otros"] as const) {
      expect(valor(M.campos[c])).toBe(C.componenteVacio);
    }
  });

  it("CA-5: la factura USD se prellena con el tipo de cambio 3.752 sin perder decimales", async () => {
    const { usuario } = montar({ cruce: cruceDe([E_USD]) });
    await usuario.click(within(await item(C.listaFaltantes, "F001-15")).getByRole("button", { name: C.agregar }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    expect((within(form).getByLabelText(M.campos.moneda) as HTMLSelectElement).value).toBe("USD");
    expect((within(form).getByLabelText(M.campos.tipoCambio) as HTMLInputElement).value).toBe("3.752");
  });

  it("«Cancelar» cierra el formulario sin guardar ni recargar", async () => {
    const { f, usuario, alAgregar } = montar({ cruce: cruceDe([E291]) });
    await usuario.click(within(await item(C.listaFaltantes, "B001-291")).getByRole("button", { name: C.agregar }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    await usuario.click(within(form).getByRole("button", { name: M.cancelar }));
    expect(screen.queryByRole("form", { name: M.formularioAgregar })).toBeNull();
    expect(f.de(RUTA_AGREGAR)).toHaveLength(0);
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(1);
    expect(alAgregar).not.toHaveBeenCalled();
    await item(C.listaFaltantes, "B001-291");
  });

  it("CA-6: con el periodo generado el cruce se ve y «Agregar» muestra el 409 periodo_generado sin cerrar ni recargar", async () => {
    const { f, usuario, alAgregar } = montar({
      cruce: cruceDe([E291]),
      extra: { [RUTA_AGREGAR]: { status: 409, cuerpo: { codigo: "periodo_generado" } } },
    });
    await usuario.click(within(await item(C.listaFaltantes, "B001-291")).getByRole("button", { name: C.agregar }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    await usuario.click(within(form).getByRole("button", { name: M.agregar }));
    expect((await within(form).findByRole("alert")).textContent).toContain(ML.errores.periodo_generado);
    expect(alAgregar).not.toHaveBeenCalled();
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(1);
    await item(C.listaFaltantes, "B001-291");
    expect(await tarjeta()).toBeTruthy();
  });
});

// Spec 059a (R-4, P-4): lo emitido en SOL que el contador excluyó se lista aparte, sin acciones; no es un faltante.
// `CruceSol` recibe `recarga: number`: al cambiar, relee el cruce sin cerrar «Agregar».
describe("<CruceSol /> · emitidas y excluidas por ti (059a)", () => {
  const E292 = { ...E291, clave: "03|B001|292", numero: "292", nombreReceptor: "Luis Ramos", total: "236.00" };
  const conExcluidas = (excluidas: (typeof E291)[], faltantes: (typeof E291)[] = []) =>
    cruceDe(faltantes, [], EJECUTADO_EN, excluidas);

  it("CA-2: B001-291 excluida y vigente en SOL sale como «Emitidas y excluidas por ti: 1», no como faltante y sin acciones", async () => {
    montar({ cruce: conExcluidas([E291]) });
    const fila = await item(TEXTOS_059.emitidasExcluidas(1), "B001-291");
    expect(screen.getByText(TEXTOS_059.emitidasExcluidas(1))).toBeTruthy();
    expect(fila.textContent).toContain("2026-10-12");
    expect(fila.textContent).toContain("Rosa Quispe");
    expect(fila.textContent).toContain("118.00");
    expect((await lista(TEXTOS_059.emitidasExcluidas(1))).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("list", { name: C.listaFaltantes })).toBeNull();
    expect(screen.getByText(C.todoEnPropuesta)).toBeTruthy();
  });

  it("con dos excluidas y un faltante: cada uno en su lista y solo el faltante tiene «Agregar»", async () => {
    montar({ cruce: conExcluidas([E291, E292], [E_NC]) });
    const excluidas = await lista(TEXTOS_059.emitidasExcluidas(2));
    expect(excluidas.getAllByRole("listitem")).toHaveLength(2);
    expect(excluidas.queryByText(/FC01-7/)).toBeNull();
    const faltantes = await lista(C.listaFaltantes);
    expect(faltantes.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: C.agregar })).toHaveLength(1);
  });

  it("con cero excluidas no se muestra nada de excluidas", async () => {
    montar({ cruce: conExcluidas([], [E291]) });
    await item(C.listaFaltantes, "B001-291");
    expect(screen.queryByText(/Emitidas y excluidas por ti/)).toBeNull();
  });

  it("al cambiar `recarga` relee el cruce y el formulario «Agregar» sigue abierto con lo escrito", async () => {
    const f = instalarFetchCruce({
      cruce: (vez) => (vez === 1 ? conExcluidas([], [E291]) : conExcluidas([E292], [E291])),
    });
    const tarjetaCon = (recarga: number) => (
      <CruceSol
        clienteId={CLIENTE_ID}
        periodo={PERIODO}
        puedeCruzar
        puedeAgregar
        alAgregar={() => undefined}
        recarga={recarga}
      />
    );
    const { rerender } = render(tarjetaCon(0));
    const usuario = userEvent.setup();
    await usuario.click(within(await item(C.listaFaltantes, "B001-291")).getByRole("button", { name: C.agregar }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    const documento = within(form).getByLabelText(M.campos.documento) as HTMLInputElement;
    await usuario.clear(documento);
    await usuario.type(documento, "87654321");
    expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(1);

    rerender(tarjetaCon(1));

    await vi.waitFor(() => expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(2));
    await item(TEXTOS_059.emitidasExcluidas(1), "B001-292");
    const despues = screen.getByRole("form", { name: M.formularioAgregar });
    expect((within(despues).getByLabelText(M.campos.documento) as HTMLInputElement).value).toBe("87654321");
  });
});

// H-B11-1: SOL puede listar dos veces un mismo comprobante (la boleta 291 y su forma «00000291», misma clave
// normalizada) y el servidor manda las dos. La tarjeta las muestra, siempre las mismas, sin repetir filas al releer.
describe("<CruceSol /> · comprobantes con la misma clave (H-B11-1)", () => {
  const CON_CEROS = { ...E291, numero: "00000291", fuente: "sistema_propio" as const };
  const ambas = [CON_CEROS, E291];
  const numeros = async (nombre: string) =>
    (await lista(nombre))
      .getAllByRole("listitem")
      .map((i) => i.firstElementChild?.textContent);
  const enAnulados = (e: typeof E291) => ({ ...e, estado: "anulado" as const });

  it.each([
    ["faltantes", C.listaFaltantes, (l: (typeof E291)[]) => cruceDe(l)],
    ["anulados", C.listaAnulados, (l: (typeof E291)[]) => cruceDe([], l.map(enAnulados))],
  ])("%s: al releer tras agregar o quitar se ven las dos, sin filas repetidas", async (_caso, nombre, de) => {
    // Lecturas alternas: con y sin la factura USD, que va antes (tipo 01), como al agregarla y quitarla.
    const f = instalarFetchCruce({ cruce: (vez) => de(vez % 2 === 1 ? [E_USD, ...ambas] : ambas) });
    const tarjetaCon = (recarga: number) => (
      <CruceSol clienteId={CLIENTE_ID} periodo={PERIODO} puedeCruzar puedeAgregar alAgregar={vi.fn()} recarga={recarga} />
    );
    const r = render(tarjetaCon(0));
    const conUsd = ["F001-15", "B001-00000291", "B001-291"];
    const sinUsd = ["B001-00000291", "B001-291"];
    await vi.waitFor(async () => expect(await numeros(nombre)).toEqual(conUsd));
    for (let recarga = 1; recarga <= 4; recarga += 1) {
      r.rerender(tarjetaCon(recarga));
      await vi.waitFor(() => expect(f.de(RUTA_LEER_CRUCE)).toHaveLength(recarga + 1));
      await vi.waitFor(async () => expect(await numeros(nombre)).toEqual(recarga % 2 === 1 ? sinUsd : conUsd));
    }
  });

  it("«Agregar» abre el formulario de la fila elegida, también al cambiar de una a la otra", async () => {
    const { usuario } = montar({ cruce: cruceDe(ambas) });
    const filas = async () => (await lista(C.listaFaltantes)).getAllByRole("button", { name: C.agregar });
    const numero = async () =>
      (within(await screen.findByRole("form", { name: M.formularioAgregar })).getByLabelText(M.campos.numero) as HTMLInputElement)
        .value;
    await usuario.click((await filas())[0]!);
    expect(await numero()).toBe("00000291");
    await usuario.click((await filas())[1]!);
    expect(await numero()).toBe("291");
  });
});
