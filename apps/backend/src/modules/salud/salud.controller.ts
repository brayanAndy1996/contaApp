import { Controller, Get } from "@nestjs/common";
import { Publico } from "../auth/guards/decoradores.js";

/**
 * Spec 048 (T1): latido del proceso para el healthcheck del contenedor. No toca la BD ni Redis (una BD caída no debe
 * reiniciar el backend en bucle) y no devuelve versión, entorno ni dependencias.
 */
@Controller("salud")
export class SaludController {
  @Get()
  @Publico()
  salud(): { estado: "ok" } {
    return { estado: "ok" };
  }
}
