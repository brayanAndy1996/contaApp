import type { FilaCompraVista, MontosCompra, VistaCorregirRespuesta } from "@contapp/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  MENSAJES_COMPRAS as M,
  TEXTOS_058B as T,
  accionDe,
  filaDe,
  instalarFetchCompras,
  montosDe,
  uuidDe,
  vistaCorregirDe,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import type { Llamada, Manejador } from "../../pruebas/soporte";
import { AccionesFilaCompras } from "./acciones-fila-compras";

// Spec 058b · B6: el diálogo «Corregir fecha y tipo de cambio», desde el menú de la fila. El navegador no calcula: lo que
// se ve sale de `POST …/corregir/vista` y se guarda con `POST …/corregir`. Cifras a mano y datos inventados.
//
// CONTRATO que fija para B7 (textos en `TEXTOS_058B`):
//  - Diálogo modal (se llama como el ítem del menú y el comprobante), con los campos `M.campos.fecha` (tipo date) y, solo en
//    USD, `M.campos.tipoCambio`, con los valores vigentes; foco en la fecha, Tab atrapado, Esc y «Cancelar» cierran.
//  - Viaja solo lo que difiere de la fila; sin cambios no hay petición. `soles` (radios) solo si la vista pidió elegir.
//  - Tabla: Casillero, Dólares (con `dolares`), Antes, Después. «Guardar» solo con la vista al día y sin elección pendiente.
//  - Vista con error: mensaje y «Reintentar». 404 (vista o guardar) y 409 al guardar: recargan fila, resumen y pie.

const ID = uuidDe(58, 1);
const VISTA = `POST ${BASE}/${ID}/corregir/vista`;
const GUARDAR = `POST ${BASE}/${ID}/corregir`;
const FECHA = M.campos.fecha;
const TC = M.campos.tipoCambio;

/** Del SIRE en dólares, TC 3.700: 370.00 + 66.60 = 436.60 en soles. */
const USD = filaDe({
  id: ID,
  numero: "58",
  fecha: "2026-10-05",
  moneda: "USD",
  tipoCambio: "3.700",
  montos: montosDe({ biDg: "370.00", igvDg: "66.60" }),
});
const PEN = filaDe({ id: ID, numero: "58", fecha: "2026-10-05" });
/** Del SIRE en dólares sin TC: 100.00 + 18.00 en dólares. */
const SIN_TC = filaDe({ ...USD, tipoCambio: null, montos: montosDe({ biDg: "100.00", igvDg: "18.00" }) });
const DOLARES = montosDe({ biDg: "100.00", igvDg: "18.00" });
const A_3750 = montosDe({ biDg: "375.00", igvDg: "67.50" });
const A_3800 = montosDe({ biDg: "380.00", igvDg: "68.40" });

type Cuerpo = { fecha?: string; tipoCambio?: string; soles?: "convertir" | "mantener" };
const cuerpoDe = (l: Llamada) => l.body as Cuerpo;

/** Vista de una fila en dólares que recalcula sola, con los montos `despues`. */
const recalculada = (fila: FilaCompraVista, cuerpo: Cuerpo, despues: MontosCompra): VistaCorregirRespuesta =>
  vistaCorregirDe(fila, {
    despues: { fecha: cuerpo.fecha ?? fila.fecha, tipoCambio: cuerpo.tipoCambio ?? fila.tipoCambio, montos: despues },
    dolares: DOLARES,
  });
const ok = (cuerpo: unknown) => ({ status: 200, cuerpo });
const vistaDeUsd: Manejador = (l) => ok(recalculada(USD, cuerpoDe(l), cuerpoDe(l).tipoCambio === "3.800" ? A_3800 : A_3750));
const vistaDeFecha =
  (fila: FilaCompraVista, avisos: VistaCorregirRespuesta["avisos"] = []) =>
  (l: Llamada) => {
    const c = cuerpoDe(l);
    const despues = { fecha: c.fecha ?? fila.fecha, tipoCambio: c.tipoCambio ?? fila.tipoCambio, montos: fila.montos };
    return ok(vistaCorregirDe(fila, { despues, avisos }));
  };
