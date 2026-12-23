// Regra do download do cliente, um link ativo por grupo e o que as telas fazem com as duas.
// Rodar:  node --test scripts/testes/downloadELinks.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { podeBaixarVideo } from '../../src/lib/downloadDoVideo.ts';
import { obterOuCriarLink, primeiroPorGrupo, ORDEM_DOS_LINKS } from '../../src/lib/linkDoCliente.ts';

const ler = caminho => readFileSync(new URL(`../../${caminho}`, import.meta.url), 'utf8');

// ── Quando pode baixar ──
const base = { allowDownload: true, status: 'APROVADO', clientDecision: 'aprovado', vendoAntiga: false };
const casos = [
  ['cliente aprovou', {}, true],
  ['cliente aprovou (sem etapa informada)', { status: undefined }, true],
  ['equipe aprovou na mão', { clientDecision: null }, true],
  ['em revisão do cliente', { status: 'EM_REVISAO_CLIENTE', clientDecision: null }, false],
  ['cliente pediu ajustes', { status: 'ALTERACOES_CLIENTE', clientDecision: null }, false],
  ['em revisão interna', { status: 'EM_REVISAO_INTERNA', clientDecision: null }, false],
  ['alterações internas', { status: 'ALTERACOES_INTERNAS', clientDecision: null }, false],
  ['reaberto com decisão antiga gravada', { status: 'EM_REVISAO_CLIENTE' }, false],
  ['vendo versão antiga', { vendoAntiga: true }, false],
  ['download desligado no link', { allowDownload: false }, false],
  ['download desligado, aprovado na mão', { allowDownload: false, clientDecision: null }, false],
];
for (const [nome, muda, esperado] of casos) {
  test(`download: ${nome} → ${esperado}`, () => assert.equal(podeBaixarVideo({ ...base, ...muda }), esperado));
}

// ── Um link por grupo ──
/** Supabase falso: só a consulta e o insert de review_links. `aoInserir` simula o que o banco responde. */
function banco(links = [], aoInserir, erroNaBusca = null) {
  const chamadas = { inserts: [], ordens: [] };
  const db = {
    from: tabela => {
      assert.equal(tabela, 'review_links');
      return {
        select() {
          const filtros = [];
          const q = {
            eq(k, v) { filtros.push([k, v]); return q; },
            order(k, o) { chamadas.ordens.push([k, o.ascending]); return q; },
            async limit(n) {
              if (erroNaBusca) return { data: null, error: erroNaBusca };
              return { data: links.filter(l => filtros.every(([k, v]) => l[k] === v)).slice(0, n), error: null };
            },
          };
          return q;
        },
        insert(novos) {
          chamadas.inserts.push(...novos);
          return { select: () => ({ single: async () => aoInserir ? aoInserir(links, novos[0]) : (links.push({ id: 'novo', token: 't-novo', active: true, ...novos[0] }), { data: links.at(-1), error: null }) }) };
        },
      };
    },
  };
  return { db, chamadas };
}
const video = { id: 'v1', group_id: 'g1' };
const ativo = { id: 'l1', token: 't1', group_id: 'g1', active: true };

test('já existe link ativo: reaproveita e não insere', async () => {
  const { db, chamadas } = banco([ativo]);
  const r = await obterOuCriarLink(db, video, 'eu');
  assert.equal(r.link.id, 'l1');
  assert.equal(r.criou, false);
  assert.equal(chamadas.inserts.length, 0);
  assert.deepEqual(chamadas.ordens, [['allow_download', false], ['created_at', true]]);
});

test('não existe: cria um, com o grupo do vídeo', async () => {
  const { db, chamadas } = banco();
  const r = await obterOuCriarLink(db, video, 'eu');
  assert.equal(r.criou, true);
  assert.deepEqual(chamadas.inserts, [{ video_version_id: 'v1', group_id: 'g1', created_by: 'eu' }]);
});

