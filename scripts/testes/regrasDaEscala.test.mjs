// Rodar: node --test scripts/testes/regrasDaEscala.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveDoNome, compararFichaComEscala, temDiferenca, assinaturaDaDiferenca, aplicarEscalaNaFicha,
  conflitosPorPessoa, montarMensagemDaDiaria, linkDoMapa,
  mostraConfirmacao, resumoDeConfirmacao, semColunaDeConfirmacao, camposDaConfirmacao, nomesNosDoisCadastros, avisoDeConfirmadosNaDataAntiga,
} from '../../src/lib/regrasDaEscala.ts';

const p = (nome, funcao = '') => ({ nome, funcao });
const tudo = { entram: true, funcoes: true, tirar: true };
const padrao = { entram: true, funcoes: true, tirar: false };

test('reconhece a pessoa sem ligar para acento, caixa e espaços', () => {
  assert.equal(chaveDoNome('  João   ARAÚJO '), chaveDoNome('joao araujo'));
});

test('ficha igual à escala não tem diferença', () => {
  const d = compararFichaComEscala([p('Ana', 'Direção'), p('Bruno')], [p('bruno'), p('ANA', 'direcao')]);
  assert.equal(temDiferenca(d), false);
});

test('aponta quem entra, quem mudou de função e quem está só na ficha', () => {
  const d = compararFichaComEscala(
    [p('Ana', 'Direção'), p('Cliente Convidado', 'Acompanha')],
    [p('Ana', 'Direção de arte'), p('Bruno', 'Câmera')],
  );
  assert.deepEqual(d.entram, [p('Bruno', 'Câmera')]);
  assert.deepEqual(d.funcoes, [{ nome: 'Ana', de: 'Direção', para: 'Direção de arte' }]);
  assert.deepEqual(d.soNaFicha, [p('Cliente Convidado', 'Acompanha')]);
});

test('escala sem função não apaga a função da ficha', () => {
  assert.equal(temDiferenca(compararFichaComEscala([p('Ana', 'Direção')], [p('Ana')])), false);
});

test('pessoa com duas linhas na ficha: se uma já tem a função, está igual; senão muda só a primeira', () => {
  const ficha = [p('Ana', 'Direção'), p('Ana', 'Câmera')];
  assert.equal(temDiferenca(compararFichaComEscala(ficha, [p('Ana', 'Câmera')])), false);
  const d = compararFichaComEscala(ficha, [p('Ana', 'Som')]);
  assert.deepEqual(aplicarEscalaNaFicha(ficha, d, padrao), [p('Ana', 'Som'), p('Ana', 'Câmera')]);
});

test('por padrão NÃO tira quem está só na ficha, e mantém ordem e campos extras', () => {
  const ficha = [{ ...p('Convidado'), telefone: '11' }, { ...p('Ana', 'Direção'), telefone: '22' }];
  const d = compararFichaComEscala(ficha, [p('Ana', 'Foto'), p('Bruno', 'Som')]);
  assert.deepEqual(aplicarEscalaNaFicha(ficha, d, padrao), [
    { nome: 'Convidado', funcao: '', telefone: '11' },
    { nome: 'Ana', funcao: 'Foto', telefone: '22' },
    p('Bruno', 'Som'),
  ]);
  assert.deepEqual(aplicarEscalaNaFicha(ficha, d, tudo).map(x => x.nome), ['Ana', 'Bruno']);
});

test('depois de aplicar tudo a ficha fica igual à escala', () => {
  const escala = [p('Ana', 'Foto'), p('Bruno', 'Som')];
  const ficha = [p('Zé'), p('Ana', 'Direção')];
  const nova = aplicarEscalaNaFicha(ficha, compararFichaComEscala(ficha, escala), tudo);
  assert.equal(temDiferenca(compararFichaComEscala(nova, escala)), false);
});

