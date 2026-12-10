import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FILA_ID, MENSAJES_ARCHIVO as M, previoConErrorDe, previoDe } from "../../pruebas/archivos";
import { PrevioArchivo } from "./previo-archivo";

// Spec 043 · T6 (R-3, R-4): aviso de archivo vacío y explicación de los errores de los datos que pide el formato oficial.

afterEach(cleanup);

const error = (codigo: string, campo: string) => ({
  filaId: FILA_ID,
  comprobante: "E001-77",
  codigo,
  campo,
  destino: null,
  explicacion: `Explicación de ${codigo}`,
  diferencia: null,
  excluible: false,
});

describe("<PrevioArchivo /> · formato oficial (043)", () => {
  it("R-3: el aviso SIN_FILAS se muestra con su texto, aparte de la lista de avisos", () => {
    const previo = previoDe({
      avisos: [{ filaId: null, comprobante: null, codigo: "SIN_FILAS", explicacion: "Sin operaciones: se enviará un archivo vacío" }],
    });
    render(<PrevioArchivo previo={previo} />);

    expect(screen.getByRole("note", { name: M.codigosPrevio.SIN_FILAS }).textContent).toBe("Sin operaciones: se enviará un archivo vacío");
    expect(screen.queryByRole("region", { name: M.tituloAvisos })).toBeNull();
  });

  it("R-3: sin SIN_FILAS no hay aviso de archivo vacío", () => {
    render(<PrevioArchivo previo={previoDe()} />);
    expect(screen.queryByText(M.sinOperaciones)).toBeNull();
  });

  it("R-4: cada error nuevo se explica una vez y se avisa de las filas descargadas antes", () => {
    const previo = previoConErrorDe({
      errores: [
        error("FALTA_VENCIMIENTO", "fechaVencimiento"),
        error("FALTA_VENCIMIENTO", "fechaVencimiento"),
        error("FALTA_DOC_MODIFICADO", "modSerie"),
        error("DAM_ANIO", "damAnio"),
        error("FALTA_NOMBRE_CLIENTE", "nombreContraparte"),
      ],
    });
    render(<PrevioArchivo previo={previo} libro="compras" />);

    const errores = screen.getByRole("region", { name: M.tituloErrores });
    for (const c of ["FALTA_VENCIMIENTO", "FALTA_DOC_MODIFICADO", "DAM_ANIO", "FALTA_NOMBRE_CLIENTE"]) {
      expect(within(errores).getAllByText(M.ayudaDatosOficiales[c]!)).toHaveLength(1);
      expect(within(errores).getAllByText(M.codigosPrevio[c]!).length).toBeGreaterThan(0);
      expect(within(errores).queryByText(c)).toBeNull();
    }
    expect(within(errores).getByText(M.filasViejasAviso)).toBeTruthy();
    expect(within(errores).getByText(M.filasViejasEditar)).toBeTruthy();
  });

  it("error: sin errores nuevos no aparece el aviso de filas viejas; en ventas también ofrece editar", () => {
    const sinNuevos = previoConErrorDe();
    const { unmount } = render(<PrevioArchivo previo={sinNuevos} />);
    expect(screen.queryByText(M.filasViejasAviso)).toBeNull();
    unmount();

    render(<PrevioArchivo previo={previoConErrorDe({ errores: [error("FALTA_NOMBRE_CLIENTE", "nombreContraparte")] })} libro="ventas" />);
    expect(screen.getByText(M.filasViejasAviso)).toBeTruthy();
    expect(screen.getByText(M.filasViejasEditar)).toBeTruthy();
  });
});