/** Pide elegir mientras no llegue `soles`; con `mantener` no toca los montos. */
const vistaConEleccion =
  (fila: FilaCompraVista, motivo: "sin_tc" | "soles_editados", convertidos: MontosCompra): Manejador =>
  (l) => {
    const c = cuerpoDe(l);
    if (c.tipoCambio === undefined) return ok(vistaCorregirDe(fila, { despues: { fecha: c.fecha!, tipoCambio: fila.tipoCambio, montos: fila.montos } }));
    if (c.soles === undefined) return ok(vistaCorregirDe(fila, { despues: null, cuadre: null, eleccion: motivo }));
    return c.soles === "convertir"
      ? ok(recalculada(fila, c, convertidos))
      : ok(vistaCorregirDe(fila, { despues: { fecha: fila.fecha, tipoCambio: c.tipoCambio, montos: fila.montos } }));
  };
const guardado = (fila: FilaCompraVista = USD) => ok(accionDe({ ...fila, version: fila.version + 1 }));
const rechazo = (status: number, codigo: string, extra: object = {}) => ({ status, cuerpo: { codigo, ...extra } });

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const nombreBoton = (f: FilaCompraVista) => `${M.columnas.acciones} ${f.serie}-${f.numero}`;
const item = (f: FilaCompraVista) => (f.moneda === "PEN" ? T.menuEnSoles : T.menu);
const pausa = (ms = 700) => new Promise((r) => setTimeout(r, ms));

async function montar(fila: FilaCompraVista, rutas: Record<string, Manejador>) {
  const f = instalarFetchCompras({ extra: rutas });
  const contexto = contextoDe();
  const alAvisar = vi.fn();
  const usuario = userEvent.setup();
  const r = render(<AccionesFilaCompras contexto={contexto} fila={fila} alAvisar={alAvisar} />);
  await usuario.click(screen.getByRole("button", { name: nombreBoton(fila) }));
  await usuario.click(screen.getByRole("menuitem", { name: item(fila) }));
  const dialogo = screen.getByRole("dialog", { name: new RegExp(`^${item(fila)}.*${fila.serie}-${fila.numero}`) });
  const d = within(dialogo);

  const campoFecha = () => d.getByLabelText<HTMLInputElement>(FECHA);
  const campoTc = () => d.getByLabelText<HTMLInputElement>(TC);
  const guardar = () => d.getByRole<HTMLButtonElement>("button", { name: M.guardar });
  const escribirTc = async (valor: string) => {
    await usuario.clear(campoTc());
    await usuario.type(campoTc(), valor);
  };
  const ponerFecha = (valor: string) => fireEvent.change(campoFecha(), { target: { value: valor } });
  const habilitado = () => vi.waitFor(() => expect(guardar().disabled).toBe(false));
  const rerender = (nueva: FilaCompraVista) =>
    r.rerender(<AccionesFilaCompras contexto={contexto} fila={nueva} alAvisar={alAvisar} />);

  return { f, contexto, alAvisar, usuario, dialogo, d, campoFecha, campoTc, guardar, escribirTc, ponerFecha, habilitado, rerender };
}

/** Fila de la tabla «casillero · dólares · antes · después» de un casillero. */
const renglon = (d: ReturnType<typeof within>, casillero: string) =>
  d.getByText(casillero, { selector: "th, td" }).closest("tr")!.textContent!;

describe("menú de la fila (plan 058b, Pantalla)", () => {
  async function abrir(fila: FilaCompraVista) {
    instalarFetchCompras();
    const usuario = userEvent.setup();
    render(<AccionesFilaCompras contexto={contextoDe()} fila={fila} />);
    await usuario.click(screen.getByRole("button", { name: nombreBoton(fila) }));
  }

  it("en dólares dice «Corregir fecha y tipo de cambio»; en soles, «Corregir fecha»", async () => {
    await abrir(USD);
    expect(screen.getByRole("menuitem", { name: T.menu })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: T.menuEnSoles })).toBeNull();
    cleanup();
    await abrir(PEN);
    expect(screen.getByRole("menuitem", { name: T.menuEnSoles })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: T.menu })).toBeNull();
  });

  it("CA-12: una compra excluida no ofrece corregir", async () => {
    await abrir(filaDe({ ...USD, excluida: true, motivo: "Gasto personal" }));
    expect(screen.queryByRole("menuitem", { name: /^Corregir/ })).toBeNull();
  });
});

