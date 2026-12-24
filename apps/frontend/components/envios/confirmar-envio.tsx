"use client";

import { useRef, useState, type FormEvent } from "react";
import type { ConfirmarEnvioRespuestaDto, OperacionEnvio, PrepararEnvioRespuestaDto, ResumenEnvioDto } from "@contapp/shared";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_ARCHIVO } from "../../lib/archivos";
import { conMiles } from "../../lib/montos-compras";
import { MENSAJES_ENVIO as M, confirmarEnvio, type LibroEnvio } from "../../lib/envios";
import { AvisosMoneda } from "../archivos/avisos-moneda";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "../ui";

// Doble confirmación del envío a SUNAT (spec 032, T12; R-5, CA-1, CA-2, CA-9). Segunda mitad de R-5: `confirmar` exige el
// `confirmacionId` que devolvió `preparar`, el SHA-256 completo del ZIP y el periodo AAAAMM que la persona ESCRIBE. El
// resumen muestra el SHA-256 abreviado: el completo nunca sale en pantalla. El servidor vuelve a decidir (409/422); aquí
// solo se muestra, se envía y se avisa. Ocultar o deshabilitar es comodidad: el backend valida (RNF-007).

/**
 * Lo que devolvió `preparar` (`prepararEnvioRespuestaSchema`). `libro` y `operacion` del resumen se leen como texto: el
 * servidor ya los validó y aquí solo se muestran (un valor desconocido sale tal cual, nunca rompe la pantalla).
 */
export type ConfirmacionEnvio = Omit<PrepararEnvioRespuestaDto, "resumen"> & {
  resumen: Omit<ResumenEnvioDto, "libro" | "operacion"> & { libro: string; operacion: string };
};

const TITULOS: Record<OperacionEnvio, string> = {
  reemplazar: M.tituloConfirmar,
  aceptar: M.tituloConfirmarAceptar,
  preliminar: M.tituloConfirmarPreliminar,
};

export function ConfirmarEnvio({
  clienteId,
  periodo,
  libro,
  operacion,
  confirmacion,
  sha256Zip,
  alConfirmado,
  alCancelar,
}: {
  clienteId: string;
  periodo: string;
  libro: LibroEnvio;
  operacion: OperacionEnvio;
  /** Respuesta de `preparar`. */
  confirmacion: ConfirmacionEnvio;
  /** SHA-256 completo (64 hex) de la versión que se envía: viaja en `confirmar`, no se muestra. */
  sha256Zip: string;
  alConfirmado: (r: ConfirmarEnvioRespuestaDto) => void;
  alCancelar: () => void;
}) {
  const [escrito, setEscrito] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enCurso = useRef(false);
  const { resumen: r } = confirmacion;
  const periodoCorrecto = escrito === periodo;

  async function confirmar() {
    if (!periodoCorrecto || enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      const res = await confirmarEnvio(clienteId, periodo, libro, {
        confirmacionId: confirmacion.confirmacionId,
        sha256Zip,
        periodoEscrito: escrito,
      });
      if (res.ok) {
        // Éxito: la pantalla cierra el modal. `enCurso` queda tomado: ningún clic más vuelve a confirmar (CA-8).
        alConfirmado(res.datos);
        return;
      }
      // 401: la sesión caducó y `api()` ya llevó al login.
      if (res.status !== 401) setError(res.mensaje);
      enCurso.current = false;
    } catch {
      enCurso.current = false;
      setError(MENSAJES.errorGeneral);
    } finally {
      setOcupado(false);
    }
  }

  function alEnviarFormulario(e: FormEvent) {
    e.preventDefault();
    void confirmar();
  }

  const impacto = r.resumen.impactoIgv;
  const textoImpacto = [
    impacto.DG !== null ? `DG ${conMiles(impacto.DG)}` : null,
    impacto.DGNG !== null ? `DGNG ${conMiles(impacto.DGNG)}` : null,
    impacto.DNG !== null ? `DNG ${conMiles(impacto.DNG)}` : null,
    `Total ${conMiles(impacto.total)}`,
  ]
    .filter((t): t is string => t !== null)
    .join(" · ");

  const filas: [string, string][] = [
    [M.resumen.ruc, r.ruc],
    [M.resumen.razonSocial, r.razonSocial],
    [M.resumen.periodo, r.periodo],
    [M.resumen.libro, Object.hasOwn(M.libros, r.libro) ? M.libros[r.libro as LibroEnvio] : r.libro],
    [M.resumen.version, String(r.version)],
    [M.resumen.archivo, r.nombreArchivo],
    [M.resumen.filas, String(r.filas)],
    [M.resumen.modificadas, String(r.resumen.modificadas)],
    [M.resumen.excluidas, String(r.resumen.excluidas)],
    [M.resumen.agregadas, String(r.resumen.agregadas)],
    [M.resumen.impactoIgv, textoImpacto],
    [M.resumen.sha256, r.sha256Abreviado],
  ];

  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !ocupado) alCancelar();
      }}
    >
      <DialogContent className="max-w-lg">
        <form onSubmit={alEnviarFormulario} noValidate className="flex min-w-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{TITULOS[operacion]}</DialogTitle>
            <DialogDescription>{M.advertencia[operacion]}</DialogDescription>
          </DialogHeader>

          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            {filas.map(([etiqueta, valor]) => (
              <div key={etiqueta} className="contents">
                <dt className="font-semibold text-tinta-media">{etiqueta}</dt>
                <dd className="m-0 min-w-0 break-words">{valor}</dd>
              </div>
            ))}
          </dl>

          <AvisosMoneda avisos={r.avisosMoneda} textos={MENSAJES_ARCHIVO.avisosMoneda.confirmarEnvio} />

          <Label htmlFor="envio-periodo-escrito">
            {M.etiquetaPeriodo}
            <Input
              id="envio-periodo-escrito"
              inputMode="numeric"
              autoComplete="off"
              value={escrito}
              disabled={ocupado}
              onChange={(e) => setEscrito(e.target.value.trim())}
            />
          </Label>

          <div aria-live="polite">{error && <Alert tono="error">{error}</Alert>}</div>

          <DialogFooter>
            <Button variant="secundario" disabled={ocupado} onClick={alCancelar} className="max-lg:h-11">
              {M.cancelar}
            </Button>
            <Button type="submit" disabled={!periodoCorrecto || ocupado} className="max-lg:h-11">
              {ocupado ? M.confirmando : M.confirmar[operacion]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
