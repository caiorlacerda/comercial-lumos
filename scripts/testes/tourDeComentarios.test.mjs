// Rodar: node --test scripts/testes/tourDeComentarios.test.mjs
// Tour de comentários na revisão pública: quando aparece, o que o fecha, onde o cartão fica na tela.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHAVE_ESTADO_DO_TOUR, DIAS_PARA_REVER_O_TOUR, PASSOS_DO_TOUR, armazenamentoFunciona, contadorDoPasso,
  lerEstadoDoTour, marcarTourVisto, registrarVisita, rotuloDoBotaoPrincipal, tourPodeAparecerAgora, tourPrecisaAparecer,
} from '../../src/lib/tourDeComentarios.ts';
import { alvoVisivel, posicionarCartao } from '../../src/lib/posicaoDoTour.ts';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const ler = c => readFileSync(join(RAIZ, c), 'utf8');
const DIA = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T12:00:00Z');

const loja = (inicial = {}) => {
  const m = new Map(Object.entries(inicial));
  return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};
/** Uma abertura da página: decide ANTES de registrar a visita, como o hook faz. */
const abrir = (l, agora) => { const precisa = tourPrecisaAparecer(lerEstadoDoTour(l), agora); registrarVisita(l, agora); return precisa; };

// ---- Gatilho ---------------------------------------------------------------------------------------------------
test('primeira visita: mostra o tour', () => {
  assert.equal(abrir(loja(), T0), true);
});

test('quem pulou ou concluiu e volta em menos de 15 dias: não mostra', () => {
  const l = loja();
  abrir(l, T0); marcarTourVisto(l, T0 + 1000);
  assert.equal(abrir(l, T0 + 1 * DIA), false);
  assert.equal(abrir(l, T0 + 5 * DIA), false);
  assert.equal(abrir(l, T0 + 5 * DIA + DIA * 14 + (DIA - 60_000)), false);   // 14 dias e 23h59 depois da última visita
});

test('volta com 15 dias ou mais sem entrar: mostra de novo', () => {
  const l = loja();
  abrir(l, T0); marcarTourVisto(l, T0);
  assert.equal(abrir(l, T0 + DIAS_PARA_REVER_O_TOUR * DIA), true);   // exatamente 15 dias
  const l2 = loja(); marcarTourVisto(l2, T0);
  assert.equal(abrir(l2, T0 + 40 * DIA), true);
});

test('a contagem dos 15 dias é da ÚLTIMA visita, não de quando viu o tour', () => {
  const l = loja();
  abrir(l, T0); marcarTourVisto(l, T0);
  // entra a cada 10 dias: nunca passa 15 sem entrar, então nunca reaparece
  for (let i = 1; i <= 6; i++) assert.equal(abrir(l, T0 + i * 10 * DIA), false, `visita ${i}`);
  // sumiu 15 dias
  assert.equal(abrir(l, T0 + 60 * DIA + 15 * DIA), true);
});

test('abrir a página SEMPRE atualiza a última visita, depois de decidir', () => {
  const l = loja();
  marcarTourVisto(l, T0);
  const antes = lerEstadoDoTour(l);
  assert.equal(abrir(l, T0 + 20 * DIA), true);                       // decidiu com a data antiga
  const depois = lerEstadoDoTour(l);
  assert.equal(depois.ultimaVisitaEm, new Date(T0 + 20 * DIA).toISOString());
  assert.equal(depois.tourVistoEm, antes.tourVistoEm);               // visita não conta como "viu o tour"
});

test('visitou mas fechou a aba sem terminar: na próxima ainda é "nunca viu"', () => {
  const l = loja();
  assert.equal(abrir(l, T0), true);
  assert.equal(abrir(l, T0 + 1 * DIA), true);
});

test('pular e concluir gravam as duas datas', () => {
  const l = loja();
  const e = marcarTourVisto(l, T0);
  assert.deepEqual(e, { tourVistoEm: new Date(T0).toISOString(), ultimaVisitaEm: new Date(T0).toISOString() });
  assert.deepEqual(JSON.parse(l.m.get(CHAVE_ESTADO_DO_TOUR)), e);
});

test('estado sem ultimaVisitaEm usa o dia em que viu o tour; lixo vira primeira visita', () => {
  const visto = { tourVistoEm: new Date(T0).toISOString(), ultimaVisitaEm: null };
  assert.equal(tourPrecisaAparecer(visto, T0 + 3 * DIA), false);
  assert.equal(tourPrecisaAparecer(visto, T0 + 16 * DIA), true);
  for (const lixo of ['', '{', 'null', '[]', '"x"', '{"tourVistoEm":"nao-e-data"}', '{"tourVistoEm":5}']) {
    assert.deepEqual(lerEstadoDoTour(loja({ [CHAVE_ESTADO_DO_TOUR]: lixo })), { tourVistoEm: null, ultimaVisitaEm: null }, lixo);
  }
  assert.equal(tourPrecisaAparecer(lerEstadoDoTour(loja({ [CHAVE_ESTADO_DO_TOUR]: '{' })), T0), true);
});