test('link revogado não conta: cria outro', async () => {
  const { db, chamadas } = banco([{ ...ativo, active: false }]);
  assert.equal((await obterOuCriarLink(db, video)).criou, true);
  assert.equal(chamadas.inserts.length, 1);
});

test('insert falha com 23505: devolve o link que a outra sessão criou', async () => {
  const { db } = banco([], links => {
    links.push({ ...ativo, id: 'da-outra' });
    return { data: null, error: { code: '23505', message: 'duplicate key' } };
  });
  const r = await obterOuCriarLink(db, video);
  assert.equal(r.link.id, 'da-outra');
  assert.equal(r.criou, false);
});

test('outro erro no insert: devolve nada', async () => {
  const { db } = banco([], () => ({ data: null, error: { code: '42501', message: 'rls' } }));
  assert.deepEqual(await obterOuCriarLink(db, video), { link: null, criou: false });
});

test('a consulta falhou: não insere às cegas', async () => {
  const { db, chamadas } = banco([ativo], undefined, { message: 'rede' });
  assert.deepEqual(await obterOuCriarLink(db, video), { link: null, criou: false });
  assert.equal(chamadas.inserts.length, 0);
});

test('duplicatas antigas: fica o primeiro de cada grupo na ordem pedida', () => {
  const m = primeiroPorGrupo([{ id: 'a', group_id: 'g1' }, { id: 'b', group_id: 'g1' }, { id: 'c', group_id: 'g2' }, { id: 'd', group_id: null }]);
  assert.deepEqual(Object.values(m).map(l => l.id), ['a', 'c']);
  assert.deepEqual(ORDEM_DOS_LINKS.map(([c, s]) => [c, s.ascending]), [['allow_download', false], ['created_at', true]]);
});

// ── O que o código das telas faz (leitura do fonte) ──
const painel = ler('src/components/producao/VideoReviewPanel.tsx');
const trecho = (de, ate) => painel.slice(painel.indexOf(de), painel.indexOf(ate));

test('o interruptor de um vídeo muda todos os links ativos do grupo', () => {
  const t = trecho('const toggleLinkFlag', 'const revogarLink');
  assert.match(t, /\.eq\('group_id', groupId\)\.eq\('active', true\)/);
});

test('a ação em lote muda todos os links ativos dos grupos selecionados', () => {
  const t = trecho('const batchLinkFlag', 'const scanNow');
  assert.match(t, /\.in\('group_id', groupIds\)\.eq\('active', true\)/);
  assert.doesNotMatch(t, /\.in\('id'/);
});

test('só o lote insere link direto; o resto passa pelo helper', () => {
  assert.equal(painel.match(/from\('review_links'\)\s*\.insert/g).length, 1);
  assert.match(trecho('const batchGenerateLinks', 'const batchLinkFlag'), /23505[\s\S]*obterOuCriarLinkDoCliente/);
  assert.doesNotMatch(ler('src/components/producao/TaskVideoReview.tsx'), /review_links/);
  assert.doesNotMatch(ler('src/lib/reviewTransition.ts'), /from\('review_links'\)/);
});

// ── Página do cliente e servidor ──
test('a página usa a regra única e não tem mais o ícone pequeno de download', () => {
  const p = ler('src/pages/RevisaoPublica.tsx');
  assert.match(p, /const podeBaixar = !!data && podeBaixarVideo\(/);
  assert.doesNotMatch(p, /title="Baixar arquivo"/);
  assert.match(p, /aria-label="Baixar vídeo"/);
});

test('review-stream: toda consulta que decide o download traz o status', () => {
  const fn = ler('supabase/functions/review-stream/index.ts');
  const trechoDoToken = fn.slice(fn.indexOf('async function resolverToken'), fn.indexOf('// --- Busca assinada'));
  const consultas = trechoDoToken.match(/\.select\('drive_file_id[^']*'\)/g);
  assert.equal(consultas.length, 3);
  for (const c of consultas) assert.match(c, /\bstatus, client_decision\b/);
});
