// Regras PURAS da limpeza automática do Cloudflare Stream (sem Deno, rede nem banco), para o teste rodar no Node.
// Quem usa: stream-cleanup (rotina diária) e drive-watch (exclusão e dedupe de versão), via streamLimpezaIO.mjs.
//
// O que a limpeza faz: apaga a CÓPIA de reprodução no Stream (a conta cobra por minuto armazenado). Nada do Lulu é
// apagado: o Drive continua com o arquivo e o player da revisão volta sozinho para ele quando stream_status deixa de ser
// 'pronto'. Quando a cópia some, a linha de video_versions fica com stream_status = 'limpo', stream_hls = NULL e o
// stream_uid mantido (histórico e plugin).
//
// REGRA #0 — o PORTFÓLIO é intocável. Um stream_uid é protegido quando a versão dele é a promovida OU está no GRUPO de uma
// versão promovida (o portfólio toca por qualquer versão do grupo), ou quando o vídeo órfão aponta para elas (version_id
// no meta do Stream). Qualquer dúvida = não apagar.

/** Tempo mínimo depois da aprovação para apagar versões antigas: MAIS de 7 dias completos (168 h). */
export const JANELA_APROVACAO_MS = 7 * 24 * 60 * 60 * 1000;
/** Órfão só é apagado se foi criado há MAIS de 24 h (não compete com upload em andamento). */
export const JANELA_ORFAO_MS = 24 * 60 * 60 * 1000;
/** Valor gravado em video_versions.stream_status depois que a cópia é apagada do Stream. */
export const STATUS_LIMPO = 'limpo';
/** Padrão e teto de exclusões por rodada. */
export const LIMITE_PADRAO = 150;
export const LIMITE_MAXIMO = 300;

/** Categorias do relatório (as da especificação mais as que explicam o resto, para o relatório fechar a conta). */
export const CATEGORIAS = [
  'versao_antiga_elegivel', 'orfao_elegivel',
  'poupado_menos_7d', 'poupado_portfolio', 'poupado_versao_atual', 'poupado_tarefa_nao_concluida', 'poupado_sem_data',
  'poupado_atual_nao_aprovada', 'poupado_antiga_aprovada', 'poupado_uid_compartilhado', 'poupado_reconferencia',
  'poupado_orfao_menos_24h', 'poupado_orfao_sem_criacao', 'desconhecido', 'em_uso',
];

const ts = valor => {
  if (valor == null || valor === '') return null;
  const t = valor instanceof Date ? valor.getTime() : new Date(valor).getTime();
  return Number.isFinite(t) ? t : null;
};

/** Grupo da versão: o mesmo COALESCE(group_id, id) usado nas migrations. */
export const grupoDe = v => v?.group_id ?? v?.id ?? null;

// ── Regra #0: portfólio ─────────────────────────────────────────────────────────────────────────────────────────────

/** Tira extensão, "_APROVADO" e o sufixo de versão (_v2, -V3, " v02") para comparar nomes de arquivo. */
export function nomeBase(nome) {
  let n = String(nome ?? '').trim().toLowerCase();
  n = n.replace(/\.(mp4|mov|m4v|webm|avi|mkv|mpg|mpeg|wmv|mts|m2ts)$/i, '');
  n = n.replace(/[\s_.-]*aprovado$/i, '');
  n = n.replace(/[\s_.-]*v\s?\d{1,3}$/i, '');
  return n.replace(/[\s_.-]+$/g, '');
}

/**
 * Monta a proteção do portfólio.
 *   portfolioRows: linhas de portfolio_videos { video_version_id, group_id }
 *   versoes:       linhas de video_versions (as que você tiver; quanto mais completas, mais completa a proteção)
 * Devolve conjuntos: versoesProtegidas (ids), gruposProtegidos (ids), uidsProtegidos (stream_uid), nomesProtegidos (nomeBase),
 * promovidas (video_version_id das linhas do portfólio).
 * Grupo de cada vídeo do portfólio = COALESCE(pv.group_id, pvv.group_id, pvv.id), como no banco.
 */