test('armazenamento negado não derruba e é detectado (sem memória, o tour não deve aparecer toda vez)', () => {
  const negado = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.deepEqual(lerEstadoDoTour(negado), { tourVistoEm: null, ultimaVisitaEm: null });
  assert.doesNotThrow(() => registrarVisita(negado, T0));
  assert.doesNotThrow(() => marcarTourVisto(negado, T0));
  assert.equal(armazenamentoFunciona(negado), false);
  assert.equal(armazenamentoFunciona(null), false);
  const soNaoLembra = { getItem: () => null, setItem() {} };   // grava e não devolve (aba privada antiga)
  assert.equal(armazenamentoFunciona(soNaoLembra), false);
  assert.equal(armazenamentoFunciona(loja()), true);
});

// ---- Quando NÃO mostrar ----------------------------------------------------------------------------------------
const ok = { identificado: true, versaoAntiga: false, telaCheia: false, visaoDaEquipe: false, equipeChecada: true };
test('só aparece na tela principal, sem versão antiga, tela cheia ou visão da equipe', () => {
  assert.equal(tourPodeAparecerAgora(ok), true);
  assert.equal(tourPodeAparecerAgora({ ...ok, identificado: false }), false);   // ainda na tela de nome
  assert.equal(tourPodeAparecerAgora({ ...ok, versaoAntiga: true }), false);    // só leitura, sem caixa de comentário
  assert.equal(tourPodeAparecerAgora({ ...ok, telaCheia: true }), false);
  assert.equal(tourPodeAparecerAgora({ ...ok, visaoDaEquipe: true }), false);   // banner "visão do cliente"
  assert.equal(tourPodeAparecerAgora({ ...ok, equipeChecada: false }), false);  // espera saber se é da equipe
});

// ---- Os passos --------------------------------------------------------------------------------------------------
test('são 4 passos curtos, na ordem combinada, com alvos reais', () => {
  assert.deepEqual(PASSOS_DO_TOUR.map(p => p.id), ['player', 'comentario', 'desenho', 'enviar']);
  assert.deepEqual(PASSOS_DO_TOUR.map(p => p.titulo), [
    'Comente direto no vídeo', 'O minuto entra sozinho', 'Se quiser, marque na tela', 'Envie tudo por aqui']);
  for (const p of PASSOS_DO_TOUR) {
    assert.ok(p.texto.length > 40 && p.texto.length < 200, `texto curto: ${p.id}`);
    assert.ok(p.alvos.length >= 1);
  }
  assert.match(PASSOS_DO_TOUR[0].texto, /WhatsApp/);
  assert.deepEqual(PASSOS_DO_TOUR[2].alvos, ['ferramentas', 'ferramentas-botao']);   // celular: o botão "Desenhar no vídeo"
  assert.match(PASSOS_DO_TOUR[2].texto, /Desenhar no vídeo/);
  assert.match(PASSOS_DO_TOUR[3].texto, /Aprovar vídeo/);
});

test('contador "1 de 4" e botão "Começar a revisar" só no último', () => {
  assert.deepEqual([0, 1, 2, 3].map(i => contadorDoPasso(i)), ['1 de 4', '2 de 4', '3 de 4', '4 de 4']);
  assert.deepEqual([0, 1, 2, 3].map(i => rotuloDoBotaoPrincipal(i)), ['Próximo', 'Próximo', 'Próximo', 'Começar a revisar']);
});

// ---- Posição do cartão: nunca fora da tela -----------------------------------------------------------------------
const TELAS = [{ width: 375, height: 667 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }, { width: 667, height: 375 }];
const dentro = (p, c, t, folga = 12) => p.top >= folga - 0.001 && p.left >= folga - 0.001 && p.top + c.height <= t.height - folga + 0.001 && p.left + c.width <= t.width - folga + 0.001;

test('o cartão nunca sai da viewport, para qualquer alvo (inclusive colado na borda ou maior que a tela)', () => {
  let n = 0;
  for (const t of TELAS) {
    const c = { width: Math.min(340, t.width - 24), height: 190 };
    if (c.height > t.height - 24) continue;
    for (let top = -80; top <= t.height; top += 61) for (let left = -80; left <= t.width; left += 53) {
      for (const [w, h] of [[10, 10], [120, 40], [t.width, 200], [t.width * 0.6, t.height * 0.7], [t.width + 100, t.height + 100]]) {
        const p = posicionarCartao({ top, left, width: w, height: h }, c, t);
        assert.ok(dentro(p, c, t), `tela ${t.width}x${t.height} alvo ${top},${left} ${w}x${h} → ${JSON.stringify(p)}`);
        n++;
      }
    }
    assert.ok(dentro(posicionarCartao(null, c, t), c, t));
  }
  assert.ok(n > 1000);
});