describe("al abrir y sin cambios", () => {
  it("trae la fecha y el TC vigentes, con el foco en la fecha, y sin cambios no pide nada ni deja guardar", async () => {
    const m = await montar(USD, {});
    expect(m.campoFecha().value).toBe("2026-10-05");
    expect(m.campoTc().value).toBe("3.700");
    await vi.waitFor(() => expect(document.activeElement).toBe(m.campoFecha()));
    await pausa();
    expect(m.f.de(VISTA)).toHaveLength(0);
    expect(m.guardar().disabled).toBe(true);
    expect(m.d.queryByRole("table")).toBeNull();
    expect(m.d.queryByRole("radio")).toBeNull();
  });

  it("en soles solo pide la fecha: no hay campo de tipo de cambio y viaja solo la fecha", async () => {
    const m = await montar(PEN, { [VISTA]: vistaDeFecha(PEN), [GUARDAR]: guardado(PEN) });
    expect(m.d.queryByLabelText(TC)).toBeNull();
    m.ponerFecha("2026-10-06");
    await m.habilitado();
    expect(m.f.de(VISTA).at(-1)!.body).toEqual({ fecha: "2026-10-06" });
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, fecha: "2026-10-06" });
  });

  it("volver a los valores de la fila (también escrito «3.7») quita la vista y no deja guardar", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.escribirTc("3.700");
    await vi.waitFor(() => expect(m.d.queryByRole("table")).toBeNull());
    expect(m.guardar().disabled).toBe(true);
    await m.escribirTc("3.7");
    await pausa();
    expect(m.guardar().disabled).toBe(true);
  });
});

describe("CA-6: la vista y guardar", () => {
  it("pide una sola vista con el TC nuevo (con espera) y muestra casillero, dólares, antes y después", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd });
    await m.escribirTc("3.750");
    const tabla = await m.d.findByRole("table");
    await m.habilitado();
    await pausa();

    expect(m.f.de(VISTA)).toHaveLength(1);
    expect(m.f.de(VISTA)[0]!.body).toEqual({ tipoCambio: "3.750" });
    const encabezado = within(tabla).getAllByRole("row")[0]!;
    expect(within(encabezado).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([...T.columnas]);
    for (const [casillero, cifras] of [
      [M.casilleros.biDg, ["100.00", "370.00", "375.00"]],
      [M.casilleros.igvDg, ["18.00", "66.60", "67.50"]],
      [M.casilleros.total, ["118.00", "436.60", "442.50"]],
    ] as const) {
      for (const cifra of cifras) expect(renglon(m.d, casillero)).toContain(cifra);
    }
    expect(m.d.queryByRole("radio")).toBeNull();
    expect(m.f.de(GUARDAR)).toHaveLength(0);
  });

  it.each([
    ["mixta 21.48 / 1.61", { biDg: "79.48", igvDg: "5.96" }, { biDg: "80.55", igvDg: "6.04" }, "86.59"],
    ["redondeo USD: 0.56 + 0.11 = 0.67", { biDg: "0.50", igvDg: "0.10" }, { biDg: "0.56", igvDg: "0.11" }, "0.67"],
    ["con ISC", { biDg: "370.00", isc: "37.00" }, { biDg: "375.00", isc: "37.50" }, "412.50"],
  ])("caso real, %s: se ven las cifras del servidor, sin recalcular", async (_n, antes, despues, total) => {
    const fila = filaDe({ ...USD, montos: montosDe(antes) });
    const m = await montar(fila, { [VISTA]: (l) => ok(recalculada(fila, cuerpoDe(l), montosDe(despues))) });
    await m.escribirTc("3.750");
    await m.d.findByRole("table");
    for (const [columna, valor] of Object.entries(despues)) {
      expect(renglon(m.d, M.casilleros[columna as keyof typeof M.casilleros])).toContain(valor);
    }
    expect(renglon(m.d, M.casilleros.total)).toContain(total);
  });

  it("guarda con la versión base y lo cambiado, recarga fila, resumen y pie, avisa, cierra y devuelve el foco", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: guardado() });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.usuario.click(m.guardar());

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.f.de(GUARDAR)).toHaveLength(1);
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, tipoCambio: "3.750" });
    expect(m.contexto.recargarFila).toHaveBeenCalledWith(ID);
    expect(m.contexto.recargarResumen).toHaveBeenCalledTimes(1);
    expect(m.alAvisar).toHaveBeenCalledWith(T.corregida, "ok");
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: nombreBoton(USD) })));
  });

  it("fecha y TC juntos viajan los dos, en la vista y al guardar", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: guardado() });
    m.ponerFecha("2026-10-06");
    await m.escribirTc("3.750");
    await vi.waitFor(() => expect(m.f.de(VISTA).at(-1)?.body).toEqual({ fecha: "2026-10-06", tipoCambio: "3.750" }));
    await m.habilitado();
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, fecha: "2026-10-06", tipoCambio: "3.750" });
  });

  it("dos clics en «Guardar» envían una sola corrección", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: guardado() });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.usuario.dblClick(m.guardar());
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.f.de(GUARDAR)).toHaveLength(1);
  });
});

