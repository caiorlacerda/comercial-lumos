// Rodar: node --test scripts/testes/validarEmailVisitante.test.mjs
// E-mail do visitante na revisão pública: regra de validação, o que o navegador lembra e a ligação na página.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validarEmailVisitante, normalizarEmailVisitante, emailVisitanteValido, MENSAGEM_EMAIL_INVALIDO, EMAIL_VISITANTE_MAX,
} from '../../src/lib/validarEmailVisitante.ts';
import {
  higienizarNomesSalvos, gravarIdentificacao, esquecerIdentificacao, nomeParaEntrarSozinho, emailParaEntrarSozinho,
} from '../../src/lib/nomeSalvoDaRevisao.ts';
import { resumirAcessos, emailParaExibir } from '../../src/lib/acessosDaRevisao.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

// Mesmas listas do teste SQL (supabase/tests/test_revisao_email_visitante.sql): a regra é a mesma nos dois lados.
const VALIDOS = [
  'ana@empresa.com', 'ana@empresa.com.br', 'ANA@Empresa.COM', '  ana@empresa.com  ', '\tana@empresa.com\n',
  'ana.souza@empresa.com', 'ana+revisao@empresa.com', 'ana_souza@sub.dominio.empresa.com.br', 'a@b.co',
  'a-b@mail-1.io', 'x@x.xx', "o'brien@empresa.com", 'ana@xn--empresa-9ya.com.br', '1234@5678.org',
  `${'a'.repeat(64)}@empresa.com`,
];
const INVALIDOS = [
  '', '   ', 'a', 'ana', 'ana@', '@empresa.com', 'ana@empresa', 'teste@teste', 'a@a.a', 'a@b.c', 'ana@empresa.c',
  'ana@@empresa.com', 'ana@empresa@com', 'ana empresa@empresa.com', 'ana@empre sa.com', 'ana@empresa..com',
  'ana@.empresa.com', 'ana@empresa.com.', '.ana@empresa.com', 'ana.@empresa.com', 'an..a@empresa.com',
  'ana@-empresa.com', 'ana@empresa-.com', 'ana@empresa.c0m', 'ana@empresa.123', 'ana@empresa.c_m',
  'ana@empresa,com', 'ana@empresa.com,', 'ana,sou@empresa.com', '<ana@empresa.com>', 'ana(c)@empresa.com',
  'João@empresa.com', 'ana@empresá.com', 'ana@empresa.com;outra@empresa.com', 'ana@localhost', 'ana@127.0.0.1',
  `${'a'.repeat(65)}@empresa.com`, `ana@${'a'.repeat(64)}.com`,
  `${'a'.repeat(64)}@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(60)}.com`,   // 312 caracteres
];

test('aceita e-mails de verdade (com maiúsculas, espaços nas pontas, +, subdomínio e TLD longo)', () => {
  for (const e of VALIDOS) assert.equal(emailVisitanteValido(e), true, JSON.stringify(e));
});

test('recusa vazio, sem @, sem TLD válido, lixo óbvio, espaço, pontos e hifens fora do lugar, e passando dos limites', () => {
  for (const e of INVALIDOS) assert.equal(emailVisitanteValido(e), false, JSON.stringify(e));
});

test('lixo óbvio pedido: a@a.a e teste@teste', () => {
  assert.equal(emailVisitanteValido('a@a.a'), false);
  assert.equal(emailVisitanteValido('teste@teste'), false);
});

test('limite de 254 caracteres', () => {
  assert.equal(EMAIL_VISITANTE_MAX, 254);
  const local = 'a'.repeat(60);
  const dominio = (n) => Array.from({ length: n }, (_, i) => `${String.fromCharCode(98 + i)}`.repeat(60)).join('.') + '.com';
  const dentro = `${local}@${dominio(3)}`;      // 60 + 1 + 3*61 + 4 = 248
  assert.equal(dentro.length <= 254, true);
  assert.equal(emailVisitanteValido(dentro), true);
  const fora = `${local}@${dominio(4)}`;        // 60 + 1 + 4*61 + 4 = 309
  assert.equal(fora.length > 254, true);
  assert.equal(emailVisitanteValido(fora), false);
});

test('normaliza: trim e minúsculas; entrada que não é texto vira vazio', () => {
  assert.equal(normalizarEmailVisitante('  Ana.Souza@Empresa.COM '), 'ana.souza@empresa.com');
  assert.equal(normalizarEmailVisitante(null), '');
  assert.equal(normalizarEmailVisitante(undefined), '');
  assert.equal(normalizarEmailVisitante(42), '');
  assert.deepEqual(validarEmailVisitante(' Ana@Empresa.com '), { ok: true, email: 'ana@empresa.com' });
  const ruim = validarEmailVisitante('a@a.a');
  assert.equal(ruim.ok, false);
  assert.equal(ruim.mensagem, MENSAGEM_EMAIL_INVALIDO);
  assert.equal(MENSAGEM_EMAIL_INVALIDO, 'Informe um e-mail válido para continuar.');
  assert.equal(emailVisitanteValido(null), false);
});

