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

// ── dados do time (credenciamento) ────────────────────────────────────
import { montarDadosDoTime, pessoaDoTimeDaEscala, SELECT_DADOS_DO_TIME, SELECT_DADOS_DO_TIME_ANTIGO, localSemRepetir, funcaoNoProjetoPorPessoa, PRESETS_DE_DADOS_DO_TIME } from '../../src/lib/regrasDaEscala.ts';

const baseTime = { nome: 'Diária 1', projeto: 'Campanha X', data: '2026-11-27', horaInicio: '08:00:00', horaFim: '18:00:00', local: 'Estúdio Central', endereco: 'Rua A, 10, São Paulo' };

test('dados do time: cabeçalho, data, horário, local e uma linha numerada por pessoa', () => {
  const msg = montarDadosDoTime({
    ...baseTime,
    equipe: [
      { nome: 'Ana Souza', funcao: 'Direção', cpf: '111.222.333-44', rg: '12.345.678-9', telefone: '(11) 99999-0000', email: 'ana@x.com' },
      pessoaDoTimeDaEscala({ funcao: 'Câmera', freela: { nome: 'Bruno Lima', cpf: '52998224725', rg: '98.765.432-1', cnpj: '11222333000181', telefone: '(11) 98888-0000', email: 'bruno@y.com' } }),
    ],
  });
  assert.equal(msg, [
    '*Equipe – Diária 1 · Campanha X*',
    'Data: sexta-feira, 27 de novembro de 2026',
    'Horário: 08:00 às 18:00',
    'Local: Estúdio Central – Rua A, 10, São Paulo',
    '',
    '1. Ana Souza – Direção – CPF 111.222.333-44 – RG 12.345.678-9 – Tel. (11) 99999-0000 – ana@x.com',
    '2. Bruno Lima (fornecedor) – Câmera – CPF 529.982.247-25 – RG 98.765.432-1 – Tel. (11) 98888-0000 – bruno@y.com',
  ].join('\n'));
});

test('dados do time: campo vazio é omitido, sem traço no lugar', () => {
  const msg = montarDadosDoTime({ nome: 'D', equipe: [
    { nome: 'Ana', funcao: '  ', cpf: '', rg: null, telefone: '   ', email: 'a@x.com' },
    { nome: 'Caio', funcao: 'Som' },
    { nome: 'Forn', fornecedor: true, cpf: null, rg: '  ', telefone: '1' },
  ] });
  const linhas = msg.split('\n');
  assert.equal(linhas[linhas.length - 3], '1. Ana – a@x.com');
  assert.equal(linhas[linhas.length - 2], '2. Caio – Som');
  assert.equal(linhas[linhas.length - 1], '3. Forn (fornecedor) – Tel. 1');
  assert.doesNotMatch(msg, /—/);
  assert.doesNotMatch(msg, /null|undefined/);
});

test('dados do time: sem projeto, sem local e sem hora ficam "a definir"; endereço igual ao local não repete', () => {
  const vazio = montarDadosDoTime({ nome: 'D', equipe: [] });
  assert.equal(vazio, '*Equipe – D*\nData: a definir\nHorário: a definir\nLocal: a definir');
  assert.match(montarDadosDoTime({ nome: 'D', horaInicio: '20:00', horaFim: '04:00', equipe: [] }), /20:00 às 04:00 \(dia seguinte\)/);
  assert.match(montarDadosDoTime({ nome: 'D', local: 'Praia', endereco: 'praia', equipe: [] }), /Local: Praia$/);
});

test('dados do time: pessoa da casa usa team_members e cai no app_users quando falta', () => {
  const comTime = pessoaDoTimeDaEscala({ funcao: 'Direção', user: { full_name: 'Ana', email: 'login@x.com', phone: '111', team_members: [{ cpf: '1', rg: '2', whatsapp: '999', email: 'tm@x.com' }] } });
  assert.deepEqual(comTime, { nome: 'Ana', funcao: 'Direção', cpf: '1', rg: '2', telefone: '999', email: 'tm@x.com' });
  const semTime = pessoaDoTimeDaEscala({ funcao: null, user: { full_name: 'Bia', email: 'bia@x.com', phone: '222', team_members: [] } });
  assert.deepEqual(semTime, { nome: 'Bia', funcao: '', cpf: undefined, rg: undefined, telefone: '222', email: 'bia@x.com' });
  const parcial = pessoaDoTimeDaEscala({ user: { full_name: 'Cris', email: 'c@x.com', phone: '333', team_members: { cpf: '9', rg: null, whatsapp: '', email: '' } } });
  assert.equal(parcial.telefone, '333');
  assert.equal(parcial.email, 'c@x.com');
  assert.equal(parcial.cpf, '9');
});

