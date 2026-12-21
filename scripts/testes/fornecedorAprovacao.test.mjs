// Rodar: node --test scripts/testes/fornecedorAprovacao.test.mjs
// Aba "Para aprovar" de Fornecedores: lista, ordem, aba pela URL, o que falta, possível duplicado,
// link das notificações de autocadastro e a migration que troca o link do aviso. Só dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  abaDaUrl, paramsDaAba, listaParaAprovar, listarEmPortugues, pendenciasDaEmpresa, pendenciasDoCadastro,
  textoDoQueFalta, dataDoCadastro, possiveisDuplicados, telefoneNormalizado, nomeNormalizado, textoDoDuplicado,
  textoDosMotivos, situacaoDoOutro, documentosDaLinha,
} from '../../src/lib/fornecedorAprovacao.ts';
import { pendenciasDoProfissional } from '../../src/lib/fornecedorDados.ts';
import { linkDaNotificacao, LINK_PARA_APROVAR } from '../../src/lib/notifications/linkDaNotificacao.ts';

const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const f = (id, extra = {}) => ({ id, nome: `Fornecedor ${id}`, status_cadastro: 'pendente', created_at: '2026-12-17T14:00:00Z', ...extra });

// ── lista "para aprovar" ──────────────────────────────────────────────────────
test('a lista tem só os pendentes, profissionais e empresas juntos; aprovado e status vazio ficam fora', () => {
  const todos = [
    f('a', { tipo: 'profissional' }),
    f('b', { tipo: 'empresa', cnpj: '11222333000181' }),
    f('c', { status_cadastro: 'aprovado' }),
    f('d', { status_cadastro: null }),
    f('e', { status_cadastro: undefined }),
    f('g', { status_cadastro: 'Pendente' }), // só 'pendente' exato, como a tela de hoje
  ];
  assert.deepEqual(listaParaAprovar(todos).map(x => x.id), ['a', 'b']);
});

test('ordem: cadastro mais antigo primeiro; empate pelo id; data ausente ou inválida vai para o fim', () => {
  const lista = listaParaAprovar([
    f('z-sem-data', { created_at: null }),
    f('n2', { created_at: '2026-12-17T14:40:00Z' }),
    f('b-empate', { created_at: '2026-12-17T14:27:00Z' }),
    f('a-empate', { created_at: '2026-12-17T14:27:00Z' }),
    f('invalida', { created_at: 'não é data' }),
    f('antigo', { created_at: '2026-12-14T10:00:00Z' }),
  ]);
  assert.deepEqual(lista.map(x => x.id), ['antigo', 'a-empate', 'b-empate', 'n2', 'invalida', 'z-sem-data']);
});

test('a lista não altera o array original e o contador é o tamanho da lista sem busca', () => {
  const todos = [f('b', { created_at: '2026-12-18T00:00:00Z' }), f('a', { created_at: '2026-12-17T00:00:00Z' }), f('c', { status_cadastro: 'aprovado' })];
  const copia = todos.map(x => x.id);
  assert.equal(listaParaAprovar(todos).length, 2);
  assert.deepEqual(todos.map(x => x.id), copia);
});

// ── aba pela URL ──────────────────────────────────────────────────────────────
test('aba pela URL: aprovar, empresas, notas, ausente e desconhecido', () => {
  assert.equal(abaDaUrl('aprovar'), 'aprovar');
  assert.equal(abaDaUrl('empresas'), 'empresas');
  assert.equal(abaDaUrl('notas'), 'profissionais'); // a página redireciona para /financeiro/notas
  assert.equal(abaDaUrl(null), 'profissionais');
  assert.equal(abaDaUrl(undefined), 'profissionais');
  assert.equal(abaDaUrl(''), 'profissionais');
  assert.equal(abaDaUrl('qualquer-coisa'), 'profissionais');
  assert.equal(abaDaUrl('Aprovar'), 'profissionais');
});

test('parâmetros de cada aba na URL: Profissionais sem tab, as outras com tab', () => {
  assert.deepEqual(paramsDaAba('profissionais'), {});
  assert.deepEqual(paramsDaAba('empresas'), { tab: 'empresas' });
  assert.deepEqual(paramsDaAba('aprovar'), { tab: 'aprovar' });
  for (const a of ['profissionais', 'empresas', 'aprovar']) assert.equal(abaDaUrl(paramsDaAba(a).tab), a);
});

