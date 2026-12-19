// Rodar: node --test scripts/testes/validarNomeVisitante.test.mjs
// Nome do visitante na revisão pública: regra de validação e o que o navegador lembra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validarNomeVisitante, normalizarNomeVisitante, nomeVisitanteValido, MENSAGEM_NOME_INVALIDO,
} from '../../src/lib/validarNomeVisitante.ts';
import {
  higienizarNomesSalvos, gravarIdentificacao, esquecerIdentificacao, nomeParaEntrarSozinho,
} from '../../src/lib/nomeSalvoDaRevisao.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

test('aceita nomes de verdade, com acento, curtos e compostos', () => {
  for (const n of ['Ju', 'Ana', 'Ari', 'Lua', 'Laís', 'Carol', 'Bruno', 'Aline Amaral', 'João', 'Zoë', 'Łukasz', 'J. Silva', 'Maria  da   Silva']) {
    assert.equal(nomeVisitanteValido(n), true, n);
  }
});

test('nomes usados pela equipe em teste passam: só a entrada inteira "teste" é bloqueada', () => {
  assert.equal(nomeVisitanteValido('Caio Teste'), true);
  assert.equal(nomeVisitanteValido('Robô de Testes'), true);
  assert.equal(nomeVisitanteValido('Teste Caio'), true);
  assert.equal(nomeVisitanteValido('Test User'), true);
});

test('bloqueia uma letra só, números, símbolos e pontuação', () => {
  for (const n of ['a', 'A', ' a ', '\\', '123', '...', '-', '12 34', '!!', 'A B', '1 a', '😀', '']) {
    assert.equal(nomeVisitanteValido(n), false, JSON.stringify(n));
  }
});

test('bloqueia a mesma letra repetida', () => {
  for (const n of ['aa', 'AA', 'aaa', 'xxx', 'zzzzzz', 'Áá', 'aaa bbb', 'ccc.']) {
    assert.equal(nomeVisitanteValido(n), false, n);
  }
  assert.equal(nomeVisitanteValido('Aaron'), true);
  assert.equal(nomeVisitanteValido('Lee'), true);
  assert.equal(nomeVisitanteValido('aaa Silva'), true);   // há uma palavra boa
});

test('bloqueia placeholders óbvios isolados, com ou sem acento, caixa e pontuação', () => {
  const lixo = ['oi', 'ola', 'olá', 'ok', 'sim', 'nao', 'não', 'asdf', 'qwer', 'zxcv', 'abc', 'abcd', 'cliente', 'anonimo',
    'anônimo', 'nome', 'usuario', 'usuário', 'ninguem', 'ninguém', 'teste', 'test', 'OI', 'Olá!', 'Não.', '  TESTE  ', 'Cliente', 'Usuário...'];
  for (const n of lixo) assert.equal(nomeVisitanteValido(n), false, n);
});

test('limite de 80 caracteres, depois de normalizar os espaços', () => {
  assert.equal(nomeVisitanteValido('a'.repeat(79) + 'b'), true);   // 80
  assert.equal(nomeVisitanteValido('Ana' + ' b'.repeat(40)), false); // 83
  assert.equal(nomeVisitanteValido('Ana' + ' '.repeat(100) + 'Souza'), true);   // espaços colapsam
});

test('normaliza espaços e devolve a mensagem em português', () => {
  assert.equal(normalizarNomeVisitante('  Aline \t  Amaral \n'), 'Aline Amaral');
  assert.equal(normalizarNomeVisitante(null), '');
  const ok = validarNomeVisitante('  Aline   Amaral ');
  assert.deepEqual(ok, { ok: true, nome: 'Aline Amaral' });
  const ruim = validarNomeVisitante('A');
  assert.equal(ruim.ok, false);
  assert.equal(ruim.mensagem, MENSAGEM_NOME_INVALIDO);
  assert.match(ruim.mensagem, /pelo menos 2 letras/);
});

// ---- O que o navegador lembra -------------------------------------------------------
const loja = (inicial = {}) => {
  const m = new Map(Object.entries(inicial));
  return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};

test('nome lembrado inválido ("A") é descartado e a pessoa volta à tela de nome', () => {
  const l = loja({ rev_nome: 'A', 'rev_name_tok': 'A', 'rev_viewer_tok': 'v1', 'rev_viewer_outro': 'v2' });
  const r = higienizarNomesSalvos('tok', l);
  assert.deepEqual(r, { viewerId: null, nome: '', nomeGlobal: '', email: '', descartou: true });
  assert.equal(l.m.has('rev_nome'), false);
  assert.equal(l.m.has('rev_viewer_tok'), false);
  assert.equal(l.m.has('rev_name_tok'), false);
  assert.equal(l.m.get('rev_viewer_outro'), 'v2');   // outros links não são tocados
});

