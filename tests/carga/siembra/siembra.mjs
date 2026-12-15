// Spec 048 (CA-7, CA-8) · Siembra de carga: estudios `CARGA-K6 NN`, contadores, un cliente con un periodo grande de
// compras y ventas para la grilla y la lupa, otro igual solo para generar (la grilla no lo edita) y un lote de
// clientes vacíos para la cola. Idempotente: un estudio que ya
// existe con su nombre se reutiliza tal cual. Escribe `datos/carga.json` (sin contraseñas).
//
// Uso: node siembra/siembra.mjs --confirmo-entorno-de-prueba [--estudios=2] [--usuarios=5] [--filas=5000] [--clientes-cola=10]
import { randomUUID } from "node:crypto";
import { SEED } from "@contapp/db";
import {
  ARCHIVO_DATOS,
  DOMINIO_CORREO,
  PREFIJO_ESTUDIO,
  enTransaccion,
  entero,
  exigirEntornoDePrueba,
  escribirJson,
  opcion,
  poolMigraciones,
  rucSintetico,
} from "./comun.mjs";

exigirEntornoDePrueba();

const ESTUDIOS = entero(opcion("estudios", "CARGA_ESTUDIOS", "2"), "--estudios", 1, 200);
const USUARIOS = entero(opcion("usuarios", "CARGA_USUARIOS", "5"), "--usuarios", 1, 50);
const FILAS = entero(opcion("filas", "CARGA_FILAS", "5000"), "--filas", 1, 20_000);
const CLIENTES_COLA = entero(opcion("clientes-cola", "CARGA_CLIENTES_COLA", "10"), "--clientes-cola", 0, 1_000);
/** Periodo ya cerrado, con datos de fixture del mock (202610). */
const PERIODO = opcion("periodo", "CARGA_PERIODO", "202610");
if (!/^\d{4}(0[1-9]|1[0-2])$/.test(PERIODO)) throw new Error("--periodo debe ser AAAAMM.");

/** RUC de los proveedores de las compras sintéticas: el genérico de `fixtures/rucs-prueba.json`. */
const RUC_PROVEEDOR = "20700000096";

const hash = SEED.credenciales[0]?.hash;
if (hash === undefined) throw new Error("El seed de @contapp/db no trae credenciales.");

const pool = poolMigraciones();

async function crearUsuario(c, tenantId, correo, nombre, rol) {
  const u = await c.query("insert into usuario (email, nombre) values ($1, $2) returning id", [correo, nombre]);
  const id = u.rows[0].id;
  await c.query(
    "insert into auth.usuario_contrasena (usuario_id, hash, actualizada_en) values ($1, $2, now())",
    [id, hash],
  );
  await c.query("insert into membresia (tenant_id, usuario_id, rol) values ($1, $2, $3)", [tenantId, id, rol]);
  return id;
}

async function crearCliente(c, tenantId, ruc, razonSocial, contadores) {
  const r = await c.query(
    `insert into cliente (tenant_id, ruc, razon_social, moneda_habitual) values ($1, $2, $3, 'PEN') returning id`,
    [tenantId, ruc, razonSocial],
  );
  const id = r.rows[0].id;
  for (const [i, usuarioId] of contadores.entries()) {
    await c.query(
      "insert into asignacion (tenant_id, cliente_id, usuario_id, tipo) values ($1, $2, $3, $4)",
      [tenantId, id, usuarioId, i === 0 ? "responsable" : "colaborador"],
    );
  }
  return id;
}

/** `n` compras del SIRE (factura F001, BI 100.00, IGV 18.00, total 118.00), igual que `comprasPorSql` de la E2E. */
async function compras(c, tenantId, clienteId, duenoId) {
  const propuestaId = randomUUID();
  await c.query(
    `insert into propuesta (id, tenant_id, cliente_id, periodo, libro, fuente, hash, filas_recibidas,
                            filas_nuevas, filas_iguales, filas_distintas, usuario_id)
     values ($1, $2, $3, $4, 'compras', 'api', $5, $6, $6, 0, 0, $7)`,
    [propuestaId, tenantId, clienteId, PERIODO, randomUUID().replaceAll("-", "").repeat(2), FILAS, duenoId],
  );
  // Número: i = 7q + r -> 10q + r + 1 (misma fórmula que la E2E): números únicos y sin repetir la clave.
  await c.query(
    `with g as (
       select i, ((i / 7) * 10 + (i % 7) + 1) as numero, gen_random_uuid() as id
         from generate_series(0, $6::int - 1) as i
     ), c as (
       insert into compra (id, tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero,
                           doc_tipo, doc_numero, razon_social, fecha, moneda, origen, version_vigente)
       select id, $1::uuid, $2::uuid, $3::text, $4::uuid,
              '01|F001|' || numero || '|6|' || $5::text,
              '01', 'F001', numero::text, '6', $5::text,
              'CARGA PROVEEDOR ' || lpad(i::text, 5, '0') || ' S.A.C.',
              (to_date($3::text || '01', 'YYYYMMDD') + (i % 28)), 'PEN', 'sire', 1
         from g
       returning id
     )
     insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng,
                                 no_gravado, isc, icbper, otros_tributos, total, accion)
     select $1::uuid, id, 1, 100.00, 18.00, 0, 0, 0, 0, 0, 0, 0, 0, 118.00, 'original' from c`,
    [tenantId, clienteId, PERIODO, propuestaId, RUC_PROVEEDOR, FILAS],
  );
}

