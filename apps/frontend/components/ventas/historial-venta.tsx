"use client";

import type { VentaDto, VersionVenta } from "@contapp/shared";
import { etiquetaAutor } from "../../lib/autor";
import {
  MENSAJES_CORREGIR_VENTA as T,
  importeDeVersion,
  useVersionesVenta,
} from "../../lib/corregir-venta";
import { fechaHoraLima } from "../../lib/fechas";
import { conMiles, iguales } from "../../lib/montos-compras";
import { COLUMNAS_MONTO_VENTA, MENSAJES_VENTAS as M, type ColumnaMontoVenta } from "../../lib/ventas";
import { Alert, Button } from "../ui";
import { DialogTitle } from "../ui/dialog";
import { DialogoVenta } from "./version-venta";

// «Historial» de una venta (spec 059b, R-10). Solo lectura, desde `GET …/:ventaId/versiones`: en orden, quién, cuándo y
// lo que cada versión cambió respecto de la anterior. La versión 1 es la venta guardada y muestra sus montos.

/**
 * Montos de la versión 1 (los que no son cero, y el total) o las líneas «antes → después» de las demás. Con `conSigno`
 * (072: hay alguna versión en dólares) cada cifra dice su moneda, y cambiar de moneda cuenta como cambio aunque la cifra
 * sea la misma («Ya están en soles»).
 */
function lineasDe(anterior: VersionVenta | undefined, ver: VersionVenta, conSigno: boolean): string[] {
  const importe = (v: VersionVenta, c: ColumnaMontoVenta) =>
    conSigno ? importeDeVersion(v.montos[c], v.monedaMontos) : conMiles(v.montos[c]);
  return COLUMNAS_MONTO_VENTA.flatMap((c) => {
    if (anterior === undefined) {
      return c === "total" || !iguales(ver.montos[c], "0.00") ? [`${M.campos[c]}: ${importe(ver, c)}`] : [];
    }
    const enCero = iguales(anterior.montos[c], "0.00") && iguales(ver.montos[c], "0.00");
    const igual = iguales(anterior.montos[c], ver.montos[c]) && (anterior.monedaMontos === ver.monedaMontos || enCero);
    return igual ? [] : [`${M.campos[c]}: ${importe(anterior, c)} → ${importe(ver, c)}`];
  });
}

export function HistorialVenta({
  clienteId,
  periodo,
  ventaId,
  clave,
  origen,
  alCerrar,
  alRechazo,
}: {
  clienteId: string;
  periodo: string;
  ventaId: string;
  clave: string;
  /** Sin autor, la versión 1 de una venta del SIRE es «SIRE»; una agregada a mano no lo es. */
  origen: VentaDto["origen"];
  alCerrar: () => void;
  alRechazo: (status: number) => void;
}) {
  const { datos, error } = useVersionesVenta(clienteId, periodo, ventaId, alRechazo);
  const conSigno = datos?.versiones.some((v) => v.monedaMontos === "USD") ?? false;
  return (
    <DialogoVenta alCerrar={alCerrar}>
      <DialogTitle className="text-lg">{T.historialDe(clave)}</DialogTitle>
      {error && <Alert tono="error">{error}</Alert>}
      {!error && datos === null && (
        <p role="status" className="m-0 text-sm text-tinta-suave">
          {T.cargandoVersiones}
        </p>
      )}
      {datos && (
        <ol className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
          {datos.versiones.map((ver, i) => (
            <li key={ver.n} className="rounded-control border border-linea p-2.5">
              <p className="m-0 font-semibold">
                <span>{T.version(ver.n)}</span> · <span>{i === 0 ? T.accionesVersion.primera : T.accionesVersion[ver.accion]}</span>
              </p>
              <p className="m-0 text-tinta-suave">
                <span>
                  {ver.autor ? etiquetaAutor(ver.autor) : origen === "manual" ? T.autorManual : T.autorSire}
                </span>{" "}
                · <span>{fechaHoraLima(ver.en)}</span>
              </p>
              {lineasDe(datos.versiones[i - 1], ver, conSigno).map((linea) => (
                <p key={linea} className="cifras m-0">
                  {linea}
                </p>
              ))}
            </li>
          ))}
        </ol>
      )}
      <Button variant="secundario" onClick={alCerrar} className="self-start max-lg:h-11">
        {T.cerrar}
      </Button>
    </DialogoVenta>
  );
}
