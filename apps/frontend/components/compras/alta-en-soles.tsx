"use client";

import { CircleAlert } from "lucide-react";
import { MENSAJES_ALTA_SOLES as A, type EstadoVistaSoles } from "../../lib/alta-soles";
import { conMiles } from "../../lib/montos-compras";
import { cn } from "../../lib/utils";
import { Alert, AlertDescription, Button, cifra } from "../ui";

// «Se guardará en soles» del alta en dólares (spec 072, T11; P-3). Solo muestra lo que convirtió el servidor: cadenas con
// formato. Las columnas en cero no se listan; el total, siempre.

export function AltaEnSoles<C extends string>({
  vista,
  columnas,
  alReintentar,
}: {
  vista: EstadoVistaSoles<Record<C | "total", string>>;
  /** Columnas de compra o de venta, en el orden en que se listan (sin el total). */
  columnas: ReadonlyArray<readonly [C, string]>;
  alReintentar: () => void;
}) {
  const monto = (nombre: string, valor: string, destacado = false) => (
    <div key={nombre} className="flex flex-col">
      <dt className="text-xs font-semibold text-tinta-suave">{nombre}</dt>
      <dd className={cn("m-0 text-sm text-tinta", destacado && "font-bold", cifra)}>S/ {conMiles(valor)}</dd>
    </div>
  );
  return (
    <section
      aria-label={A.titulo}
      aria-live="polite"
      className="flex flex-col gap-2 rounded-control border border-linea bg-hoja-alterna p-3"
    >
      <h4 className="m-0 text-sm font-semibold text-tinta">{A.titulo}</h4>
      {vista.estado === "incompleta" && <p className="m-0 text-sm text-tinta-media">{A.falta}</p>}
      {vista.estado === "calculando" && (
        <p role="status" className="m-0 text-sm text-tinta-media">
          {A.calculando}
        </p>
      )}
      {vista.estado === "error" && (
        <>
          <Alert tono="error">
            <CircleAlert aria-hidden />
            <AlertDescription>{A.error}</AlertDescription>
          </Alert>
          <Button variant="secundario" size="sm" onClick={alReintentar} className="w-fit max-lg:h-11">
            {A.reintentar}
          </Button>
        </>
      )}
      {vista.estado === "lista" && (
        <>
          <dl className="m-0 flex flex-wrap gap-x-6 gap-y-2">
            {columnas
              .filter(([columna]) => /[1-9]/.test(vista.montos[columna]))
              .map(([columna, nombre]) => monto(nombre, vista.montos[columna]))}
            {monto(A.total, vista.montos.total, true)}
          </dl>
          <p className="m-0 text-xs text-tinta-suave">{A.revisa}</p>
        </>
      )}
    </section>
  );
}
