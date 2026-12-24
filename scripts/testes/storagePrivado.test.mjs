// Notas fiscais e reembolsos em pasta privada: o caminho é tirado do que está gravado (inclusive das
// URLs públicas antigas) e o arquivo só abre por URL assinada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abrirArquivoPrivado, caminhoNaPasta, referenciaDoAnexo, urlParaAbrir, VALIDADE_DA_URL_SEGUNDOS } from '../../src/lib/storagePrivado.ts';

const BASE = 'https://projeto.supabase.co/storage/v1/object';

test('URL pública antiga vira o caminho dentro da pasta', () => {
  assert.equal(caminhoNaPasta(`${BASE}/public/reembolsos/usuario-1/abc.pdf`, 'reembolsos'), 'usuario-1/abc.pdf');
  assert.equal(caminhoNaPasta(`${BASE}/public/notas-fiscais/token-1/17_nota.xml`, 'notas-fiscais'), 'token-1/17_nota.xml');
});

test('URL assinada ou autenticada: o caminho sai sem o token', () => {
  assert.equal(caminhoNaPasta(`${BASE}/sign/reembolsos/u/a.jpg?token=xyz`, 'reembolsos'), 'u/a.jpg');
  assert.equal(caminhoNaPasta(`${BASE}/authenticated/reembolsos/u/a.jpg`, 'reembolsos'), 'u/a.jpg');
  assert.equal(caminhoNaPasta(`${BASE}/public/reembolsos/u/a.jpg?download=a.jpg`, 'reembolsos'), 'u/a.jpg');
});

test('caminho relativo passa como está (com ou sem barra na frente)', () => {
  assert.equal(caminhoNaPasta('usuario-1/abc.pdf', 'reembolsos'), 'usuario-1/abc.pdf');
  assert.equal(caminhoNaPasta('/usuario-1/abc.pdf', 'reembolsos'), 'usuario-1/abc.pdf');
  assert.equal(caminhoNaPasta('t/nota 100%.pdf', 'notas-fiscais'), 't/nota 100%.pdf');
});

test('espaços, acentos e parênteses: a URL codificada volta ao nome real', () => {
  const caminho = 't/Nota fiscal (março) ção.pdf';
  assert.equal(caminhoNaPasta(encodeURI(`${BASE}/public/notas-fiscais/${caminho}`), 'notas-fiscais'), caminho);
  assert.equal(caminhoNaPasta(caminho, 'notas-fiscais'), caminho);
});

test('outra pasta, outro site ou vazio: não é arquivo desta pasta', () => {
  assert.equal(caminhoNaPasta(`${BASE}/public/avatars/u/a.png`, 'reembolsos'), null);
  assert.equal(caminhoNaPasta(`${BASE}/public/reembolsos/u/a.png`, 'notas-fiscais'), null);
  assert.equal(caminhoNaPasta('https://drive.google.com/file/d/abc/view', 'reembolsos'), null);
  for (const vazio of [null, undefined, '', '   ', '/']) assert.equal(caminhoNaPasta(vazio, 'reembolsos'), null);
});

/** Storage de mentira: anota os pedidos de URL assinada. */
function storage({ falha = false, explode = false } = {}) {
  const pedidos = [];
  return {
    pedidos,
    storage: {
      from: (pasta) => ({
        async createSignedUrl(caminho, segundos) {
          pedidos.push({ pasta, caminho, segundos });
          if (explode) throw new Error('sem rede');
          return falha ? { data: null, error: { message: 'x' } } : { data: { signedUrl: `assinada:${pasta}/${caminho}` }, error: null };
        },
      }),
    },
  };
}

test('registro antigo abre por URL assinada de 1 hora', async () => {
  const db = storage();
  assert.equal(await urlParaAbrir(db, 'reembolsos', `${BASE}/public/reembolsos/u/a.pdf`), 'assinada:reembolsos/u/a.pdf');
  assert.deepEqual(db.pedidos, [{ pasta: 'reembolsos', caminho: 'u/a.pdf', segundos: 3600 }]);
  assert.equal(VALIDADE_DA_URL_SEGUNDOS, 3600);
});

