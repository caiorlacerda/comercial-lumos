// Limpeza do Cloudflare Stream: adaptadores de banco e de Cloudflare + a orquestração da rodada.
// Sem Deno: o cliente do banco e o `fetch` entram por parâmetro, então o teste roda no Node com banco e Cloudflare FALSOS
// (nenhum teste toca o Stream nem o banco de verdade). As regras de decisão ficam em streamLimpeza.mjs.
//
// Ordem de segurança de TODO apagamento:
//   1. lê o portfólio e as versões AGORA (falha na leitura = não apaga nada, "falha fechada");
//   2. a regra #0 (portfólio) e as demais travas valem de novo imediatamente antes de CADA DELETE;
//   3. só depois chama DELETE /stream/{uid}; 404 conta como sucesso (já não existe);
//   4. só depois marca a linha: stream_status = 'limpo', stream_hls = NULL, stream_uid mantido.
// Nada de video_versions, review_comments, review_links ou portfolio_* é apagado. Só a cópia no Stream.

import {
  LIMITE_PADRAO, STATUS_LIMPO,
  contarPorCategoria, gruposComCandidatas, limiteDaRodada, montarProtecaoPortfolio, orfaoProtegido,
  planejarOrfaos, planejarVersoesAntigas, recortar, versaoProtegida,
} from './streamLimpeza.mjs';

const dormirPadrao = ms => new Promise(r => setTimeout(r, ms));
const PAGINA = 1000;
const LOTE_DE_IDS = 80;
const UID_VALIDO = /^[A-Za-z0-9_-]{16,64}$/;
const COLUNAS_VERSAO = 'id, project_id, group_id, versao, file_name, status, client_decision, client_decided_at, updated_at, created_at, task_id, stream_uid, stream_status, duration_ms';

const emLotes = (itens, n = LOTE_DE_IDS) => {
  const saida = [];
  for (let i = 0; i < itens.length; i += n) saida.push(itens.slice(i, i + n));
  return saida;
};
const unicas = linhas => [...new Map(linhas.map(l => [l.id, l])).values()];