// ---- O que o navegador lembra -------------------------------------------------------
const loja = (inicial = {}) => {
  const m = new Map(Object.entries(inicial));
  return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};

test('visitante legado (nome válido salvo, sem e-mail) NÃO é barrado: entra sozinho e o e-mail vai vazio', () => {
  const l = loja({ rev_nome: 'Ana Souza' });
  const r = higienizarNomesSalvos('tok', l);
  assert.equal(r.descartou, false);
  assert.equal(r.nome, 'Ana Souza');
  assert.equal(r.email, '');
  assert.equal(nomeParaEntrarSozinho(l), 'Ana Souza');
  assert.equal(emailParaEntrarSozinho('tok', l), '');
  assert.equal(l.m.get('rev_nome'), 'Ana Souza');   // nada apagado
  // também pelo nome do link
  const l2 = loja({ 'rev_name_tok': 'Ana S.', 'rev_viewer_tok': 'v1' });
  const r2 = higienizarNomesSalvos('tok', l2);
  assert.equal(r2.descartou, false);
  assert.equal(r2.viewerId, 'v1');
  assert.equal(r2.email, '');
});

test('com e-mail válido salvo: o do link primeiro, senão o da pessoa; normalizado', () => {
  const l = loja({ rev_nome: 'Ana Souza', rev_email: 'Pessoa@Empresa.com', rev_email_tok: 'link@empresa.com' });
  assert.equal(higienizarNomesSalvos('tok', l).email, 'link@empresa.com');
  assert.equal(emailParaEntrarSozinho('tok', l), 'link@empresa.com');
  const so = loja({ rev_nome: 'Ana Souza', rev_email: ' Pessoa@Empresa.com ' });
  assert.equal(higienizarNomesSalvos('tok', so).email, 'pessoa@empresa.com');
  assert.equal(emailParaEntrarSozinho('tok', so), 'pessoa@empresa.com');
  assert.equal(emailParaEntrarSozinho('outro', so), 'pessoa@empresa.com');   // o global vale em qualquer link
});

test('e-mail salvo lixo nunca derruba o nome nem trava a entrada; o do link é apagado, o global (do portal) só é ignorado', () => {
  const l = loja({ rev_nome: 'Ana Souza', rev_email: 'isso-nao-e-email', rev_email_tok: 'a@a.a' });
  const r = higienizarNomesSalvos('tok', l);
  assert.equal(r.descartou, false);
  assert.equal(r.nome, 'Ana Souza');
  assert.equal(r.email, '');
  assert.equal(l.m.has('rev_email_tok'), false);              // gravado por esta tela: limpo
  assert.equal(l.m.get('rev_email'), 'isso-nao-e-email');     // chave que o portal também usa: não apagamos
  assert.equal(emailParaEntrarSozinho('tok', l), '');
  assert.equal(nomeParaEntrarSozinho(l), 'Ana Souza');
});

test('nome inválido descartado: o e-mail bom lembrado fica para preencher o campo da tela de identificação', () => {
  const l = loja({ rev_nome: 'A', rev_viewer_tok: 'v1', rev_email: 'ana@empresa.com' });
  const r = higienizarNomesSalvos('tok', l);
  assert.equal(r.descartou, true);
  assert.equal(r.nome, '');
  assert.equal(r.email, 'ana@empresa.com');
  assert.equal(l.m.has('rev_nome'), false);
});

test('gravar guarda o e-mail em rev_email e rev_email_<token>; esquecer limpa tudo', () => {
  const l = loja();
  gravarIdentificacao('tok', 'v9', 'Ana Souza', 'ana@empresa.com', l);
  assert.deepEqual([...l.m.entries()].sort(), [
    ['rev_email', 'ana@empresa.com'], ['rev_email_tok', 'ana@empresa.com'],
    ['rev_name_tok', 'Ana Souza'], ['rev_nome', 'Ana Souza'], ['rev_viewer_tok', 'v9'],
  ]);
  esquecerIdentificacao('tok', l);
  assert.equal(l.m.size, 0);     // "Trocar de nome" limpa nome, e-mail e registro de acesso
});

test('gravar sem e-mail (entrada automática do legado) não inventa e-mail nem apaga o que já havia', () => {
  const l = loja({ rev_email: 'antigo@empresa.com' });
  gravarIdentificacao('tok', 'v9', 'Ana Souza', null, l);
  assert.equal(l.m.get('rev_email'), 'antigo@empresa.com');
  assert.equal(l.m.has('rev_email_tok'), false);
  const l2 = loja();
  gravarIdentificacao('tok', 'v9', 'Ana Souza', '', l2);
  assert.equal(l2.m.has('rev_email'), false);
  gravarIdentificacao('tok', 'v9', 'Ana Souza', 'lixo', l2);   // nunca grava e-mail inválido
  assert.equal(l2.m.has('rev_email'), false);
});