test('anexo antigo do Drive abre pelo próprio link, sem pedir assinatura', async () => {
  const db = storage();
  const drive = 'https://drive.google.com/file/d/abc/view';
  assert.equal(await urlParaAbrir(db, 'reembolsos', drive), drive);
  assert.equal(db.pedidos.length, 0);
});

test('erro ou falta de rede: null, nunca a URL pública', async () => {
  assert.equal(await urlParaAbrir(storage({ falha: true }), 'reembolsos', 'u/a.pdf'), null);
  assert.equal(await urlParaAbrir(storage({ explode: true }), 'reembolsos', 'u/a.pdf'), null);
  assert.equal(await urlParaAbrir(storage(), 'reembolsos', ''), null);
});

test('só http(s) abre direto: outro esquema é tratado como caminho, nunca como link', async () => {
  const db = storage({ falha: true });
  assert.equal(await urlParaAbrir(db, 'reembolsos', 'javascript:alert(1)'), null);
});

/** Janela de mentira: anota o que foi aberto, na ordem. */
function janela({ bloqueia = false } = {}) {
  const passos = [];
  const aba = {
    opener: 'app',
    close: () => passos.push('fechou'),
    location: { replace: (u) => passos.push(`aba:${u}`) },
  };
  return {
    passos,
    aba,
    open: (url, alvo) => { passos.push(`abriu:${url}:${alvo}`); return bloqueia ? null : aba; },
    location: { assign: (u) => passos.push(`mesma:${u}`) },
  };
}

test('a aba nasce antes da URL ficar pronta e sem acesso ao app', async () => {
  const j = janela();
  const promessa = abrirArquivoPrivado(storage(), 'notas-fiscais', 't/a.pdf', j);
  assert.deepEqual(j.passos, ['abriu::_blank']);
  assert.equal(await promessa, true);
  assert.equal(j.aba.opener, null);
  assert.deepEqual(j.passos, ['abriu::_blank', 'aba:assinada:notas-fiscais/t/a.pdf']);
});

test('sem URL a aba vazia é fechada; com pop-up bloqueado abre na mesma aba', async () => {
  const semUrl = janela();
  assert.equal(await abrirArquivoPrivado(storage({ falha: true }), 'notas-fiscais', 't/a.pdf', semUrl), false);
  assert.deepEqual(semUrl.passos, ['abriu::_blank', 'fechou']);
  const bloqueada = janela({ bloqueia: true });
  assert.equal(await abrirArquivoPrivado(storage(), 'notas-fiscais', 't/a.pdf', bloqueada), true);
  assert.deepEqual(bloqueada.passos, ['abriu::_blank', 'mesma:assinada:notas-fiscais/t/a.pdf']);
});

test('anexo de reembolso: vale o caminho (novo) ou a URL (antigo)', () => {
  assert.equal(referenciaDoAnexo({ name: 'a', path: 'u/a.pdf' }), 'u/a.pdf');
  assert.equal(referenciaDoAnexo({ name: 'a', url: 'https://x/a.pdf' }), 'https://x/a.pdf');
  for (const vazio of [null, undefined, {}, { url: '' }, { url: 5 }]) assert.equal(referenciaDoAnexo(vazio), null);
});

test('as telas não usam URL pública dessas duas pastas', () => {
  const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const reembolso = ler('src/pages/Reembolso.tsx');
  const notas = ler('src/pages/FinanceiroNotas.tsx');
  assert.ok(!reembolso.includes('getPublicUrl'), 'Reembolso ainda usa getPublicUrl');
  assert.ok(!notas.includes('getPublicUrl'), 'FinanceiroNotas ainda usa getPublicUrl');
  assert.ok(!/href=\{[^}]*\.url\b/.test(reembolso), 'Reembolso ainda liga direto na URL gravada');
});