export function montarProtecaoPortfolio(portfolioRows, versoes) {
  const porId = new Map((versoes || []).map(v => [v.id, v]));
  const promovidas = new Set();
  const gruposProtegidos = new Set();
  for (const pv of portfolioRows || []) {
    if (!pv?.video_version_id) continue;
    promovidas.add(pv.video_version_id);
    const pvv = porId.get(pv.video_version_id);
    const grupo = pv.group_id ?? pvv?.group_id ?? pvv?.id ?? pv.video_version_id;
    gruposProtegidos.add(grupo);
  }
  const versoesProtegidas = new Set(promovidas);
  const uidsProtegidos = new Set();
  const nomesProtegidos = new Set();
  for (const v of versoes || []) {
    if (promovidas.has(v.id) || gruposProtegidos.has(grupoDe(v))) {
      versoesProtegidas.add(v.id);
      if (v.stream_uid) uidsProtegidos.add(v.stream_uid);
      const base = nomeBase(v.file_name);
      if (base) nomesProtegidos.add(base);
    }
  }
  return { promovidas, gruposProtegidos, versoesProtegidas, uidsProtegidos, nomesProtegidos };
}

/** A versão (linha de video_versions) está protegida? Pela versão, pelo grupo ou por dividir o uid com uma protegida. */
export function versaoProtegida(v, protecao) {
  if (!v || !protecao) return true; // sem informação = protegida (falha fechada)
  return protecao.versoesProtegidas.has(v.id)
    || protecao.gruposProtegidos.has(grupoDe(v))
    || (!!v.stream_uid && protecao.uidsProtegidos.has(v.stream_uid));
}

/**
 * O vídeo ÓRFÃO do Stream tem ligação com o portfólio?
 *   meta.version_id é versão promovida, OU grupo promovido, OU versão (ainda no banco) de grupo promovido;
 *   o uid é de uma versão protegida;
 *   o nome (sem versão/extensão) é o de algum arquivo de um grupo promovido (pega a V2 cujo registro já foi apagado).
 * `versaoDoMeta` é a linha de video_versions com id = meta.version_id, se existir.
 */
export function orfaoProtegido({ uid, versionId, nome, versaoDoMeta }, protecao) {
  if (!protecao) return true;
  if (uid && protecao.uidsProtegidos.has(uid)) return true;
  if (versionId) {
    if (protecao.promovidas.has(versionId) || protecao.versoesProtegidas.has(versionId) || protecao.gruposProtegidos.has(versionId)) return true;
  }
  if (versaoDoMeta && versaoProtegida(versaoDoMeta, protecao)) return true;
  const base = nomeBase(nome);
  return !!base && protecao.nomesProtegidos.has(base);
}

// ── Versão atual do grupo ───────────────────────────────────────────────────────────────────────────────────────────

/** A versão atual do grupo é a de maior `versao`; empate = a criada por último (ORDER BY versao DESC, created_at DESC). */
export function versaoAtualDoGrupo(versoes) {
  let atual = null;
  for (const v of versoes || []) {
    if (!atual) { atual = v; continue; }
    const a = Number(v.versao ?? 0), b = Number(atual.versao ?? 0);
    if (a > b || (a === b && (ts(v.created_at) ?? 0) > (ts(atual.created_at) ?? 0))) atual = v;
  }
  return atual;
}

/** Agrupa as versões por COALESCE(group_id, id). */
export function agruparVersoes(versoes) {
  const grupos = new Map();
  for (const v of versoes || []) {
    const g = grupoDe(v);
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(v);
  }
  return grupos;
}

// ── Data de aprovação ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Data de aprovação, pelo critério CONSERVADOR: a mais RECENTE entre as fontes. Usar a mais recente só atrasa a limpeza.
 *   atual:        a versão atual do grupo (client_decision, client_decided_at, updated_at)
 *   notificacoes: avisos 'video_aprovado_cliente' dessa versão ({ created_at })
 *   tarefa:       { atividades: [{ action, new_value, created_at }] } da tarefa da versão atual
 * Devolve { data: Date | null, fonte: string | null, todas: {...} }. Sem nenhuma data válida, data = null (= não apagar).
 */
