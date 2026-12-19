// Rodar: node --test scripts/testes/acessosDaRevisao.test.mjs
// "Quem acessou o link do cliente": contagem sem enganar por repetição, horário de Brasília e acesso só da administração.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agruparPorVideo, dicaDosAcessos, horarioDeBrasilia, nomeParaComparar, resumirAcessos } from '../../src/lib/acessosDaRevisao.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');
const linha = (n, nome, quando, grupo = 'g1') => ({ grupo_id: grupo, viewer_id: `v${n}`, nome, primeiro_acesso: quando, ultimo_acesso: quando });

test('nomes que só mudam em maiúscula, acento ou espaço contam como o mesmo nome', () => {
  assert.equal(nomeParaComparar('  Ana   Cliente '), 'ana cliente');
  assert.equal(nomeParaComparar('ANA CLIENTE'), 'ana cliente');
  assert.equal(nomeParaComparar('Aná Clienté'), 'ana cliente');
  assert.equal(nomeParaComparar(null), '');
});

test('o resumo separa registros de acesso de nomes distintos', () => {
  const r = resumirAcessos([
    linha(1, 'Ana Cliente', '2026-12-10T13:00:00Z'),
    linha(2, 'ana cliente', '2026-12-11T13:00:00Z'),
    linha(3, 'Bruno', '2026-12-09T13:00:00Z'),
    linha(4, 'Ana  Cliente', '2026-12-12T13:00:00Z'),
  ]);
  assert.equal(r.registros, 4);
  assert.equal(r.nomesDistintos, 2);
  assert.deepEqual(r.lista.map(i => i.id), ['v4', 'v2', 'v1', 'v3']);              // do mais recente para o mais antigo
  assert.equal(dicaDosAcessos(r), '4 registros de acesso · 2 nomes distintos');
});

test('singular, vazio e dados ruins não quebram', () => {
  assert.equal(dicaDosAcessos(resumirAcessos([linha(1, 'Ana', '2026-12-10T13:00:00Z')])), '1 registro de acesso · 1 nome distinto');
  assert.deepEqual(resumirAcessos(null), { registros: 0, nomesDistintos: 0, lista: [] });
  assert.equal(dicaDosAcessos(resumirAcessos([])), '0 registros de acesso · 0 nomes distintos');
  const r = resumirAcessos([linha(1, '   ', null), linha(2, 'Ana', 'lixo')]);
  assert.equal(r.registros, 2);
  assert.equal(r.lista.find(i => i.id === 'v1').nome, '(sem nome)');
});

test('agrupa os registros pelo vídeo (grupo de versões)', () => {
  const m = agruparPorVideo([linha(1, 'A', null, 'g1'), linha(2, 'B', null, 'g2'), linha(3, 'C', null, 'g1')]);
  assert.deepEqual(Object.keys(m).sort(), ['g1', 'g2']);
  assert.equal(m.g1.length, 2);
});

test('horário sempre em Brasília, em qualquer fuso do aparelho', () => {
  assert.equal(horarioDeBrasilia('2026-12-10T13:00:00Z'), '10/12/2026 10:00');
  assert.equal(horarioDeBrasilia('2026-12-11T02:30:00Z'), '10/12/2026 23:30');      // passa da meia-noite em UTC, não em Brasília
  assert.equal(horarioDeBrasilia('2026-12-10T03:00:00Z'), '10/12/2026 00:00');      // meia-noite: "00", nunca "24"
  assert.equal(horarioDeBrasilia(null), 'horário não registrado');
  assert.equal(horarioDeBrasilia('lixo'), 'horário não registrado');
});

test('painel: indicador só para admin, só com o vídeo liberado ao cliente e só pela função do banco', () => {
  const src = ler('src/components/producao/VideoReviewPanel.tsx');
  assert.match(src, /supabase\.rpc\('revisao_acessos_do_projeto', \{ p_project_id: projectId \}\)/);
  assert.match(src, /if \(!isAdmin\) \{ setAcessosPorVideo\(null\); return; \}/);              // não chama o banco para quem não é admin
  assert.match(src, /isAdmin && acessosPorVideo && liberadoPraCliente\(v\.status\)/);
  assert.doesNotMatch(src, /from\('review_viewers'\)/);                                       // nunca lê a tabela direto
  // O "Link do cliente" e a trava da revisão interna não mudam.
  assert.match(src, /Só após aval interno/);
});

test('migration: leitura só de admin ativo, função só para authenticated, sem tocar no fluxo público', () => {
  const sql = ler('supabase/migrations/2026121901_revisao_quem_acessou_so_admin.sql').replace(/--.*$/gm, '');
  assert.match(sql, /DROP POLICY IF EXISTS "auth read review_viewers" ON public\.review_viewers/);
  assert.match(sql, /CREATE POLICY "admin read review_viewers" ON public\.review_viewers\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.get_user_role\(\)\) = 'admin'\)/);
  assert.match(sql, /<> 'admin' THEN\s+RAISE EXCEPTION 'sem_permissao' USING ERRCODE = '42501'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.revisao_acessos_do_projeto\(uuid\) FROM PUBLIC, anon/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.revisao_acessos_do_projeto\(uuid\) TO authenticated/);
  assert.match(sql, /SECURITY DEFINER SET search_path = public/);
  // Nada de INSERT/UPDATE/DELETE em tabela, nem policy de escrita, nem mexer no fluxo público.
  assert.doesNotMatch(sql, /FOR (INSERT|UPDATE|DELETE|ALL)/);
  assert.doesNotMatch(sql, /review_identify|ALTER TABLE|DROP TABLE|DELETE FROM|UPDATE public/);
});
