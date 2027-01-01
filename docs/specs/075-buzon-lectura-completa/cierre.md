# Cierre 075 · Buzón SOL: lectura completa autorizada por cliente y constancias legibles

Fecha: 2026-12-31 · Rama: `spec/075-constancia-buzon` (al día con `main`, 69fd87de) · Nivel A · Revisión final (T16): **aprobada con
observaciones**. Falta la prueba manual del usuario (T17).

## Qué se hizo
- **Casilla «Activar buzón»** en la ficha del cliente (`components/clientes/activar-buzon.tsx`): confirmación con el texto exacto de A-3,
  «Activado por X el …», deshabilitada sin `buzon.autorizar_lectura`; en un archivado solo se puede desactivar.
- **Permiso `buzon.autorizar_lectura`** (Dueño y Administrador; asignable a roles propios; requiere `buzon.ver` y `clientes.ver`).
- **Backend**: `PUT /clientes/:clienteId/buzon/lectura-completa` (400 `confirmacion_requerida`, 409 `cliente_archivado` al activar, 404 otro
  estudio); `GET /clientes/:id` trae `lecturaBuzon`; el 409 `no_leido` de «Abrir en SUNAT» solo sin autorización.
- **Worker**: `apertura-buzon.ts` (`obtenerYGuardarMensaje`, compartido). La revisión de un cliente autorizado abre, en la misma sesión SOL
  (un ingreso y un «Salir»), hasta 10 mensajes sin contenido, más recientes primero, releyendo la autorización antes de cada uno. Fallos:
  limpio sigue, no limpio corta el lote; enfriamiento de 24 h salvo errores de cuenta; cortes por tiempo e inactividad con reloj monótono.
  El botón lee la autorización al ejecutar (CA-5): sin ella, `no_leido` antes de descifrar.
- **Adaptador**: `lecturaCompleta === true` propia de la llamada (`autorizacion.ts`, `hasOwn`, sin getters) abre un no leído y declara
  `marcaLeido`. Sin ella, idéntico a 046. Puerta P-2: `SolPortalSoloAutorizados` en producción sin `SOL_PUERTA_BUZON` (los no autorizados
  siguen en `no_disponible`).
- **Constancias legibles**: `presentarContenidoBuzon` (shared), usada por el detalle; JSON hostil → aviso, nunca HTML.
- **Guía 14**: casilla, constancias y la corrección de «haría correr los plazos».

## Migraciones
- `0117_buzon_lectura_completa`: columnas de la casilla en `cliente` (+ CHECK y FK), guarda `BEFORE UPDATE` (solo `contapp_backend`),
  auditoría `buzon.lectura_activada`/`desactivada` con antes y después, `buzon_mensaje.apertura_auto_fallida_en` (UPDATE de columna para el
  worker), permiso en catálogo, `permisos_asignables` y `combinacion_valida`.
- `0118_buzon_lectura_nace_desactivada`: `BEFORE INSERT`, todo cliente nace con la casilla desactivada (hallazgo de la ronda 1).
- Renumeradas a 0118–0119 al fusionar `main` (su 0117 es de la spec 072). **Siguiente libre: 0120.**

## Revisión final (T16)
Verificado sobre el diff `origin/main...HEAD` y las pruebas 075 de `sunat-sol` (41) y worker (69), en verde; resto en `verificacion.md`.
- Regla de seguridad: ningún camino abre un no leído sin `lecturaCompleta: true`, y esa opción solo sale de una lectura de BD hecha al
  ejecutar (botón: `abrir-mensaje.ts` (1); revisión: relectura por apertura en `revisar-buzon.ts` `abrirPendientes`). Parámetros del
  trabajo estrictos (`{mensajeId}` / `{}`): no hay dónde inyectarla. La puerta cierra listado y apertura de los no autorizados.
- Una sesión por revisión: las aperturas van antes del `finally` con `cerrarSesionSol`; un error no limpio corta el lote.
- Secretos y contenido: los logs de las aperturas llevan código, fase, `marcado` y detalle literal (`/^[a-z_]{1,40}$/`), nunca el mensaje.
- RLS: todo dentro de `withTenant`; la casilla solo la cambia `contapp_backend` (guarda 0118 + 0119).

### Observaciones (no bloquean el código)
- **O-1 (corregida: guía 14 alineada con el enfriamiento de 24 h, los errores de cuenta y desactivar en archivados) · Guía 14 desfasada respecto de T14/T14 r2** (la guía se escribió en T12, antes de las rondas). Corregir antes de T17:
  - `docs/guia/14-buzones-sol.md:353`: dice «ContApp no la reintenta sola»; el comportamiento final es un enfriamiento de 24 h (vuelve
    después, detrás de los nunca fallidos).
  - No explica que un error de cuenta (clave rechazada, captcha, doble factor, perfil sin buzón, puerta cerrada) no marca el mensaje y se
    reintenta en la revisión siguiente (sección «Activar buzón», `:202-213`).
  - No dice que la casilla se puede desactivar en un cliente archivado (y activar, no); `:281` («Cliente archivado: no se revisa, no se
    abre ni se atiende») puede leerse como que tampoco se desactiva.
- **O-2** · `apps/worker/src/trabajos/iniciar.ts:466` deriva `soloLeidos` de `process.env.SOL_PORTAL` y no del mismo `Entorno` con que se
  arma el portal. Es defensa adicional (el adaptador igual rechaza el no leído sin la opción); conviene unificarlo cuando se toque.
- **O-3** · Entre la relectura de la autorización y `obtenerMensaje` hay una ventana sin bloqueo (milisegundos). Aceptada: la spec pide la
  autorización vigente al ejecutar, no una transacción abierta durante la llamada al portal (008 D6).
- **O-4** · No existe `resultados.md`: el acta adversarial es `adversarial.md` y la verificación `verificacion.md`.

## Hallazgos
- Ronda 1 (5 defectos) y ronda 2 (5 defectos): corregidos en T14 y T14 r2 (`adversarial.md`).
- **H-075-1 · baja · abierto**: el login compartido `contapp_app` puede `SET LOCAL ROLE contapp_backend`, así que el worker podría activar
  la casilla. Requiere separar los logins (roles de 0002). `it.fails` en `packages/db/src/buzon/lectura-completa-075r2.adv.spec.ts`;
  registrado en `ESTADO.md`.

## Pendiente
1. Corregir O-1 en la guía 14.
2. **Prueba manual del usuario** con un cliente autorizado contra SUNAT real: pasos en `verificacion.md` («Queda para la prueba manual»).
   Sin comprobar todavía: varias aperturas seguidas en una sesión, la duración de la revisión y el valor real de `updateLeido`.
3. T17: tras el acta, PR y tablero.

## Prueba manual del usuario (T17)
El usuario la corrió contra SUNAT real en su máquina (desarrollo, `SOL_PORTAL=playwright`) siguiendo `verificacion.md`: constancia legible, casilla apagada rechaza el no leído, activar con confirmación, revisiones de hasta 10 en un solo ingreso, «Abrir en SUNAT» con la casilla activa, desactivar y auditoría. Resultado informado: **todo funcionó**.
