import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { previoDe } from "../../pruebas/archivos";
import { PrevioArchivo } from "./previo-archivo";

// Spec 059 (revisión C13, R-4): con el periodo `enviado` no hay nada pendiente: el previo dice que ya se envió, sin
// «no se puede generar todavía». Con `generado` el texto de siempre no cambia. Los textos son literales.

afterEach(() => cleanup());

const ENVIADO = "El periodo ya se envió a SUNAT. Reábrelo solo si necesitas generar otra versión.";
const GENERADO =
  "El archivo no se puede generar todavía. El periodo ya está generado: reábrelo para generar de nuevo.";
const ARCHIVADO = "El archivo no se puede generar todavía. El cliente está archivado y es de solo lectura.";

const cerrado = (estado: "generado" | "enviado", motivo: "periodo_generado" | "cliente_archivado" = "periodo_generado") =>
  previoDe({ generable: false, motivo, estado: { estado, por: null, autor: null, en: null } });

describe.each(["compras", "ventas"] as const)("<PrevioArchivo /> · veredicto con el periodo cerrado (%s)", (libro) => {
  it("enviado: dice que ya se envió, sin «todavía»", () => {
    render(<PrevioArchivo previo={cerrado("enviado")} libro={libro} />);
    expect(screen.getByRole("status").textContent).toBe(ENVIADO);
  });

  it("generado: el texto no cambia", () => {
    render(<PrevioArchivo previo={cerrado("generado")} libro={libro} />);
    expect(screen.getByRole("status").textContent).toBe(GENERADO);
  });

  it("error: enviado con el cliente archivado no invita a reabrir", () => {
    render(<PrevioArchivo previo={cerrado("enviado", "cliente_archivado")} libro={libro} />);
    expect(screen.getByRole("status").textContent).toBe(ARCHIVADO);
  });
});
