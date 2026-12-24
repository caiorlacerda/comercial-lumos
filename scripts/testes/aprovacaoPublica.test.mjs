// Link público /aprovar/:token: a resposta vai só pelo token e só vale com a proposta em negociação.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aceitaResposta, ehPropostaIndisponivel, responderProposta, MENSAGEM_PROPOSTA_INDISPONIVEL } from '../../src/lib/aprovacaoPublica.ts';

test('só "em negociação" aceita resposta', () => {
  assert.equal(aceitaResposta('em_negociacao'), true);
  for (const s of ['rascunho', 'aprovado', 'reprovado', 'cancelado', '', null, undefined]) assert.equal(aceitaResposta(s), false, String(s));
});

test('a tela reconhece a mensagem que o banco manda', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/2026122400_aprovacao_publica_por_token.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes(`RAISE EXCEPTION '${MENSAGEM_PROPOSTA_INDISPONIVEL}'`), 'mensagem do SQL diferente da tela');
  assert.equal(ehPropostaIndisponivel({ message: MENSAGEM_PROPOSTA_INDISPONIVEL }), true);
  assert.equal(ehPropostaIndisponivel({ message: 'sem_permissao' }), false);
  assert.equal(ehPropostaIndisponivel(null), false);
});

/** Banco de mentira: responde por função e anota as chamadas. */
function banco(respostas = {}) {
  const chamadas = [];
  return {
    chamadas,
    async rpc(funcao, argumentos) {
      chamadas.push([funcao, argumentos]);
      return respostas[funcao] ?? { data: funcao === 'aprovar_orcamento_publico' ? { ok: true } : null, error: null };
    },
  };
}
const sim = { aprovado: true, nome: '  Pessoa  ', observacoes: '   ' };
const nao = { aprovado: false, nome: '', observacoes: 'caro' };

test('aprovar: registra e aprova, mandando só o token do link', async () => {
  const db = banco();
  assert.equal(await responderProposta(db, 'tok', sim), 'aprovada');
  assert.deepEqual(db.chamadas, [
    ['insert_budget_approval_publico', { p_token: 'tok', p_approved: true, p_approver_name: 'Pessoa', p_approver_notes: null }],
    ['aprovar_orcamento_publico', { p_token: 'tok' }],
  ]);
});

test('recusar: só registra', async () => {
  const db = banco();
  assert.equal(await responderProposta(db, 'tok', nao), 'recusada');
  assert.deepEqual(db.chamadas.map(c => c[0]), ['insert_budget_approval_publico']);
});

test('proposta saiu de negociação: avisa e não tenta aprovar', async () => {
  const fora = { data: null, error: { message: MENSAGEM_PROPOSTA_INDISPONIVEL } };
  const noRegistro = banco({ insert_budget_approval_publico: fora });
  assert.equal(await responderProposta(noRegistro, 'tok', sim), 'indisponivel');
  assert.equal(noRegistro.chamadas.length, 1);
  assert.equal(await responderProposta(banco({ aprovar_orcamento_publico: fora }), 'tok', sim), 'indisponivel');
});

test('outro erro, ou aprovação que não concluiu, é lançado', async () => {
  const erro = { data: null, error: { message: 'sem_permissao' } };
  await assert.rejects(responderProposta(banco({ insert_budget_approval_publico: erro }), 'tok', sim));
  await assert.rejects(responderProposta(banco({ aprovar_orcamento_publico: erro }), 'tok', sim));
  await assert.rejects(
    responderProposta(banco({ aprovar_orcamento_publico: { data: { ok: false, error: 'sem_versao_ativa' }, error: null } }), 'tok', sim),
    /sem_versao_ativa/,
  );
});

test('a página pública não chama as funções antigas', () => {
  const pagina = readFileSync(new URL('../../src/pages/AprovacaoPublica.tsx', import.meta.url), 'utf8');
  assert.ok(!pagina.includes('syncBudgetApprovalFlow'));
  assert.ok(!/rpc\('(aprovar_orcamento|insert_budget_approval)'/.test(pagina));
  assert.ok(pagina.includes('responderProposta(supabase, token'));
});
