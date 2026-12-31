"use client";

import type { CabeceraVenta, DetalleVentaDto, EstadoMontosVenta, VentaDto, XmlVenta } from "@contapp/shared";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { MENSAJES } from "../../lib/acceso";
import { fechaHoraLima } from "../../lib/fechas";
import { conMiles } from "../../lib/montos-compras";
import { MENSAJES_LUPA as LC, etiquetaTipo, mensajeDeErrorXml } from "../../lib/lupa-compras";
import {
  MENSAJES_LUPA_VENTA as L,
  descargarXmlVenta,
  obtenerDetalleVenta,
  subirXmlVenta,
} from "../../lib/lupa-ventas";
import { MENSAJES_VENTAS, estaPorConfirmar } from "../../lib/ventas";
import { ArmazonLupa } from "../lupa/armazon-lupa";
import { ComparacionXml } from "../lupa/comparacion-xml";
import { ItemsXml } from "../lupa/items-xml";
import { SelectorXml } from "../lupa/selector-xml";
import { Alert, Badge, Button } from "../ui";

// Lupa de la venta (spec 034, T5; D-1, D-2, D-6; CA-1, CA-2, CA-6 a CA-8). Usa el armazón compartido del modal con
// cabecera, estado del XML, ítems y comparación SIRE y XML de `GET …/ventas/:ventaId/detalle` (`DetalleVentaDto`).
// ← → siguen el orden de la grilla al abrir; Enter no hace nada; sin acciones de fila (P-3). Las glosas, razones
// sociales y descripciones llegan del servidor y se pintan como texto (React las escapa). «Subir XML» solo se ofrece con
// `sire.clasificar` (`puedeSubir`) y cuando el tipo admite XML: solo oculta, el backend vuelve a validar.

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs font-semibold text-tinta-suave">{etiqueta}</dt>
      <dd className="text-sm text-tinta">{children}</dd>
    </div>
  );
}

function CabeceraLupaVenta({
  cabecera,
  estadoMontos,
}: {
  cabecera: CabeceraVenta;
  /** Spec 072: en qué moneda están los montos de la fila; `undefined` si no se sabe (no se dice nada). */
  estadoMontos?: EstadoMontosVenta;
}) {
  const C = L.cabecera;
  const { contraparte } = cabecera;
  return (
    <section aria-label={C.seccion} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-tinta">{C.seccion}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
        <Dato etiqueta={C.ruc}>
          <span className="font-mono">{cabecera.ruc}</span>
        </Dato>
        <Dato etiqueta={C.contraparte}>
          {contraparte.consumidorFinal ? (
            <span>{C.consumidorFinal}</span>
          ) : (
            <>
              <span className="font-mono">{`${contraparte.docTipo} ${contraparte.docNumero}`.trim()}</span>
              {contraparte.razonSocial !== null && <span className="block">{contraparte.razonSocial}</span>}
            </>
          )}
        </Dato>
        <Dato etiqueta={C.tipo}>{etiquetaTipo(cabecera.tipo)}</Dato>
        <Dato etiqueta={C.comprobante}>
          <span className="font-mono">{`${cabecera.serie}-${cabecera.numero}`}</span>
        </Dato>
        <Dato etiqueta={C.fecha}>{cabecera.fecha}</Dato>
        <Dato etiqueta={C.moneda}>
          {cabecera.moneda}
          {cabecera.moneda === "USD" && estadoMontos !== undefined && (
            <span className="block text-xs text-tinta-suave">{MENSAJES_VENTAS.montosSoles.estado[estadoMontos]}</span>
          )}
        </Dato>
        <Dato etiqueta={C.tipoCambio}>
          <span className="cifras">{cabecera.tipoCambio ?? C.sinDato}</span>
        </Dato>
        <Dato etiqueta={C.origen}>{C.origenes[cabecera.origen]}</Dato>
        <Dato etiqueta={C.origenSerie}>
          {cabecera.origenSerie === null ? C.sinDato : C.origenesSerie[cabecera.origenSerie]}
        </Dato>
        <Dato etiqueta={C.marcas}>
          {!cabecera.noCuadra && !cabecera.excluida ? (
            <span className="text-tinta-suave">{C.sinMarcas}</span>
          ) : (
            <span className="flex flex-wrap gap-1">
              {cabecera.noCuadra && <Badge tono="error">{C.noCuadra}</Badge>}
              {cabecera.excluida && <Badge tono="aviso">{C.excluida}</Badge>}
            </span>
          )}
        </Dato>
      </dl>
    </section>
  );
}

