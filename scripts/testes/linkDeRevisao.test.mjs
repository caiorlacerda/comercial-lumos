// Rodar: node --test scripts/testes/linkDeRevisao.test.mjs
// Link único /revisao/<token>: para onde cada pessoa vai (cliente, freela, equipe interna) e o "ver como o cliente".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aberturaDoLink, caminhoComoCliente, caminhoDaRevisaoInterna, ehCaminhoDeRevisaoInterna, ehModoCliente, urlDaRevisaoInterna } from '../../src/lib/linkDeRevisao.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');

const PRJ = 'd0000000-0000-4000-8000-00000000000a';
const VID = 'c0000000-0000-4000-8000-0000000000aa';
const base = { modoCliente: false, quem: 'interno', perfilPronto: true, podeRevisar: true, esperaAcabou: false, projectId: PRJ, versionId: VID, versao: null };
const abre = (o = {}) => aberturaDoLink({ ...base, ...o });

test('?cliente=1 é o modo "ver como o cliente"', () => {
  assert.equal(ehModoCliente('?cliente=1'), true);
  assert.equal(ehModoCliente('?v=2&cliente=1'), true);
  for (const b of ['', '?cliente=0', '?cliente=true', '?cliente=', '?clientes=1', null, undefined]) assert.equal(ehModoCliente(b), false, String(b));
  assert.equal(caminhoComoCliente('abc123'), '/revisao/abc123?cliente=1');
});

test('caminho da revisão interna: projeto + vídeo, e a versão pedida (?v=)', () => {
  assert.equal(caminhoDaRevisaoInterna({ projectId: PRJ, versionId: VID }), `/producao/projetos?projectId=${PRJ}&review=${VID}`);
  assert.equal(caminhoDaRevisaoInterna({ projectId: PRJ, versionId: VID, versao: 2 }), `/producao/projetos?projectId=${PRJ}&review=${VID}&rv=2`);
  for (const ruim of [null, undefined, 0, -1]) assert.equal(caminhoDaRevisaoInterna({ projectId: PRJ, versionId: VID, versao: ruim }), `/producao/projetos?projectId=${PRJ}&review=${VID}`);
  // Nada de montar caminho com texto solto.
  assert.doesNotMatch(caminhoDaRevisaoInterna({ projectId: 'a&b=1', versionId: '../x' }), /a&b=1|\.\.\/x/);
});

test('cliente e anônimo: página pública, igual a hoje', () => {
  assert.deepEqual(abre({ quem: 'externo', perfilPronto: false, projectId: null }), { tipo: 'publica' });
  assert.deepEqual(abre({ quem: 'externo', podeRevisar: false }), { tipo: 'publica' });
  // Mesmo com projeto e permissão no estado (ex.: sessão de outra pessoa), externo nunca vai para a tela interna.
  assert.deepEqual(abre({ quem: 'externo' }), { tipo: 'publica' });
});

test('equipe interna logada: vai para a revisão interna, respeitando ?v=', () => {
  assert.deepEqual(abre(), { tipo: 'interna', caminho: `/producao/projetos?projectId=${PRJ}&review=${VID}` });
  assert.deepEqual(abre({ versao: 3 }), { tipo: 'interna', caminho: `/producao/projetos?projectId=${PRJ}&review=${VID}&rv=3` });
});

test('?cliente=1: equipe fica na página pública (sem redirecionar)', () => {
  assert.deepEqual(abre({ modoCliente: true }), { tipo: 'publica' });
});

test('equipe sem permissão da tela interna, ou sem vídeo→projeto: fica na pública, sem ficar girando', () => {
  assert.deepEqual(abre({ podeRevisar: false }), { tipo: 'publica' });
  assert.deepEqual(abre({ projectId: null }), { tipo: 'publica' });
});

test('esperando a sessão ou o perfil: espera, e depois de um tempo cai na pública', () => {
  assert.deepEqual(abre({ quem: 'pendente', perfilPronto: false }), { tipo: 'esperar' });
  assert.deepEqual(abre({ quem: 'pendente', perfilPronto: false, esperaAcabou: true }), { tipo: 'publica' });
  assert.deepEqual(abre({ perfilPronto: false }), { tipo: 'esperar' });
  assert.deepEqual(abre({ perfilPronto: false, esperaAcabou: true }), { tipo: 'publica' });
  // Se o perfil chega depois do tempo de espera, a equipe ainda vai para a revisão interna.
  assert.equal(abre({ esperaAcabou: true }).tipo, 'interna');
});

