"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { MENSAJES } from "../../lib/acceso";
import type { ContextoCompras } from "../../lib/compras";
import {
  MENSAJES_LUPA as L,
  mensajeDeErrorXml,
  subirXmlCompra,
} from "../../lib/lupa-compras";
import { SelectorXml } from "../lupa/selector-xml";
import { Alert } from "../ui";

// «Subir XML» de la lupa de compras (spec 016, T16; CA-12, CA-13, D-3). Envía el XML como cuerpo crudo a la compra y,
// si el servidor lo acepta (200), avisa para que la lupa recargue su detalle sin recargar la página. Los errores salen
// por código (`xml_invalido`, `xml_incompleto`, `xml_ajeno` con el campo que difiere, `xml_existente` P-6, 413). Nunca
// se muestra el cuerpo crudo. El selector del archivo vive en `../lupa/selector-xml`.

/** «Subir XML» de la lupa: completa el modal sin recargar la página (`alSubido` vuelve a pedir el detalle). */
export function SubirXml({
  contexto,
  compraId,
  bloqueo,
  alSubido,
}: {
  contexto: ContextoCompras;
  compraId: string;
  /** Motivo por el que no se puede subir (cliente archivado); `null` si se puede. */
  bloqueo: string | null;
  alSubido: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function subir(archivo: File): Promise<void> {
    if (ocupado) return;
    setError(null);
    setAviso(null);
    setOcupado(true);
    try {
      const r = await subirXmlCompra(contexto.clienteId, contexto.periodo, compraId, archivo);
      if (r.ok) {
        setAviso(L.subir.subido);
        alSubido();
      } else if (r.status !== 401) {
        // 409 `xml_existente` (P-6): se muestra su mensaje y el modal queda como estaba.
        setError(mensajeDeErrorXml(r, "compra"));
      }
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  return (
    <div className="flex flex-col gap-1">
      <SelectorXml
        ocupado={ocupado}
        deshabilitado={bloqueo !== null}
        titulo={bloqueo ?? undefined}
        alElegir={(archivo) => void subir(archivo)}
        alRechazar={() => {
          // Un archivo rechazado aquí no llega al servidor: el error y el aviso del envío anterior ya no valen.
          setError(null);
          setAviso(null);
        }}
      />
      <div aria-live="polite">
        {ocupado && <p className="text-sm text-tinta-media">{L.subir.subiendo}</p>}
        {aviso && <p className="text-sm text-tinta-media">{aviso}</p>}
        {error && (
          <Alert tono="error">
            <CircleAlert aria-hidden />
            {error}
          </Alert>
        )}
      </div>
    </div>
  );
}
