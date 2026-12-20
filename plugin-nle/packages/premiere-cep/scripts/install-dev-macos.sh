#!/bin/bash
# Instala a extensao CEP em modo debug no Premiere Pro (macOS).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PKG_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT="$(cd "$PKG_DIR/../.." && pwd)"
DIST="$PKG_DIR/dist"
DEST="${HOME}/Library/Application Support/Adobe/CEP/extensions/com.lumos.lulu.review"

echo "Habilitando PlayerDebugMode para CSXS 11 e 12..."
defaults write com.adobe.CSXS.11 PlayerDebugMode -string 1
defaults write com.adobe.CSXS.12 PlayerDebugMode -string 1

if [[ ! -f "$DIST/CSXS/manifest.xml" ]]; then
  echo "Gerando o build..."
  (cd "$ROOT" && npm run build)
fi

mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"

if [[ "${LULU_COPY:-0}" == "1" ]]; then
  mkdir -p "$DEST"
  cp -R "$DIST/." "$DEST/"
  echo "Extensao copiada em:"
else
  ln -s "$DIST" "$DEST"
  echo "Extensao ligada em:"
fi

echo "$DEST"
echo "Feche e abra o Premiere Pro. O painel fica em Janela > Extensoes > Lulu Revisao."
echo "Se o Premiere nao seguir o link, rode de novo com LULU_COPY=1."