// ── o que falta ───────────────────────────────────────────────────────────────
test('pendenciasDaEmpresa: sem razão social, sem CNPJ, sem os dois, completa', () => {
  assert.deepEqual(pendenciasDaEmpresa({ id: '1', razao_social: '', cnpj: '11.222.333/0001-81' }), ['razão social']);
  assert.deepEqual(pendenciasDaEmpresa({ id: '1', razao_social: '   ', cnpj: '11222333000181' }), ['razão social']);
  assert.deepEqual(pendenciasDaEmpresa({ id: '1', razao_social: 'Estúdio Alfa LTDA', cnpj: '' }), ['CNPJ']);
  assert.deepEqual(pendenciasDaEmpresa({ id: '1', razao_social: 'Estúdio Alfa LTDA', cnpj: '12345' }), ['CNPJ']);
  assert.deepEqual(pendenciasDaEmpresa({ id: '1' }), ['razão social', 'CNPJ']);
  assert.deepEqual(pendenciasDaEmpresa({ id: '1', razao_social: 'Estúdio Alfa LTDA', cnpj: '11222333000181' }), []);
});

test('pendenciasDoCadastro usa a regra do tipo; profissional reaproveita pendenciasDoProfissional', () => {
  const pro = { id: '1', tipo: 'profissional', nome: 'Pessoa Teste', cnpj: '11222333000181' }; // veio só com CNPJ
  assert.deepEqual(pendenciasDoCadastro(pro), ['CPF', 'RG', 'data de nascimento']);
  assert.deepEqual(pendenciasDoCadastro(pro), pendenciasDoProfissional(pro));
  const emp = { id: '2', tipo: 'empresa', nome: 'Estúdio Beta', cnpj: '11222333000181' };
  assert.deepEqual(pendenciasDoCadastro(emp), ['razão social']);
  assert.deepEqual(pendenciasDoCadastro({ ...pro, cpf: '52998224725', rg: '1234567', data_nascimento: '1990-01-02' }), []);
});

test('texto do selo: "Falta: …" com vírgulas e "e" no último; vazio quando está completo', () => {
  assert.equal(textoDoQueFalta({ id: '1', tipo: 'profissional', nome: 'Pessoa' }), 'Falta: CPF, RG e data de nascimento');
  assert.equal(textoDoQueFalta({ id: '1', tipo: 'profissional', nome: 'Pessoa', cpf: '52998224725' }), 'Falta: RG e data de nascimento');
  assert.equal(textoDoQueFalta({ id: '1', tipo: 'empresa', nome: 'Beta', cnpj: '11222333000181' }), 'Falta: razão social');
  assert.equal(textoDoQueFalta({ id: '1', tipo: 'empresa', nome: 'Beta', cnpj: '11222333000181', razao_social: 'Beta LTDA' }), '');
  assert.equal(listarEmPortugues(['a']), 'a');
  assert.equal(listarEmPortugues(['a', 'b']), 'a e b');
  assert.equal(listarEmPortugues(['a', 'b', 'c']), 'a, b e c');
  assert.equal(listarEmPortugues([]), '');
});

test('data do cadastro no horário de Brasília, em qualquer fuso do aparelho', () => {
  assert.equal(dataDoCadastro('2026-12-17T14:27:00Z'), '17/12/2026 11:27');
  assert.equal(dataDoCadastro('2026-12-17T14:40:00+00:00'), '17/12/2026 11:40');
  assert.equal(dataDoCadastro('2026-12-18T02:30:00Z'), '17/12/2026 23:30'); // ainda é dia 17 em Brasília
  assert.equal(dataDoCadastro(null), '');
  assert.equal(dataDoCadastro('lixo'), '');
});

test('documentos da linha: CPF da pessoa, PJ separada, CNPJ da empresa', () => {
  assert.deepEqual(documentosDaLinha({ id: '1', tipo: 'profissional', cpf: '52998224725', cnpj: '11222333000181' }), ['CPF 529.982.247-25', 'PJ: CNPJ 11.222.333/0001-81']);
  assert.deepEqual(documentosDaLinha({ id: '1', tipo: 'empresa', cnpj: '11222333000181' }), ['CNPJ 11.222.333/0001-81']);
  assert.deepEqual(documentosDaLinha({ id: '1', tipo: 'empresa', cnpj: '' }), []);
});

// ── possível duplicado ────────────────────────────────────────────────────────
const motivosDe = (r) => r.map(x => [x.fornecedor.id, x.motivos]);

