// Rodar: node --test scripts/testes/freelaPortal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SEM_ACESSO, rotuloDoAutor, filtrarComentarios, ehSemAcesso, mensagemDeErro, linkSeguro, rotuloDaVersao,
  liberadosNoProjeto, agruparVideosPorTarefa, dataCurta, horaCurta,
} from '../../src/lib/freela/regras.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));

function arquivos(pasta, filtro = () => true) {
  return readdirSync(join(RAIZ, pasta), { withFileTypes: true }).flatMap(e => {
    const caminho = `${pasta}/${e.name}`;
    if (e.isDirectory()) return arquivos(caminho, filtro);
    return filtro(e.name) ? [caminho] : [];
  });
}

// ── guarda: o portal só fala com o servidor pelas RPCs freela_* e pela assinatura de vídeo ──────────
const DO_PORTAL = [
  ...arquivos('src/pages/freela'),
  ...arquivos('src/components/freela', nome => nome.startsWith('Portal')),
  ...arquivos('src/lib/freela'),
];

const PROIBIDOS = [
  ['leitura ou escrita direta em tabela', /supabase\s*\??\.\s*from\s*\(/],
  ['canal de tempo real', /\.channel\s*\(/],
  ['acesso ao Storage', /\bstorage\./],
  ['chamada a outra edge function', /functions\s*\??\.\s*invoke\s*\(\s*(?!'review-stream')/],
  ['endereço de edge function escrito na mão', /\/functions\/v1\//],
  // O envio de vídeo (rede e Drive) fica no hook compartilhado, nunca escrito dentro do portal.
  ['requisição de rede escrita na mão', /\bfetch\s*\(|XMLHttpRequest/],
];

test('há arquivos do portal para conferir', () => {
  for (const esperado of ['src/pages/freela/FreelaRevisao.tsx', 'src/components/freela/PortalPlayer.tsx', 'src/lib/freela/api.ts']) {
    assert.ok(DO_PORTAL.includes(esperado), esperado);
  }
});

test('nenhum arquivo do portal acessa o banco por fora das funções freela_*', () => {
  const achados = DO_PORTAL.flatMap(arquivo => {
    const texto = readFileSync(join(RAIZ, arquivo), 'utf8');
    return PROIBIDOS.filter(([, re]) => re.test(texto)).map(([motivo]) => `${arquivo}: ${motivo}`);
  });
  assert.deepEqual(achados, []);
});

test('só a camada de dados usa o cliente do Supabase, e só com RPCs freela_*', () => {
  const comCliente = DO_PORTAL.filter(a => /from '@\/lib\/supabase'/.test(readFileSync(join(RAIZ, a), 'utf8')));
  assert.deepEqual(comCliente, ['src/lib/freela/api.ts']);
  const api = readFileSync(join(RAIZ, 'src/lib/freela/api.ts'), 'utf8');
  assert.equal((api.match(/supabase\.rpc\s*\(/g) ?? []).length, 1, 'toda RPC passa por chamar()');
  const nomes = [...api.matchAll(/chamar<[^(]*>\(\s*'([^']+)'/g)].map(m => m[1]).sort();
  assert.deepEqual(nomes, [
    'freela_add_comment', 'freela_get_review', 'freela_marcar_resolvido', 'freela_meus_projetos', 'freela_projeto_detalhe',
    'freela_tarefas_para_envio',
  ]);
});

test('o portal só envia vídeo pelo hook compartilhado, e só o PortalEnviarVideo o importa', () => {
  const usam = DO_PORTAL.filter(a => /@\/hooks\/useEnvioDeVideoDaTarefa/.test(readFileSync(join(RAIZ, a), 'utf8')));
  assert.deepEqual(usam, ['src/components/freela/PortalEnviarVideo.tsx']);
  // Nenhum arquivo do portal escreve o endereço de upload ou o de scan.
  for (const a of DO_PORTAL) {
    const t = readFileSync(join(RAIZ, a), 'utf8');
    assert.ok(!/drive-upload|review-scan|drive-watch|upload_url/.test(t.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')), a);
  }
});

// ── regras ──────────────────────────────────────────────────────────────────────────────────────────
test('rótulo de quem comentou', () => {
  assert.equal(rotuloDoAutor('equipe'), 'Equipe Lumos');
  assert.equal(rotuloDoAutor('cliente'), 'Cliente');
  assert.equal(rotuloDoAutor('freela'), 'Freela');
  assert.equal(rotuloDoAutor(null), 'Equipe Lumos');
});

const c = (id, author_tipo, timecode_ms, resolved = false, created_at = '2026-12-10T10:00:00Z') =>
  ({ id, author_tipo, timecode_ms, resolved, created_at });
const COMENTARIOS = [c('a', 'cliente', 5000), c('b', 'equipe', 1000), c('d', 'freela', 3000, true), c('e', 'freela', 9000)];
const ids = (origem, mostrarResolvidos) => filtrarComentarios(COMENTARIOS, { origem, mostrarResolvidos }).map(x => x.id);

test('comentários: ordem por timecode, filtro por origem e por resolvido', () => {
  assert.deepEqual(ids('todos', false), ['b', 'a', 'e']);
  assert.deepEqual(ids('todos', true), ['b', 'd', 'a', 'e']);
  assert.deepEqual(ids('freela', false), ['e']);
  assert.deepEqual(ids('freela', true), ['d', 'e']);
  assert.deepEqual(ids('cliente', false), ['a']);
  assert.deepEqual(ids('equipe', false), ['b']);
  assert.equal(COMENTARIOS[0].id, 'a', 'não mexe na lista original');
});

test('erro do banco vira mensagem amigável', () => {
  for (const message of ['sem_acesso', 'sem_permissao']) {
    assert.equal(ehSemAcesso({ message }), true);
    assert.equal(mensagemDeErro({ message }), SEM_ACESSO);
  }
  assert.equal(ehSemAcesso({ message: 'Failed to fetch' }), false);
  assert.equal(mensagemDeErro({ message: 'Failed to fetch' }, 'Tente de novo.'), 'Tente de novo.');
  assert.equal(mensagemDeErro({ message: 'comentário longo demais' }), 'Comentário longo demais.');
  assert.equal(mensagemDeErro(null, 'x'), 'x');
});

test('só endereço http(s) vira link', () => {
  assert.equal(linkSeguro(' https://drive.google.com/x '), 'https://drive.google.com/x');
  assert.equal(linkSeguro('http://exemplo.com'), 'http://exemplo.com');
  for (const ruim of ['javascript:alert(1)', 'data:text/html,oi', '//exemplo.com', '', null, undefined]) {
    assert.equal(linkSeguro(ruim), null, String(ruim));
  }
});

test('chips do que está liberado', () => {
  const nada = { ver_videos: false, ver_tarefas: false, ver_diarias: false, ver_ordem_do_dia: false, ver_brutos: false, pode_baixar: false };
  assert.deepEqual(liberadosNoProjeto(nada), []);
  assert.deepEqual(liberadosNoProjeto({ ...nada, ver_videos: true, ver_brutos: true, pode_baixar: true }), ['Vídeos', 'Brutos', 'Download']);
});

test('vídeos agrupados por tarefa, com os sem tarefa no fim', () => {
  const videos = [{ id: 1, task_id: null }, { id: 2, task_id: 't2' }, { id: 3, task_id: 't1' }, { id: 4, task_id: 't2' }, { id: 5, task_id: 'sem-titulo' }];
  const grupos = agruparVideosPorTarefa(videos, [{ id: 't1', titulo: 'Teaser' }, { id: 't2', titulo: 'Aftermovie' }]);
  assert.deepEqual(grupos.map(g => [g.titulo, g.videos.map(v => v.id)]), [['Aftermovie', [2, 4]], ['Teaser', [3]], ['Outros vídeos', [1, 5]]]);
  assert.deepEqual(agruparVideosPorTarefa(videos).map(g => g.titulo), ['Outros vídeos']);
});

test('datas, horas e versão', () => {
  assert.equal(dataCurta('2026-12-10'), '10/12/2026');
  assert.equal(dataCurta(null), '');
  assert.equal(horaCurta('14:05:00'), '14:05');
  assert.equal(rotuloDaVersao(2), 'v02');
  assert.equal(rotuloDaVersao(12), 'v12');
});