describe("«Guardar» exige una vista al día", () => {
  it("al cambiar otra vez el TC se deshabilita enseguida y Enter no guarda la vista vieja", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: guardado() });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.escribirTc("3.800");
    expect(m.guardar().disabled).toBe(true);
    await m.usuario.keyboard("{Enter}");
    expect(m.f.de(GUARDAR)).toHaveLength(0);
    await m.habilitado();
    expect(renglon(m.d, M.casilleros.total)).toContain("448.40");
  });

  it("una vista que llega tarde no pisa la nueva", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: guardado() });
    // Retiene solo la respuesta de la vista con 3.750.
    const real = globalThis.fetch;
    let soltar: (() => void) | null = null;
    vi.stubGlobal("fetch", async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const respuesta = await real(entrada, init);
      if (String(init?.body ?? "").includes("3.750")) await new Promise<void>((r) => (soltar = r));
      return respuesta;
    });
    await m.escribirTc("3.750");
    await vi.waitFor(() => expect(soltar).not.toBeNull());
    await m.escribirTc("3.800");
    await m.habilitado();
    soltar!();
    await pausa();

    expect(renglon(m.d, M.casilleros.total)).toContain("448.40");
    expect(renglon(m.d, M.casilleros.total)).not.toContain("442.50");
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, tipoCambio: "3.800" });
  });
});

describe("CA-7 y CA-14: hay que elegir qué pasa con los soles", () => {
  const casos = [
    ["CA-7, sin tipo de cambio", SIN_TC, "sin_tc", [T.convertir, T.yaEnSoles], A_3750],
    ["CA-14, soles corregidos a mano", filaDe({ ...USD, montos: A_3750 }), "soles_editados", [T.recalcular, T.dejar],
      montosDe({ biDg: "380.06", igvDg: "68.40" })],
  ] as const;

  it.each(casos)("%s: sin elegir no se guarda; elegido, se pide la vista con la elección y se guarda", async (_n, fila, motivo, opciones, convertidos) => {
    const m = await montar(fila, { [VISTA]: vistaConEleccion(fila, motivo, convertidos), [GUARDAR]: guardado(fila) });
    const [convertir, mantener] = opciones;
    await m.escribirTc("3.750");
    const radio = await m.d.findByRole<HTMLInputElement>("radio", { name: convertir });
    const otro = m.d.getByRole<HTMLInputElement>("radio", { name: mantener });
    expect([radio.checked, otro.checked]).toEqual([false, false]);
    // `soles` no se envía hasta que la vista lo pide.
    expect(m.f.de(VISTA)[0]!.body).toEqual({ tipoCambio: "3.750" });
    expect(m.guardar().disabled).toBe(true);
    expect(m.d.queryByRole("table")).toBeNull();
    m.campoTc().focus();
    await m.usuario.keyboard("{Enter}");
    expect(m.f.de(GUARDAR)).toHaveLength(0);

    await m.usuario.click(otro);
    await m.habilitado();
    expect(m.f.de(VISTA).at(-1)!.body).toEqual({ tipoCambio: "3.750", soles: "mantener" });

    // La vista con elección ya no dice que haya que elegir: las opciones siguen para poder cambiar.
    await m.usuario.click(m.d.getByRole("radio", { name: convertir }));
    await vi.waitFor(() => expect(m.f.de(VISTA).at(-1)!.body).toEqual({ tipoCambio: "3.750", soles: "convertir" }));
    await m.habilitado();
    expect(renglon(m.d, M.casilleros.total)).toContain(convertidos.total);
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, tipoCambio: "3.750", soles: "convertir" });
  });

  it("si vuelve al TC de la fila y cambia solo la fecha, la elección anterior ya no viaja ni se ve", async () => {
    const fila = filaDe({ ...USD, montos: A_3750 });
    const m = await montar(fila, { [VISTA]: vistaConEleccion(fila, "soles_editados", A_3800), [GUARDAR]: guardado(fila) });
    await m.escribirTc("3.750");
    await m.usuario.click(await m.d.findByRole("radio", { name: T.dejar }));
    await m.habilitado();

    await m.escribirTc("3.700");
    m.ponerFecha("2026-10-06");
    await vi.waitFor(() => expect(m.f.de(VISTA).at(-1)!.body).toEqual({ fecha: "2026-10-06" }));
    await m.habilitado();
    expect(m.d.queryByRole("radio")).toBeNull();
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
    expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, fecha: "2026-10-06" });
  });
});