test('a assinatura da diferença ignora a ordem e muda quando a escala muda', () => {
  const a = compararFichaComEscala([], [p('Ana'), p('Bruno')]);
  const b = compararFichaComEscala([], [p('Bruno'), p('Ana')]);
  const c = compararFichaComEscala([], [p('Ana'), p('Bruno'), p('Carla')]);
  assert.equal(assinaturaDaDiferenca(a), assinaturaDaDiferenca(b));
  assert.notEqual(assinaturaDaDiferenca(a), assinaturaDaDiferenca(c));
});

test('conflito: outro projeto mostra o projeto; o mesmo projeto mostra a diária', () => {
  const outras = [
    { id: 'd2', nome: 'Diária 2', project_id: 'p1', projeto: 'Meu Projeto' },
    { id: 'd3', nome: 'Diária A', project_id: 'p9', projeto: 'Campanha X' },
  ];
  const m = conflitosPorPessoa(outras, [
    { diaria_id: 'd2', user_id: 'u1', freela_id: null },
    { diaria_id: 'd3', user_id: 'u1', freela_id: null },
    { diaria_id: 'd3', user_id: null, freela_id: 'f1' },
    { diaria_id: 'fora', user_id: 'u2', freela_id: null },
  ], 'p1');
  assert.deepEqual(m.get('user:u1'), ['Diária 2 (deste projeto)', 'Campanha X']);
  assert.deepEqual(m.get('freela:f1'), ['Campanha X']);
  assert.equal(m.has('user:u2'), false);
});

test('mensagem do WhatsApp completa', () => {
  const msg = montarMensagemDaDiaria({
    nome: 'Diária 1', projeto: 'Campanha X', data: '2026-11-27', horaInicio: '08:00:00', horaFim: '18:00:00',
    local: 'Estúdio Central', endereco: 'Rua A, 10, São Paulo',
    equipe: [p('Ana', 'Direção'), p('Bruno')],
  });
  assert.equal(msg, [
    '*Diária 1*', 'Campanha X', '',
    '*Data:* sexta-feira, 27 de novembro de 2026',
    '*Horário:* 08:00 às 18:00',
    '*Local:* Estúdio Central, Rua A, 10, São Paulo',
    `*Mapa:* ${linkDoMapa('Rua A, 10, São Paulo')}`,
    '', '*Equipe:*', '• Ana: Direção', '• Bruno',
  ].join('\n'));
});

test('mensagem com dados faltando e diária que vira a madrugada', () => {
  const vazia = montarMensagemDaDiaria({ nome: 'D', equipe: [] });
  assert.match(vazia, /\*Data:\* a definir/);
  assert.match(vazia, /\*Horário:\* a definir/);
  assert.match(vazia, /\*Local:\* a definir/);
  assert.doesNotMatch(vazia, /Mapa/);
  assert.match(vazia, /ainda não escalada/);
  assert.match(montarMensagemDaDiaria({ nome: 'D', horaInicio: '20:00', horaFim: '04:00', equipe: [] }), /20:00 às 04:00 \(dia seguinte\)/);
  assert.match(montarMensagemDaDiaria({ nome: 'D', horaInicio: '09:00', equipe: [] }), /a partir das 09:00/);
  assert.match(montarMensagemDaDiaria({ nome: 'D', local: 'Praia', equipe: [] }), /\*Mapa:\* https:\/\/www\.google\.com\/maps\/search\/Praia/);
});

test('confirmação só aparece para hoje em diante e para diária sem data', () => {
  assert.equal(mostraConfirmacao('2026-11-28', '2026-11-28'), true);
  assert.equal(mostraConfirmacao('2026-12-01', '2026-11-28'), true);
  assert.equal(mostraConfirmacao(null, '2026-11-28'), true);
  assert.equal(mostraConfirmacao('2026-11-27', '2026-11-28'), false);
});

