// Convite/recuperação de senha: quem chega por um link do Supabase passa por /definir-senha ANTES de qualquer
// redirecionamento por papel (freela → /freela, equipe → painel). O login normal não muda.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  tipoDoHash, tipoPedido, serializarMarca, lerMarca, redirecionamentoDeSenha, destinoAposDefinirSenha,
  guardarMarca, marcaGuardada, limparMarca, CHAVE_PRECISA_DEFINIR_SENHA, VALIDADE_DA_MARCA_MS,
} from '../../src/lib/definirSenha.ts';

const AGORA = 1_800_000_000_000;
const hashDeConvite = '#access_token=abc&expires_in=3600&refresh_token=def&token_type=bearer&type=invite';
const hashDeRecuperacao = '#access_token=abc&refresh_token=def&token_type=bearer&type=recovery';

test('o hash decide: type=invite, type=recovery ou nada', () => {
  assert.equal(tipoDoHash(hashDeConvite), 'invite');
  assert.equal(tipoDoHash(hashDeRecuperacao), 'recovery');
  assert.equal(tipoDoHash('#access_token=abc&refresh_token=def'), null); // sem type
  assert.equal(tipoDoHash('#access_token=abc&type=signup'), null);       // outros tipos não contam
  assert.equal(tipoDoHash('#access_token=abc&type=magiclink'), null);
  assert.equal(tipoDoHash(''), null);
  assert.equal(tipoDoHash(null), null);
  assert.equal(tipoDoHash(undefined), null);
  assert.equal(tipoDoHash('#type=invitex'), null);
  assert.equal(tipoDoHash('type=invite'), 'invite'); // sem o '#'
});

test('o evento PASSWORD_RECOVERY também pede a senha; outros eventos não', () => {
  assert.equal(tipoPedido({ evento: 'PASSWORD_RECOVERY' }), 'recovery');
  assert.equal(tipoPedido({ evento: 'SIGNED_IN' }), null);
  assert.equal(tipoPedido({ evento: 'TOKEN_REFRESHED' }), null);
  assert.equal(tipoPedido({ hash: hashDeConvite, evento: 'SIGNED_IN' }), 'invite');
  assert.equal(tipoPedido({ hash: hashDeRecuperacao }), 'recovery');
  assert.equal(tipoPedido({ hash: '', evento: null }), null);
});

test('a marca guardada sobrevive à limpeza do hash e vence depois de 1 hora', () => {
  assert.equal(lerMarca(serializarMarca('invite', AGORA), AGORA + 1000), 'invite');
  assert.equal(lerMarca(serializarMarca('recovery', AGORA), AGORA + 1000), 'recovery');
  assert.equal(lerMarca(serializarMarca('invite', AGORA), AGORA + VALIDADE_DA_MARCA_MS + 1), null);
  assert.equal(lerMarca(serializarMarca('invite', AGORA + 60 * 60 * 1000), AGORA), null); // relógio absurdo
  assert.equal(lerMarca(null, AGORA), null);
  assert.equal(lerMarca('', AGORA), null);
  assert.equal(lerMarca('lixo', AGORA), null);
  assert.equal(lerMarca('{"t":"admin","em":1}', AGORA), null);
});

const marca = (t) => serializarMarca(t, AGORA);
const decide = (o) => redirecionamentoDeSenha({ marca: marca('invite'), agora: AGORA + 5000, temSessao: true, caminho: '/', ...o });

test('convite com sessão vai para /definir-senha, de qualquer rota (inclusive /freela e a home)', () => {
  assert.equal(decide({}), '/definir-senha');
  assert.equal(decide({ caminho: '/freela' }), '/definir-senha');
  assert.equal(decide({ caminho: '/freela/projeto/123' }), '/definir-senha');
  assert.equal(decide({ caminho: '/comercial' }), '/definir-senha');
  assert.equal(decide({ caminho: '/producao/projetos' }), '/definir-senha');
});

test('recuperação com sessão vai para a tela de nova senha (/redefinir-senha, a mesma tela sem o aviso de "entrou na Lumos")', () => {
  assert.equal(decide({ marca: marca('recovery') }), '/redefinir-senha');
  assert.equal(decide({ marca: marca('recovery'), caminho: '/freela' }), '/redefinir-senha');
});

