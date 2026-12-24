import type { AvisosMonedaMontos } from "@contapp/shared";
import { Alert } from "../ui";

// Avisos de moneda de un archivo generado antes de guardar los montos en soles (spec 072, T11). El servidor decide cuáles
// aplican; aquí solo se escriben con los textos del lugar (versión, confirmación del envío o envío).

export function AvisosMoneda({
  avisos,
  textos,
}: {
  avisos: AvisosMonedaMontos | undefined;
  textos: Readonly<Record<keyof AvisosMonedaMontos, string>>;
}) {
  const claves = (["agregadasEnDolares", "impactoInexacto"] as const).filter((c) => avisos?.[c] === true);
  if (claves.length === 0) return null;
  return (
    <Alert tono="aviso" role="note" className="flex-col gap-1.5">
      {claves.map((c) => (
        <p key={c} className="m-0">
          {textos[c]}
        </p>
      ))}
    </Alert>
  );
}