describe("CA-9: avisos, que no bloquean", () => {
  it("en dólares, cambiar la fecha avisa «revisa el tipo de cambio» y deja guardar", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeFecha(USD, ["revisa_tipo_cambio"]) });
    expect(m.d.queryByText(T.revisaTc)).toBeNull();
    m.ponerFecha("2026-10-06");
    expect(await m.d.findByText(T.revisaTc)).toBeTruthy();
    expect(m.guardar().disabled).toBe(false);
  });

  it.each([
    ["solo la fecha", "2026-10-06", null, T.igvPorFecha, T.igvPorTc],
    ["solo el tipo de cambio", null, "3.750", T.igvPorTc, T.igvPorFecha],
    ["los dos", "2026-10-06", "3.750", T.igvPorFecha, T.igvPorTc],
  ])("el IGV deja de cuadrar al cambiar %s", async (_n, fecha, tc, seVe, noSeVe) => {
    const m = await montar(USD, { [VISTA]: vistaDeFecha(USD, ["igv_no_cuadra"]) });
    if (fecha !== null) m.ponerFecha(fecha);
    if (tc !== null) await m.escribirTc(tc);
    await m.habilitado();
    expect(m.d.getByText(seVe)).toBeTruthy();
    expect(m.d.queryByText(noSeVe)).toBeNull();
  });
});

describe("CA-8: «por confirmar» y «por revisar»", () => {
  it.each(["por_confirmar", "por_revisar"] as const)(
    "%s: el TC se rechaza con su explicación y la fecha sí se guarda",
    async (estadoMontos) => {
      const fila = filaDe({ ...USD, estadoMontos, origen: estadoMontos === "por_confirmar" ? "agregada" : "sire" });
      const m = await montar(fila, {
        [VISTA]: (l) =>
          cuerpoDe(l).tipoCambio === undefined ? vistaDeFecha(fila)(l) : rechazo(409, "montos_sin_confirmar"),
        [GUARDAR]: guardado(fila),
      });
      await m.escribirTc("3.800");
      expect(await m.d.findByText(T.confirmaMontos)).toBeTruthy();
      expect(m.guardar().disabled).toBe(true);

      await m.escribirTc("3.700");
      m.ponerFecha("2026-10-06");
      await m.habilitado();
      expect(m.d.queryByText(T.confirmaMontos)).toBeNull();
      await m.usuario.click(m.guardar());
      await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(1));
      expect(m.f.de(GUARDAR)[0]!.body).toEqual({ versionBase: 1, fecha: "2026-10-06" });
    },
  );
});

