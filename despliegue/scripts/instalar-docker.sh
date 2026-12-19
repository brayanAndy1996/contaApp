#!/usr/bin/env bash
# Spec 048 (T4): instala Docker Engine y el plugin Compose SIN tocar los servicios existentes (AquaGestión, Caddy, PostgreSQL 16).
# Uso: sudo bash instalar-docker.sh [--si]   (--si omite la pregunta de confirmación)
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  info "Docker y Compose ya están instalados: $(docker --version)"; exit 0
fi

. /etc/os-release
info "Sistema: ${PRETTY_NAME:-desconocido} (${VERSION_CODENAME:-?})"
if [ "${1:-}" != "--si" ]; then
  read -r -p "Se instalará Docker Engine (autorizado por Bryan). No se reiniciará ningún otro servicio. ¿Continuar? [s/N] " r
  [ "$r" = "s" ] || [ "$r" = "S" ] || falla "cancelado"
fi

exigir_aquagestion
apt-get update -qq
apt-get install -y -qq ca-certificates curl

if curl -fsI "https://download.docker.com/linux/ubuntu/dists/${VERSION_CODENAME}/Release" >/dev/null 2>&1; then
  info "Repositorio oficial de Docker disponible para ${VERSION_CODENAME}"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin
else
  info "Sin repositorio oficial para ${VERSION_CODENAME}: se usa el paquete de Ubuntu (docker.io + docker-compose-v2)"
  apt-get install -y -qq docker.io docker-compose-v2
fi

# Rotación de logs (sin pisar una configuración existente). Se aplica antes del primer contenedor.
if [ ! -f /etc/docker/daemon.json ]; then
  install -d /etc/docker
  printf '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "3" }\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker
docker --version; docker compose version
exigir_aquagestion
info "Docker listo. Siguiente paso: cargar-imagenes.sh"