function EstadoXmlVenta({
  clienteId,
  periodo,
  ventaId,
  xml,
  puedeSubir,
  alSubido,
}: {
  clienteId: string;
  periodo: string;
  ventaId: string;
  xml: XmlVenta;
  puedeSubir: boolean;
  /** Vuelve a pedir el detalle sin recargar la página. */
  alSubido: () => void;
}) {
  const X = L.xml;
  const [ocupado, setOcupado] = useState<"subir" | "descargar" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function subir(archivo: File): Promise<void> {
    if (ocupado) return;
    setError(null);
    setAviso(null);
    setOcupado("subir");
    try {
      const r = await subirXmlVenta(clienteId, periodo, ventaId, archivo);
      if (r.ok) {
        setAviso(LC.subir.subido);
        alSubido();
      } else if (r.status !== 401) {
        setError(mensajeDeErrorXml(r, "compra"));
      }
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    setOcupado(null);
  }

  async function descargar(): Promise<void> {
    if (ocupado) return;
    setError(null);
    setOcupado("descargar");
    try {
      const r = await descargarXmlVenta(clienteId, periodo, ventaId);
      if (!r.ok) {
        if (r.status !== 401) setError(r.status === 403 || r.status === 404 ? r.mensaje : X.errorDescarga);
      } else {
        const url = URL.createObjectURL(r.archivo);
        const enlace = document.createElement("a");
        enlace.href = url;
        enlace.download = r.nombre;
        enlace.rel = "noopener";
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        URL.revokeObjectURL(url);
      }
    } catch {
      setError(X.errorDescarga);
    }
    setOcupado(null);
  }

  const selector = puedeSubir && (
    <SelectorXml
      ocupado={ocupado === "subir"}
      alElegir={(archivo) => void subir(archivo)}
      alRechazar={() => {
        setError(null);
        setAviso(null);
      }}
    />
  );

  let cuerpo: ReactNode;
  if (xml.estado === "disponible") {
    const etiqueta =
      xml.origen === "simulado"
        ? X.simulado
        : xml.origen === "subido"
          ? xml.subidoEn !== undefined
            ? X.subidoEn(fechaHoraLima(xml.subidoEn))
            : X.subido
          : X.real;
    cuerpo = (
      <>
        <div className="flex flex-wrap items-center gap-3">
          <Badge
            data-origen={xml.origen}
            tono={xml.origen === "simulado" ? "aviso" : xml.origen === "subido" ? "info" : "ok"}
            className="h-auto min-h-6 whitespace-normal py-0.5"
          >
            {etiqueta}
          </Badge>
          <Button
            variant="secundario"
            size="sm"
            onClick={() => void descargar()}
            disabled={ocupado !== null}
            className="max-lg:h-11"
          >
            {ocupado === "descargar" ? X.descargando : X.descargar}
          </Button>
        </div>
        {/* Un XML simulado se puede reemplazar subiendo el real; con uno real o subido el servidor da 409. */}
        {xml.origen === "simulado" && selector}
        {xml.avisoMoneda !== undefined && (
          <Alert tono="aviso" role="note">
            <TriangleAlert aria-hidden />
            {X.avisoMoneda(xml.avisoMoneda.monedaXml, xml.avisoMoneda.monedaFila)}
          </Alert>
        )}
      </>
    );
  } else if (xml.estado === "no_aplica") {
    cuerpo = (
      <>
        <p className="text-sm font-semibold text-tinta">{X.sinXml}</p>
        <p className="text-sm text-tinta-media">{X.noAplica}</p>
      </>
    );
  } else {
    cuerpo = (
      <>
        <p className="text-sm font-semibold text-tinta">{X.sinXml}</p>
        <p className="text-sm text-tinta-media">{X.sinXmlAyuda}</p>
        {selector}
      </>
    );
  }

  return (
    <section aria-label={X.seccion} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-tinta">{X.seccion}</h3>
      {cuerpo}
      <div aria-live="polite">
        {ocupado === "subir" && <p className="text-sm text-tinta-media">{LC.subir.subiendo}</p>}
        {aviso && <p className="text-sm text-tinta-media">{aviso}</p>}
        {error && (
          <Alert tono="error">
            <CircleAlert aria-hidden />
            {error}
          </Alert>
        )}
      </div>
    </section>
  );
}

/** Spec 060a: FOB y gratuitas solo se muestran; `null` es «Sin dato», nunca un 0.00 inventado. */
function InformativosLupaVenta({ informativos }: { informativos: DetalleVentaDto["informativos"] }) {
  const I = L.informativos;
  return (
    <section aria-label={I.seccion} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-tinta">{I.seccion}</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
        {(["valorFob", "opGratuitas"] as const).map((c) => (
          <Dato key={c} etiqueta={I[c]}>
            <span className="cifras">{informativos[c] === null ? I.sinDato : conMiles(informativos[c])}</span>
          </Dato>
        ))}
      </dl>
    </section>
  );
}

interface EstadoDetalle {
  id: string;
  datos: DetalleVentaDto | null;
  error: string | null;
}

export function LupaVenta({
  clienteId,
  periodo,
  filas,
  orden,
  ventaId,
  puedeSubir,
  alCambiar,
  alCerrar,
}: {
  clienteId: string;
  periodo: string;
  /** Las ventas de la grilla: de aquí sale el comprobante del título mientras carga el detalle. */
  filas: readonly VentaDto[];
  /** Ids en el orden en que la grilla los mostraba al abrir la lupa. */
  orden: readonly string[];
  ventaId: string;
  /** `sire.clasificar` con el cliente activo: sin él no se ofrece «Subir XML». */
  puedeSubir: boolean;
  alCambiar: (id: string) => void;
  alCerrar: () => void;
}) {
  const [detalle, setDetalle] = useState<EstadoDetalle>({ id: ventaId, datos: null, error: null });
  const [recarga, setRecarga] = useState(0);
  const recargar = useCallback(() => setRecarga((n) => n + 1), []);

  // Cambia la venta o se pide recargar: se vuelve a pedir el detalle. Una respuesta tardía de otra venta se descarta.
  useEffect(() => {
    let vigente = true;
    void obtenerDetalleVenta(clienteId, periodo, ventaId).then((r) => {
      if (!vigente) return;
      setDetalle((previo) =>
        r.ok
          ? { id: ventaId, datos: r.datos, error: null }
          : {
              id: ventaId,
              datos: previo.id === ventaId ? previo.datos : null,
              error: r.status === 401 ? null : r.mensaje,
            },
      );
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, periodo, ventaId, recarga]);

  const actual: EstadoDetalle = detalle.id === ventaId ? detalle : { id: ventaId, datos: null, error: null };
  const datos = actual.datos;
  const fila = filas.find((f) => f.id === ventaId);
  const comprobante = fila
    ? `${fila.serie}-${fila.numero}`
    : datos
      ? `${datos.cabecera.serie}-${datos.cabecera.numero}`
      : "";
  const hayXml = datos?.xml.estado === "disponible";
  // Spec 072: el XML en dólares llegó convertido a soles; sin tipo de cambio los montos de la fila no están en soles.
  const convertido = datos?.comparacion.some((f) => f.xmlOriginal !== undefined) ?? false;
  const estadoMontos: EstadoMontosVenta | undefined =
    fila === undefined || datos?.cabecera.tipoCambio == null
      ? undefined
      : estaPorConfirmar(fila)
        ? "por_confirmar"
        : "en_soles";

  return (
    <ArmazonLupa
      idTitulo="titulo-lupa-venta"
      textos={{
        titulo: L.tituloModal(comprobante),
        cerrar: L.cerrar,
        anterior: L.anterior,
        siguiente: L.siguiente,
        posicion: L.posicion,
        ayudaTeclado: L.ayudaTeclado,
      }}
      actualId={ventaId}
      orden={orden}
      alCambiar={alCambiar}
      alCerrar={alCerrar}
    >
      {actual.error !== null && (
        <div className="flex flex-wrap items-center gap-3">
          <Alert tono="error" className="flex-1">
            <CircleAlert aria-hidden />
            {actual.error}
          </Alert>
          <Button variant="secundario" size="sm" onClick={recargar} className="max-lg:h-11">
            {L.reintentar}
          </Button>
        </div>
      )}
      {datos === null && actual.error === null && (
        <p role="status" className="text-sm text-tinta-suave">
          {L.cargando}
        </p>
      )}
      {datos !== null && (
        <>
          <CabeceraLupaVenta cabecera={datos.cabecera} estadoMontos={estadoMontos} />
          <EstadoXmlVenta
            key={ventaId}
            clienteId={clienteId}
            periodo={periodo}
            ventaId={ventaId}
            xml={datos.xml}
            puedeSubir={puedeSubir}
            alSubido={recargar}
          />
          <ItemsXml items={datos.items} hayXml={hayXml} enDolares={convertido} />
          <ComparacionXml
            filas={datos.comparacion}
            hayXml={hayXml}
            columnas={L.columnas}
            comparable={datos.comparable}
            tipoCambio={datos.cabecera.tipoCambio}
            textoNoSeCompara={L.noSeCompara}
            tituloSire={
              datos.cabecera.corregida ? (convertido ? L.columnaCorregidaSoles : L.columnaCorregida) : undefined
            }
          />
          <InformativosLupaVenta informativos={datos.informativos} />
        </>
      )}
    </ArmazonLupa>
  );
}