/** `n` boletas B001 que cuadran (100.00 + 18.00 = 118.00), como `sembrarVentas` de la E2E pero con `generate_series`. */
async function ventas(c, tenantId, clienteId, duenoId) {
  const p = await c.query(
    `insert into propuesta (tenant_id, cliente_id, periodo, libro, fuente, hash, filas_recibidas,
                            filas_nuevas, filas_iguales, filas_distintas, usuario_id)
     values ($1, $2, $3, 'ventas', 'api', $4, $5, $5, 0, 0, $6) returning id`,
    [tenantId, clienteId, PERIODO, randomUUID().replaceAll("-", "").repeat(2), FILAS, duenoId],
  );
  await c.query(
    `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero,
                        numero_n, fecha, tipo_doc_contraparte, doc_contraparte, moneda, base_gravada, igv,
                        exonerada, inafecta, isc, icbper, otros, total)
     select $1::uuid, $2::uuid, $3::text, $4::uuid, 'sire', '03|B001|' || i, '03', 'B001', i::text,
            i, (to_date($3::text || '01', 'YYYYMMDD') + (i % 28)), '0', '-', 'PEN', 100.00, 18.00,
            0, 0, 0, 0, 0, 118.00
       from generate_series(1, $5::int) as i`,
    [tenantId, clienteId, PERIODO, p.rows[0].id, FILAS],
  );
}

async function estudio(n, rucs) {
  const nombre = `${PREFIJO_ESTUDIO}${String(n).padStart(2, "0")}`;
  const correo = (i) => `contador${String(i).padStart(2, "0")}.e${String(n).padStart(2, "0")}@${DOMINIO_CORREO}`;
  const existente = await pool.query("select id from tenant where nombre = $1", [nombre]);
  if (existente.rows[0] !== undefined) {
    const tenantId = existente.rows[0].id;
    const cl = await pool.query(
      "select id, ruc, razon_social from cliente where tenant_id = $1 order by razon_social",
      [tenantId],
    );
    const grilla = cl.rows.find((r) => r.razon_social.endsWith("GRILLA"));
    const generar = cl.rows.find((r) => r.razon_social.endsWith("GENERAR"));
    const cola = cl.rows.filter((r) => r.razon_social.includes("COLA"));
    const us = await pool.query(
      `select u.email from usuario u join membresia m on m.usuario_id = u.id
        where m.tenant_id = $1 and m.rol = 'contador' order by u.email`,
      [tenantId],
    );
    console.log(`carga: ${nombre} ya existe; se reutiliza.`);
    return {
      nombre,
      tenantId,
      usuarios: us.rows.map((r) => r.email),
      grilla: { clienteId: grilla.id, periodo: PERIODO },
      generar: { clienteId: generar.id, periodo: PERIODO },
      cola: cola.map((r) => ({ clienteId: r.id, ruc: r.ruc.trim() })),
    };
  }
  return enTransaccion(pool, async (c) => {
    const t = await c.query("insert into tenant (nombre) values ($1) returning id", [nombre]);
    const tenantId = t.rows[0].id;
    const s = await c.query(
      `insert into suscripcion (tenant_id, plan_id, estado) select $1::uuid, p.id, 'activa' from plan p where p.codigo = 'corporativo'`,
      [tenantId],
    );
    if (s.rowCount !== 1) throw new Error("No existe el plan corporativo.");
    // El Dueño solo es titular de las propuestas sembradas: nadie entra con él (exige TOTP, spec 029).
    const duenoId = await crearUsuario(c, tenantId, `dueno.e${String(n).padStart(2, "0")}@${DOMINIO_CORREO}`, "Dueño carga", "dueno");
    const usuarios = [];
    const ids = [];
    for (let i = 1; i <= USUARIOS; i += 1) {
      usuarios.push(correo(i));
      ids.push(await crearUsuario(c, tenantId, correo(i), `Contador carga ${i}`, "contador"));
    }
    const rGrilla = rucs.siguienteRuc();
    const grillaId = await crearCliente(c, tenantId, rGrilla, `CARGA ${nombre} GRILLA`, ids);
    await compras(c, tenantId, grillaId, duenoId);
    await ventas(c, tenantId, grillaId, duenoId);
    const generarId = await crearCliente(c, tenantId, rucs.siguienteRuc(), `CARGA ${nombre} GENERAR`, ids);
    await compras(c, tenantId, generarId, duenoId);
    await ventas(c, tenantId, generarId, duenoId);
    const cola = [];
    for (let k = 1; k <= CLIENTES_COLA; k += 1) {
      const ruc = rucs.siguienteRuc();
      const id = await crearCliente(c, tenantId, ruc, `CARGA ${nombre} COLA ${String(k).padStart(4, "0")}`, ids);
      cola.push({ clienteId: id, ruc });
    }
    console.log(`carga: ${nombre} creado (${USUARIOS} contadores, ${FILAS} compras y ventas, ${CLIENTES_COLA} clientes de cola).`);
    return {
      nombre,
      tenantId,
      usuarios,
      grilla: { clienteId: grillaId, periodo: PERIODO },
      generar: { clienteId: generarId, periodo: PERIODO },
      cola,
    };
  });
}

try {
  let semilla = 1_000_000;
  const rucs = {
    siguienteRuc() {
      const r = rucSintetico(semilla);
      semilla = r.siguiente;
      return r.ruc;
    },
  };
  const estudios = [];
  for (let n = 1; n <= ESTUDIOS; n += 1) estudios.push(await estudio(n, rucs));
  escribirJson(ARCHIVO_DATOS, { creado: new Date().toISOString(), periodo: PERIODO, filas: FILAS, estudios });
  console.log(`carga: datos en ${ARCHIVO_DATOS}. Siguiente paso: pnpm sesiones.`);
} finally {
  await pool.end();
}
