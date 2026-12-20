// Rodar: node --test scripts/testes/respostasComentario.test.mjs
// Respostas a comentários (thread) na revisão da equipe e no portal do freela: regras puras e guardas estáticas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIMITE_RESPOSTA, validarResposta, normalizarResposta, normalizarRespostas, ordenarRespostas, mesclarResposta, mesclarRespostas,
  removerResposta, agruparPorComentario, tempoRelativo, rotuloDoAutorDaResposta, ehRespostasIndisponivel, ehRespostaSemAcesso,
  mensagemDeErroDaResposta, MENSAGEM_RESPOSTA_VAZIA, MENSAGEM_RESPOSTA_LONGA, MENSAGEM_RESPOSTA_SEM_ACESSO,
  MENSAGEM_RESPOSTA_INDISPONIVEL, MENSAGEM_RESPOSTA_ERRO,
} from '../../src/lib/respostasDeComentario.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');
const semComentarios = t => t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

const resp = (o = {}) => ({ id: 'r1', author_name: 'Ana', author_tipo: 'equipe', is_team: true, body: 'Ok', created_at: '2026-12-20T10:00:00Z', ...o });

// ---- validar ----------------------------------------------------------------------------------
test('validarResposta: 1..5000 depois do trim', () => {
  assert.deepEqual(validarResposta('  oi  '), { ok: true, texto: 'oi' });
  assert.equal(validarResposta('').ok, false);
  assert.equal(validarResposta('   \n ').motivo, 'vazio');
  assert.equal(validarResposta(null).mensagem, MENSAGEM_RESPOSTA_VAZIA);
  assert.equal(validarResposta(undefined).ok, false);
  assert.equal(validarResposta('a'.repeat(LIMITE_RESPOSTA)).ok, true);
  const longa = validarResposta('a'.repeat(LIMITE_RESPOSTA + 1));
  assert.equal(longa.ok, false);
  assert.equal(longa.motivo, 'longo');
  assert.equal(longa.mensagem, MENSAGEM_RESPOSTA_LONGA);
  // Os espaços das pontas não contam: 5000 letras com espaços em volta ainda passa.
  assert.equal(validarResposta(` ${'a'.repeat(LIMITE_RESPOSTA)} `).ok, true);
});

test('validarResposta preserva quebras de linha no meio', () => {
  assert.equal(validarResposta('linha 1\nlinha 2\n').texto, 'linha 1\nlinha 2');
});

// ---- normalizar -------------------------------------------------------------------------------
test('normalizarResposta: item de freela_get_review e linha da tabela', () => {
  const r = normalizarResposta(resp({ author_tipo: 'freela', is_team: false }), 'c1');
  assert.equal(r.comment_id, 'c1');
  assert.equal(r.author_tipo, 'freela');
  assert.equal(r.author_user_id, null);
  const linha = normalizarResposta({ ...resp(), comment_id: 'c9', author_user_id: 'u1' });
  assert.equal(linha.comment_id, 'c9');
  assert.equal(linha.author_user_id, 'u1');
});

test('normalizarResposta: tipo desconhecido cai em equipe (is_team) ou cliente; nome vazio vira o rótulo', () => {
  assert.equal(normalizarResposta(resp({ author_tipo: 'x' })).author_tipo, 'equipe');
  assert.equal(normalizarResposta(resp({ author_tipo: null, is_team: false })).author_tipo, 'cliente');
  assert.equal(normalizarResposta(resp({ author_name: '  ', author_tipo: 'freela' })).author_name, 'Freela');
});

test('normalizarResposta: lixo vira null e normalizarRespostas ignora o que não é resposta', () => {
  for (const ruim of [null, undefined, 'x', 3, {}, resp({ id: '' }), resp({ body: 5 }), resp({ created_at: null })]) {
    assert.equal(normalizarResposta(ruim), null);
  }
  assert.deepEqual(normalizarRespostas(undefined), []);
  assert.deepEqual(normalizarRespostas({}), []);
  assert.deepEqual(normalizarRespostas('x'), []);
  assert.deepEqual(normalizarRespostas([null, 1, resp({ id: 'a' })], 'c1').map(r => r.id), ['a']);
});

