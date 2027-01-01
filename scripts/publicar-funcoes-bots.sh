#!/usr/bin/env bash
# Publica as Edge Functions alteradas pelas entregas #501 e #502 (retorno do vídeo ao freela e trava do papel de bot).
# Precisa do Supabase CLI logado. Rodar na raiz de uma cópia ATUALIZADA do main:  bash scripts/publicar-funcoes-bots.sh
# Pode rodar de novo sem problema. Para no primeiro erro e diz qual função falhou.
set -euo pipefail
cd "$(dirname "$0")/.."
REF=byntpekyfhzwfihjhzuo
CLI=(supabase); command -v supabase >/dev/null || CLI=(npx --yes supabase)

COM_LOGIN=(drive-upload calendar-diaria cotacao drive-bruto drive-delete drive-os-upload drive-rename extract-receipt
  get-calendar-events nota-cron review-scan traduzir-orcamento)
SEM_LOGIN=(drive-watch plugin-comment-reply plugin-comment-resolve plugin-projects plugin-video-comments
  plugin-video-upload-complete plugin-video-upload-init)

publicar() { echo "→ $1"; "${CLI[@]}" functions deploy "$@" --use-api --project-ref "$REF" || { echo "PAROU em $1. Nada depois dela foi publicado."; exit 1; }; }
for f in "${COM_LOGIN[@]}"; do publicar "$f"; done
for f in "${SEM_LOGIN[@]}"; do publicar "$f" --no-verify-jwt; done
echo "Pronto: $((${#COM_LOGIN[@]} + ${#SEM_LOGIN[@]})) funções publicadas."
