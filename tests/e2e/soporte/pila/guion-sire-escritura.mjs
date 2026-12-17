// Precargado del worker de la E2E (spec 032, T19; `node --import`). El mock `MockSireEscritura` vive en memoria dentro del worker
// y la prueba no puede guionarlo por código: con el avance por defecto (01, 02, «sin errores») nunca saldría «Procesado con errores».
// Este archivo solo envuelve `reemplazarPropuesta` del mock (no toca producción): el PRIMER reemplazo de cada (RUC, periodo, libro)
// recibe un ticket que pasa por 01 y termina con dos reportes de errores (CA-14, 2 errores); los siguientes siguen el avance por
// defecto del mock. Sin red, sin datos reales. Se carga el mismo módulo que usa el worker (misma ruta real de `@contapp/sunat`).
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const { MockSireEscritura } = await import(
  pathToFileURL(join(raiz, "packages/sunat/dist/index.js")).href
);

const original = MockSireEscritura.prototype.reemplazarPropuesta;
const vistos = new Map();

MockSireEscritura.prototype.reemplazarPropuesta = async function (
  token,
  solicitud,
) {
  const ticket = await original.call(this, token, solicitud);
  const clave = `${solicitud.ruc}|${solicitud.periodo}|${solicitud.libro}`;
  const veces = (vistos.get(clave) ?? 0) + 1;
  vistos.set(clave, veces);
  if (veces === 1) {
    this.guionarTicket(
      ticket.numTicket,
      { estado: "en_proceso", codigo: "01" },
      {
        estado: "con_errores",
        reportes: [
          { nombre: "REPORTE-ERRORES-1.zip", codTipo: "1" },
          { nombre: "REPORTE-ERRORES-2.zip", codTipo: "2" },
        ],
      },
    );
  } else {
    this.guionarTicket(
      ticket.numTicket,
      { estado: "en_proceso", codigo: "01" },
      { estado: "sin_errores" },
    );
  }
  return ticket;
};
