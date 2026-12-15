// Spec 048 (CA-7) · Borra lo que sembró la carga: los estudios `CARGA-K6 …` con todas sus filas y los usuarios
// `@carga-k6.contapp.test`. Las tablas de negocio no borran en cascada (56 FK a `tenant`, todas NO ACTION) y la
// auditoría es de solo inserción, así que se borra fila a fila por `tenant_id` y `usuario_id` en una transacción con
// `session_replication_role = replica` (superusuario), que no dispara FK ni triggers. El filtro limita el borrado a los
// ids de la carga: nada de otro estudio cumple `tenant_id = any(ids)`.
//
// Uso: node siembra/borrar.mjs --confirmo-entorno-de-prueba
import { rmSync } from "node:fs";
import {
  ARCHIVO_DATOS,
  ARCHIVO_SESIONES,
  DOMINIO_CORREO,
  PREFIJO_ESTUDIO,
  enTransaccion,
  exigirEntornoDePrueba,
  poolMigraciones,
} from "./comun.mjs";

exigirEntornoDePrueba();

const pool = poolMigraciones();
const ident = (s) => `"${s.replaceAll('"', '""')}"`;

try {
  const resultado = await enTransaccion(pool, async (c) => {
    const t = await c.query("select id from tenant where nombre like $1", [`${PREFIJO_ESTUDIO}%`]);
    const u = await c.query("select id from usuario where email like $1", [`%@${DOMINIO_CORREO}`]);
    const tenants = t.rows.map((r) => r.id);
    const usuarios = u.rows.map((r) => r.id);
    if (tenants.length === 0 && usuarios.length === 0) return null;

    await c.query("set local session_replication_role = replica");
    const tablas = await c.query(
      `select table_schema, table_name, column_name
         from information_schema.columns c
         join pg_class k on k.relname = c.table_name
         join pg_namespace n on n.oid = k.relnamespace and n.nspname = c.table_schema
        where column_name in ('tenant_id', 'usuario_id')
          and table_schema not in ('pg_catalog', 'information_schema')
          and k.relkind in ('r', 'p')
          and not k.relispartition
        order by table_schema, table_name, column_name`,
    );
    let filas = 0;
    for (const x of tablas.rows) {
      const ids = x.column_name === "tenant_id" ? tenants : usuarios;
      if (ids.length === 0) continue;
      const r = await c.query(
        `delete from ${ident(x.table_schema)}.${ident(x.table_name)} where ${ident(x.column_name)} = any($1::uuid[])`,
        [ids],
      );
      filas += r.rowCount ?? 0;
    }
    filas += (await c.query("delete from usuario where id = any($1::uuid[])", [usuarios])).rowCount ?? 0;
    filas += (await c.query("delete from tenant where id = any($1::uuid[])", [tenants])).rowCount ?? 0;
    return { estudios: tenants.length, usuarios: usuarios.length, filas };
  });
  rmSync(ARCHIVO_DATOS, { force: true });
  rmSync(ARCHIVO_SESIONES, { force: true });
  if (resultado === null) {
    console.log("carga: no hay datos de carga que borrar.");
  } else {
    console.log(`carga: borrados ${resultado.estudios} estudios y ${resultado.usuarios} usuarios (${resultado.filas} filas).`);
    console.log("carga: los archivos generados quedan en el storage del servidor y los trabajos terminados en Redis expiran solos.");
  }
} finally {
  await pool.end();
}
