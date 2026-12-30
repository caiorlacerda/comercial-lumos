// Regras de categorização e categoria de despesa. Dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decidirPorRegras, lerValorBR, normalizarTexto, ordenarRegras, regraCasa, validarRegra,
} from '../../src/lib/regrasCategorizacao.ts';
import {
  CATEGORIAS_DESPESA, erroDeColunaCategoriaDespesa, erroDeEstruturaAusente,
} from '../../src/lib/categoriaDespesa.ts';
import { readFileSync } from 'node:fs';

const regra = (extra = {}) => ({
  id: extra.id ?? 'r1', nome: null, contraparte: 'fornecedor teste', padrao_descricao: null, sentido: null,
  valor_min: null, valor_max: null, categoria_despesa: 'Outros', project_id: null,
  prioridade: 100, ativa: true, created_at: '2026-01-01T00:00:00Z', ...extra,
});
const mov = (extra = {}) => ({
  identificacao: 'FORNECEDOR TESTE A LTDA', descricao: 'Boleto pago', valor: -100,
  project_id: null, categoria_despesa: null, categoria_despesa_origem: null, ...extra,
});

test('casa por contraparte "contém", sem diferenciar caixa nem acento', () => {
  assert.equal(normalizarTexto('  Locação   de ÁUDIO '), 'locacao de audio');
  assert.ok(regraCasa(regra({ contraparte: 'Fornecedor Teste' }), mov()));
  assert.ok(regraCasa(regra({ contraparte: 'estúdio' }), mov({ identificacao: 'ESTUDIO TESTE B' })));
  assert.ok(regraCasa(regra({ contraparte: 'estudio' }), mov({ identificacao: 'Estúdio Teste B' })));
  assert.ok(!regraCasa(regra({ contraparte: 'outro nome' }), mov()));
});

test('casa por trecho da descrição; contraparte e descrição juntas precisam bater as duas', () => {
  assert.ok(regraCasa(regra({ contraparte: null, padrao_descricao: 'boleto' }), mov()));
  assert.ok(regraCasa(regra({ padrao_descricao: 'BOLETO' }), mov()));
  assert.ok(!regraCasa(regra({ padrao_descricao: 'pix' }), mov()));
  assert.ok(!regraCasa(regra({ contraparte: null, padrao_descricao: null }), mov()), 'sem critério não casa');
  assert.ok(!regraCasa(regra({ contraparte: '   ' }), mov()), 'critério só com espaços não casa com tudo');
});

test('faixa de valor é sobre o valor absoluto e inclusiva', () => {
  const faixa = regra({ valor_min: '100.00', valor_max: 200 });
  for (const valor of [-100, -150, -200, 100, 200]) assert.ok(regraCasa(faixa, mov({ valor })), String(valor));
  for (const valor of [-99.99, -200.01, 201]) assert.ok(!regraCasa(faixa, mov({ valor })), String(valor));
});

test('sentido separa entradas de saídas da mesma contraparte', () => {
  assert.ok(regraCasa(regra({ sentido: 'saida' }), mov({ valor: -10 })));
  assert.ok(!regraCasa(regra({ sentido: 'saida' }), mov({ valor: 10 })));
  assert.ok(regraCasa(regra({ sentido: 'entrada' }), mov({ valor: 10 })));
  assert.ok(!regraCasa(regra({ sentido: 'entrada' }), mov({ valor: -10 })));
});

test('menor prioridade vence; empate: com faixa antes de sem faixa; depois a mais antiga', () => {
  const ordem = ordenarRegras([
    regra({ id: 'nova', created_at: '2026-03-01' }),
    regra({ id: 'faixa', valor_min: 1, created_at: '2026-04-01' }),
    regra({ id: 'antiga', created_at: '2026-02-01' }),
    regra({ id: 'primeira', prioridade: 1, created_at: '2026-05-01' }),
  ]).map(r => r.id);
  assert.deepEqual(ordem, ['primeira', 'faixa', 'antiga', 'nova']);
});

test('mesma contraparte, destinos diferentes pela faixa de valor', () => {
  const regras = [
    regra({ id: 'a', contraparte: 'intermediario teste', valor_min: 1000, valor_max: 1000, categoria_despesa: 'Aluguel/estrutura' }),
    regra({ id: 'b', contraparte: 'intermediario teste', valor_min: 300, valor_max: 300, categoria_despesa: 'Contabilidade' }),
  ];
  const m = v => mov({ identificacao: 'Intermediário Teste', valor: v });
  assert.equal(decidirPorRegras(regras, m(-1000)).categoria_despesa, 'Aluguel/estrutura');
  assert.equal(decidirPorRegras(regras, m(-300)).categoria_despesa, 'Contabilidade');
  assert.equal(decidirPorRegras(regras, m(-500)), null);
});