test('dados do time: fornecedor vira "(fornecedor)" com CPF, RG, telefone e e-mail dele', () => {
  const f = pessoaDoTimeDaEscala({ funcao: 'Drone', freela: { nome: 'Forn LTDA', cpf: '52998224725', rg: 'MG-1', cnpj: '11222333000181', telefone: '34', email: 'f@x.com' } });
  // O nome do fornecedor passa pelo formatName (nome de cadastro costuma vir em CAIXA ALTA).
  assert.deepEqual(f, { nome: 'Forn Ltda', funcao: 'Drone', fornecedor: true, cpf: '52998224725', rg: 'MG-1', telefone: '34', email: 'f@x.com' });
});

test('dados do time: nome de fornecedor em caixa alta sai formatado, sem partícula em maiúsculas', () => {
  const f = pessoaDoTimeDaEscala({ funcao: 'Câmera', freela: { nome: 'SOFIA RIBEIRO LOPES DE ARAUJO', cnpj: '', telefone: '', email: '' } });
  assert.equal(f.nome, 'Sofia Ribeiro Lopes de Araujo');
});

test('dados do time: CPF do fornecedor vem da coluna cpf (ou do CPF antigo em cnpj); CNPJ nunca sai no lugar do CPF', () => {
  const linhaDe = (freela) => montarDadosDoTime({ nome: 'D', equipe: [pessoaDoTimeDaEscala({ freela: { nome: 'Forn', ...freela } })] }).split('\n').pop();
  assert.equal(linhaDe({ cpf: '52998224725', telefone: '+5511999999999' }), '1. Forn (fornecedor) – CPF 529.982.247-25 – Tel. (11) 99999-9999');
  // cadastro antigo: o CPF ainda está na coluna cnpj (mascarado ou não)
  assert.equal(linhaDe({ cnpj: '52998224725' }), '1. Forn (fornecedor) – CPF 529.982.247-25');
  assert.equal(linhaDe({ cpf: '', cnpj: '529.982.247-25' }), '1. Forn (fornecedor) – CPF 529.982.247-25');
  // só o CNPJ da PJ (ou da empresa): não há CPF para mostrar
  for (const cnpj of ['11222333000181', '11.222.333/0001-81', '12', '', null]) {
    assert.equal(linhaDe({ cnpj }), '1. Forn (fornecedor)', String(cnpj));
  }
  // coluna cpf com lixo (14 dígitos) também não sai
  assert.equal(linhaDe({ cpf: '11222333000181', cnpj: '11222333000181' }), '1. Forn (fornecedor)');
  assert.equal(linhaDe({ cpf: '52998224725', cnpj: '11222333000181', rg: '12.345' }), '1. Forn (fornecedor) – CPF 529.982.247-25 – RG 12.345');
});

test('dados do time: o select do fornecedor tem as colunas novas, e há um sem elas para banco sem a migration', () => {
  assert.match(SELECT_DADOS_DO_TIME, /freela:fornecedores\(id, nome, cpf, rg, data_nascimento, cnpj, telefone, email\)/);
  assert.match(SELECT_DADOS_DO_TIME_ANTIGO, /freela:fornecedores\(id, nome, cnpj, telefone, email\)/);
});

test('dados do time: PIX, endereço, nascimento, emergência e valores nunca saem, mesmo que venham na linha', () => {
  const linha = {
    funcao: 'Direção',
    user: { full_name: 'Ana', email: 'a@x.com', phone: '1',
      team_members: [{ cpf: '1', rg: '2', whatsapp: '3', email: 'e@x.com', pix_key: 'CHAVE-PIX-SECRETA', address: 'RUA-SECRETA', birth_date: '1990-01-01', emergency_contact: 'EMERGENCIA-SECRETA' }] },
    payment_info: 'PIX-DA-DIARIA', valor: 'R$ 9999', cache: 1234,
  };
  const forn = { funcao: 'X', freela: { nome: 'F', cnpj: '1', telefone: '2', email: 'f@x.com', data_nascimento: '1990-01-01', razao_social: 'RAZAO-SECRETA', pix: 'PIX-FORN', payment_info: 'PIX-FORN', endereco: 'RUA-FORN' } };
  const msg = montarDadosDoTime({ ...baseTime, equipe: [pessoaDoTimeDaEscala(linha), pessoaDoTimeDaEscala(forn)] });
  assert.doesNotMatch(msg, /SECRET|PIX|9999|1234|1990|RUA-FORN/);
  assert.doesNotMatch(SELECT_DADOS_DO_TIME, /pix|payment|address|birth|emergency|valor|cache/i);
});

