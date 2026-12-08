import { Controller, Get, Header, Inject } from "@nestjs/common";
import { escrituraSireHabilitada, miembroActual, type ContappDb } from "@contapp/db";
import type { EscrituraSireVistaDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { AuthError } from "../auth/errores.js";
import { Sesion, SinEstudio } from "../auth/guards/decoradores.js";
import { DB } from "../auth/inyeccion.js";
import { AccesoError } from "./errores.js";

/**
 * `GET /acceso/escritura-sire` (spec 032, D-11, P-6): la bandera de escritura ante SUNAT del ESTUDIO ACTIVO, para que la pantalla oculte
 * el botón «Enviar a SUNAT» (R-4: es comodidad; el backend vuelve a mirar la bandera en `preparar` y `confirmar`). Cualquier miembro
 * activo del estudio, sin permiso especial. Solo `{ habilitada }`: nada del estudio ni de otro estudio. No toca `/acceso/yo`.
 *
 * Es `@SinEstudio` porque el plan fija 404 (y no el 403 `estudio_requerido` de `EstudioGuard`) cuando la sesión no tiene estudio activo;
 * por eso este controlador exige él mismo lo que `EstudioGuard` exigiría: membresía vigente (403 `estudio_requerido`).
 */
@Controller("acceso")
export class EscrituraSireController {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  @Get("escritura-sire")
  @SinEstudio()
  @Header("Cache-Control", "no-store")
  async leer(@Sesion() s: SesionResuelta): Promise<EscrituraSireVistaDto> {
    if (s.estudioRevocado) throw new AuthError("estudio_requerido");
    if (s.tenantActivo === null) throw new AccesoError("no_encontrado");
    const tenantId = s.tenantActivo;
    return this.db.withTenant({ tenantId, userId: s.usuarioId }, async (tx) => {
      const miembro = await miembroActual(tx, s.usuarioId);
      if (miembro === null || miembro.usuarioId !== s.usuarioId) throw new AuthError("estudio_requerido");
      return { habilitada: await escrituraSireHabilitada(tx) };
    });
  }
}
