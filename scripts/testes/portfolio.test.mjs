import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gerarSlug, tituloDoArquivo, adicionarTag, removerTag, normalizarTag, formatarDuracao,
  filtrarPortfolio, opcoesDeFiltro, moverItem, separarElegiveis, urlDoVideo, urlDaSelecao, slugValido, MAX_TAGS,
} from '../../src/lib/portfolio.ts';

test('gerarSlug: tamanho certo, só caracteres do alfabeto, e não repete', () => {
  const vistos = new Set();
  for (let i = 0; i < 200; i++) {
    const s = gerarSlug();
    assert.match(s, /^[a-hj-km-np-z2-9]{8}$/);
    vistos.add(s);
  }
  assert.equal(vistos.size, 200);
  assert.equal(gerarSlug(12).length, 12);
});

test('gerarSlug: descarta bytes que enviesariam o alfabeto', () => {
  // 31 letras: bytes >= 248 são descartados; 255 sozinho nunca vira caractere.
  const so255 = (n) => new Uint8Array(n).fill(255);
  let chamadas = 0;
  const alterna = (n) => { chamadas++; return chamadas < 3 ? so255(n) : new Uint8Array(n).fill(0); };
  assert.equal(gerarSlug(4, alterna), 'aaaa');
});

test('tituloDoArquivo: tira extensão, versão e underline', () => {
  assert.equal(tituloDoArquivo('Campanha_Natal_2026_v03.mp4'), 'Campanha Natal 2026');
  assert.equal(tituloDoArquivo('Institucional PB Conecta vFINAL.mov'), 'Institucional PB Conecta');
  assert.equal(tituloDoArquivo('  Live   do   Evento .mp4'), 'Live do Evento');
  assert.equal(tituloDoArquivo('Depoimento-Maria_V2.mp4'), 'Depoimento-Maria');
  assert.equal(tituloDoArquivo('Teaser.mp4'), 'Teaser');
  assert.equal(tituloDoArquivo(null), '');
  // hífen no meio do nome fica; só o sufixo de versão sai
  assert.equal(tituloDoArquivo('Making-of Gravação.mp4'), 'Making-of Gravação');
});

test('tags: não repete (acento/caixa), limita e remove', () => {
  let t = [];
  t = adicionarTag(t, '  Institucional ');
  t = adicionarTag(t, 'institucional');
  t = adicionarTag(t, 'Instituciónal');
  assert.deepEqual(t, ['Institucional']);
  t = adicionarTag(t, '');
  t = adicionarTag(t, '   ');
  assert.deepEqual(t, ['Institucional']);
  for (let i = 0; i < 20; i++) t = adicionarTag(t, `tag${i}`);
  assert.equal(t.length, MAX_TAGS);
  assert.deepEqual(removerTag(['a', 'b'], 'a'), ['b']);
  assert.equal(normalizarTag('x'.repeat(50)).length, 30);
});

test('formatarDuracao', () => {
  assert.equal(formatarDuracao(83000), '1:23');
  assert.equal(formatarDuracao(3725000), '1:02:05');
  assert.equal(formatarDuracao(5000), '0:05');
  assert.equal(formatarDuracao(0), null);
  assert.equal(formatarDuracao(null), null);
});

const A = { titulo: 'Campanha Natal', cliente_nome: 'Ótica Sol', projeto_nome: 'Natal 2026', tags: ['Campanha'] };
const B = { titulo: 'Live de Lançamento', cliente_nome: 'Banco Azul', projeto_nome: 'Lançamento App', tags: ['Live', 'Evento'] };
const C = { titulo: 'Depoimento', cliente_nome: null, projeto_nome: null, tags: [] };

test('filtrarPortfolio: busca por título, cliente e projeto sem acento', () => {
  const todos = [A, B, C];
  assert.deepEqual(filtrarPortfolio(todos, { busca: 'natal', cliente: '', tag: '' }), [A]);
  assert.deepEqual(filtrarPortfolio(todos, { busca: 'OTICA', cliente: '', tag: '' }), [A]);
  assert.deepEqual(filtrarPortfolio(todos, { busca: 'lancamento', cliente: '', tag: '' }), [B]);
  assert.deepEqual(filtrarPortfolio(todos, { busca: '', cliente: '', tag: '' }), todos);
});

test('filtrarPortfolio: cliente e tag combinam', () => {
  const todos = [A, B, C];
  assert.deepEqual(filtrarPortfolio(todos, { busca: '', cliente: 'Banco Azul', tag: '' }), [B]);
  assert.deepEqual(filtrarPortfolio(todos, { busca: '', cliente: '', tag: 'evento' }), [B]);
  assert.deepEqual(filtrarPortfolio(todos, { busca: '', cliente: 'Ótica Sol', tag: 'Live' }), []);
});

test('opcoesDeFiltro: clientes e tags únicos e ordenados', () => {
  const o = opcoesDeFiltro([A, B, C, { ...B, tags: ['live'] }]);
  assert.deepEqual(o.clientes, ['Banco Azul', 'Ótica Sol']);
  assert.deepEqual(o.tags, ['Campanha', 'Evento', 'Live']);
});

test('moverItem', () => {
  assert.deepEqual(moverItem([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
  assert.deepEqual(moverItem([1, 2, 3, 4], 3, 0), [4, 1, 2, 3]);
  const l = [1, 2];
  assert.equal(moverItem(l, 0, 5), l);
  assert.equal(moverItem(l, 1, 1), l);
});

test('urls e slug', () => {
  assert.equal(urlDoVideo('https://app.x.com', 'abc12345'), 'https://app.x.com/portfolio/abc12345');
  assert.equal(urlDaSelecao('https://app.x.com', 'abc12345'), 'https://app.x.com/portfolio/selecao/abc12345');
  assert.ok(slugValido('abc12345'));
  assert.ok(!slugValido('a/b'));
  assert.ok(!slugValido(''));
  assert.ok(!slugValido(undefined));
});

test('separarElegiveis: só aprovado que ainda não está no portfólio', () => {
  const v = [
    { id: 'a', status: 'APROVADO' }, { id: 'b', status: 'EM_REVISAO_CLIENTE' },
    { id: 'c', status: 'APROVADO' }, { id: 'd', status: 'ALTERACOES_INTERNAS' },
  ];
  const r = separarElegiveis(v, (x) => x.id === 'c');
  assert.deepEqual(r.elegiveis.map((x) => x.id), ['a']);
  assert.equal(r.ignorados, 3);
  assert.deepEqual(separarElegiveis([], () => false), { elegiveis: [], ignorados: 0 });
});