test('dados do time: local não repete o endereço (um já contém o outro, ou os dois iguais)', () => {
  const end = 'R. João Brícola, 24 - Centro Histórico, São Paulo - SP, 01014-900';
  // o nome do local já traz o endereço (caso real do Farol Santander)
  assert.equal(localSemRepetir(`Farol Santander, ${end}`, end), `Farol Santander, ${end}`);
  // o endereço é que contém o nome
  assert.equal(localSemRepetir('Farol Santander', `Farol Santander, ${end}`), `Farol Santander, ${end}`);
  // diferença só de acento, caixa e pontuação
  assert.equal(localSemRepetir('Rua A, 10', 'rua a - 10'), 'Rua A, 10');
  // distintos: "nome – endereço"
  assert.equal(localSemRepetir('Estúdio Central', 'Rua A, 10'), 'Estúdio Central – Rua A, 10');
  // só um dos dois
  assert.equal(localSemRepetir('Praia', null), 'Praia');
  assert.equal(localSemRepetir('', 'Rua B'), 'Rua B');
  assert.equal(localSemRepetir(' ', ' '), '');
  const end2 = 'R. João Brícola, 24 - Centro, 01014-900';
  const msg = montarDadosDoTime({ nome: 'D', local: `Farol Santander, ${end2}`, endereco: end2, equipe: [] });
  assert.equal(msg.match(/João Brícola/g).length, 1);
});

test('dados do time: título mostra uma vez só quando a diária tem o nome do projeto', () => {
  assert.match(montarDadosDoTime({ nome: 'PB Conecta', projeto: 'PB Conecta', equipe: [] }), /^\*Equipe – PB Conecta\*\n/);
  assert.match(montarDadosDoTime({ nome: '  pb   conecta ', projeto: 'PB CONECTA', equipe: [] }), /^\*Equipe – pb   conecta\*\n|^\*Equipe – pb conecta\*\n/);
  assert.match(montarDadosDoTime({ nome: 'Diária 1', projeto: 'PB Conecta', equipe: [] }), /^\*Equipe – Diária 1 · PB Conecta\*\n/);
});

test('dados do time: função cai para a do projeto e depois para o cargo; fornecedor sem função fica sem', () => {
  const doProjeto = funcaoNoProjetoPorPessoa([
    { user_id: 'u1', funcao: 'Diretor de fotografia' }, { user_id: 'u2', funcao: '  ' }, { freela_id: 'f1', funcao: 'Drone' }, { user_id: 'u1', funcao: 'Outra' },
  ]);
  assert.equal(doProjeto.get('user:u1'), 'Diretor de fotografia');
  assert.equal(doProjeto.has('user:u2'), false);
  const tm = (role_title) => [{ cpf: '1', role_title }];
  // 1) função da diária ganha de tudo
  assert.equal(pessoaDoTimeDaEscala({ funcao: 'Câmera', user: { id: 'u1', full_name: 'A', job_title: 'Cargo', team_members: tm('Cargo TM') } }, doProjeto).funcao, 'Câmera');
  // 2) sem função na diária: a do projeto
  assert.equal(pessoaDoTimeDaEscala({ funcao: '', user: { id: 'u1', full_name: 'A', job_title: 'Cargo', team_members: tm('Cargo TM') } }, doProjeto).funcao, 'Diretor de fotografia');
  // 3) sem projeto: role_title do team_members, depois job_title do app_users
  assert.equal(pessoaDoTimeDaEscala({ funcao: null, user: { id: 'u2', full_name: 'B', job_title: 'Cargo', team_members: tm('Cargo TM') } }, doProjeto).funcao, 'Cargo TM');
  assert.equal(pessoaDoTimeDaEscala({ funcao: null, user: { id: 'u2', full_name: 'B', job_title: 'Cargo', team_members: tm(' ') } }, doProjeto).funcao, 'Cargo');
  assert.equal(pessoaDoTimeDaEscala({ funcao: null, user: { id: 'u3', full_name: 'C', team_members: [] } }).funcao, '');
  // fornecedor: diária, depois projeto; nunca cargo
  assert.equal(pessoaDoTimeDaEscala({ funcao: null, freela: { id: 'f1', nome: 'F' } }, doProjeto).funcao, 'Drone');
  assert.equal(pessoaDoTimeDaEscala({ funcao: null, freela: { id: 'f2', nome: 'G' } }, doProjeto).funcao, '');
  assert.equal(montarDadosDoTime({ nome: 'D', equipe: [pessoaDoTimeDaEscala({ funcao: null, freela: { id: 'f2', nome: 'G', telefone: '9' } }, doProjeto)] }).split('\n').pop(), '1. G (fornecedor) – Tel. 9');
});

