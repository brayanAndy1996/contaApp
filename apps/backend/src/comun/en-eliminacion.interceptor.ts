import {
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { AccesoRepoError, leerClienteDto, type ContappDb } from "@contapp/db";
import { catchError, from, throwError, type Observable } from "rxjs";
import { sesionDe, type PeticionAuth } from "../modules/auth/guards/decoradores.js";
import { EliminacionHttpError } from "../modules/clientes/errores-eliminacion.js";

/** El 409 `cliente_archivado` de cualquier módulo (cada uno tiene su clase de error; todos llevan `{ codigo }`). */
function esClienteArchivado(e: unknown): boolean {
  if (!(e instanceof HttpException) || e.getStatus() !== HttpStatus.CONFLICT) return false;
  const r = e.getResponse();
  return typeof r === "object" && r !== null && (r as { codigo?: unknown }).codigo === "cliente_archivado";
}

/** El P0001 sin traducir del trigger de reactivar (`cliente_en_eliminacion`): el repositorio solo conserva el SQLSTATE. */
function esP0001(e: unknown): boolean {
  return e instanceof AccesoRepoError && e.codigo === "P0001";
}

/**
 * Spec 037 (CA-2, D-5): en las rutas con `:clienteId`, un cliente con una eliminación pendiente (también vencida y sin purgar) responde
 * 409 `cliente_en_eliminacion` en vez de 409 `cliente_archivado`: reactivar, editar, asignar, guardar o verificar credenciales y
 * encolar. Solo traduce si la BD confirma la eliminación pendiente (un archivado sin ella o con la solicitud cancelada conserva su
 * error). El guard de alcance corre antes, así un cliente ajeno sigue dando el mismo 404. Las rutas sin `:clienteId` (asignación
 * masiva) no se tocan y las lecturas no fallan por archivado.
 */
@Injectable()
export class EnEliminacionInterceptor implements NestInterceptor {
  constructor(private readonly db: Pick<ContappDb, "withTenant">) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<PeticionAuth & { params?: Record<string, string> }>();
    const clienteId = req.params?.clienteId;
    if (clienteId === undefined) return next.handle();
    return next.handle().pipe(
      catchError((e: unknown) => {
        if (!esClienteArchivado(e) && !esP0001(e)) return throwError(() => e);
        return from(this.traducir(req, clienteId, e));
      }),
    );
  }

  private async traducir(req: PeticionAuth, clienteId: string, original: unknown): Promise<never> {
    const sesion = sesionDe(req);
    if (sesion === null || sesion.tenantActivo === null) throw original;
    let pendiente = false;
    try {
      const tenantId = sesion.tenantActivo;
      const dto = await this.db.withTenant({ tenantId, userId: sesion.usuarioId }, (tx) => leerClienteDto(tx, clienteId));
      pendiente = dto?.eliminacion !== undefined;
    } catch {
      throw original;
    }
    throw pendiente ? new EliminacionHttpError("cliente_en_eliminacion") : original;
  }
}