// ---- ordenar e mesclar ------------------------------------------------------------------------
test('ordenarRespostas: mais antiga primeiro, id desempata, sem mexer na lista original', () => {
  const a = resp({ id: 'b', created_at: '2026-12-20T10:00:00Z' });
  const b = resp({ id: 'a', created_at: '2026-12-20T10:00:00Z' });
  const c = resp({ id: 'c', created_at: '2026-12-19T10:00:00Z' });
  const original = [a, b, c];
  assert.deepEqual(ordenarRespostas(original).map(r => r.id), ['c', 'a', 'b']);
  assert.deepEqual(original.map(r => r.id), ['b', 'a', 'c']);
});

test('mesclarResposta: entra no lugar certo e não duplica o mesmo id', () => {
  const lista = [resp({ id: '1', created_at: '2026-12-20T10:00:00Z' }), resp({ id: '3', created_at: '2026-12-20T12:00:00Z' })];
  const nova = resp({ id: '2', created_at: '2026-12-20T11:00:00Z' });
  assert.deepEqual(mesclarResposta(lista, nova).map(r => r.id), ['1', '2', '3']);
  const de = mesclarResposta(mesclarResposta(lista, nova), nova);
  assert.deepEqual(de.map(r => r.id), ['1', '2', '3']);
  assert.equal(lista.length, 2);
  assert.deepEqual(mesclarResposta([], nova), [nova]);
});

test('mesclarRespostas: junta servidor e locais sem repetir', () => {
  const servidor = [resp({ id: '1', created_at: '2026-12-20T10:00:00Z' })];
  const locais = [resp({ id: '1', created_at: '2026-12-20T10:00:00Z' }), resp({ id: '2', created_at: '2026-12-20T10:05:00Z' })];
  assert.deepEqual(mesclarRespostas(servidor, locais).map(r => r.id), ['1', '2']);
  assert.deepEqual(mesclarRespostas([], []), []);
});

test('removerResposta e agruparPorComentario', () => {
  assert.deepEqual(removerResposta([resp({ id: 'a' }), resp({ id: 'b' })], 'a').map(r => r.id), ['b']);
  const g = agruparPorComentario([
    { ...resp({ id: 'r2', created_at: '2026-12-20T12:00:00Z' }), comment_id: 'c1' },
    { ...resp({ id: 'r1', created_at: '2026-12-20T11:00:00Z' }), comment_id: 'c1' },
    { ...resp({ id: 'r3' }), comment_id: 'c2' },
    { ...resp({ id: 'solta' }) }, // sem comment_id: ignorada
  ]);
  assert.deepEqual(Object.keys(g).sort(), ['c1', 'c2']);
  assert.deepEqual(g.c1.map(r => r.id), ['r1', 'r2']);
  assert.deepEqual(agruparPorComentario(null), {});
});