// ── presets do menu "Copiar dados do time" ────────────────────────────
const timePreset = {
  nome: 'Diária 1', projeto: 'Campanha X', data: '2026-11-27', horaInicio: '08:00', horaFim: '18:00', local: 'Estúdio', endereco: null,
  equipe: [
    { nome: 'Ana Souza', funcao: 'Direção', cpf: '111', rg: '222', telefone: '9999', email: 'ana@x.com' },
    { nome: 'Bruno', funcao: 'Câmera', cpf: '333', rg: '', telefone: '', email: '' },
    { nome: 'Forn LTDA', funcao: 'Drone', fornecedor: true, cpf: '52998224725', rg: '444', telefone: '8888', email: 'f@x.com' },
    { nome: 'Sem Nada' },
  ],
};
const cabecalho = '*Equipe – Diária 1 · Campanha X*\nData: sexta-feira, 27 de novembro de 2026\nHorário: 08:00 às 18:00\nLocal: Estúdio\n';
const pessoasDe = (preset) => montarDadosDoTime(timePreset, preset).split('\n').slice(5);

test('preset completo é o padrão e não muda o formato atual', () => {
  assert.equal(montarDadosDoTime(timePreset), montarDadosDoTime(timePreset, 'completo'));
  assert.deepEqual(pessoasDe(undefined), [
    '1. Ana Souza – Direção – CPF 111 – RG 222 – Tel. 9999 – ana@x.com',
    '2. Bruno – Câmera – CPF 333',
    '3. Forn LTDA (fornecedor) – Drone – CPF 529.982.247-25 – RG 444 – Tel. 8888 – f@x.com',
    '4. Sem Nada',
  ]);
});

test('Nome + CPF: só nome e CPF (sem função, telefone nem e-mail)', () => {
  assert.deepEqual(pessoasDe('nome_cpf'), ['1. Ana Souza – CPF 111', '2. Bruno – CPF 333', '3. Forn LTDA (fornecedor) – CPF 529.982.247-25', '4. Sem Nada']);
});

test('Nome + E-mail + CPF: nessa ordem, vazio pulado', () => {
  assert.deepEqual(pessoasDe('nome_email_cpf'), ['1. Ana Souza – ana@x.com – CPF 111', '2. Bruno – CPF 333', '3. Forn LTDA (fornecedor) – f@x.com – CPF 529.982.247-25', '4. Sem Nada']);
});

test('Nome + E-mail + CPF + RG: RG só para quem tem, inclusive fornecedor', () => {
  assert.deepEqual(pessoasDe('nome_email_cpf_rg'), ['1. Ana Souza – ana@x.com – CPF 111 – RG 222', '2. Bruno – CPF 333', '3. Forn LTDA (fornecedor) – f@x.com – CPF 529.982.247-25 – RG 444', '4. Sem Nada']);
});

test('Nome + CPF + RG: fornecedor com CPF e RG', () => {
  assert.deepEqual(pessoasDe('nome_cpf_rg'), ['1. Ana Souza – CPF 111 – RG 222', '2. Bruno – CPF 333', '3. Forn LTDA (fornecedor) – CPF 529.982.247-25 – RG 444', '4. Sem Nada']);
});

test('presets parciais mantêm o cabeçalho e a numeração, e nunca imprimem campo em branco', () => {
  for (const { id } of PRESETS_DE_DADOS_DO_TIME) {
    const msg = montarDadosDoTime(timePreset, id);
    assert.ok(msg.startsWith(cabecalho + '\n'), id);
    assert.doesNotMatch(msg, /undefined|null|—| – $| –  –|CPF $|RG $|CNPJ $/m, id);
    if (id !== 'completo') assert.doesNotMatch(msg, /Direção|Câmera|Drone|9999|8888/, id);
  }
  assert.deepEqual(PRESETS_DE_DADOS_DO_TIME.map(p => p.label), ['Completo', 'Nome + CPF', 'Nome + E-mail + CPF', 'Nome + E-mail + CPF + RG', 'Nome + CPF + RG']);
});