export function dataDeAprovacao(atual, notificacoes, tarefa) {
  const fontes = [];
  if (atual?.client_decision === 'aprovado') fontes.push(['client_decided_at', ts(atual.client_decided_at)]);
  let melhorNotificacao = null;
  for (const n of notificacoes || []) { const t = ts(n?.created_at); if (t != null && (melhorNotificacao == null || t > melhorNotificacao)) melhorNotificacao = t; }
  fontes.push(['notificacao_aprovado_cliente', melhorNotificacao]);
  let melhorConclusao = null;
  for (const a of tarefa?.atividades || []) {
    if (a?.action !== 'status' || a?.new_value !== 'concluido') continue;
    const t = ts(a.created_at);
    if (t != null && (melhorConclusao == null || t > melhorConclusao)) melhorConclusao = t;
  }
  fontes.push(['tarefa_concluida', melhorConclusao]);
  fontes.push(['updated_at', ts(atual?.updated_at)]);

  let melhor = null;
  for (const [fonte, t] of fontes) if (t != null && (melhor == null || t > melhor.t)) melhor = { fonte, t };
  return {
    data: melhor ? new Date(melhor.t) : null,
    fonte: melhor ? melhor.fonte : null,
    todas: Object.fromEntries(fontes.map(([f, t]) => [f, t == null ? null : new Date(t).toISOString()])),
  };
}

// ── Elegibilidade: versão antiga ────────────────────────────────────────────────────────────────────────────────────

/**
 * Decide UMA versão antiga. Devolve { elegivel, categoria, motivo, aprovadoEm, fonte }.
 *   versao:       a versão que seria apagada do Stream
 *   atual:        versão atual do MESMO grupo
 *   protecao:     montarProtecaoPortfolio(...)
 *   tarefa:       project_tasks da versão atual { status, deleted_at } ou null, mais `atividades`
 *   notificacoes: avisos de aprovação da versão atual
 *   agora:        Date
 * A ordem das travas é a da especificação; qualquer uma que falhe poupa a versão.
 */
export function elegivelVersaoAntiga({ versao, atual, protecao, tarefa, notificacoes, agora }) {
  const nao = (categoria, motivo, extra = {}) => ({ elegivel: false, categoria, motivo, aprovadoEm: null, fonte: null, ...extra });
  if (!versao?.stream_uid) return nao('ignorada', 'sem stream_uid');
  if (versao.stream_status === STATUS_LIMPO) return nao('ignorada', 'cópia já limpa');
  if (!protecao || versaoProtegida(versao, protecao)) return nao('poupado_portfolio', 'versão ou grupo do portfólio');
  if (!atual) return nao('poupado_versao_atual', 'não achei a versão atual do grupo');
  if (atual.id === versao.id) return nao('poupado_versao_atual', 'é a versão atual do grupo');
  if (atual.status !== 'APROVADO') return nao('poupado_atual_nao_aprovada', 'a versão atual do grupo não está aprovada');
  if (versao.status === 'APROVADO' || versao.client_decision === 'aprovado') return nao('poupado_antiga_aprovada', 'a própria versão antiga está aprovada');
  if (!atual.task_id || !tarefa || tarefa.deleted_at || tarefa.status !== 'concluido') {
    return nao('poupado_tarefa_nao_concluida', 'a tarefa da versão atual não existe ou não está concluída');
  }
  const { data, fonte } = dataDeAprovacao(atual, notificacoes, tarefa);
  const t = ts(agora);
  if (!data || t == null) return nao('poupado_sem_data', 'sem data de aprovação confiável');
  if (t - data.getTime() <= JANELA_APROVACAO_MS) {
    return nao('poupado_menos_7d', 'aprovada há 7 dias ou menos', { aprovadoEm: data.toISOString(), fonte });
  }
  return { elegivel: true, categoria: 'versao_antiga_elegivel', motivo: 'versão antiga de vídeo aprovado há mais de 7 dias', aprovadoEm: data.toISOString(), fonte };
}

/**
 * Antes de ler notificações e tarefas: quais versões ATUAIS valem a consulta? As dos grupos que têm alguma versão antiga
 * com cópia no Stream, fora do portfólio, com a atual aprovada. Devolve [{ atual, antigas }].
 */