// ---- tempo e rótulos --------------------------------------------------------------------------
test('tempoRelativo', () => {
  const agora = Date.parse('2026-12-20T12:00:00Z');
  const antes = ms => new Date(agora - ms).toISOString();
  assert.equal(tempoRelativo(antes(5_000), agora), 'agora');
  assert.equal(tempoRelativo(antes(5 * 60_000), agora), 'há 5 min');
  assert.equal(tempoRelativo(antes(3 * 3_600_000), agora), 'há 3 h');
  assert.equal(tempoRelativo(antes(2 * 86_400_000), agora), 'há 2 d');
  assert.match(tempoRelativo(antes(10 * 86_400_000), agora), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(tempoRelativo(antes(-60_000), agora), 'agora'); // relógio do aparelho atrasado: nunca "daqui a"
  assert.equal(tempoRelativo('lixo', agora), '');
  assert.equal(tempoRelativo(null, agora), '');
});

test('rótulo do autor da resposta', () => {
  assert.equal(rotuloDoAutorDaResposta('equipe'), 'Equipe');
  assert.equal(rotuloDoAutorDaResposta('freela'), 'Freela');
  assert.equal(rotuloDoAutorDaResposta('cliente'), 'Cliente');
  assert.equal(rotuloDoAutorDaResposta(null), 'Equipe');
});

// ---- erros ------------------------------------------------------------------------------------
test('migration não aplicada é reconhecida (tabela e função inexistentes)', () => {
  for (const e of [
    { code: '42P01', message: 'relation "public.review_comment_replies" does not exist' },
    { code: 'PGRST205', message: "Could not find the table 'public.review_comment_replies' in the schema cache" },
    { code: 'PGRST202', message: 'Could not find the function public.freela_responder_comentario(p_body, p_comment_id) in the schema cache' },
    { code: '42883', message: 'function public.freela_responder_comentario(uuid, text) does not exist' },
  ]) {
    assert.equal(ehRespostasIndisponivel(e), true, e.code);
    assert.equal(mensagemDeErroDaResposta(e), MENSAGEM_RESPOSTA_INDISPONIVEL);
  }
  assert.equal(ehRespostasIndisponivel({ message: 'Failed to fetch' }), false);
  assert.equal(ehRespostasIndisponivel(null), false);
});

test('sem acesso/sem permissão e erro genérico', () => {
  assert.equal(ehRespostaSemAcesso(new Error('sem_acesso')), true);
  assert.equal(ehRespostaSemAcesso({ message: 'sem_permissao' }), true);
  assert.equal(ehRespostaSemAcesso({ code: '42501', message: 'new row violates row-level security policy for table "review_comment_replies"' }), true);
  assert.equal(mensagemDeErroDaResposta({ message: 'sem_acesso' }), MENSAGEM_RESPOSTA_SEM_ACESSO);
  // Recusa de RLS na tabela não pode ser confundida com "migration não aplicada".
  assert.equal(mensagemDeErroDaResposta({ code: '42501', message: 'row-level security policy for table "review_comment_replies"' }), MENSAGEM_RESPOSTA_SEM_ACESSO);
  assert.equal(mensagemDeErroDaResposta({ message: 'Failed to fetch' }), MENSAGEM_RESPOSTA_ERRO);
  assert.equal(mensagemDeErroDaResposta(undefined), MENSAGEM_RESPOSTA_ERRO);
});

// ---- guardas estáticas ------------------------------------------------------------------------
test('a revisão pública do cliente não sabe nada de respostas', () => {
  const t = ler('src/pages/RevisaoPublica.tsx');
  assert.ok(!/review_comment_replies|freela_responder_comentario|respostasDeComentario|RespostasDoComentario/i.test(t));
});

test('lógica pura sem React nem Supabase (roda no Node)', () => {
  const t = semComentarios(ler('src/lib/respostasDeComentario.ts'));
  assert.ok(!/^\s*import\s+(?!type\b)/m.test(t), 'só import type');
  assert.ok(!/from\s+['"](react|@\/lib\/supabase)/.test(t));
});

test('equipe: lê e grava na tabela; freela só pela função do banco', () => {
  const api = semComentarios(ler('src/lib/respostasDeComentarioApi.ts'));
  assert.match(api, /from\('review_comment_replies'\)[\s\S]*\.insert\(/);
  assert.match(api, /author_tipo: 'equipe'[\s\S]*is_team: true/);
  assert.match(api, /rpc\('freela_responder_comentario', \{ p_comment_id: commentId, p_body: v\.texto \}\)/);
  assert.equal((api.match(/rpc\(/g) ?? []).length, 1);

  const equipe = semComentarios(ler('src/components/producao/InternalReviewModal.tsx'));
  assert.match(equipe, /responderComoEquipe\(/);
  assert.match(equipe, /carregarRespostasDaEquipe\(/);
  assert.ok(!/freela_responder_comentario|responderComoFreela/.test(equipe));
  // As respostas não entram na consulta que carrega os comentários.
  assert.ok(!/review_comment_replies/.test(equipe));

  const freela = semComentarios(ler('src/pages/freela/FreelaRevisao.tsx'));
  assert.match(freela, /responderComoFreela\(/);
  assert.ok(!/review_comment_replies|responderComoEquipe|carregarRespostasDaEquipe|apagarResposta/.test(freela), 'freela não lê nem grava a tabela');
  assert.ok(!/from\s+['"]@\/lib\/supabase['"]/.test(freela));
});

test('texto das respostas é sempre texto: sem HTML injetado e com quebras de linha', () => {
  const c = semComentarios(ler('src/components/producao/RespostasDoComentario.tsx'));
  assert.ok(!/dangerouslySetInnerHTML|innerHTML/.test(c));
  assert.match(c, /whitespace-pre-wrap/);
  assert.match(c, /LIMITE_RESPOSTA/);
});

test('a thread não dispara o clique do cartão do comentário', () => {
  assert.match(ler('src/components/producao/RespostasDoComentario.tsx'), /onClick=\{e => e\.stopPropagation\(\)\}/);
});

test('só a equipe apaga, e só a própria resposta', () => {
  const equipe = semComentarios(ler('src/components/producao/InternalReviewModal.tsx'));
  assert.match(equipe, /minhaResposta[\s\S]{0,160}author_user_id === profile\.id/);
  assert.ok(!/onApagar/.test(semComentarios(ler('src/pages/freela/FreelaRevisao.tsx'))));
});