test('mesmo CNPJ com máscara diferente', () => {
  const a = f('a', { tipo: 'empresa', cnpj: '11.222.333/0001-81' });
  const b = f('b', { tipo: 'empresa', cnpj: '11222333000181' });
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [a, b])), [['b', ['CNPJ']]]);
});

test('mesmo CPF, inclusive o CPF antigo guardado em cnpj', () => {
  const a = f('a', { tipo: 'profissional', cpf: '529.982.247-25' });
  const b = f('b', { tipo: 'profissional', cpf: '52998224725' });
  const c = f('c', { tipo: 'profissional', cnpj: '52998224725' }); // 11 dígitos em cnpj = CPF
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [a, b, c])).map(([id]) => id).sort(), ['b', 'c']);
  assert.ok(possiveisDuplicados(a, [b, c]).every(x => x.motivos.includes('CPF')));
});

test('mesmo e-mail com caixa e espaços diferentes', () => {
  const a = f('a', { email: '  Contato@Estudio.COM ' });
  const b = f('b', { email: 'contato@estudio.com' });
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [b])), [['b', ['e-mail']]]);
});

test('mesmo telefone com e sem DDI 55 e com máscara; telefone curto não conta', () => {
  const a = f('a', { telefone: '(11) 91234-5678' });
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [f('b', { telefone: '+55 11 91234-5678' })])), [['b', ['telefone']]]);
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [f('b', { telefone: '5511912345678' })])), [['b', ['telefone']]]);
  assert.deepEqual(motivosDe(possiveisDuplicados(f('a', { telefone: '+5511912345678' }), [f('b', { telefone: '11912345678' })])), [['b', ['telefone']]]);
  assert.deepEqual(possiveisDuplicados(a, [f('b', { telefone: '(11) 91234-0000' })]), []);
  // menos de 8 dígitos: ignorado, mesmo igual dos dois lados
  assert.deepEqual(possiveisDuplicados(f('a', { telefone: '123456' }), [f('b', { telefone: '123456' })]), []);
  assert.equal(telefoneNormalizado('1234567'), '');
  assert.equal(telefoneNormalizado('+55 (11) 91234-5678'), '11912345678');
  assert.equal(telefoneNormalizado('55123456'), '55123456'); // 8 dígitos começando com 55 não é DDI
});

test('mesmo nome sem acento, caixa nem espaços repetidos', () => {
  const a = f('a', { nome: 'Estúdio  São João' });
  const b = f('b', { nome: 'estudio sao joao ' });
  assert.deepEqual(motivosDe(possiveisDuplicados(a, [b])), [['b', ['nome']]]);
  assert.equal(nomeNormalizado('  Ação   Ágil '), 'acao agil');
});

test('campos vazios nunca casam e o próprio id nunca é duplicado de si mesmo', () => {
  const a = f('a', { nome: '', email: '', telefone: '', cnpj: '', cpf: '' });
  const b = f('b', { nome: '', email: null, telefone: null, cnpj: null, cpf: null });
  assert.deepEqual(possiveisDuplicados(a, [a, b]), []);
  const c = f('c', { nome: 'Alfa', email: 'a@a.com' });
  assert.deepEqual(possiveisDuplicados(c, [c]), []);
  // mesmo nome mas outro id: aí sim
  assert.equal(possiveisDuplicados(c, [c, f('d', { nome: 'Alfa' })]).length, 1);
});

test('duplicado já aprovado e de outro tipo também é detectado', () => {
  const novo = f('novo', { tipo: 'empresa', cnpj: '11222333000181', created_at: '2026-12-17T14:40:00Z' });
  const antigo = f('antigo', { tipo: 'profissional', status_cadastro: 'aprovado', cnpj: '11222333000181' }); // PJ do profissional
  const r = possiveisDuplicados(novo, [novo, antigo]);
  assert.deepEqual(motivosDe(r), [['antigo', ['CNPJ']]]);
  assert.equal(situacaoDoOutro(antigo), 'já aprovado');
  assert.equal(situacaoDoOutro(novo), 'também aguardando aprovação');
});

test('sem duplicado devolve lista vazia', () => {
  const a = f('a', { nome: 'Alfa', email: 'a@a.com', telefone: '11911110000', cnpj: '11222333000181' });
  const outros = [f('b', { nome: 'Beta', email: 'b@b.com', telefone: '11922220000', cnpj: '22333444000172' }), f('c', { nome: 'Gama' })];
  assert.deepEqual(possiveisDuplicados(a, outros), []);
  assert.deepEqual(possiveisDuplicados(a, []), []);
});