test('só preenche linha vazia e não marcada como manual; inativa é ignorada', () => {
  assert.equal(decidirPorRegras([regra()], mov({ categoria_despesa: 'Impostos' })), null);
  assert.equal(decidirPorRegras([regra()], mov({ categoria_despesa_origem: 'manual' })), null);
  assert.equal(decidirPorRegras([regra({ ativa: false })], mov()), null);
  assert.deepEqual(decidirPorRegras([regra()], mov()), { categoria_despesa: 'Outros', project_id: null });
});

test('projeto só entra quando a movimentação não tem; cada campo vem da primeira regra que o define', () => {
  const regras = [
    regra({ id: 'p', prioridade: 1, categoria_despesa: null, project_id: 'proj-1' }),
    regra({ id: 'c', prioridade: 2, categoria_despesa: 'Freelancers' }),
  ];
  assert.deepEqual(decidirPorRegras(regras, mov()), { categoria_despesa: 'Freelancers', project_id: 'proj-1' });
  assert.deepEqual(decidirPorRegras(regras, mov({ project_id: 'proj-9' })), { categoria_despesa: 'Freelancers', project_id: null });
});

test('valor digitado no formato brasileiro', () => {
  assert.equal(lerValorBR('1.234,56'), 1234.56);
  assert.equal(lerValorBR('R$ 1.500'), 1500);
  assert.equal(lerValorBR('1500.5'), 1500.5);
  assert.equal(lerValorBR('300'), 300);
  assert.equal(lerValorBR(''), null);
  assert.equal(lerValorBR('abc'), null);
});

test('formulário: exige critério, ação e faixa válida', () => {
  const ok = { contraparte: 'x', padrao_descricao: '', valor_min: '', valor_max: '', categoria_despesa: 'Outros', project_id: '', prioridade: '100' };
  assert.equal(validarRegra(ok), null);
  assert.match(validarRegra({ ...ok, contraparte: ' ' }), /contraparte/i);
  assert.match(validarRegra({ ...ok, categoria_despesa: '' }), /categoria de despesa/i);
  assert.equal(validarRegra({ ...ok, categoria_despesa: '', project_id: 'p' }), null);
  assert.match(validarRegra({ ...ok, valor_min: '10', valor_max: '5' }), /mínimo/i);
  assert.match(validarRegra({ ...ok, valor_min: 'x' }), /mínimo inválido/i);
  assert.match(validarRegra({ ...ok, prioridade: '1,5' }), /prioridade/i);
});

test('coluna, tabela ou função ausente são reconhecidas; erro de permissão não', () => {
  assert.ok(erroDeColunaCategoriaDespesa({ code: '42703', message: 'column bank_transactions.categoria_despesa does not exist' }));
  assert.ok(erroDeColunaCategoriaDespesa({ code: 'PGRST204', message: "Could not find the 'categoria_despesa' column of 'bank_transactions' in the schema cache" }));
  assert.ok(!erroDeColunaCategoriaDespesa({ code: '42703', message: 'column bank_transactions.icp does not exist' }));
  assert.ok(erroDeEstruturaAusente({ code: 'PGRST205', message: "Could not find the table 'public.fechamentos_mensais' in the schema cache" }));
  assert.ok(erroDeEstruturaAusente({ code: 'PGRST202', message: 'Could not find the function public.aplicar_regras_categorizacao' }));
  assert.ok(erroDeEstruturaAusente({ code: '42P01', message: 'relation "public.regras_categorizacao" does not exist' }));
  assert.ok(!erroDeEstruturaAusente({ code: '42501', message: 'permission denied for table fechamentos_mensais' }));
  assert.ok(!erroDeEstruturaAusente(null));
});

test('a lista de categorias do app é a mesma dos CHECKs das migrations', () => {
  for (const arquivo of ['2026123000_categoria_despesa.sql', '2026123001_regras_categorizacao.sql']) {
    const sql = readFileSync(new URL(`../../supabase/migrations/${arquivo}`, import.meta.url), 'utf8');
    const lista = sql.match(/categoria_despesa IN \(([\s\S]*?)\)/)[1];
    assert.deepEqual([...lista.matchAll(/'([^']+)'/g)].map(m => m[1]), [...CATEGORIAS_DESPESA], arquivo);
  }
});
