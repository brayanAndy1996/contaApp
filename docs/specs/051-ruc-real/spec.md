# Spec 051 · Consulta RUC real y actividad (CIIU) del cliente

Estado: borrador (pendiente de las decisiones P-1 y P-2 del usuario)
Nivel de riesgo: B — un estado o un CIIU erróneo no se nota a simple vista; sin montos ni datos de otro estudio (propuesta de `docs/investigacion/conexiones-sol.md` §3.1)
Cubre: RF-030 (alta de cliente con razón social, estado y condición del RUC) y la regla R-14 de la 027 (CIIU)

## Objetivo
Que la razón social, el estado y la condición de un RUC salgan de SUNAT y no de una simulación que los inventa, y que la actividad (CIIU) del cliente sea un dato real.

## Alcance propuesto
- `RUC_CLIENT=padron`: adaptador `PadronConsultaRuc` que lee una tabla de plataforma `padron_ruc` (sin `tenant_id`, como el catálogo de la 033).
- Trabajo `ruc.padron.importar` (cola propia, madrugada de Lima): descarga el padrón reducido público de SUNAT (~396 MB comprimido, 11 a 14 millones de filas), lo lee en flujo por encabezado, carga por `COPY` en una tabla nueva y la intercambia con `RENAME`; topes de tamaño con el ZIP seguro de 041.
- Migración de `padron_ruc` y su metadato (fecha y filas). Disco estimado: varios GB.
- Si el RUC no está en el padrón → `ErrorDatos`; si el padrón no está cargado o tiene más de N días → `ErrorTransitorio`.
- Prueba de contrato manual `RUC_CONTRATO=1` que solo descarga el padrón y muestra formas.

## Decisiones que necesito del usuario
- **P-1 · CIIU del propio cliente.** El padrón reducido **no trae CIIU**. Opciones: (a) campo editable en la ficha del cliente, que se llena a mano *(recomendada: cambia muy poco y no depende de terceros)*; (b) un proveedor de pago (Decolecta, apis.net.pe, Factiliza…) con su API key. El CIIU del *proveedor* de una compra puede venir del SIRE 5.57 con el token que ya existe (extensión posterior).
- **P-2 · Qué hace el mock mientras tanto.** Hoy inventa razón social y CIIU. *Recomendada:* no cambiar el mock; con `RUC_CLIENT=padron` deja de usarse.

## Criterios de aceptación (borrador)
- [ ] CA-1: tras importar el padrón, crear un cliente con un RUC real guarda su razón social, estado y condición reales.
- [ ] CA-2: un RUC inexistente da error de datos sin reintento; un padrón ausente o viejo da error transitorio.
- [ ] CA-3: la importación es atómica (una falla a mitad no deja el padrón a medias) y respeta los topes.
- [ ] CA-4: el CIIU del cliente nunca se inventa: queda vacío hasta que se escribe (P-1).

## Fuera de alcance
- CIIU del proveedor por SIRE 5.57; consulta de e-consultaruc (Cloudflare: no se recomienda).
- Hasta que esta spec se implemente, **al crear clientes se escribe la razón social a mano** (ver la sección 12 de la guía 21).