// ── Banco ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export function criarBanco(db) {
  const falhou = (onde, error) => { throw new Error(`${onde}: ${recortar(error?.message ?? error)}`); };

  /** O PostgREST devolve no máximo 1000 linhas por pedido: percorre todas as páginas. */
  const lerTudo = async (onde, montar) => {
    const todas = [];
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await montar().range(de, de + PAGINA - 1);
      if (error) falhou(onde, error);
      todas.push(...(data || []));
      if (!data || data.length < PAGINA) break;
    }
    return todas;
  };

  return {
    /** Vínculos do portfólio. Erro = lança (o chamador não apaga nada). */
    lerPortfolio: () => lerTudo('ler portfolio_videos', () => db.from('portfolio_videos').select('video_version_id, group_id').order('video_version_id')),

    lerVersoes: () => lerTudo('ler video_versions', () => db.from('video_versions').select(COLUNAS_VERSAO).order('id')),

    async lerVersoesPorIds(ids) {
      const saida = [];
      for (const lote of emLotes([...new Set(ids)])) {
        const { data, error } = await db.from('video_versions').select(COLUNAS_VERSAO).in('id', lote);
        if (error) falhou('ler video_versions por id', error);
        saida.push(...(data || []));
      }
      return unicas(saida);
    },

    /** Todas as versões dos grupos (e as de id igual ao grupo, que é como o COALESCE(group_id, id) se comporta). */
    async lerVersoesDosGrupos(grupos) {
      const saida = [];
      for (const lote of emLotes([...new Set(grupos)])) {
        const a = await db.from('video_versions').select(COLUNAS_VERSAO).in('group_id', lote);
        if (a.error) falhou('ler video_versions por grupo', a.error);
        const b = await db.from('video_versions').select(COLUNAS_VERSAO).in('id', lote);
        if (b.error) falhou('ler video_versions por grupo (id)', b.error);
        saida.push(...(a.data || []), ...(b.data || []));
      }
      return unicas(saida);
    },

    async lerVersoesDoUid(uid) {
      const { data, error } = await db.from('video_versions').select(COLUNAS_VERSAO).eq('stream_uid', uid);
      if (error) falhou('ler video_versions por stream_uid', error);
      return data || [];
    },

    /** Avisos 'video_aprovado_cliente' das versões → Map<versionId, [{created_at}]>. */
    async lerNotificacoes(versionIds) {
      const mapa = new Map();
      for (const lote of emLotes([...new Set(versionIds)])) {
        const linhas = await lerTudo('ler notifications', () => db.from('notifications').select('created_at, data')
          .eq('event_type', 'video_aprovado_cliente').in('data->>video_version_id', lote).order('created_at'));
        for (const n of linhas) {
          const id = n?.data?.video_version_id;
          if (!id) continue;
          if (!mapa.has(id)) mapa.set(id, []);
          mapa.get(id).push({ created_at: n.created_at });
        }
      }
      return mapa;
    },

    /** Tarefas + conclusões (task_activity status → concluido) → Map<taskId, { status, deleted_at, atividades }>. */
    async lerTarefas(taskIds) {
      const mapa = new Map();
      for (const lote of emLotes([...new Set(taskIds)])) {
        const { data, error } = await db.from('project_tasks').select('id, status, deleted_at').in('id', lote);
        if (error) falhou('ler project_tasks', error);
        for (const t of data || []) mapa.set(t.id, { status: t.status, deleted_at: t.deleted_at, atividades: [] });
        const atividades = await lerTudo('ler task_activity', () => db.from('task_activity').select('task_id, action, new_value, created_at')
          .eq('action', 'status').eq('new_value', 'concluido').in('task_id', lote).order('created_at'));
        for (const a of atividades) mapa.get(a.task_id)?.atividades.push(a);
      }
      return mapa;
    },

    /** Marca a cópia como removida: some do player (só usa o Stream com 'pronto'), o Drive assume. stream_uid fica. */
    async marcarLimpo(versionIds) {
      const { error } = await db.from('video_versions').update({ stream_status: STATUS_LIMPO, stream_hls: null }).in('id', versionIds);
      if (error) falhou('marcar stream_status = limpo', error);
    },

    async registrar(entityId, action, detail, status = 'ok') {
      try { await db.from('drive_sync_log').insert([{ entity_type: 'video', entity_id: entityId ?? null, action, detail: recortar(detail, 900), status }]); } catch (_) { /* log nunca derruba nada */ }
    },
  };
}

// ── Cloudflare Stream ───────────────────────────────────────────────────────────────────────────────────────────────

