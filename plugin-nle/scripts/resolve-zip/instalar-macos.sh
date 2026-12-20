#!/bin/bash
# Instala o plugin Lulu Revisão no DaVinci Resolve Studio (macOS). Não precisa de Node nem npm.
# A pasta de plugins do Resolve é do sistema: se faltar permissão, o macOS pede a senha do Mac.
set -euo pipefail

ID="com.produtoralumos.lulu.resolve"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SRC="$SCRIPT_DIR/$ID"
RESOLVE_DIR="/Library/Application Support/Blackmagic Design/DaVinci Resolve"
PLUGINS_DIR="$RESOLVE_DIR/Workflow Integration Plugins"
DEST="$PLUGINS_DIR/$ID"
NODE_SAMPLE="$RESOLVE_DIR/Developer/Workflow Integrations/Examples/SamplePlugin/WorkflowIntegration.node"

for arquivo in manifest.xml main.js preload.js client/index.html; do
  if [[ ! -f "$SRC/$arquivo" ]]; then
    echo "Não encontrei o plugin compilado ao lado deste script (faltou $arquivo)."
    echo "Descompacte o zip inteiro e rode o script de dentro da pasta Lulu-DaVinci-Resolve-v{{VERSAO}}."
    exit 1
  fi
done

if [[ ! -d "$RESOLVE_DIR" ]]; then
  echo "Aviso: não encontrei o DaVinci Resolve em:"
  echo "  $RESOLVE_DIR"
  echo "Vou instalar mesmo assim, mas confira se o DaVinci Resolve Studio está instalado neste Mac."
  echo
fi

# Passos de cópia, num arquivo temporário: rodam direto ou, se faltar permissão, com a senha do Mac.
HELPER="$(mktemp -t lulu-resolve)"
trap 'rm -f "$HELPER"' EXIT
{
  echo "set -e"
  printf 'mkdir -p %q\n' "$PLUGINS_DIR"
  printf 'rm -rf %q\n' "$DEST"
  printf 'mkdir -p %q\n' "$DEST"
  printf 'cp -R %q %q\n' "$SRC/." "$DEST/"
  printf 'if [ -f %q ]; then cp %q %q; fi\n' "$NODE_SAMPLE" "$NODE_SAMPLE" "$DEST/WorkflowIntegration.node"
  printf 'chmod -R a+rX %q\n' "$DEST"
} > "$HELPER"

PARENT="$PLUGINS_DIR"
[[ -e "$PARENT" ]] || PARENT="$RESOLVE_DIR"
if [[ -w "$PARENT" && ( ! -e "$DEST" || -w "$DEST" ) ]]; then
  echo "Copiando o plugin para a pasta do DaVinci Resolve..."
  bash "$HELPER"
else
  echo "A pasta de plugins do DaVinci Resolve é do sistema. O macOS vai pedir a senha do Mac."
  if ! osascript -e "do shell script \"/bin/bash '$HELPER'\" with administrator privileges"; then
    echo
    echo "Não consegui copiar o plugin (a senha foi cancelada ou recusada)."
    echo "Rode de novo e digite a senha de um usuário administrador deste Mac."
    exit 1
  fi
fi

echo
echo "Plugin instalado em:"
echo "$DEST"
echo

if [[ -f "$DEST/WorkflowIntegration.node" ]]; then
  echo "Módulo da Blackmagic (WorkflowIntegration.node) copiado da pasta Developer do Resolve."
else
  echo "Aviso: não encontrei o WorkflowIntegration.node da Blackmagic neste Mac:"
  echo "  $NODE_SAMPLE"
  echo "O plugin só funciona no DaVinci Resolve Studio (versão paga). Confira se você instalou o Studio,"
  echo "baixado do site da Blackmagic, e se a pasta Developer veio com ele. Sem o módulo, o painel abre,"
  echo "mas mostra que não conseguiu conectar ao DaVinci Resolve."
fi

echo
echo "Feche o DaVinci Resolve Studio e abra de novo."
echo "O painel fica em: Workspace > Workflow Integrations > Lulu Revisão"
echo
