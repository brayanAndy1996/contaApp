"use client";

import { CircleAlert, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { MENSAJES_LUPA as L, validarArchivoXml } from "../../lib/lupa-compras";
import { cn } from "../../lib/utils";
import { Alert, buttonVariants } from "../ui";

// `SelectorXml` (spec 016, T16; CA-12, CA-13, D-3; movido aquí por la spec 034, D-6): elegir o arrastrar un archivo.
// Comprueba que no esté vacío y que no pase de 1 MiB ANTES de enviar nada; el servidor vuelve a validar (413). No lee
// ni interpreta el contenido: lo entrega como `File` a quien lo use (la lupa de compras, la de ventas, «Agregar desde XML»).

const ACEPTA = ".xml,text/xml,application/xml";

export function SelectorXml({
  etiqueta = L.subir.boton,
  ocupado = false,
  deshabilitado = false,
  titulo,
  alElegir,
  alRechazar,
}: {
  etiqueta?: string;
  /** Mientras se envía no se acepta otro archivo. */
  ocupado?: boolean;
  deshabilitado?: boolean;
  /** Motivo de la deshabilitación (tooltip). */
  titulo?: string;
  /** Recibe el archivo ya comprobado (no vacío, ≤ 1 MiB). */
  alElegir: (archivo: File) => void;
  /** Se llama cuando el archivo se rechaza aquí (vacío o de más de 1 MiB): quien lo usa limpia su propio error anterior. */
  alRechazar?: () => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [encima, setEncima] = useState(false);
  const idError = useId();
  const inactivo = ocupado || deshabilitado;

  function recibir(archivo: File | undefined): void {
    if (!archivo || inactivo) return;
    const motivo = validarArchivoXml(archivo);
    if (motivo !== null) {
      setError(motivo);
      alRechazar?.();
      return;
    }
    setError(null);
    alElegir(archivo);
  }

  function alSoltar(e: DragEvent<HTMLDivElement>): void {
    e.preventDefault();
    setEncima(false);
    recibir(e.dataTransfer.files[0]);
  }

  return (
    <div className="flex flex-col gap-1">
      <div
        role="group"
        aria-label={L.subir.zona}
        onDragOver={(e) => {
          e.preventDefault();
          if (!inactivo) setEncima(true);
        }}
        onDragLeave={() => setEncima(false)}
        onDrop={alSoltar}
        className={cn(
          "flex flex-wrap items-center gap-2 rounded-control border border-dashed border-linea-control p-2",
          encima && "border-primario bg-hoja-alterna",
        )}
      >
        <label
          title={titulo}
          className={cn(
            buttonVariants({ variant: "secundario", size: "sm" }),
            "max-lg:h-11 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primario",
            inactivo && "cursor-not-allowed opacity-45",
          )}
        >
          <Upload aria-hidden />
          {etiqueta}
          <input
            ref={entrada}
            type="file"
            accept={ACEPTA}
            disabled={inactivo}
            aria-describedby={error ? idError : undefined}
            onChange={(e) => {
              recibir(e.target.files?.[0]);
              // Permite elegir de nuevo el mismo archivo tras un error.
              e.target.value = "";
            }}
            className="sr-only"
          />
        </label>
        <span className="text-xs text-tinta-suave">{L.subir.arrastrar}</span>
      </div>
      {error && (
        <Alert id={idError} tono="error">
          <CircleAlert aria-hidden />
          {error}
        </Alert>
      )}
    </div>
  );
}