test('RevisaoPublica: freela continua pelo resolvedor; as RPCs públicas não mudam', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /resolverLinkDeRevisao\(token, versaoDaUrl\(params\.get\('v'\)\)\)/);
  assert.match(src, /supabase\.rpc\('get_public_review', \{ p_token: token \}\)/);
  // A decisão da equipe passa pela função pura e só depois de a página carregar.
  assert.match(src, /aberturaDoLink\(\{/);
  assert.match(src, /abertura\?\.tipo === 'esperar' \|\| abertura\?\.tipo === 'interna'/);
  // Cliente do portal (logado sem cadastro) e freela contam como externos.
  assert.match(src, /perfil\?\.status !== 'ativo' \|\| perfil\.role === 'freela'/);
});

test('painel e modal: "Ver como o cliente" existe e "Copiar link para freela" saiu', () => {
  const painel = ler('src/components/producao/VideoReviewPanel.tsx');
  assert.doesNotMatch(painel, /Copiar link para freela|copiarLinkFreela|\/freela\/revisao/);
  // O link copiado continua sendo o /revisao/<token> (universal).
  assert.match(painel, /const publicUrl = \(tk: string\) => `\$\{window\.location\.origin\}\/revisao\/\$\{tk\}`/);
  // "Abrir link do cliente" abre em modo cliente (senão a equipe cairia de volta na revisão interna).
  assert.match(painel, /window\.open\(caminhoComoCliente\(link\.token\), '_blank'\)/);
  const modal = ler('src/components/producao/InternalReviewModal.tsx');
  assert.match(modal, /href=\{caminhoComoCliente\(token\)\}/);
  assert.match(modal, /Ver como o cliente/);
});

test('a faixa da visão do cliente leva de volta à revisão interna do vídeo', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  assert.match(src, /caminhoDaRevisaoInterna\(\{ projectId: souDaLumos\.projetoId, versionId: data\.video\.id \}\)/);
});

// ── Link da revisão interna (copiado pelo botão do vídeo) ──

test('urlDaRevisaoInterna: endereço do app + o deep link que as notificações já usam', () => {
  assert.equal(urlDaRevisaoInterna('https://app.exemplo.com/', { projectId: PRJ, versionId: VID }),
    `https://app.exemplo.com/producao/projetos?projectId=${PRJ}&review=${VID}`);
  assert.equal(urlDaRevisaoInterna('https://app.exemplo.com', { projectId: PRJ, versionId: VID, versao: 2 }),
    `https://app.exemplo.com/producao/projetos?projectId=${PRJ}&review=${VID}&rv=2`);
});

test('ehCaminhoDeRevisaoInterna: só aceita o caminho exato que o botão gera', () => {
  assert.equal(ehCaminhoDeRevisaoInterna(caminhoDaRevisaoInterna({ projectId: PRJ, versionId: VID })), true);
  assert.equal(ehCaminhoDeRevisaoInterna(caminhoDaRevisaoInterna({ projectId: PRJ, versionId: VID, versao: 3 })), true);
  const ok = `/producao/projetos?projectId=${PRJ}&review=${VID}`;
  const ruins = [
    null, undefined, '', '/', '/producao/projetos', '/producao/projetos?projectId=x&review=y',
    `/producao/projetos?projectId=${PRJ}`, `/producao/projetos?review=${VID}`,
    `${ok}&taskId=${VID}`, `${ok}&tab=arquivos`, `${ok}&rv=0`, `${ok}&rv=-1`, `${ok}&rv=1.5`, `${ok}&rv=abc`, `${ok}&rv=1234567`,
    `https://evil.com${ok}`, `//evil.com${ok}`, `/\\evil.com${ok}`, `/financeiro?projectId=${PRJ}&review=${VID}`,
    `/producao/projetos/?projectId=${PRJ}&review=${VID}`, `${ok}#x`, `/producao/projetos?review=${VID}&projectId=${PRJ}`,
    `/producao/projetos?projectId=${encodeURIComponent(PRJ)}%20&review=${VID}`,
  ];
  for (const r of ruins) assert.equal(ehCaminhoDeRevisaoInterna(r), false, String(r));
});

test('painel: botão "Copiar link da revisão interna" em qualquer status, sem criar link nem mudar status', () => {
  const src = ler('src/components/producao/VideoReviewPanel.tsx');
  assert.match(src, /aria-label="Copiar link da revisão interna"/);
  const marca = src.indexOf('aria-label="Copiar link da revisão interna"');
  const botao = src.slice(src.lastIndexOf('<button', marca), src.indexOf('</button>', marca));
  assert.doesNotMatch(botao, /v\.status|liberadoPraCliente|canManage/);          // sem condição de status nem de gestão
  const fn = src.slice(src.indexOf('const copiarLinkInterno'), src.indexOf('// ── Portfólio ──'));
  assert.match(fn, /urlDaRevisaoInterna\(window\.location\.origin, \{ projectId: v\.project_id, versionId: v\.id \}\)/);
  assert.doesNotMatch(fn, /supabase|transition|generateLink|review_links/);       // só copia
  // A trava do link do cliente na revisão interna continua.
  assert.match(src, /Só após aval interno/);
});
