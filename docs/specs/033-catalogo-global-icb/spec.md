# Spec 033 · Catálogo global de proveedores y R-ICB

Estado: aprobada (2026-11-29; P-1..P-5 = (a))
Riesgo: **A** (04 §2.1, las 4 sí).
Cubre: RF-084, RF-087, RF-081, RF-089 · notas [033] y [R2] de `ESTADO.md` · 021 D-3, P-9, P-10.

## Objetivo
El super-admin marca emisores de ISC o ICBPER guiado por conteos anónimos; las marcas alimentan R-ISC y la nueva R-ICB sin exponer estudios.

## Alcance
- **R-ICB** pura en `domain/reglas` (D-2), apagable por estudio.
- **`proveedor_global`** (sin tenant) + historial solo inserción; escritura solo por funciones de plataforma (006 D5, 027 R-6).
- Una función arma `proveedoresIsc`/`proveedoresIcbper` para todo llamador de `evaluarReglas` (D-6).
- Señales k-anónimas (D-4, D-7; P-2).
- Pantallas: catálogo del super-admin (buscar, editar, historial, «Señales» con «Marcar»); estudio: chip R-ICB, origen «catálogo» e interruptor del aporte.
- Migraciones 0090–0091 (rondas: 0092+).

## Fuera de alcance
- Que el estudio vea conteos, catálogo o «destino típico»; promoción automática; N configurable.
- Razón social por consulta RUC; R-ICB en ventas; RUC 10; purga al eliminar cliente o estudio (037).

## Decisiones de diseño
- **D-1** La app lee solo `ruc`, marcas y `activa` de los RUC evaluados, en `withTenant()`.
- **D-2 R-ICB.** Con XML que respalda (criterio de R-ISC), `dif = xml.icbper − icbper ≠ 0`. Origen: primera de `otrosTributos`, `noGravado` o BI del único destino con BI ≠ 0, con signo de `dif` y |monto| ≥ |dif| → mover `dif` exacto, sin confirmación; si nada cabe, sin sugerencia. Sin XML no dispara, salvo emisor ICBPER marcado con ICBPER = 0: aviso (011 D-2). Va tras R-ISC; lee origen e `icbper` (obsolescencia).
- **D-3 Catálogo.** Solo RUC 20 (CHECK), razón social opcional (≤ 200, sin control, como 0061), marcas, nota, `activa`, versión (409 `version_cambiada`). Historial: actor, acción, antes, después; sin semilla.
- **D-4 Conteos.** Función `SECURITY DEFINER` de `contapp_migrator` (sin `BYPASSRLS`), `EXECUTE` solo a `contapp_backend`; revalida sesión, `admin_plataforma` y factor (029). Recorre solo estudios con plan pagado vigente, fijando y restaurando `app.tenant_id` uno a uno (patrón 0049); **ninguna política entre estudios**. Cuenta estudios distintos por (RUC, señal); devuelve solo celdas con n ≥ 3 (constante de migración), suprimidas aparte; nunca tenant, cliente, fechas ni nº de confirmaciones; sin ventana ni filtros. Excluye reglas eliminadas (021 P-9) y estudios con aporte apagado, incluido lo previo (sin borrar).
- **D-6** Rige desde la siguiente evaluación, sin cambiar lo guardado; aceptar sin marca vigente → «revisar de nuevo» (021 H-T25-1).
- **D-7** Aceptar un `mover` de R-ISC/R-ICB (individual o masivo) con RUC 20 y aporte encendido inserta en `correccion_confirmacion` (estudio, cliente, RUC, señal, compra; única por compra y señal): solo inserción, RLS FORCE, sin montos ni usuario, sin lectura para la app.
- **D-8** Catálogo y señales: solo super-admin. Interruptor: `reglas.gestionar` (021 D-9). Sin RUC, razón social, montos ni conteos en logs ni `resultado`.

## Criterios de aceptación
- [ ] CA-1 (D-2): variantes sintéticas de F001-3064 con 1.50 en otros, no gravado o BI DG 101.50 → mover 1.50 a ICBPER; nota de crédito negativa; `dif` que no cabe → sin sugerencia; original, XML simulado o moneda mezclada → nada. Sin `number` (lint).
- [ ] CA-2: marca ICBPER sin XML → aviso; R-ICB apagada no evalúa; aceptada no reaparece; R-ISC y R-ICB nunca mueven dos veces la misma BI.
- [ ] CA-3 (D-6, San Juan ISC): con marca, mismo hallazgo R-ISC en descarga, aceptar y previo; sin marca, la siguiente evaluación no lo da y aceptar lo guardado → «revisar de nuevo».
- [ ] CA-4 (D-3): super-admin crea, edita y desactiva (409 por versión) con historial; RUC ≠ 20 o razón social inválida → rechazo; estudio (incluso Dueño) y roles de app → 42501; sin factor → rechazo.
- [ ] CA-5 (D-4): 2 estudios → oculta; 3 → n = 3; estudio con 10 clientes cuenta 1; celdas por destino suprimidas aparte; reglas eliminadas, aporte apagado (también lo previo) y sin plan pagado vigente no cuentan; respuesta solo con RUC, señal y n.
- [ ] CA-6: backend y worker → 42501 al leer `regla_confirmacion` o `correccion_confirmacion`; `app.tenant_id` igual antes y después; `pg_policies` sin políticas entre estudios; funciones en `escalada.adv.spec.ts`, tablas en la prueba de catálogo de 002; `/plataforma/catalogo*` con sesión de estudio → 403.
- [ ] CA-7 (D-7): aceptar R-ISC con RUC 20 → 1 fila (deshacer y re-aceptar: 1); RUC 10 o aporte apagado: 0; masiva: 1 por compra.
- [ ] CA-8 (D-8): logs de descarga, aceptar y señales limpios.
- [ ] CA-9: pantallas; E2E marcar RUC → hallazgo en la descarga siguiente.
- [ ] CA-10: 5.000 compras con 10.000 entradas ≤ 1,2× sin catálogo (021 T25b); señales con 200 estudios < 2 s.
- [ ] Casos reales: San Juan ISC (CA-3); ICBPER sintético (CA-1).

## Puntos para el adversario
k-anonimidad (umbral, celdas pequeñas, encender/apagar el aporte, eliminar reglas, estudios Sybil o vencidos); fuga por la función (`app.tenant_id` residual, errores u orden como oráculo); deducir conteos por las marcas; RLS forzada en tablas nuevas y de 021; escalada del super-admin (sin factor, desde rol de estudio, `SET ROLE`, alterar N); inyección en razón social y nota; R-ICB contra R-ISC y R-RED.

## Dependencias
002, 006, 011, 014, 016, 021, 027, 029 (hechas); la consume 037.

## Decisiones del usuario (2026-11-29)
- **P-1** N = 3, constante de la migración.
- **P-2** Señales = destinos de 021 + correcciones R-ISC/R-ICB aceptadas.
- **P-3** El estudio solo ve marcas (vía R-ISC/R-ICB).
- **P-4** Solo cuentan estudios con plan pagado vigente (anti-Sybil).
- **P-5** Apagar el aporte retira lo previo del conteo (sin borrar).

## Límites aceptados (2026-11-29)
- **H-1** (adversarial 1): el super-admin puede romper k = 3 con `auth.suscripcion_asignar` (pasar un estudio a gratuito y comparar conteos, o dar plan con precio sin cobro a 2 estudios). Aceptado: es el operador de confianza (ya asigna planes y ve todos los estudios); el cambio de plan queda auditado y P-4 sigue frenando estudios falsos de terceros.
