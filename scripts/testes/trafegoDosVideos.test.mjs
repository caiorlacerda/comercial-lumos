// Menos tráfego de vídeo pelo Supabase: trecho por pedido, espera da CDN e capa sem baixar o arquivo.
// Rodar:  node --test scripts/testes/trafegoDosVideos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { limitarTrecho, TRECHO_BYTES } from '../../supabase/functions/_shared/trechoDoVideo.mjs';

const ler = p => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), 'utf8');

test('pedido aberto vira um trecho; os outros passam como vieram', () => {
  assert.equal(limitarTrecho('bytes=0-'), `bytes=0-${TRECHO_BYTES - 1}`);
  assert.equal(limitarTrecho('bytes=1000-'), `bytes=1000-${1000 + TRECHO_BYTES - 1}`);
  for (const r of ['bytes=0-1', 'bytes=500-900', 'bytes=-500', 'bytes=0-1,5-9', 'lixo']) assert.equal(limitarTrecho(r), r);
  assert.equal(limitarTrecho(null), null);
  assert.equal(limitarTrecho(undefined), null);
});
test('a review-stream limita só ao tocar; download e cópia do Cloudflare seguem inteiros', () => {
  const s = ler('supabase/functions/review-stream/index.ts');
  assert.match(s, /wantsDownload \? pedido : limitarTrecho\(pedido\)/);
  assert.equal(s.match(/limitarTrecho\(/g).length, 1);
});
test('o player espera saber se há cópia na CDN antes de puxar o arquivo', () => {
  assert.match(ler('src/hooks/useVideoFonte.ts'), /if \(hlsUrl === undefined\) return;/);
  assert.match(ler('src/components/producao/InternalReviewModal.tsx'), /useState<string \| null \| undefined>\(undefined\)/);
});
