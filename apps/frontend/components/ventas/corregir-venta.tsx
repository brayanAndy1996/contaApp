"use client";

import {
  COLUMNAS_VENTA_OPCIONALES,
  corregirVentaSchema,
  vistaCorregirVentaSchema,
  type VentaDto,
} from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_CORREGIR_VENTA as T,
  guardarCorreccionVenta,
  leerVersionesVenta,
  useVistaCorregirVenta,
} from "../../lib/corregir-venta";
import { conMiles, iguales, sumar } from "../../lib/montos-compras";
import {
  COLUMNAS_MONTO_VENTA,
  COMPONENTES_FIJOS_VENTA,
  COMPONENTES_VENTA,
  MENSAJES_VENTAS as M,
  estaPorConfirmar,
  type ColumnaMontoVenta,
  type ComponenteVenta,
} from "../../lib/ventas";
import { Alert, Button, Input, Label } from "../ui";
import { DialogTitle } from "../ui/dialog";
import { GrupoOpcionales } from "./grupo-opcionales";
import { DialogoVenta } from "./version-venta";

// «Corregir montos» (spec 059b, R-7, R-8; CA-6, CA-7, CA-12). Se editan los 12 componentes (060a: los de exportación, IVAP y descuentos, en un grupo); el total, el cuadre del IGV y
// los demás bloqueos salen de la vista del servidor. No se guarda sin una vista al día; un bloqueo se muestra y no impide
// guardar. Si el total del SIRE no cuadraba, los mismos montos ya son un cambio y la vista se pide al abrir.
//
// Tras un 409 de versión se releen `/versiones` (la fila puede haber salido de la página filtrada). Lo tecleado se
// conserva; no se vuelve a guardar hasta tener una versión posterior a la rechazada.

type Vigente = Pick<VentaDto, "version" | "cuadra" | "estadoMontos" | ColumnaMontoVenta>;

