// Spec 049: ¿llega esta máquina a los servidores del SIRE de SUNAT? Solo hace GET sin credenciales y solo imprime estado, tiempo y
// cabeceras de tipo; nunca cuerpos ni datos. Se ejecuta dentro de un contenedor (scripts/probar-sunat.sh) o con `node probar-sunat.mjs`.
const HOSTS = (process.env.HOSTS_SUNAT ?? "https://api-seguridad.sunat.gob.pe/,https://api-sire.sunat.gob.pe/").split(",");
const INFORMATIVOS = (process.env.HOSTS_INFORMATIVOS ?? "https://e-menu.sunat.gob.pe/").split(",").filter(Boolean);

async function probar(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { accept: "application/json" } });
    await r.body?.cancel();
    const tipo = (r.headers.get("content-type") ?? "").split(";")[0] || "sin tipo";
    const servidor = r.headers.get("server") ?? "sin dato";
    const ms = Date.now() - t0;
    // 400/401/404/405 con una respuesta propia del servicio = el servicio contestó. Un 403 con HTML o de una red de protección = probable bloqueo.
    const bloqueo = r.status === 403 && (tipo.includes("html") || /cloudflare|akamai|imperva|incapsula|sucuri/i.test(servidor));
    const veredicto = bloqueo ? "POSIBLE BLOQUEO" : r.status < 500 ? "alcanzable" : "el servidor respondió con error";
    return { url, ok: !bloqueo && r.status < 500, linea: `${veredicto} · HTTP ${r.status} · ${tipo} · server=${servidor} · ${ms} ms` };
  } catch (e) {
    const causa = e?.cause?.code ?? e?.name ?? "error";
    return { url, ok: false, linea: `SIN CONEXIÓN (${causa}) · ${Date.now() - t0} ms: bloqueo de red o de región, o el servidor no está disponible` };
  }
}

let fallos = 0;
for (const u of HOSTS) {
  const r = await probar(u.trim());
  if (!r.ok) fallos += 1;
  console.log(`${r.ok ? "✔" : "✘"} ${new URL(u).host}: ${r.linea}`);
}
for (const u of INFORMATIVOS) {
  const r = await probar(u.trim());
  console.log(`${r.ok ? "·" : "!"} ${new URL(u).host} (SOL, informativo): ${r.linea}`);
}
console.log(fallos === 0 ? "RESULTADO: los servidores del SIRE responden desde esta máquina." : "RESULTADO: NO se puede usar el SIRE real desde esta máquina (ver líneas ✘).");
process.exit(fallos === 0 ? 0 : 1);