test('resumo de confirmados', () => {
  assert.deepEqual(resumoDeConfirmacao([{ confirmado: true }, { confirmado: false }, {}, { confirmado: true }]), { total: 4, confirmados: 2, completa: false, texto: '2/4 confirmados' });
  assert.equal(resumoDeConfirmacao([{ confirmado: true }]).texto, '1/1 confirmado');
  assert.equal(resumoDeConfirmacao([{ confirmado: true }]).completa, true);
  assert.deepEqual(resumoDeConfirmacao([]), { total: 0, confirmados: 0, completa: false, texto: '0/0 confirmados' });
});

test('reconhece o banco sem a coluna, e não confunde com outros erros', () => {
  assert.equal(semColunaDeConfirmacao({ code: '42703', message: 'column diaria_members.confirmado_em does not exist' }), true);
  assert.equal(semColunaDeConfirmacao({ code: 'PGRST204', message: "Could not find the 'confirmado_em' column of 'diaria_members' in the schema cache" }), true);
  assert.equal(semColunaDeConfirmacao({ code: '42501', message: 'permission denied for table diaria_members' }), false);
  assert.equal(semColunaDeConfirmacao({ message: 'Failed to fetch' }), false);
  assert.equal(semColunaDeConfirmacao(null), false);
});

test('marcar e desmarcar grava SÓ confirmado_em (não aciona a cobrança de nota)', () => {
  const agora = new Date('2026-11-28T12:00:00Z');
  assert.deepEqual(camposDaConfirmacao(true, agora), { confirmado_em: '2026-11-28T12:00:00.000Z' });
  assert.deepEqual(camposDaConfirmacao(false, agora), { confirmado_em: null });
  assert.deepEqual(Object.keys(camposDaConfirmacao(true)), ['confirmado_em']);
});

test('WhatsApp mostra quem confirmou quando a confirmação vale para a diária', () => {
  const msg = montarMensagemDaDiaria({ nome: 'D', equipe: [{ nome: 'Ana', funcao: 'Direção', confirmado: true }, { nome: 'Bruno', funcao: '', confirmado: false }] });
  assert.match(msg, /\*Equipe \(1\/2 confirmados\):\*\n• Ana: Direção ✅\n• Bruno _\(a confirmar\)_$/);
  const sem = montarMensagemDaDiaria({ nome: 'D', equipe: [{ nome: 'Ana', funcao: 'Direção' }] });
  assert.match(sem, /\*Equipe:\*\n• Ana: Direção$/);
});

test('a confirmação não conta como diferença entre a ficha e a escala', () => {
  const d = compararFichaComEscala([{ nome: 'Ana', funcao: 'Foto' }], [{ nome: 'Ana', funcao: 'Foto', confirmado: false }]);
  assert.equal(temDiferenca(d), false);
});

test('acha quem está como fornecedor e como time, sem ligar para acento e caixa', () => {
  const r = nomesNosDoisCadastros([
    { tipo: 'freela', nome: 'Vinícius  Ankerkrone' }, { tipo: 'user', nome: 'vinicius ankerkrone' },
    { tipo: 'freela', nome: 'Carol Garcia' }, { tipo: 'user', nome: 'Carol Garcia ' },
    { tipo: 'freela', nome: 'Só Fornecedor' }, { tipo: 'user', nome: 'Só Time' },
  ]);
  assert.deepEqual([...r].sort(), [chaveDoNome('Carol Garcia'), chaveDoNome('Vinicius Ankerkrone')].sort());
});

test('dois fornecedores com o mesmo nome não contam como "nos dois cadastros"', () => {
  assert.equal(nomesNosDoisCadastros([{ tipo: 'freela', nome: 'Ana' }, { tipo: 'freela', nome: 'Ana' }]).size, 0);
});

test('data nova: o aviso conta quem estava confirmado para a data antiga', () => {
  assert.equal(avisoDeConfirmadosNaDataAntiga(1), 'A data mudou e 1 pessoa estava confirmada para a data antiga.');
  assert.equal(avisoDeConfirmadosNaDataAntiga(3), 'A data mudou e 3 pessoas estavam confirmadas para a data antiga.');
});