export function criarCloudflare({ accountId, token, fetchFn = globalThis.fetch, dormir = dormirPadrao }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream`;
  const configurado = !!(accountId && token);

  const chamar = async (caminho, init = {}) => {
    const r = await fetchFn(`${base}${caminho}`, {
      ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    const corpo = await r.json().catch(() => ({}));
    return { ok: r.ok && corpo?.success !== false, status: r.status, corpo };
  };
  const mensagem = r => recortar(r.corpo?.errors?.[0]?.message ?? r.status);
  const recuavel = status => status === 429 || status >= 500;

  /** Faz o pedido e recua (2 s, 4 s, 8 s) em 429/5xx/rede. */
  const comRecuo = async (caminho, init) => {
    let ultimo = null;
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try { ultimo = await chamar(caminho, init); } catch (err) { ultimo = { ok: false, status: 0, corpo: { errors: [{ message: `rede: ${recortar(err?.message ?? err)}` }] } }; }
      if (ultimo.ok || ultimo.status === 404 || !(recuavel(ultimo.status) || ultimo.status === 0)) return ultimo;
      if (tentativa < 3) await dormir(2000 * 2 ** tentativa);
    }
    return ultimo;
  };

  return {
    configurado,

    /**
     * Lista TODOS os vídeos da conta (do mais novo ao mais antigo), página a página: depois de cada página pede os que são
     * ANTERIORES ao mais antigo recebido. Para quando a página vem vazia ou sem nenhum vídeo novo. Falha = lança.
     */
    async listar() {
      const vistos = new Map();
      const avisos = [];
      let antesDe = null, total = null;
      for (let pagina = 0; pagina < 100; pagina++) {
        const r = await comRecuo(`?per_page=1000&asc=false${antesDe ? `&before=${encodeURIComponent(antesDe)}` : ''}`, { method: 'GET' });
        if (!r.ok) throw new Error(`listar vídeos do Stream: ${mensagem(r)}`);
        const lista = Array.isArray(r.corpo?.result) ? r.corpo.result : [];
        if (r.corpo?.total != null) total = Number(r.corpo.total);
        if (r.corpo?.result_info?.total_count != null) total = Number(r.corpo.result_info.total_count);
        let novos = 0;
        for (const item of lista) if (item?.uid && !vistos.has(item.uid)) { vistos.set(item.uid, item); novos++; }
        if (!lista.length || !novos) break;
        const maisAntigo = lista.map(i => i?.created).filter(Boolean).sort()[0];
        if (!maisAntigo || maisAntigo === antesDe) break;
        antesDe = maisAntigo;
      }
      if (total != null && Number.isFinite(total) && vistos.size < total) avisos.push(`listagem possivelmente parcial: ${vistos.size} de ${total} vídeos`);
      return { videos: [...vistos.values()], avisos };
    },

    /** DELETE /stream/{uid}. 404 = já não existe = sucesso. 429 persistente devolve { limite: true }. */
    async apagar(uid) {
      if (!UID_VALIDO.test(String(uid ?? ''))) return { ok: false, status: 0, erro: 'uid inválido' };
      const r = await comRecuo(`/${uid}`, { method: 'DELETE' });
      if (r.status === 404) return { ok: true, status: 404, jaNaoExistia: true };
      if (r.ok) return { ok: true, status: r.status };
      return { ok: false, status: r.status, erro: mensagem(r), limite: r.status === 429 };
    },
  };
}

// ── Proteção lida do banco AGORA ────────────────────────────────────────────────────────────────────────────────────

/** Relê o portfólio, as versões promovidas e todos os membros dos grupos promovidos. Erro de leitura = lança. */
export async function lerProtecaoAtual(banco) {
  const portfolio = await banco.lerPortfolio();
  const promovidas = await banco.lerVersoesPorIds(portfolio.map(p => p.video_version_id).filter(Boolean));
  const grupos = [...montarProtecaoPortfolio(portfolio, promovidas).gruposProtegidos];
  const membros = grupos.length ? await banco.lerVersoesDosGrupos(grupos) : [];
  return montarProtecaoPortfolio(portfolio, unicas([...promovidas, ...membros]));
}

/**
 * Confere de novo, imediatamente antes de apagar UM candidato. Devolve { ok, motivo }. Lança se não conseguir ler o
 * portfólio (quem chama interrompe a rodada inteira).
 */
export async function reconferirCandidato(banco, cand) {
  const protecao = await lerProtecaoAtual(banco);
  const doUid = await banco.lerVersoesDoUid(cand.uid);
  if (cand.tipo === 'versao') {
    const ids = new Set(doUid.map(v => v.id));
    if (!doUid.length || ids.size !== cand.version_ids.length || cand.version_ids.some(id => !ids.has(id))) {
      return { ok: false, motivo: 'as linhas que usam este uid mudaram desde o plano' };
    }
    if (doUid.some(v => versaoProtegida(v, protecao))) return { ok: false, motivo: 'portfólio' };
    if (doUid.some(v => v.stream_status === STATUS_LIMPO)) return { ok: false, motivo: 'já estava limpa' };
    if (doUid.some(v => v.status === 'APROVADO' || v.client_decision === 'aprovado')) return { ok: false, motivo: 'a versão passou a estar aprovada' };
    return { ok: true };
  }
  // órfão: o uid e o version_id continuam ausentes do banco?
  if (doUid.length) return { ok: false, motivo: 'o uid passou a existir em video_versions' };
  const versaoDoMeta = cand.version_id ? (await banco.lerVersoesPorIds([cand.version_id]))[0] ?? null : null;
  if (versaoDoMeta) return { ok: false, motivo: 'o version_id passou a existir em video_versions' };
  if (orfaoProtegido({ uid: cand.uid, versionId: cand.version_id, nome: cand.nome, versaoDoMeta }, protecao)) return { ok: false, motivo: 'portfólio' };
  return { ok: true };
}

// ── A rodada ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "versao_antiga_elegivel=258, poupado_menos_7d=31": só o que não é zero, para caber no log. */
const resumoDasContagens = contagens => Object.entries(contagens).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(', ');

const CATEGORIAS_DO_RELATORIO = new Set(['poupado_menos_7d', 'poupado_portfolio', 'desconhecido', 'poupado_orfao_menos_24h', 'poupado_orfao_sem_criacao', 'poupado_uid_compartilhado', 'poupado_sem_data']);

/**
 * A limpeza diária. `dryRun` (padrão true): calcula tudo e devolve o relatório, mas NÃO chama DELETE e NÃO grava no banco.
 */
export async function rodarLimpeza({
  banco, cloudflare, agora = () => new Date(), dormir = dormirPadrao, relogioMs = () => Date.now(),
  dryRun = true, limite = LIMITE_PADRAO, orcamentoMs = 100_000, pausaMs = 400,
}) {
  const inicio = relogioMs();
  const lim = limiteDaRodada(limite);
  const relatorio = {
    ok: true, dry_run: dryRun !== false, limite: lim, iniciado_em: agora().toISOString(),
    contagens: contarPorCategoria([]), candidatos: [], poupados: [], apagados: [], falhas: [], ja_nao_existiam: 0,
    nao_processados: 0, minutos_a_liberar: 0, minutos_liberados: 0, avisos: [],
  };
  const simulacao = relatorio.dry_run;
  const fatal = async erro => {
    relatorio.ok = false; relatorio.erro_fatal = erro;
    await banco.registrar(null, 'stream_cleanup', `Limpeza do Stream NÃO rodou (${simulacao ? 'simulação' : 'real'}): ${erro}`, 'error');
    return relatorio;
  };

  // 1) Portfólio e versões. Sem ler o portfólio, nada é calculado nem apagado (falha fechada).
  let portfolio, versoes;
  try { portfolio = await banco.lerPortfolio(); } catch (err) { return fatal(`não consegui ler o portfólio (${recortar(err?.message ?? err)}); nada foi apagado`); }
  try { versoes = await banco.lerVersoes(); } catch (err) { return fatal(`não consegui ler as versões (${recortar(err?.message ?? err)}); nada foi apagado`); }
  const protecao = montarProtecaoPortfolio(portfolio, versoes);
  const agoraData = agora();

  // 2) Versões antigas de vídeos aprovados há mais de 7 dias.
  let planoVersoes = { candidatos: [], poupadas: [] };
  try {
    const grupos = gruposComCandidatas(versoes, protecao);
    const atuais = grupos.map(g => g.atual);
    const notificacoesPorVersao = await banco.lerNotificacoes(atuais.map(a => a.id));
    const tarefasPorId = await banco.lerTarefas(atuais.map(a => a.task_id).filter(Boolean));
    planoVersoes = planejarVersoesAntigas({ versoes, protecao, notificacoesPorVersao, tarefasPorId, agora: agoraData });
  } catch (err) { return fatal(`falha ao calcular as versões antigas (${recortar(err?.message ?? err)}); nada foi apagado`); }

  // 3) Órfãos do Stream. Se a listagem falhar, só esta parte é pulada.
  let planoOrfaos = { candidatos: [], poupados: [] };
  if (!cloudflare.configurado) relatorio.avisos.push('faltam CLOUDFLARE_ACCOUNT_ID e CLOUDFLARE_STREAM_TOKEN: nada foi consultado no Stream');
  else {
    try {
      const { videos, avisos } = await cloudflare.listar();
      relatorio.avisos.push(...avisos);
      relatorio.videos_no_stream = videos.length;
      planoOrfaos = planejarOrfaos({
        streamVideos: videos, protecao, agora: agoraData,
        uidsDoBanco: new Set(versoes.map(v => v.stream_uid).filter(Boolean)),
        versoesPorId: new Map(versoes.map(v => [v.id, v])),
      });
    } catch (err) { relatorio.avisos.push(`varredura de órfãos pulada: ${recortar(err?.message ?? err)}`); }
  }

  const candidatos = [
    ...planoVersoes.candidatos.sort((a, b) => String(a.aprovado_em).localeCompare(String(b.aprovado_em))),
    ...planoOrfaos.candidatos.sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em))),
  ];
  const todosPoupados = [...planoVersoes.poupadas, ...planoOrfaos.poupados];
  relatorio.candidatos = candidatos;
  relatorio.poupados = todosPoupados.filter(p => CATEGORIAS_DO_RELATORIO.has(p.categoria)).slice(0, 200);
  relatorio.contagens = contarPorCategoria([...candidatos, ...todosPoupados]);
  relatorio.minutos_a_liberar = +candidatos.reduce((s, c) => s + (c.minutos || 0), 0).toFixed(1);
  // Versões atuais e órfãos "em uso" não são apagáveis: ficam nas contagens, fora da lista.

  if (simulacao) {
    await banco.registrar(null, 'stream_cleanup', `SIMULAÇÃO: ${candidatos.length} cópia(s) elegível(is) (${relatorio.minutos_a_liberar} min); nada foi apagado. ${resumoDasContagens(relatorio.contagens)}`);
    return relatorio;
  }

  // 4) Exclusão de verdade, uma a uma, com tudo conferido de novo antes de cada DELETE.
  let feitas = 0;
  for (const cand of candidatos) {
    if (feitas >= lim) { relatorio.nao_processados++; continue; }
    if (relogioMs() - inicio > orcamentoMs) { relatorio.nao_processados++; relatorio.avisos.push('tempo da rodada esgotado; o resto fica para a próxima'); continue; }
    if (relatorio.parou) { relatorio.nao_processados++; continue; }

    let reconf;
    try { reconf = await reconferirCandidato(banco, cand); } catch (err) {
      relatorio.parou = true;
      relatorio.avisos.push(`rodada interrompida: não consegui reler o banco (${recortar(err?.message ?? err)}); nada mais foi apagado`);
      relatorio.nao_processados++;
      continue;
    }
    if (!reconf.ok) {
      const categoria = reconf.motivo === 'portfólio' ? 'poupado_portfolio' : 'poupado_reconferencia';
      relatorio.poupados.push({ ...cand, categoria, motivo: `reconferência antes de apagar: ${reconf.motivo}` });
      relatorio.contagens[categoria] = (relatorio.contagens[categoria] ?? 0) + 1;
      relatorio.contagens[cand.categoria]--;
      continue;
    }

    feitas++;
    const r = await cloudflare.apagar(cand.uid);
    if (!r.ok) {
      relatorio.falhas.push({ uid: cand.uid, nome: cand.nome, erro: r.erro ?? `HTTP ${r.status}` });
      await banco.registrar(cand.version_id, 'stream_cleanup', `Falha ao apagar ${cand.uid} no Stream: ${r.erro ?? r.status}`, 'error');
      if (r.limite) { relatorio.parou = true; relatorio.avisos.push('o Stream pediu para desacelerar (429); o resto fica para a próxima rodada'); }
      continue;
    }
    if (r.jaNaoExistia) relatorio.ja_nao_existiam++;
    if (cand.tipo === 'versao') {
      let marcou = false;
      for (let t = 0; t < 3 && !marcou; t++) {
        try { await banco.marcarLimpo(cand.version_ids); marcou = true; } catch (err) { if (t === 2) relatorio.falhas.push({ uid: cand.uid, nome: cand.nome, erro: `apagou no Stream mas não marcou o banco: ${recortar(err?.message ?? err)}` }); else await dormir(500); }
      }
    }
    relatorio.apagados.push({ uid: cand.uid, nome: cand.nome, tipo: cand.tipo, version_ids: cand.version_ids ?? [], ja_nao_existia: !!r.jaNaoExistia });
    relatorio.minutos_liberados += cand.minutos || 0;
    await banco.registrar(cand.version_id ?? null, 'stream_cleanup', `Cópia ${cand.uid} (${cand.nome ?? 'sem nome'}) apagada do Stream: ${cand.motivo}${r.jaNaoExistia ? ' (já não existia)' : ''}`);
    await dormir(pausaMs);
  }
  relatorio.minutos_liberados = +relatorio.minutos_liberados.toFixed(1);
  delete relatorio.parou;
  await banco.registrar(null, 'stream_cleanup',
    `Limpeza do Stream: ${relatorio.apagados.length} apagada(s) (${relatorio.minutos_liberados} min), ${relatorio.falhas.length} falha(s), ${relatorio.nao_processados} para a próxima rodada. ${resumoDasContagens(relatorio.contagens)}`,
    relatorio.falhas.length ? 'error' : 'ok');
  return relatorio;
}

// ── Exclusão de versão / dedupe no drive-watch ──────────────────────────────────────────────────────────────────────

/**
 * ANTES de apagar as linhas: lê as versões pedidas e a proteção do portfólio (portfolio_videos tem ON DELETE CASCADE).
 * Devolve { versoes, protecaoAntes, erro } — `protecaoAntes` fica null se a leitura falhar (e então o Stream não é tocado).
 */
export async function capturarAntesDeExcluir(banco, versionIds) {
  let versoes = [];
  try { versoes = await banco.lerVersoesPorIds(versionIds); } catch (err) { return { versoes: [], protecaoAntes: null, erro: recortar(err?.message ?? err) }; }
  try { return { versoes, protecaoAntes: await lerProtecaoAtual(banco), erro: null }; } catch (err) {
    // As versões lidas seguem junto: quem chama registra o motivo e não toca no Stream (protecaoAntes = null).
    return { versoes, protecaoAntes: null, erro: recortar(err?.message ?? err) };
  }
}

/**
 * DEPOIS de apagar as linhas: apaga no Stream a cópia de cada uid que (1) não é do portfólio nem de grupo do portfólio
 * (nem antes, nem agora) e (2) não é mais usado por nenhuma video_versions. Nunca lança: o Stream não pode quebrar a
 * exclusão no Lulu. O que sobrar é pego pela varredura diária de órfãos depois de 24 h.
 */
export async function apagarCopiasDoStreamAposExclusao({
  banco, cloudflare, versoesApagadas, protecaoAntes, registrar, origem, dormir = dormirPadrao, relogioMs = () => Date.now(), orcamentoMs = 40_000, pausaMs = 300,
}) {
  const resumo = { apagados: [], poupados: [], falhas: [] };
  const log = async (detail, status = 'ok') => { try { await registrar?.(null, origem, detail, status); } catch (_) { /* */ } };
  try {
    const uids = [...new Set((versoesApagadas || []).map(v => v.stream_uid).filter(Boolean))];
    if (!uids.length) return resumo;
    if (!cloudflare.configurado) { await log('Cloudflare sem credenciais: cópias no Stream não foram apagadas (a varredura diária cuida delas)', 'error'); return resumo; }
    if (!protecaoAntes) { await log('Não consegui ler o portfólio antes de excluir: o Stream não foi tocado (a varredura diária cuida das cópias)', 'error'); return resumo; }
    let agora;
    try { agora = await lerProtecaoAtual(banco); } catch (err) { await log(`Não consegui reler o portfólio depois de excluir: o Stream não foi tocado (${recortar(err?.message ?? err)})`, 'error'); return resumo; }

    const inicio = relogioMs();
    for (const uid of uids) {
      const donas = versoesApagadas.filter(v => v.stream_uid === uid);
      const protegida = donas.some(v => versaoProtegida(v, protecaoAntes) || versaoProtegida(v, agora))
        || protecaoAntes.uidsProtegidos.has(uid) || agora.uidsProtegidos.has(uid);
      if (protegida) { resumo.poupados.push({ uid, motivo: 'portfólio' }); continue; }
      if (relogioMs() - inicio > orcamentoMs) { resumo.poupados.push({ uid, motivo: 'tempo esgotado' }); continue; }
      let restantes;
      try { restantes = await banco.lerVersoesDoUid(uid); } catch (err) { resumo.falhas.push({ uid, erro: recortar(err?.message ?? err) }); continue; }
      if (restantes.length) { resumo.poupados.push({ uid, motivo: 'outra versão usa a mesma cópia' }); continue; }
      const r = await cloudflare.apagar(uid);
      if (r.ok) { resumo.apagados.push(uid); await dormir(pausaMs); } else resumo.falhas.push({ uid, erro: r.erro ?? `HTTP ${r.status}` });
    }
    if (resumo.apagados.length || resumo.falhas.length || resumo.poupados.length) {
      await log(`Exclusão de versão: ${resumo.apagados.length} cópia(s) apagada(s) do Stream, ${resumo.poupados.length} poupada(s), ${resumo.falhas.length} falha(s)${resumo.falhas.length ? ` (${resumo.falhas.map(f => f.erro).join('; ').slice(0, 300)})` : ''}`, resumo.falhas.length ? 'error' : 'ok');
    }
  } catch (err) {
    await log(`Limpeza do Stream na exclusão falhou: ${recortar(err?.message ?? err)}`, 'error');
  }
  return resumo;
}
