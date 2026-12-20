#!/bin/bash
# Duplo clique no Finder. Abre o Terminal e instala o plugin no DaVinci Resolve Studio.
cd "$(dirname "$0")"
bash "./instalar-macos.sh"
echo
read -r -p "Pressione Enter para fechar..." _