test('armazenamento negado não derruba nada', () => {
  const negado = { getItem() { throw new Error('negado'); }, setItem() { throw new Error('negado'); }, removeItem() { throw new Error('negado'); } };
  assert.equal(emailParaEntrarSozinho('tok', negado), '');
  assert.doesNotThrow(() => gravarIdentificacao('tok', 'v', 'Ana', 'ana@empresa.com', negado));
  assert.doesNotThrow(() => esquecerIdentificacao('tok', negado));
  assert.equal(higienizarNomesSalvos('tok', negado).email, '');
});

// ---- Tela de acessos (só admin) -------------------------------------------------------
test('a lista de acessos traz o e-mail normalizado e nada quebra nos acessos antigos', () => {
  const r = resumirAcessos([
    { grupo_id: 'g', viewer_id: '1', nome: 'Ana', email: ' Ana@Empresa.com ', primeiro_acesso: '2026-12-10T13:00:00Z', ultimo_acesso: null },
    { grupo_id: 'g', viewer_id: '2', nome: 'Bruno', email: null, primeiro_acesso: '2026-12-09T13:00:00Z', ultimo_acesso: null },
    { grupo_id: 'g', viewer_id: '3', nome: 'Carla', primeiro_acesso: '2026-12-08T13:00:00Z', ultimo_acesso: null },   // função antiga: sem a coluna
    { grupo_id: 'g', viewer_id: '4', nome: 'Duda', email: '   ', primeiro_acesso: '2026-12-07T13:00:00Z', ultimo_acesso: null },
  ]);
  assert.deepEqual(r.lista.map(i => i.email), ['ana@empresa.com', null, null, null]);
  assert.equal(r.registros, 4);
  assert.equal(emailParaExibir(undefined), null);
  assert.equal(emailParaExibir(''), null);
  assert.equal(emailParaExibir('X@Y.com'), 'x@y.com');
});

test('o modal só mostra o e-mail quando existe, em texto secundário abaixo do nome', () => {
  const src = ler('src/components/producao/AcessosDoLinkModal.tsx');
  assert.match(src, /\{a\.email && </);
  assert.match(src, /text-lumos-text-secondary/);
  assert.ok(src.indexOf('{a.nome}') < src.indexOf('{a.email}'), 'e-mail depois do nome');
});

// ---- Ligação na página -----------------------------------------------------------------
test('a página exige nome e e-mail válidos na tela, valida antes de chamar o servidor e mostra o erro abaixo do campo', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /validarEmailVisitante\(emailInput\)/);
  assert.ok(src.indexOf('validarEmailVisitante(emailInput)') < src.indexOf("rpc('review_identify'"), 'valida antes da chamada');
  assert.match(src, /type="email"/);
  assert.match(src, /inputMode="email"/);
  assert.match(src, /autoComplete="email"/);
  assert.match(src, /placeholder="seu@email\.com"/);
  assert.match(src, /role="alert"[^>]*>\{emailErro\}/);
  assert.match(src, /e-\?mail inv/);   // recusa do servidor também vira mensagem no campo
  assert.match(src, /servem para identificar seus comentários/);
});

test('só a entrada automática dispensa o e-mail: na tela ele é obrigatório', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /auto \? \(auto\.email \? validarEmailVisitante\(auto\.email\) : null\) : validarEmailVisitante\(emailInput\)/);
  assert.match(src, /identify\(\{ nome: salvo, email: emailParaEntrarSozinho\(token, localStorage\) \}\)/);
  // e-mail ausente na chamada = 2 argumentos (funciona antes e depois da migration)
  assert.match(src, /\.\.\.\(email \? \{ p_email: email \} : \{\}\)/);
});

test('"Trocar de nome" limpa o e-mail da memória e do campo', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /esquecerIdentificacao\(token, localStorage\);\n\s+setViewerId\(null\); setViewerName\(''\); setNameInput\(''\); setEmailInput\(''\)/);
});

test('migration e página usam a mesma mensagem e o mesmo contrato do servidor', () => {
  const sql = ler('supabase/migrations/2026121904_revisao_email_visitante.sql');
  assert.match(sql, /p_email text DEFAULT NULL/);
  assert.match(sql, /e-mail inválido: informe um e-mail válido/);
  assert.match(sql, /\(SELECT public\.get_user_role\(\)\)::text IS DISTINCT FROM 'admin'/);
  assert.doesNotMatch(sql, /COALESCE\(\(SELECT public\.get_user_role\(\)\), ''\)/);   // quebra com 22P02 quando o papel é enum
  assert.match(sql, /idx_review_viewers_email_lower[\s\S]*lower\(email\)\) WHERE email IS NOT NULL/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.review_identify\(text, text, text\) TO anon, authenticated, service_role/);
});