test('sem marca (login normal com senha) nada muda', () => {
  assert.equal(decide({ marca: null }), null);
  assert.equal(decide({ marca: undefined, caminho: '/freela' }), null);
  assert.equal(decide({ marca: '', caminho: '/comercial' }), null);
  assert.equal(decide({ marca: 'lixo' }), null);
  assert.equal(decide({ marca: serializarMarca('invite', AGORA - VALIDADE_DA_MARCA_MS - 1) }), null); // marca velha não prende o login
});

test('só redireciona com a sessão estabelecida e fora das telas de senha', () => {
  assert.equal(decide({ temSessao: false }), null);
  assert.equal(decide({ caminho: '/definir-senha' }), null);
  assert.equal(decide({ caminho: '/redefinir-senha' }), null);
  assert.equal(decide({ marca: marca('recovery'), caminho: '/definir-senha' }), null);
});

test('depois de salvar a senha: freela vai para /freela, equipe para a home', () => {
  assert.equal(destinoAposDefinirSenha('freela'), '/freela');
  for (const papel of ['admin', 'producao', 'time', 'atendimento', 'editor', 'social_media', 'basico', null, undefined, '']) {
    assert.equal(destinoAposDefinirSenha(papel), '/', String(papel));
  }
});

test('guardar, ler e limpar a marca no sessionStorage (e limpar depois de salvar a senha acaba o pedido)', () => {
  const dados = new Map();
  const onde = { getItem: k => dados.get(k) ?? null, setItem: (k, v) => dados.set(k, v), removeItem: k => dados.delete(k) };
  assert.equal(CHAVE_PRECISA_DEFINIR_SENHA, 'lulu_precisa_definir_senha');
  assert.equal(marcaGuardada(onde), null);
  guardarMarca('invite', AGORA, onde);
  assert.ok(dados.has('lulu_precisa_definir_senha'));
  assert.equal(redirecionamentoDeSenha({ marca: marcaGuardada(onde), agora: AGORA + 1, temSessao: true, caminho: '/freela' }), '/definir-senha');
  limparMarca(onde);
  assert.equal(redirecionamentoDeSenha({ marca: marcaGuardada(onde), agora: AGORA + 1, temSessao: true, caminho: '/freela' }), null);
  // storage quebrado (modo privado) não derruba nada
  const quebrado = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.doesNotThrow(() => { guardarMarca('invite', AGORA, quebrado); limparMarca(quebrado); });
  assert.equal(marcaGuardada(quebrado), null);
});

test('as peças estão ligadas: captura primeiro no main, gate em volta das rotas, limpeza e destino na tela de senha', () => {
  const main = readFileSync(new URL('../../src/main.tsx', import.meta.url), 'utf8');
  assert.ok(main.trimStart().split('\n').find(l => l.startsWith('import'))?.includes('capturaDeConvite'), 'a captura é o primeiro import do main');
  const captura = readFileSync(new URL('../../src/lib/capturaDeConvite.ts', import.meta.url), 'utf8');
  assert.match(captura, /tipoDoHash\(window\.location\.hash\)/);
  assert.match(captura, /guardarMarca/);
  const app = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  const gate = app.indexOf('<RedirecionaParaDefinirSenha>');
  assert.ok(gate > 0 && gate < app.indexOf('<Routes>') && app.indexOf('</Routes>') < app.indexOf('</RedirecionaParaDefinirSenha>'), 'o gate envolve as rotas');
  const comp = readFileSync(new URL('../../src/components/auth/RedirecionaParaDefinirSenha.tsx', import.meta.url), 'utf8');
  assert.match(comp, /PASSWORD_RECOVERY|tipoPedido\(\{ evento \}\)/);
  assert.match(comp, /SIGNED_OUT/);
  assert.match(comp, /redirecionamentoDeSenha\(/);
  const tela = readFileSync(new URL('../../src/pages/DefinirSenha.tsx', import.meta.url), 'utf8');
  const salvar = tela.indexOf('updateUser({ password })');
  assert.ok(salvar > 0 && tela.indexOf('limparMarca()', salvar) > salvar, 'limpa a marca só depois de salvar a senha');
  assert.match(tela, /navigate\(destinoAposDefinirSenha\(/);
  // O login normal não foi tocado.
  for (const f of ['LoginNovo', 'LoginClassico']) {
    const src = readFileSync(new URL(`../../src/pages/${f}.tsx`, import.meta.url), 'utf8');
    assert.ok(!/definirSenha|lulu_precisa/.test(src), `${f} não conhece o fluxo de convite`);
  }
});