test('basta um dos dois nomes ser inválido para limpar tudo', () => {
  const l = loja({ rev_nome: 'Ana Souza', 'rev_name_tok': 'oi', 'rev_viewer_tok': 'v1' });
  assert.equal(higienizarNomesSalvos('tok', l).descartou, true);
  assert.equal(l.m.size, 0);
  const l2 = loja({ rev_nome: 'x', 'rev_name_tok': 'Ana Souza', 'rev_viewer_tok': 'v1' });
  assert.equal(higienizarNomesSalvos('tok', l2).descartou, true);
  assert.equal(l2.m.size, 0);
});

test('nome lembrado válido segue como era: o do link primeiro, senão o da pessoa', () => {
  const l = loja({ rev_nome: 'Ana Souza', 'rev_name_tok': 'Ana S.', 'rev_viewer_tok': 'v1' });
  assert.deepEqual(higienizarNomesSalvos('tok', l), { viewerId: 'v1', nome: 'Ana S.', nomeGlobal: 'Ana Souza', email: '', descartou: false });
  const so = loja({ rev_nome: 'Ana Souza' });
  assert.deepEqual(higienizarNomesSalvos('tok', so), { viewerId: null, nome: 'Ana Souza', nomeGlobal: 'Ana Souza', email: '', descartou: false });
  assert.deepEqual(higienizarNomesSalvos('tok', loja()), { viewerId: null, nome: '', nomeGlobal: '', email: '', descartou: false });
});

test('só entra sozinho com nome válido', () => {
  assert.equal(nomeParaEntrarSozinho(loja({ rev_nome: 'Ana Souza' })), 'Ana Souza');
  assert.equal(nomeParaEntrarSozinho(loja({ rev_nome: 'A' })), '');
  assert.equal(nomeParaEntrarSozinho(loja()), '');
});

test('gravar sem e-mail e esquecer usam as mesmas três chaves; armazenamento negado não derruba', () => {
  const l = loja();
  gravarIdentificacao('tok', 'v9', 'Ana Souza', null, l);
  assert.deepEqual([...l.m.entries()].sort(), [['rev_name_tok', 'Ana Souza'], ['rev_nome', 'Ana Souza'], ['rev_viewer_tok', 'v9']]);
  esquecerIdentificacao('tok', l);
  assert.equal(l.m.size, 0);
  const negado = { getItem() { throw new Error('negado'); }, setItem() { throw new Error('negado'); }, removeItem() { throw new Error('negado'); } };
  assert.deepEqual(higienizarNomesSalvos('tok', negado), { viewerId: null, nome: '', nomeGlobal: '', email: '', descartou: false });
  assert.doesNotThrow(() => gravarIdentificacao('tok', 'v', 'Ana', null, negado));
  assert.doesNotThrow(() => esquecerIdentificacao('tok', negado));
  assert.equal(nomeParaEntrarSozinho(negado), '');
});

// ---- Ligação na página e compatibilidade com o portal ----------------------------------
test('a página valida antes de chamar o servidor e mostra o erro abaixo do campo', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /validarNomeVisitante\(auto \? auto\.nome : nameInput\)/);
  assert.ok(src.indexOf('validarNomeVisitante(auto') < src.indexOf("rpc('review_identify'"), 'valida antes da chamada');
  assert.match(src, /role="alert"[^>]*>\{nomeErro\}/);
  assert.match(src, /nome inv/);                       // recusa do servidor também vira mensagem no campo
  assert.match(src, /tentouEntrarSozinho\.current/);   // sem laço se o servidor recusar um nome lembrado
  assert.doesNotMatch(src, /localStorage\.(get|set|remove)Item\(NOME_SALVO/);   // nada de leitura crua do nome
});

test('o portal do cliente continua lendo e gravando a mesma chave rev_nome', () => {
  const arm = ler('src/pages/portal/armazenamento.ts');
  assert.match(arm, /NOME_SALVO = 'rev_nome'/);
  const mem = ler('src/lib/nomeSalvoDaRevisao.ts');
  assert.match(mem, /CHAVE_NOME_GLOBAL = 'rev_nome'/);
});
