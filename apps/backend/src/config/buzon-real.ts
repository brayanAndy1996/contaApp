// 046: con el buzón real en el worker (`SOL_PORTAL=playwright`), «Abrir» solo vale para mensajes que SUNAT ya da por
// leídos; el backend rechaza los no leídos con 409 `no_leido` sin encolar. Se lee aquí, fuera del módulo `buzon`, porque
// ese módulo no nombra el puerto del portal (023 CA-10). Debe valer igual en backend y worker.
import type { EnvCrudo } from "./entorno.js";

export const soloAbrirLeidosEnSunat = (env: EnvCrudo = process.env): boolean => env.SOL_PORTAL === "playwright";