test('caso "Quilha Studio": os dois cadastros de 17/12 apontam um para o outro', () => {
  const dados = { nome: 'Quilha Studio', tipo: 'empresa', cnpj: '11.222.333/0001-81', telefone: '(21) 98888-7777', email: 'contato@quilha.test', payment_info: 'Pix: 11222333000181' };
  const q1 = f('q1', { ...dados, created_at: '2026-12-17T14:27:00Z' });
  const q2 = f('q2', { ...dados, created_at: '2026-12-17T14:40:00Z' });
  const outro = f('o', { nome: 'Sampaio Audiovisual', tipo: 'empresa' });
  const todos = [q2, outro, q1];
  const d1 = possiveisDuplicados(q1, todos);
  const d2 = possiveisDuplicados(q2, todos);
  assert.deepEqual(d1.map(x => x.fornecedor.id), ['q2']);
  assert.deepEqual(d2.map(x => x.fornecedor.id), ['q1']);
  assert.deepEqual(d1[0].motivos, ['CNPJ', 'telefone', 'e-mail', 'nome']);
  assert.equal(textoDoDuplicado(d1[0]), 'Possível duplicado de Quilha Studio (mesmo CNPJ, telefone, e-mail e nome)');
  assert.equal(textoDosMotivos(['CNPJ', 'telefone', 'e-mail']), 'mesmo CNPJ, telefone e e-mail');
  assert.deepEqual(possiveisDuplicados(outro, todos), []);
});

test('com vários, vêm primeiro os que batem em mais critérios; depois o cadastro mais antigo', () => {
  const a = f('a', { cnpj: '11222333000181', email: 'x@x.com', nome: 'Alfa' });
  const poucos = f('p', { email: 'x@x.com', created_at: '2026-12-10T00:00:00Z' });
  const muitos = f('m', { email: 'x@x.com', cnpj: '11222333000181', created_at: '2026-12-16T00:00:00Z' });
  const velho = f('v', { nome: 'ALFA', created_at: '2026-12-01T00:00:00Z' });
  assert.deepEqual(possiveisDuplicados(a, [poucos, velho, muitos]).map(x => x.fornecedor.id), ['m', 'v', 'p']);
});

// ── link das notificações ─────────────────────────────────────────────────────
test('linkDaNotificacao: autocadastro com o link antigo ou sem link vai para a aba; já com a aba fica igual; outros tipos intactos', () => {
  assert.equal(LINK_PARA_APROVAR, '/producao/fornecedores?tab=aprovar');
  assert.equal(linkDaNotificacao({ event_type: 'fornecedor_autocadastro', link: '/producao/fornecedores' }), '/producao/fornecedores?tab=aprovar');
  assert.equal(linkDaNotificacao({ event_type: 'fornecedor_autocadastro', link: null }), '/producao/fornecedores?tab=aprovar');
  assert.equal(linkDaNotificacao({ event_type: 'fornecedor_autocadastro', link: '' }), '/producao/fornecedores?tab=aprovar');
  assert.equal(linkDaNotificacao({ event_type: 'fornecedor_autocadastro', link: '/producao/fornecedores?tab=aprovar' }), '/producao/fornecedores?tab=aprovar');
  assert.equal(linkDaNotificacao({ event_type: 'fornecedor_autocadastro', link: '/producao/fornecedores/abc' }), '/producao/fornecedores/abc');
  assert.equal(linkDaNotificacao({ event_type: 'todo_atribuido', link: '/producao/fornecedores' }), '/producao/fornecedores');
  assert.equal(linkDaNotificacao({ event_type: 'orcamento_criado', link: '/orcamentos/1' }), '/orcamentos/1');
  assert.equal(linkDaNotificacao({ event_type: 'orcamento_criado', link: null }), null);
});

test('os quatro pontos de clique passam pelo helper, e a Home aponta para a aba', () => {
  for (const p of ['src/components/layout/NotificationBell.tsx', 'src/pages/Notificacoes.tsx', 'src/components/home/blocos/NotificacoesBloco.tsx', 'src/pages/HomeClassica.tsx']) {
    const src = ler(p);
    assert.match(src, /linkDaNotificacao\(item\)/, p);
    assert.doesNotMatch(src, /navigate\(item\.link\)/, `${p} ainda navega direto para item.link`);
  }
  assert.match(ler('src/components/home/blocos/PrecisoDeVoceBloco.tsx'), /itens: f\.fornecedores, rota: '\/producao\/fornecedores\?tab=aprovar'/);
  assert.match(ler('src/components/home/useGestaoHome.ts'), /rota: '\/producao\/fornecedores\?tab=aprovar'/);
});