describe("rechazos del servidor (CA-10 y CA-12)", () => {
  it("un TC fuera de rango (400 en la vista) se explica y no deja guardar", async () => {
    const m = await montar(USD, { [VISTA]: rechazo(400, "solicitud_invalida") });
    await m.escribirTc("0.375");
    expect(await m.d.findByText(M.errores.solicitud_invalida!)).toBeTruthy();
    expect(m.guardar().disabled).toBe(true);
    expect(m.d.queryByRole("table")).toBeNull();
  });

  it("si la vista falla, no deja guardar y «Reintentar» la vuelve a pedir", async () => {
    const m = await montar(USD, {
      [VISTA]: (l, vez) => (vez === 1 ? rechazo(500, "error_interno") : ok(recalculada(USD, cuerpoDe(l), A_3750))),
    });
    await m.escribirTc("3.750");
    const reintentar = await m.d.findByRole("button", { name: M.reintentar });
    expect(m.guardar().disabled).toBe(true);
    await m.usuario.click(reintentar);
    await m.habilitado();
    expect(m.f.de(VISTA)).toHaveLength(2);
  });

  it.each([
    [409, "version_obsoleta", { versionVigente: 2 }, M.versionObsoleta],
    [409, "periodo_generado", {}, M.errores.periodo_generado!],
    [409, "fila_excluida", {}, M.errores.fila_excluida!],
    [409, "montos_sin_confirmar", {}, T.confirmaMontos],
    [404, "no_encontrada", {}, M.errores.no_encontrada!],
  ])("al guardar, %i %s: recarga fila, resumen y pie, lo explica y no dice que se corrigió", async (status, codigo, extra, mensaje) => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd, [GUARDAR]: rechazo(status, codigo, extra) });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.usuario.click(m.guardar());

    await vi.waitFor(() => expect(screen.getAllByText(mensaje).length).toBeGreaterThan(0));
    expect(m.contexto.recargarFila).toHaveBeenCalledWith(ID);
    expect(m.contexto.recargarResumen).toHaveBeenCalled();
    expect(m.alAvisar).not.toHaveBeenCalledWith(expect.anything(), "ok");
  });

  it("si la compra ya no existe al pedir la vista (404), recarga fila, resumen y pie", async () => {
    const m = await montar(USD, { [VISTA]: rechazo(404, "no_encontrada") });
    await m.escribirTc("3.750");
    expect(await m.d.findByText(M.errores.no_encontrada!)).toBeTruthy();
    await vi.waitFor(() => expect(m.contexto.recargarFila).toHaveBeenCalledWith(ID));
    expect(m.contexto.recargarResumen).toHaveBeenCalled();
    expect(m.guardar().disabled).toBe(true);
  });

  it("tras 409, con la fila recargada vuelve a pedir la vista y no reenvía la fecha que corrigió la otra persona", async () => {
    const m = await montar(USD, {
      [VISTA]: vistaDeUsd,
      [GUARDAR]: (_l, vez) => (vez === 1 ? rechazo(409, "version_obsoleta", { versionVigente: 2 }) : guardado()),
    });
    await m.escribirTc("3.750");
    await m.habilitado();
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.contexto.recargarFila).toHaveBeenCalled());
    const vistas = m.f.de(VISTA).length;

    m.rerender({ ...USD, version: 2, fecha: "2026-10-09" });
    // El diálogo sigue abierto, como «Datos para SUNAT», con la fila nueva.
    await vi.waitFor(() => expect(m.f.de(VISTA).length).toBeGreaterThan(vistas));
    await m.habilitado();
    expect(m.f.de(VISTA).at(-1)!.body).toEqual({ tipoCambio: "3.750" });
    expect(m.campoFecha().value).toBe("2026-10-09");
    await m.usuario.click(m.guardar());
    await vi.waitFor(() => expect(m.f.de(GUARDAR)).toHaveLength(2));
    expect(m.f.de(GUARDAR)[1]!.body).toEqual({ versionBase: 2, tipoCambio: "3.750" });
  });
});

describe("teclado y 390 px", () => {
  it.each(["Esc", "Cancelar"])("%s cierra sin guardar y devuelve el foco a «Acciones»", async (como) => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd });
    await m.escribirTc("3.750");
    await m.habilitado();
    if (como === "Esc") await m.usuario.keyboard("{Escape}");
    else await m.usuario.click(m.d.getByRole("button", { name: M.cancelar }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(m.f.de(GUARDAR)).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: nombreBoton(USD) }));
  });

  it("Tab y Mayús+Tab no salen del diálogo", async () => {
    const m = await montar(USD, { [VISTA]: vistaDeUsd });
    await m.escribirTc("3.750");
    await m.habilitado();
    for (const shift of [false, true]) {
      for (let i = 0; i < 8; i += 1) {
        await m.usuario.tab({ shift });
        expect(m.dialogo.contains(document.activeElement)).toBe(true);
      }
    }
  });

  // jsdom no mide el diseño: se fijan las clases del alto táctil y del desplazamiento propio, como en las demás piezas.
  it("los controles miden 44 px bajo 1024 px y el diálogo se desplaza por dentro", async () => {
    const m = await montar(SIN_TC, { [VISTA]: vistaConEleccion(SIN_TC, "sin_tc", A_3750) });
    await m.escribirTc("3.750");
    const radio = await m.d.findByRole("radio", { name: T.convertir });
    expect(radio.closest("label")?.className).toContain("min-h-11");
    for (const control of [m.campoFecha(), m.campoTc(), m.guardar(), m.d.getByRole("button", { name: M.cancelar })]) {
      expect(control.className).toContain("max-lg:h-11");
    }
    expect(m.dialogo.className).toContain("overflow-y-auto");
  });
});