export function gruposComCandidatas(versoes, protecao) {
  const saida = [];
  for (const membros of agruparVersoes(versoes).values()) {
    const atual = versaoAtualDoGrupo(membros);
    if (!atual || atual.status !== 'APROVADO') continue;
    const antigas = membros.filter(v => v.id !== atual.id && v.stream_uid && v.stream_status !== STATUS_LIMPO && !versaoProtegida(v, protecao));
    if (antigas.length) saida.push({ atual, antigas });
  }
  return saida;
}

/**
 * Plano das versões antigas. Entrada: todas as versões, a proteção, e mapas já lidos:
 *   notificacoesPorVersao: Map<versionId, [{created_at}]>   tarefasPorId: Map<taskId, {status, deleted_at, atividades}>
 * Devolve { candidatos, poupadas }: candidatos = UM por stream_uid (só quando TODAS as linhas que usam o uid são elegíveis).
 */
export function planejarVersoesAntigas({ versoes, protecao, notificacoesPorVersao, tarefasPorId, agora }) {
  const decisoes = new Map(); // id da versão → decisão
  for (const membros of agruparVersoes(versoes).values()) {
    const atual = versaoAtualDoGrupo(membros);
    for (const v of membros) {
      decisoes.set(v.id, elegivelVersaoAntiga({
        versao: v, atual, protecao,
        tarefa: atual?.task_id ? tarefasPorId?.get(atual.task_id) ?? null : null,
        notificacoes: atual ? notificacoesPorVersao?.get(atual.id) ?? [] : [],
        agora,
      }));
    }
  }
  // Um uid só sai se TODAS as linhas que o usam saem. Se dividir com uma poupada, fica.
  const porUid = new Map();
  for (const v of versoes || []) {
    if (!v.stream_uid) continue;
    if (!porUid.has(v.stream_uid)) porUid.set(v.stream_uid, []);
    porUid.get(v.stream_uid).push(v);
  }
  const candidatos = [];
  const poupadas = [];
  for (const [uid, linhas] of porUid) {
    const doUid = linhas.map(l => ({ linha: l, d: decisoes.get(l.id) }));
    if (doUid.every(x => x.linha.stream_status === STATUS_LIMPO)) continue; // idempotente: nada a fazer
    const ativas = doUid.filter(x => x.d && x.d.categoria !== 'ignorada');
    if (!ativas.length) continue;
    if (ativas.every(x => x.d.elegivel)) {
      const principal = ativas[0];
      candidatos.push({
        tipo: 'versao', uid, nome: principal.linha.file_name ?? null, version_id: principal.linha.id,
        version_ids: ativas.map(x => x.linha.id), grupo: grupoDe(principal.linha), projeto: principal.linha.project_id ?? null,
        categoria: 'versao_antiga_elegivel', motivo: principal.d.motivo,
        aprovado_em: principal.d.aprovadoEm, fonte_da_data: principal.d.fonte,
        minutos: ativas.reduce((s, x) => s + (Number(x.linha.duration_ms) || 0), 0) / 60000,
      });
      continue;
    }
    // Poupada. Portfólio vence tudo; depois "uid dividido com outra linha que sai"; depois o primeiro motivo.
    const naoOk = ativas.filter(x => !x.d.elegivel);
    const dePortfolio = naoOk.find(x => x.d.categoria === 'poupado_portfolio');
    let escolhido;
    if (dePortfolio) escolhido = { linha: dePortfolio.linha, d: dePortfolio.d };
    else if (ativas.length > 1 && ativas.some(x => x.d.elegivel)) {
      escolhido = { linha: naoOk[0].linha, d: { categoria: 'poupado_uid_compartilhado', motivo: 'o uid é usado por outra versão que não pode sair', aprovadoEm: null, fonte: null } };
    } else escolhido = { linha: naoOk[0].linha, d: naoOk[0].d };
    poupadas.push({
      tipo: 'versao', uid, nome: escolhido.linha.file_name ?? null, version_id: escolhido.linha.id, grupo: grupoDe(escolhido.linha),
      projeto: escolhido.linha.project_id ?? null, categoria: escolhido.d.categoria, motivo: escolhido.d.motivo,
      aprovado_em: escolhido.d.aprovadoEm ?? null, fonte_da_data: escolhido.d.fonte ?? null,
    });
  }
  return { candidatos, poupadas };
}

