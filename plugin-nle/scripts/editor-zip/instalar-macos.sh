#!/bin/bash
# Copia a extensao Lulu Revisão para o Premiere Pro. Nao precisa de Node nem npm.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SRC="$SCRIPT_DIR/com.produtoralumos.lulu.cep"
DEST="${HOME}/Library/Application Support/Adobe/CEP/extensions/com.produtoralumos.lulu.cep"

if [[ ! -f "$SRC/CSXS/manifest.xml" || ! -f "$SRC/client/index.html" || ! -f "$SRC/host/index.jsx" ]]; then
  echo "Nao encontrei a extensao compilada ao lado deste script."
  echo "Descompacte o zip inteiro e rode o script de dentro da pasta Lulu-Premiere-CEP-v{{VERSAO}}."
  exit 1
fi

echo "Ativando PlayerDebugMode = 1 para CSXS 11 e 12 (Premiere 24, 25 e 26)..."
defaults write com.adobe.CSXS.11 PlayerDebugMode -string 1
defaults write com.adobe.CSXS.12 PlayerDebugMode -string 1

mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"
mkdir -p "$DEST"
cp -R "$SRC/." "$DEST/"

if [[ ! -f "$DEST/.debug" ]]; then
  echo "Aviso: .debug nao foi copiado."
fi

echo
echo "Extensao instalada em:"
echo "$DEST"
echo
echo "Feche o Premiere Pro se ele estiver aberto e abra de novo."
echo "O painel fica em: Janela > Extensoes > Lulu Revisao"
echo
