"use client";

import type { ComparacionFila } from "@contapp/shared";
import { MENSAJES_COMPRAS as M } from "../../lib/compras";
import { MENSAJES_LUPA as L } from "../../lib/lupa-compras";
import { conMiles } from "../../lib/montos-compras";
import { cn } from "../../lib/utils";
import { Alert, Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";

// Comparación SIRE y XML por columna, compartida por compras y ventas (spec 034, D-6; spec 016, D-9, CA-14, RF-093). Las diferencias se resaltan con texto
// («Difiere») además del fondo y el peso de letra, no solo con color. Cada diferencia lleva la regla y la
// explicación del hallazgo que la cubre (p. ej. R-MIX). Las cifras vienen del servidor: aquí solo se les da formato.

/** Fila comparable: la de compras (`ComparacionFila`) o la de ventas; solo cambia el conjunto de columnas. */
export type FilaComparacion = Omit<ComparacionFila, "columna"> & {
  columna: string;
  /** Spec 060a (R-8): la fila no se compara (ventas: el XML no totaliza exportación ni IVAP). */
  sinComparar?: boolean;
};

export function ComparacionXml({
  filas,
  hayXml,
  columnas = L.comparacion.columnas,
  comparable = true,
  tituloSire,
  tipoCambio,
  textoNoSeCompara = L.comparacion.noSeCompara,
}: {
  filas: readonly FilaComparacion[];
  hayXml: boolean;
  /** Etiqueta de cada columna comparada (por defecto, las 7 de compras); venta pasa las suyas. */
  columnas?: Readonly<Record<string, string>>;
  /** Spec 072: `false` si la compra está en soles y el XML en dólares; entonces nada «difiere». */
  comparable?: boolean;
  /** Spec 059b: título de la columna de los montos vigentes cuando ya no son los del SIRE (ventas corregidas). */
  tituloSire?: string;
  /** Spec 072 (R-11): el de la fila; se dice cuando el XML en dólares llega convertido a soles (`xmlOriginal`). */
  tipoCambio?: string | null;
  /** Aviso cuando `comparable` es `false` (ventas dice «venta», no «compra»). */
  textoNoSeCompara?: string;
}) {
  const T = L.comparacion;
  const convertido = filas.some((f) => f.xmlOriginal !== undefined);
  // Con los dólares debajo de los soles, las celdas se alinean por su primera línea.
  const alineado = convertido ? "align-baseline" : undefined;
  return (
    <section aria-label={L.secciones.comparacion} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-tinta">{L.secciones.comparacion}</h3>
      {!hayXml && <p className="text-sm text-tinta-media">{T.sinXmlNota}</p>}
      {!comparable && (
        <Alert tono="aviso" role="note">
          {textoNoSeCompara}
        </Alert>
      )}
      {convertido && tipoCambio != null && (
        <p className="text-sm text-tinta-media">{T.convertido(tipoCambio)}</p>
      )}
      <Table aria-label={T.tabla}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">{T.columna}</TableHead>
            <TableHead scope="col" className="text-right">
              {!comparable ? T.sireSoles : (tituloSire ?? (convertido ? T.sireSoles : T.sire))}
            </TableHead>
            <TableHead scope="col" className="text-right">
              {!comparable ? T.xmlDolares : convertido ? T.xmlSoles : T.xml}
            </TableHead>
            <TableHead scope="col" className="pl-4">{T.estado}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filas.map((f) => {
            const difiere = comparable && f.difiere;
            const estado = f.sinComparar
              ? T.sinComparar
              : f.xml === null
                ? T.sinXml
                : !comparable
                  ? T.sinComparar
                  : difiere
                    ? T.difiere
                    : T.coincide;
            return (
              <TableRow
                key={f.columna}
                data-difiere={difiere ? "true" : "false"}
                className={difiere ? "bg-aviso-fondo font-medium text-aviso hover:bg-aviso-fondo" : "text-tinta"}
              >
                <TableHead
                  scope="row"
                  className={cn("whitespace-normal border-0 py-2 text-sm font-normal text-inherit", alineado)}
                >
                  {columnas[f.columna] ?? f.columna}
                </TableHead>
                <TableCell numerico className={cn("py-2", alineado)}>{conMiles(f.sire)}</TableCell>
                <TableCell numerico className={cn("py-2", alineado)}>
                  {f.xml === null ? L.cabecera.sinDato : conMiles(f.xml)}
                  {f.xmlOriginal !== undefined && (
                    <span className="block text-xs font-normal">{T.dolares(conMiles(f.xmlOriginal))}</span>
                  )}
                </TableCell>
                <TableCell className={cn("py-2 pl-4 text-left", alineado)}>
                  <span>{estado}</span>
                  {difiere && f.regla !== undefined && (
                    <Badge tono="aviso" className="ml-2 h-auto min-h-6 whitespace-normal border border-aviso-borde py-0.5">
                      {`${f.regla} · ${M.hallazgos[f.regla]}`}
                    </Badge>
                  )}
                  {/* Con dólares y TC la explicación es larga: sin ancho mínimo, en 390 px la fila se estira. */}
                  {difiere && f.explicacion !== undefined && (
                    <p className={cn("text-xs font-normal", convertido && "min-w-48")}>{f.explicacion}</p>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
