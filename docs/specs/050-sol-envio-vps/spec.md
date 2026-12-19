# Spec 050 · SOL real (clave y buzón) y envío a SUNAT listos en el VPS

Estado: en curso (pedida por el usuario el 2026-12-19: «quiero que esto esté listo»)
Nivel de riesgo: C — configuración e infraestructura de despliegue; no cambia código de la app. Maneja credenciales reales por el camino ya revisado (003, 007b, 045, 046, 032)
Cubre: RF-120, RF-126 (buzón), RF-104 (envío) y la verificación de la clave SOL (R1) en el despliegue · sin RF nuevo

## Objetivo
Dejar **preparado y probado** en el VPS lo que ya existe en el código para: (1) verificar la clave SOL contra SOL real, (2) leer el buzón SOL real cuando se abra su «puerta», y (3) enviar el archivo de reemplazo a SUNAT. Todo sigue **apagado por defecto** y se enciende con un script.

## Alcance
- Imagen `contapp-app-sol` (`--target app-sol`): la de `app` más Chromium de Playwright y Xvfb. Viaja en el mismo paquete de «Imágenes».
- `compose.sol-real.yml`: servicio `worker-sol` (solo cola `sol`, Chromium con ventana dentro de Xvfb, `shm_size`, `/tmp` con `exec`, salida a internet, 1,25 GB). El worker principal deja de consumir `sol` (`WORKER_COLAS`), así el navegador no compite con el SIRE.
- `env/worker-sol.env.example`: pisa `WORKER_COLAS=sol`, `SOL_PORTAL=playwright`, `SOL_NAVEGADOR=con_ventana`; trae comentada `SOL_PUERTA_BUZON`.
- Scripts: `probar-navegador.sh`, `activar-sol-real.sh [--forzar | --desactivar]` (revisa memoria, navegador y acceso a SOL; cambia `SOL_PORTAL` en backend y worker), `activar-envio.sh [--desactivar]` (`SIRE_ESCRITURA=http`, exige el SIRE real y escribir `ENVIAR`).
- Workflow «Imágenes»: construye `app-sol`, prueba el navegador sin internet y arranca `worker-sol` en el humo.
- Guía 21, sección 13.

## Fuera de alcance
- **Abrir la puerta del buzón** (`SOL_PUERTA_BUZON`): exige el acta de la prueba de contrato `puerta` con autorización escrita del titular (046 P-5). Es una acción humana; este kit solo deja dónde ponerla.
- Consulta RUC real y CIIU (spec 051), PDT 621, emitidos de SOL, descarga de adjuntos.
- Encender el envío por el usuario: la bandera «Envío a SUNAT» del estudio es del super-admin en `/admin` (032).

## Criterios de aceptación
- [x] CA-1: `docker compose config` con los tres archivos deja `worker-sol` en `datos` y `salida`, con `WORKER_COLAS=sol` y `SOL_PORTAL=playwright` (el worker principal sin `WORKER_COLAS`).
- [x] CA-2: los scripts son idempotentes, no cambian nada si falla una comprobación y `--desactivar` revierte (probado con `docker` simulado).
- [ ] CA-3: en el CI, la imagen `app-sol` construye, `probar-navegador.sh` abre Chromium con ventana en Xvfb y `worker-sol` llega a «Worker iniciado».
- [ ] CA-4: en el VPS, `activar-sol-real.sh` termina bien y «Verificar» la credencial SOL de un RUC real da «Verificada».
- [ ] CA-5: con la puerta abierta, «Revisar buzón ahora» lista los mensajes sin marcar ninguno como leído en SOL.
- [ ] CA-6: con la bandera del estudio encendida, un envío de prueba con un RUC propio llega a «Procesado».
- [ ] Casos reales aplicables: los del cliente que se pruebe.

## Riesgos
- **Memoria**: el servidor se comparte con AquaGestión; `activar-sol-real.sh` se niega si hay menos de 2500 MB disponibles (`--forzar` lo omite).
- **IP del VPS** (Campinas) sin probar contra SOL: el script comprueba `e-menu.sunat.gob.pe` antes de cambiar nada.
- **SOL real puede cambiar su HTML** o pedir captcha (se detiene y se replantea, 045 P-3).
- El navegador con ventana en Xvfb nunca se probó contra SOL desde un servidor (solo desde un PC).