// ── páginas ───────────────────────────────────────────────────────────────────
test('Fornecedores: aba lida da URL, sem estado local, e "CPF pendente" fora da aba nova', () => {
  const src = ler('src/pages/Fornecedores.tsx');
  assert.match(src, /abaDaUrl\(abaParam\)/);
  assert.doesNotMatch(src, /setAba\(/);
  assert.match(src, /setSearchParams\(paramsDaAba\(a\), \{ replace: true \}\)/);
  assert.match(src, /aba === 'profissionais' && totalPendentes > 0/);
  assert.match(src, /Nenhum fornecedor aguardando aprovação\./);
  assert.match(src, /Buscar fornecedor…/);
  assert.match(src, /label: 'Para aprovar'/);
  assert.doesNotMatch(src, /label: 'Pendentes'/);
});

test('Editor: Salvar não mexe em status_cadastro; só o botão Aprovar (type=button) aprova', () => {
  const src = ler('src/pages/FornecedorEditor.tsx');
  const handleSave = src.slice(src.indexOf('const handleSave'), src.indexOf('const aprovarCadastro'));
  // a única escrita de status dentro do salvar é a do "Salvar e aprovar", depois de tudo gravado
  assert.equal((handleSave.match(/status_cadastro/g) || []).length, 1);
  assert.match(handleSave, /if \(id && aprovarDepois\)/);
  assert.ok(handleSave.indexOf("fornecedor_servicos") < handleSave.indexOf('if (id && aprovarDepois)'), 'aprova só depois de salvar os serviços');
  assert.match(src, /type="button"\s+onClick=\{aprovarCadastro\}/);
  assert.match(src, /Cadastro pendente de aprovação/);
  assert.match(src, /Salvar guarda as alterações e mantém o cadastro aguardando aprovação\./);
});

// ── migration do link do aviso ────────────────────────────────────────────────
test('a migration troca só o link do aviso, mantém o resto da função e não mexe em dados', () => {
  const nova = ler('supabase/migrations/2026122100_aviso_autocadastro_link_aprovar.sql');
  const antiga = ler('supabase/migrations/2026121503_aviso_autocadastro_fornecedor.sql');
  const corpo = (s) => s.slice(s.indexOf('CREATE OR REPLACE FUNCTION'), s.indexOf('REVOKE ALL ON FUNCTION'));
  assert.equal(corpo(nova), corpo(antiga).replace("'/producao/fornecedores',", "'/producao/fornecedores?tab=aprovar',"));
  assert.match(nova, /REVOKE ALL ON FUNCTION public\.notificar_autocadastro_fornecedor\(\) FROM PUBLIC, anon, authenticated;/);
  assert.match(nova, /SECURITY DEFINER SET search_path TO 'public'/);
  assert.match(nova, /EXCEPTION WHEN OTHERS THEN/);
  assert.match(nova, /status = 'ativo' AND role IN \('admin','producao'\)/);
  assert.match(nova, /^BEGIN;$/m);
  assert.match(nova, /^COMMIT;$/m);
  // não recria o trigger nem toca em dado
  assert.doesNotMatch(nova.replace(/^--.*$/gm, ''), /CREATE TRIGGER|DROP TRIGGER|UPDATE |DELETE |INSERT INTO public|ALTER TABLE/);
  // o link novo é uma rota real
  const link = nova.match(/'(\/producao\/fornecedores)\?tab=aprovar'/)?.[1];
  assert.ok(ler('src/App.tsx').includes(`path="${link}"`));
  // o teste SQL afirma o link novo
  assert.match(ler('supabase/tests/test_autocadastro_fornecedor_notifica.sql'), /pg_temp\.igual\(r\.link, '\/producao\/fornecedores\?tab=aprovar', 'link'\)/);
});

test('a migration antiga segue intacta (o avisoAutocadastro.test.mjs ainda lê o link da lista inteira)', () => {
  assert.match(ler('supabase/migrations/2026121503_aviso_autocadastro_fornecedor.sql'), /'\/producao\/fornecedores',\n/);
});