test('prefere embaixo do alvo, depois em cima; alvo enorme usa o lado ou fica por cima', () => {
  const tela = { width: 390, height: 844 }; const cartao = { width: 340, height: 190 };
  assert.equal(posicionarCartao({ top: 100, left: 20, width: 350, height: 200 }, cartao, tela).lado, 'abaixo');
  assert.equal(posicionarCartao({ top: 500, left: 20, width: 350, height: 300 }, cartao, tela).lado, 'acima');
  const desk = { width: 1440, height: 900 };
  assert.equal(posicionarCartao({ top: 16, left: 16, width: 1000, height: 868 }, cartao, desk).lado, 'direita');
  assert.equal(posicionarCartao({ top: 16, left: 16, width: 1400, height: 868 }, cartao, desk).lado, 'sobre');
  assert.equal(posicionarCartao(null, cartao, tela).lado, 'centro');
});

test('alvo escondido (display:none) tem tamanho zero e não conta', () => {
  assert.equal(alvoVisivel({ width: 0, height: 0 }), false);
  assert.equal(alvoVisivel({ width: 300, height: 0 }), false);
  assert.equal(alvoVisivel({ width: 300, height: 40 }), true);
});

// ---- Ligação na página e no componente (sem renderizar: confere a estrutura) ---------------------------------------
test('a página marca os alvos e chama o hook antes de qualquer return antecipado', () => {
  const src = ler('src/pages/RevisaoPublica.tsx');
  for (const alvo of ['player', 'comentario', 'ferramentas', 'ferramentas-botao', 'enviar']) {
    assert.equal(src.split(`data-tour="${alvo}"`).length - 1, 1, `data-tour="${alvo}" exatamente uma vez`);
  }
  const iHook = src.indexOf('useTourDeComentarios({');
  assert.ok(iHook > 0);
  assert.ok(iHook < src.indexOf('  if (loading ||'), 'hook antes do primeiro return antecipado');
  assert.match(src, /equipeChecada: quem !== 'pendente'/);
  assert.match(src, /<TourComentarioRevisao aberto=\{tour\.mostrar\} onTerminar=\{tour\.terminar\} temaClasse=\{themeClass\} \/>/);
});

test('o componente: portal acima do z-501, Pular em todo passo, Esc, rolagem suave até o alvo', () => {
  const c = ler('src/components/producao/TourComentarioRevisao.tsx');
  assert.match(c, /createPortal/);
  assert.match(c, /z-\[600\]/); assert.match(c, /z-\[601\]/);
  assert.match(c, /scrollIntoView\(\{ behavior: reduzirMovimento \? 'auto' : 'smooth', block: 'center' \}\)/);
  assert.match(c, /e\.key === 'Escape'/);
  // "Pular" fica no cabeçalho do cartão, fora de qualquer condição de passo
  const iPular = c.indexOf('Pular\n');
  assert.ok(iPular > 0);
  assert.doesNotMatch(c.slice(c.lastIndexOf('<button', iPular) - 200, iPular), /ultimo\s*&&|ultimo\s*\?/);
  assert.match(c, /rotuloDoBotaoPrincipal\(indice\)/);
  assert.match(c, /contadorDoPasso\(indice\)/);
});

test('o hook decide antes de registrar a visita e só grava "visto" ao terminar', () => {
  const h = ler('src/hooks/useTourDeComentarios.ts');
  assert.ok(h.indexOf('tourPrecisaAparecer(') < h.indexOf('registrarVisita('), 'decide antes de registrar');
  assert.match(h, /useState\(\(\) => \{[\s\S]*tourPrecisaAparecer/);   // decisão congelada na abertura
  assert.equal(h.split('marcarTourVisto(').length - 1, 1);
  assert.match(h, /const terminar = useCallback/);
});

test('sem dependência nova', () => {
  const pkg = JSON.parse(ler('package.json'));
  const todas = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const d of ['framer-motion', 'lucide-react']) assert.ok(todas[d], d);
  const arquivos = ['src/components/producao/TourComentarioRevisao.tsx', 'src/hooks/useTourDeComentarios.ts', 'src/lib/tourDeComentarios.ts', 'src/lib/posicaoDoTour.ts'];
  for (const a of arquivos) for (const m of ler(a).matchAll(/from '([^'.@][^']*|@[^/']+\/[^']+)'/g)) {
    assert.ok(todas[m[1]] || m[1] === 'react' || m[1] === 'react-dom', `${a} importa ${m[1]} que não está no package.json`);
  }
});
