/**
 * Política de conteúdo do painel do Premiere (meta no index.html do BUILD; vite.config.ts injeta). O painel abre por file:// no CEP.
 * Mesma política do DaVinci Resolve (davinci-resolve/host/main.js):
 *  - script-src 'self' blob:  -> só os arquivos locais do instalador ou o blob que o loader criou depois de conferir o sha256.
 *    O host do Lulu NÃO entra em script-src/style-src: nenhum <script src="https://..."> executa.
 *  - connect-src: Edge Functions do Supabase, Google (envio de vídeo) e o host do Lulu (só o loader baixa o manifest e os bundles).
 *  - img-src https: porque as miniaturas do vídeo vêm do host do Stream, que não é fixo.
 *  - style-src 'unsafe-inline': o React usa atributos style (desenhos, barras de progresso).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co https://*.googleapis.com https://app.produtoralumos.com.br",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join("; ");