export function CorregirVentaDialogo({
  clienteId,
  periodo,
  venta: fila,
  bloqueo,
  alTerminar,
  alCancelar,
  alRechazo,
}: {
  clienteId: string;
  periodo: string;
  /** La fila de la página (o, si ya no está, la que se abrió): los campos sin tocar muestran lo más nuevo que se sepa. */
  venta: VentaDto;
  /** Motivo del bloqueo del periodo, si se bloqueó con el diálogo abierto. */
  bloqueo: string | null;
  alTerminar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó la vista o el guardado: la pantalla vuelve a pedir lo que muestra. */
  alRechazo: (status: number) => void;
}) {
  const [escritos, setEscritos] = useState<Partial<Record<ComponenteVenta, string>>>({});
  /** `null`: nadie plegó ni desplegó el grupo. */
  const [grupo, setGrupo] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);
  /** Lo leído tras un 409: vale mientras la fila de la página no traiga algo igual de nuevo. */
  const [releida, setReleida] = useState<Vigente | null>(null);
  const [versionRechazada, setVersionRechazada] = useState(0);
  const [errorDeLectura, setErrorDeLectura] = useState<string | null>(null);

  const venta: VentaDto = releida !== null && releida.version > fila.version ? { ...fila, ...releida } : fila;
  /** Lo que se tiene es lo que el servidor ya rechazó: guardar volvería a dar 409. */
  const desfasada = venta.version <= versionRechazada;

  // El teclado decimal de muchos celulares no trae el signo «-».
  const llevaSigno = venta.tipo === "07" || venta.tipo === "87" || COLUMNAS_MONTO_VENTA.some((c) => venta[c].startsWith("-"));

  const valor = (c: ComponenteVenta): string => escritos[c] ?? venta[c];
  const montos = Object.fromEntries(COMPONENTES_VENTA.map((c) => [c, valor(c).trim()])) as Record<ComponenteVenta, string>;
  const armado = vistaCorregirVentaSchema.safeParse({ montos });
  const grupoAbierto =
    grupo ?? COLUMNAS_VENTA_OPCIONALES.some((c) => escritos[c] !== undefined || !iguales(venta[c], "0.00"));
  // «500» y «500.00» son el mismo monto.
  const hayCambios = !venta.cuadra || COMPONENTES_VENTA.some((c) => !iguales(montos[c], venta[c]));
  const excluida = (venta.exclusion ?? null) !== null;
  // 072 (R-9): una por confirmar o una en USD sin tipo de cambio no se corrige; puede pasar con el diálogo abierto.
  const sinCorregir = estaPorConfirmar(venta)
    ? M.errores.montos_sin_confirmar!
    : venta.moneda === "USD" && venta.tipoCambio === null
      ? M.errores.venta_sin_tipo_cambio!
      : null;
  const motivoDeBloqueo = excluida ? M.errores.venta_excluida! : (sinCorregir ?? bloqueo);
  const cuerpo = armado.success && hayCambios && motivoDeBloqueo === null ? armado.data : null;

  const vista = useVistaCorregirVenta(clienteId, periodo, venta, cuerpo);
  const lista = vista.estado === "lista" ? vista.vista : null;
  const errorDeVista = vista.estado === "error" ? vista.error : null;
  const puedeGuardar = !ocupado && !desfasada && lista !== null && cuerpo !== null;

  const avisar = useRef(alRechazo);
  useEffect(() => {
    avisar.current = alRechazo;
  });
  // Una vez por respuesta.
  useEffect(() => {
    if (errorDeVista !== null) avisar.current(errorDeVista.status);
  }, [errorDeVista]);

  async function releer(): Promise<void> {
    setErrorDeLectura(null);
    const r = await leerVersionesVenta(clienteId, periodo, fila.id);
    if (!r.ok) {
      if (r.status !== 401) setErrorDeLectura(r.mensaje);
      return;
    }
    const ultima = r.datos.versiones.find((v) => v.n === r.datos.version);
    if (ultima === undefined) {
      setErrorDeLectura(MENSAJES.errorGeneral);
      return;
    }
    // `/versiones` no trae `cuadra`: es el de lo releído (D26, Σ de los doce = total, exacto), no el de la fila vieja.
    const cuadra = iguales(sumar(COMPONENTES_VENTA.map((c) => ultima.montos[c])), ultima.montos.total);
    // 072: otra persona pudo volver al original: una agregada en dólares queda otra vez por confirmar.
    const estadoMontos = ultima.monedaMontos === "USD" && fila.moneda === "USD" ? "por_confirmar" : "en_soles";
    setReleida({ ...ultima.montos, version: ultima.n, cuadra, estadoMontos });
  }

  async function reintentar(): Promise<void> {
    if (enviando.current) return;
    enviando.current = true;
    setOcupado(true);
    await releer();
    enviando.current = false;
    setOcupado(false);
  }

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (enviando.current || !puedeGuardar || cuerpo === null) return;
    const datos = corregirVentaSchema.safeParse({ versionBase: venta.version, ...cuerpo });
    if (!datos.success) {
      setError(M.datosInvalidos);
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await guardarCorreccionVenta(clienteId, periodo, venta.id, datos.data);
      if (r.ok) {
        alTerminar();
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      alRechazo(r.status);
      if (r.codigo === "version_obsoleta") {
        setVersionRechazada(venta.version);
        await releer();
      }
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    enviando.current = false;
    setOcupado(false);
  }

  const campo = (c: ComponenteVenta, conSigno = false) => (
    <Label key={c}>
      {M.campos[c]}
      <Input
        type="text"
        inputMode={conSigno || llevaSigno ? "text" : "decimal"}
        autoComplete="off"
        value={valor(c)}
        onChange={(e) => {
          setEscritos((previos) => ({ ...previos, [c]: e.target.value }));
          setError(null);
        }}
        disabled={ocupado}
        className="cifra min-w-0 font-normal max-lg:h-11"
      />
    </Label>
  );

  const titulo = `${T.corregir} ${venta.serie}-${venta.numero}`;
  const mensaje = error ?? errorDeVista?.mensaje ?? motivoDeBloqueo;

  return (
    <DialogoVenta
      ocupado={ocupado}
      alCerrar={alCancelar}
      // Arriba: los bloqueos aparecen y desaparecen sin mover los campos.
      className="top-4 max-w-xl translate-y-0 gap-3 max-sm:p-4 sm:top-[6dvh] sm:max-h-[calc(94dvh-16px)]"
    >
      <DialogTitle className="text-lg">{titulo}</DialogTitle>
      <form onSubmit={(e) => void enviar(e)} noValidate className="flex flex-col gap-3">
        {venta.moneda === "USD" && venta.tipoCambio !== null && sinCorregir === null && (
          <p className="m-0 text-sm text-tinta-media">{T.enSoles(venta.tipoCambio)}</p>
        )}
        <div className="grid grid-cols-2 gap-3">{COMPONENTES_FIJOS_VENTA.map((c) => campo(c))}</div>
        <GrupoOpcionales abierto={grupoAbierto} alAlternar={() => setGrupo(!grupoAbierto)}>
          <div className="grid grid-cols-2 gap-3">
            {COLUMNAS_VENTA_OPCIONALES.map((c) => campo(c, c === "descuentoBase" || c === "descuentoIgv"))}
          </div>
        </GrupoOpcionales>

        {!armado.success && (
          <p role="alert" className="m-0 text-sm font-medium text-error">
            {T.montoNoValido}
          </p>
        )}

        <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="text-tinta-suave">{T.totalActual}</dt>
            <dd className="cifras m-0">{conMiles(venta.total)}</dd>
          </div>
          {lista && (
            <div className="flex gap-2 font-semibold">
              <dt>{T.totalNuevo}</dt>
              <dd className="cifras m-0">{conMiles(lista.despues.total)}</dd>
            </div>
          )}
        </dl>

        {vista.estado === "calculando" && (
          <p role="status" className="m-0 text-sm text-tinta-suave">
            {T.calculando}
          </p>
        )}
        {lista && lista.bloqueos.length > 0 && (
          <Alert tono="error" role="status">
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {lista.bloqueos.map((b, i) => (
                <li key={`${b.codigo}|${i}`}>{b.explicacion}</li>
              ))}
            </ul>
          </Alert>
        )}
        {lista?.avisos.includes("nota_en_positivo") && (
          <Alert tono="aviso" role="status">
            {T.notaEnPositivo}
          </Alert>
        )}
        {lista?.avisos.includes("venta_en_negativo") && (
          <Alert tono="aviso" role="status">
            {T.ventaEnNegativo}
          </Alert>
        )}
        {lista?.avisos.includes("ivap_no_cuadra") && (
          <Alert tono="aviso" role="status">
            {T.ivapNoCuadra}
          </Alert>
        )}
        {lista?.avisos.includes("descuento_sin_igv") && (
          <Alert tono="aviso" role="status">
            {T.descuentoSinIgv}
          </Alert>
        )}
        {mensaje && <Alert tono="error">{mensaje}</Alert>}
        {desfasada && errorDeLectura && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="m-0 text-sm font-medium text-error">
              {errorDeLectura}
            </p>
            <Button variant="secundario" size="sm" onClick={() => void reintentar()} disabled={ocupado} className="max-lg:h-11">
              {M.reintentar}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!puedeGuardar} className="max-lg:h-11">
            {M.guardar}
          </Button>
          <Button variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
            {M.cancelar}
          </Button>
        </div>
      </form>
    </DialogoVenta>
  );
}
