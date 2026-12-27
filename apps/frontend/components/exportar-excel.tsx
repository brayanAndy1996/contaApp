"use client";

import { useState } from "react";
import type { ArchivoExcel, RechazoExcel } from "../lib/exportar-excel";
import { Alert, Button } from "./ui";

// «Exportar a Excel» de compras y ventas (spec 015, D-15; 059a, R-6): descarga el Excel del periodo entero (no del filtro)
// y lo guarda con un enlace temporal; el archivo nunca se interpreta aquí. Un error del servidor sale como aviso.

export function ExportarExcel({
  pedirExcel,
  textos,
  periodoValido,
  className = "",
}: {
  pedirExcel: () => Promise<ArchivoExcel | RechazoExcel>;
  textos: {
    exportar: string;
    exportando: string;
    errorExportar: string;
    errores: Readonly<Record<string, string>>;
  };
  periodoValido: boolean;
  className?: string;
}) {
  const [exportando, setExportando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function exportar() {
    setExportando(true);
    setError(null);
    try {
      const r = await pedirExcel();
      if (!r.ok) {
        if (r.status === 401) return;
        // Con código conocido, 403 o 404 el servidor explica; si no, el aviso general de exportar.
        const conocido =
          r.status === 403 ||
          r.status === 404 ||
          (r.codigo !== "respuesta_invalida" && Object.hasOwn(textos.errores, r.codigo));
        setError(conocido ? r.mensaje : textos.errorExportar);
        return;
      }
      const url = URL.createObjectURL(r.archivo);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = r.nombre;
      enlace.rel = "noopener";
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(textos.errorExportar);
    } finally {
      setExportando(false);
    }
  }

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <Button
        variant="secundario"
        onClick={() => void exportar()}
        disabled={!periodoValido || exportando}
        className="min-h-11 lg:min-h-10"
      >
        {exportando ? textos.exportando : textos.exportar}
      </Button>
      <div aria-live="polite">{error && <Alert tono="error">{error}</Alert>}</div>
    </div>
  );
}
