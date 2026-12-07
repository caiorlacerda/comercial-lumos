// Rodar: node --test scripts/testes/sessaoVencida.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarFetchComSessao, respostaDeTokenVencido } from '../../src/lib/sessaoVencida.ts';

const ANON = 'chave-publica';
const URL_DADOS = 'https://x.supabase.co/rest/v1/projects?select=*';
const venceu = () => new Response(JSON.stringify({ code: 'PGRST303', message: 'JWT expired' }), { status: 401 });
const ok = () => new Response('[]', { status: 200 });
const com = token => ({ headers: new Headers({ Authorization: `Bearer ${token}`, apikey: ANON }) });

/** Banco de mentira: aceita só o token "novo". */
function montar({ renovar, aceita = 'novo' } = {}) {
  const chamadas = [];
  const falso = async (url, init) => {
    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '');
    chamadas.push({ url: String(url), token, body: init?.body });
    return token === aceita ? ok() : venceu();
  };
  const renovacoes = { n: 0 };
  const f = criarFetchComSessao({
    fetch: falso, chaveAnonima: ANON,
    renovar: async () => { renovacoes.n++; return renovar ? renovar() : 'novo'; },
    agora: () => 1_000_000,
  });
  return { f, chamadas, renovacoes };
}

test('token vencido: renova e refaz a leitura com o token novo', async () => {
  const { f, chamadas, renovacoes } = montar();
  const r = await f(URL_DADOS, com('velho'));
  assert.equal(r.status, 200);
  assert.equal(renovacoes.n, 1);
  assert.deepEqual(chamadas.map(c => c.token), ['velho', 'novo']);
});

test('várias leituras falhando juntas renovam uma vez só', async () => {
  const { f, renovacoes } = montar();
  const rs = await Promise.all([1, 2, 3, 4].map(() => f(URL_DADOS, com('velho'))));
  assert.deepEqual(rs.map(r => r.status), [200, 200, 200, 200]);
  assert.equal(renovacoes.n, 1);
});

test('leitura que saiu antes da renovação e voltou depois só é reenviada, sem renovar de novo', async () => {
  const { f, renovacoes } = montar();
  await f(URL_DADOS, com('velho'));
  const r = await f(URL_DADOS, com('velho'));
  assert.equal(r.status, 200);
  assert.equal(renovacoes.n, 1);
});

test('sessão sem volta: devolve o 401 e a renovação sai da sessão (quem renova faz isso)', async () => {
  const { f, renovacoes } = montar({ renovar: () => null });
  const r = await f(URL_DADOS, com('velho'));
  assert.equal(r.status, 401);
  assert.equal(renovacoes.n, 1);
});

test('depois de uma renovação que falhou, as outras leituras em voo não repetem a saída', async () => {
  const { f, renovacoes } = montar({ renovar: () => null });
  await f(URL_DADOS, com('velho'));
  const r = await f(URL_DADOS, com('velho'));
  assert.equal(r.status, 401);
  assert.equal(renovacoes.n, 1);
});

test('escrita com corpo texto também é refeita (a primeira não chegou a ser executada)', async () => {
  const { f, chamadas } = montar();
  const r = await f('https://x.supabase.co/rest/v1/projects', { ...com('velho'), method: 'POST', body: '{"a":1}' });
  assert.equal(r.status, 200);
  assert.equal(chamadas[1].body, '{"a":1}');
});

test('corpo que não dá para repetir (arquivo/stream) não é refeito', async () => {
  const { f, chamadas } = montar();
  const r = await f('https://x.supabase.co/rest/v1/rpc/x', { ...com('velho'), method: 'POST', body: new Blob(['x']) });
  assert.equal(r.status, 401);
  assert.equal(chamadas.length, 1);
});

test('quem não está logado (chave pública), outro 401 e outras rotas ficam como estão', async () => {
  const a = montar();
  assert.equal((await a.f(URL_DADOS, com(ANON))).status, 401);
  assert.equal(a.renovacoes.n, 0);

  const b = criarFetchComSessao({
    fetch: async () => new Response(JSON.stringify({ code: '42501', message: 'permission denied' }), { status: 401 }),
    chaveAnonima: ANON, renovar: async () => { throw new Error('não devia renovar'); },
  });
  assert.equal((await b(URL_DADOS, com('velho'))).status, 401);

  const c = montar();
  assert.equal((await c.f('https://x.supabase.co/auth/v1/token', com('velho'))).status, 401);
  assert.equal(c.renovacoes.n, 0);
});

test('resposta que não é 401, ou 401 sem corpo de token, não conta como sessão vencida', async () => {
  assert.equal(await respostaDeTokenVencido(new Response('[]', { status: 200 })), false);
  assert.equal(await respostaDeTokenVencido(new Response('nada', { status: 401 })), false);
  assert.equal(await respostaDeTokenVencido(venceu()), true);
  assert.equal(await respostaDeTokenVencido(new Response(JSON.stringify({ message: 'Invalid JWT' }), { status: 401 })), true);
});

test('renovação que dá erro não derruba a leitura: devolve o 401 original', async () => {
  const { f } = montar({ renovar: () => { throw new Error('rede'); } });
  assert.equal((await f(URL_DADOS, com('velho'))).status, 401);
});