// ── Elegibilidade: órfão do Stream ──────────────────────────────────────────────────────────────────────────────────

/**
 * Plano dos órfãos. `streamVideos` = itens da listagem do Stream ({ uid, created, meta: { name, version_id }, duration }).
 *   uidsDoBanco:      Set com todo video_versions.stream_uid
 *   versoesPorId:     Map id → linha de video_versions (para saber se o version_id do meta ainda existe)
 * Categorias: em_uso (não é órfão), desconhecido, poupado_portfolio, poupado_orfao_sem_criacao, poupado_orfao_menos_24h, orfao_elegivel.
 */
export function planejarOrfaos({ streamVideos, uidsDoBanco, versoesPorId, protecao, agora }) {
  const candidatos = [], poupados = [];
  const t = ts(agora);
  for (const s of streamVideos || []) {
    const uid = s?.uid;
    if (!uid) continue;
    const meta = s.meta || {};
    const versionId = typeof meta.version_id === 'string' && meta.version_id ? meta.version_id : null;
    const nome = meta.name || s.name || null;
    const base = { tipo: 'orfao', uid, nome, version_id: versionId, grupo: null, projeto: null, criado_em: s.created ?? null, minutos: (Number(s.duration) || 0) / 60 };
    const registrar = (lista, categoria, motivo) => lista.push({ ...base, categoria, motivo });

    const versaoDoMeta = versionId ? versoesPorId?.get(versionId) ?? null : null;
    // Portfólio primeiro: mesmo quando o vídeo está "em uso", o relatório mostra que é o portfólio que o protege.
    if (orfaoProtegido({ uid, versionId, nome, versaoDoMeta }, protecao)) { registrar(poupados, 'poupado_portfolio', 'ligado ao portfólio (versão, grupo ou nome)'); continue; }
    if (uidsDoBanco?.has(uid)) { poupados.push({ ...base, categoria: 'em_uso', motivo: 'uid registrado em video_versions' }); continue; }
    if (versaoDoMeta) { poupados.push({ ...base, grupo: grupoDe(versaoDoMeta), projeto: versaoDoMeta.project_id ?? null, categoria: 'em_uso', motivo: 'o version_id do vídeo ainda existe no banco' }); continue; }
    if (!versionId) { registrar(poupados, 'desconhecido', 'não foi enviado pelo Lulu (sem version_id no meta)'); continue; }
    const criado = ts(s.created);
    if (criado == null || t == null) { registrar(poupados, 'poupado_orfao_sem_criacao', 'sem data de criação válida'); continue; }
    if (t - criado <= JANELA_ORFAO_MS) { registrar(poupados, 'poupado_orfao_menos_24h', 'criado há 24 horas ou menos'); continue; }
    registrar(candidatos, 'orfao_elegivel', 'versão apagada do Lulu; a cópia ficou no Stream');
  }
  return { candidatos, poupados };
}

// ── Relatório ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Conta os itens por categoria (todas as categorias aparecem, mesmo com zero). */
export function contarPorCategoria(itens) {
  const c = Object.fromEntries(CATEGORIAS.map(k => [k, 0]));
  for (const i of itens || []) c[i.categoria] = (c[i.categoria] ?? 0) + 1;
  return c;
}

/** Limite de exclusões da rodada: padrão 150, sempre entre 1 e o teto de 300. */
export function limiteDaRodada(pedido) {
  const n = Math.floor(Number(pedido));
  if (!Number.isFinite(n) || n <= 0) return LIMITE_PADRAO;
  return Math.min(n, LIMITE_MAXIMO);
}

/** dry_run só é falso quando vem `false` explícito. Ausente, null, "false", 0 etc. = simulação. */
export const ehSimulacao = corpo => corpo?.dry_run !== false;

/** Recorta o texto de erro de rede/API para o log (sem segredo: a API do Stream não devolve o token). */
export const recortar = (texto, n = 200) => String(texto ?? '').replace(/\s+/g, ' ').slice(0, n);
