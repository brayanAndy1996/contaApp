# Revisión adversarial 075 (T13)

## Ronda 1 (47 casos, 5 defectos; corregidos en T14, commit 8b80ceea)
| Defecto | Severidad | Corrección |
|---|---|---|
| El worker podía INSERTAR un cliente con la casilla activa (guarda solo BEFORE UPDATE) | media | 0118: todo cliente nace desactivado |
| Un cliente que nace activo no dejaba `buzon.lectura_activada` | baja | 0118 (mismo cambio) |
| No se podía desactivar la casilla de un cliente archivado | media | Backend y ficha: desactivar siempre; activar un archivado sigue en 409 |
| Mensaje «veneno» bloqueaba el lote en cada revisión | media | Se marca el mensaje que falla (salvo errores de cuenta) |
| `Object.prototype.lecturaCompleta` autorizaba (adaptador y puerta) | baja | `Object.hasOwn` (`sunat-sol/src/autorizacion.ts`) |
Observaciones corregidas: `ErrorDatos`/`no_leido` con sesión muerta → transitorio (corta el lote); corte por inactividad de la sesión SOL.

## Ronda 2 (37 casos, 5 defectos; corregidos en T14 r2, commit 97992e2f)
| Defecto | Severidad | Corrección |
|---|---|---|
| La marca de fallo excluía para siempre (también transitorios) | media | Enfriamiento de 24 h; los que vuelven van al final de la cola |
| `ErrorDatos` previo a la sesión reiniciaba el reloj de inactividad | baja | El reloj solo se reinicia si el portal respondió |
| Corte con `Date.now()` (reloj de pared) | baja | `performance.now()` (monótono) |
| `lecturaCompletaPropia` lanzaba con getter/Proxy; la puerta lanzaba en síncrono | baja | Nunca lanza; la puerta siempre devuelve una promesa |
| H-075-1: el login compartido `contapp_app` puede `SET LOCAL ROLE contapp_backend` | baja | **Abierto** (arquitectura de roles de 0002); `it.fails` en `lectura-completa-075r2.adv.spec.ts`; en ESTADO.md |
Resistió: 0118 por INSERT…SELECT, ON CONFLICT, COPY, migrator y superusuario; desactivar archivados; errores de cuenta no marcan; `hasOwn` en todos los lectores.
