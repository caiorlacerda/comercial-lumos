import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBarraDeCarregamento } from '@/lib/progressoDeCarregamento';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDownCircle, ArrowUpCircle, FileUp, Link2, ListChecks, Loader2, Pencil, Plus, Search, Trash2, Upload, Wand2, X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { hojeLocalISO } from '@/lib/dataSemHora';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import Modal from '@/components/common/Modal';
import Select from '@/components/ui/Select';
import { MobileCardList, MobileCard } from '@/components/ui/MobileCards';
import { PERIODO_LABELS, intervaloDoPreset, type PeriodoPreset } from '@/lib/periodos';
import { buscarMovimentacoes } from '@/lib/movimentacoesConsulta';
import { parseCsvExtrato, parsePdfExtrato, type ResultadoExtrato } from '@/lib/extrato';
import { CATEGORIAS_MOV, ICP_OPTIONS, icpLabel, type Icp } from '@/lib/icp';
import { erroDeColunaIcp, montarMapaDeProjetos, patchDeVinculo, type DadosDoProjeto } from '@/lib/movimentacaoHeranca';
import ConciliacaoDrawer from '@/components/financeiro/ConciliacaoDrawer';
import StatusChip from '@/components/ui/StatusChip';
import { useConciliacaoDados } from '@/hooks/useConciliacaoDados';
import { AVISO_CONCILIACAO_INDISPONIVEL } from '@/lib/conciliacao';
import { restanteDaMov, sugerirConciliacoes, type Sugestao } from '@/lib/conciliacaoCore';
import RegrasCategorizacaoModal, { type SugestaoDeRegra } from '@/components/financeiro/RegrasCategorizacaoModal';
import { useConfirm } from '@/components/ui/useConfirm';
import {
  CATEGORIAS_DESPESA, OPCOES_CATEGORIA_DESPESA, erroDeColunaCategoriaDespesa, erroDeEstruturaAusente,
} from '@/lib/categoriaDespesa';

/**
 * MOVIMENTAÇÕES — o extrato vivo da produtora, no modelo do benchmark.
 * O extrato mensal do banco (CSV ou PDF do Cora) sobe por aqui e vira
 * lançamento com deduplicação automática: dá pra subir o mesmo mês duas
 * vezes, ou o CSV e o PDF juntos, sem duplicar nada. Filtro de período com
 * os presets do benchmark, KPIs do período e categorização inline.
 */

interface Movimentacao {
  id: string;
  data: string;
  descricao: string;
  tipo: 'credito' | 'debito';
  identificacao: string | null;
  valor: number;
  categoria: string | null;
  icp: Icp | null;
  project_id: string | null;
  origem: string;
  categoria_despesa: string | null;
  categoria_despesa_origem: string | null;
  projeto?: { name: string } | null;
}

const brl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const brData = (isoStr: string) => {
  const [y, m, d] = isoStr.split('-');
  return `${d}/${m}/${y.slice(2)}`;
};

// Categoria padronizada (Filme, Live, Digital, Lumos ADM). Se uma linha antiga trouxer outro valor, ele ainda
// aparece como opção da própria linha, mas os valores antigos não são mais oferecidos.
const opcoesCategoria = (atual?: string | null) => [
  { value: '', label: 'Sem categoria' },
  ...CATEGORIAS_MOV.map(c => ({ value: c, label: c })),
  ...(atual && !(CATEGORIAS_MOV as readonly string[]).includes(atual) ? [{ value: atual, label: atual }] : []),
];
const OPCOES_ICP = [{ value: '', label: 'Sem ICP' }, ...ICP_OPTIONS];
const TAMANHO_BLOCO_LOTE = 200;
const LIMPAR_DESPESA = '__sem_categoria';

export default function FinanceiroMovimentacoes() {
  const { profile, isAdmin } = useAuth();
  const toast = useToast();
  const [params] = useSearchParams();
  const [loading, setLoading] = useState(true);
  useBarraDeCarregamento(loading);
  const [movs, setMovs] = useState<Movimentacao[]>([]);
  const [projetos, setProjetos] = useState<{ id: string; name: string }[]>([]);
  const [indisponivel, setIndisponivel] = useState(false);
  // false enquanto a migration 2026121600 (coluna icp) não foi aplicada: a tela esconde o ICP e nunca o envia.
  const [icpDisponivel, setIcpDisponivel] = useState(true);
  const icpDisponivelRef = useRef(true);
  // Idem para a categoria de despesa (migration 2026123000) e para as regras (2026123001 e 2026123003).
  const [despesaDisponivel, setDespesaDisponivel] = useState(false);
  const despesaDisponivelRef = useRef(true);
  const [regrasDisponiveis, setRegrasDisponiveis] = useState(false);
  const [soSemDespesa, setSoSemDespesa] = useState(false);
  const [painelDeRegras, setPainelDeRegras] = useState<null | { sugestao: SugestaoDeRegra | null }>(null);
  const [aplicandoRegras, setAplicandoRegras] = useState(false);
  const { confirm: confirmar, dialog: dialogoConfirmar } = useConfirm();
  const [mapaProjetos, setMapaProjetos] = useState<Map<string, DadosDoProjeto>>(new Map());
  const [soPendentes, setSoPendentes] = useState(false);
  // Conciliação com Projetos (só admin: parcelas a receber são só do admin; sem a migration a tela segue sem ela).
  const conc = useConciliacaoDados(isAdmin);
  const concAtiva = conc.estado === 'pronta';
  const [filtroConc, setFiltroConc] = useState<'todas' | 'nao' | 'sim' | 'sugestao'>('todas');
  const [movAbertaId, setMovAbertaId] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [aplicando, setAplicando] = useState(false);

  // filtros
  const [preset, setPreset] = useState<PeriodoPreset>(() => {
    if (params.get('q')) return 'todo'; // vindo de Projetos ("Abrir em Movimentações"): o extrato inteiro, já buscado
    try { return (localStorage.getItem('lumos_mov_periodo') as PeriodoPreset) || 'este_mes'; } catch { return 'este_mes'; }
  });
  const [customIni, setCustomIni] = useState('');
  const [customFim, setCustomFim] = useState('');
  const [fluxo, setFluxo] = useState<'todas' | 'entradas' | 'saidas'>('todas');
  const [busca, setBusca] = useState(() => params.get('q') ?? '');

  // importação
  const [importando, setImportando] = useState<null | {
    filename: string; formato: 'csv' | 'pdf'; resultado: ResultadoExtrato;
    novas: number; duplicadas: number; gravando: boolean;
  }>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // lançamento manual / edição
  const [editando, setEditando] = useState<Partial<Movimentacao> | null>(null);

  const intervalo = useMemo(() => {
    if (preset === 'personalizado') return { inicio: customIni || null, fim: customFim || null };
    return intervaloDoPreset(preset);
  }, [preset, customIni, customFim]);

  const mudarPreset = (p: PeriodoPreset) => {
    setPreset(p);
    try { localStorage.setItem('lumos_mov_periodo', p); } catch { /* ok */ }
  };

  const load = useCallback(async () => {
    // Pagina de 1000 em 1000 (o PostgREST corta em 1000 por requisição, mesmo com .limit maior).
    // A ordem termina no id para a paginação ser estável; no resto, a mesma de antes (data e cadastro, mais novos primeiro).
    const consultar = (comIcp: boolean, comDespesa: boolean) => buscarMovimentacoes<Movimentacao>({
      inicio: intervalo.inicio,
      fim: intervalo.fim,
      campos: `id, data, descricao, tipo, identificacao, valor, categoria, ${comIcp ? 'icp, ' : ''}${comDespesa ? 'categoria_despesa, categoria_despesa_origem, ' : ''}project_id, origem, projeto:projects(name)`,
      ordem: [{ coluna: 'data', asc: false }, { coluna: 'created_at', asc: false }, { coluna: 'id', asc: false }],
    });
    let comIcp = icpDisponivelRef.current;
    let comDespesa = despesaDisponivelRef.current;
    let { data, error } = await consultar(comIcp, comDespesa);
    // Cada coluna que faltar (migration pendente) sai da consulta, uma por vez.
    while (error && ((comIcp && erroDeColunaIcp(error)) || (comDespesa && erroDeColunaCategoriaDespesa(error)))) {
      if (comDespesa && erroDeColunaCategoriaDespesa(error)) {
        despesaDisponivelRef.current = comDespesa = false;
      } else {
        // Migration 2026121600 ainda não aplicada neste ambiente: segue sem ICP.
        icpDisponivelRef.current = comIcp = false;
      }
      ({ data, error } = await consultar(comIcp, comDespesa));
    }
    if (error) { setIndisponivel(true); setLoading(false); return; }
    setIndisponivel(false);
    setIcpDisponivel(comIcp);
    setDespesaDisponivel(comDespesa);
    setMovs((data || []).map(m => ({
      ...m, icp: m.icp ?? null,
      categoria_despesa: m.categoria_despesa ?? null, categoria_despesa_origem: m.categoria_despesa_origem ?? null,
    })));
    setLoading(false);
  }, [intervalo.inicio, intervalo.fim]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    supabase.from('projects').select('id, name').order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => setProjetos(data || []));
    // Categoria e ICP que cada projeto "empresta" à movimentação ligada a ele (mesma regra do trigger no banco).
    supabase.from('projetos_financeiro').select('project_id, icp, created_at, categoria:categorias(nome)')
      .then(({ data }) => setMapaProjetos(montarMapaDeProjetos(data as never)));
  }, []);

  useEffect(() => {
    if (!despesaDisponivel) return;
    supabase.from('regras_categorizacao').select('id').limit(1)
      .then(({ error }) => setRegrasDisponiveis(!error));
  }, [despesaDisponivel]);

  // Trocar período, filtro ou busca zera a seleção: ninguém age em linha que saiu da tela.
  useEffect(() => { setSel(new Set()); }, [preset, customIni, customFim, fluxo, soPendentes, soSemDespesa, busca, filtroConc]);

  // Tudo que a lista filtra, menos o filtro de conciliação (que depende do que a conciliação calcula daqui).
  const baseFiltrada = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return movs.filter(mv => {
      if (fluxo === 'entradas' && mv.tipo !== 'credito') return false;
      if (fluxo === 'saidas' && mv.tipo !== 'debito') return false;
      if (soPendentes && mv.categoria != null) return false;
      if (soSemDespesa && despesaDisponivel && mv.categoria_despesa != null) return false;
      if (q && !`${mv.identificacao || ''} ${mv.descricao} ${mv.categoria || ''} ${mv.categoria_despesa || ''} ${icpDisponivel && mv.icp ? icpLabel(mv.icp) : ''} ${mv.projeto?.name || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [movs, fluxo, busca, soPendentes, soSemDespesa, despesaDisponivel, icpDisponivel]);

  // Situação de conciliação de cada linha visível: quanto falta, e as sugestões das que ainda não têm ligação nenhuma.
  const statusConc = useMemo(() => {
    const m = new Map<string, { n: number; restante: number; sugs: Sugestao[] }>();
    if (!concAtiva) return m;
    for (const mv of baseFiltrada) {
      const ligs = conc.porMov.get(mv.id) ?? [];
      const restante = restanteDaMov(mv, ligs.map(l => l.valor));
      const sugs = ligs.length === 0 && restante > 0
        ? sugerirConciliacoes({ ...mv, valor: mv.tipo === 'credito' ? restante : -restante }, mv.tipo === 'credito' ? conc.parcelas : conc.custos)
        : [];
      m.set(mv.id, { n: ligs.length, restante, sugs });
    }
    return m;
  }, [baseFiltrada, concAtiva, conc.porMov, conc.parcelas, conc.custos]);

  const situacaoConc = (id: string): 'sim' | 'parcial' | 'sugestao' | 'nenhuma' => {
    const st = statusConc.get(id);
    if (!st) return 'nenhuma';
    if (st.n > 0 && st.restante <= 0) return 'sim';
    if (st.n > 0) return 'parcial';
    return st.sugs.length > 0 ? 'sugestao' : 'nenhuma';
  };

  const filtradas = useMemo(() => {
    if (!concAtiva || filtroConc === 'todas') return baseFiltrada;
    return baseFiltrada.filter(mv => {
      const s = situacaoConc(mv.id);
      if (filtroConc === 'sim') return s === 'sim';
      if (filtroConc === 'sugestao') return s === 'sugestao';
      return s !== 'sim'; // não conciliadas: inclui as conciliadas só em parte
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseFiltrada, statusConc, filtroConc, concAtiva]);

  const qtdConciliadas = useMemo(
    () => baseFiltrada.filter(mv => situacaoConc(mv.id) === 'sim').length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFiltrada, statusConc],
  );

  // Pendentes de classificar no período (sem categoria), independente de fluxo e busca.
  const qtdPendentes = useMemo(() => movs.filter(mv => mv.categoria == null).length, [movs]);
  const qtdSemDespesa = useMemo(() => movs.filter(mv => mv.categoria_despesa == null).length, [movs]);

  const todasSelecionadas = filtradas.length > 0 && filtradas.every(mv => sel.has(mv.id));
  const algumaSelecionada = sel.size > 0;

  const kpis = useMemo(() => {
    const entradas = movs.filter(mv => mv.tipo === 'credito').reduce((s, mv) => s + Number(mv.valor), 0);
    const saidas = movs.filter(mv => mv.tipo === 'debito').reduce((s, mv) => s + Number(mv.valor), 0);
    return { entradas, saidas: Math.abs(saidas), resultado: entradas + saidas };
  }, [movs]);

  // ── Importação do extrato ────────────────────────────────────────────────
  const receberArquivo = async (file: File) => {
    const formato: 'csv' | 'pdf' = file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'csv';
    try {
      const resultado = formato === 'pdf'
        ? await parsePdfExtrato(await file.arrayBuffer())
        : parseCsvExtrato(await file.text());
      if (resultado.linhas.length === 0) {
        toast.error('Não achei movimentações nesse arquivo. É o extrato do banco (CSV ou PDF)?');
        return;
      }
      // Confere contra o que já existe pra mostrar o resumo antes de gravar.
      const hashes = resultado.linhas.map(l => l.hash);
      const { data: existentes } = await supabase.from('bank_transactions')
        .select('hash_dedup').in('hash_dedup', hashes);
      const jaTem = new Set((existentes || []).map(e => e.hash_dedup));
      const novas = resultado.linhas.filter(l => !jaTem.has(l.hash)).length;
      setImportando({
        filename: file.name, formato, resultado,
        novas, duplicadas: resultado.linhas.length - novas, gravando: false,
      });
    } catch (err) {
      console.error(err);
      toast.error('Não consegui ler o arquivo. Confere se é o extrato original do banco.');
    }
  };

  const confirmarImport = async () => {
    if (!importando || importando.gravando) return;
    setImportando({ ...importando, gravando: true });
    const { resultado, filename, formato, novas, duplicadas } = importando;

    const { data: imp, error: impErr } = await supabase.from('bank_imports').insert({
      filename, formato,
      periodo: resultado.periodo,
      saldo_inicial: resultado.saldoInicial,
      saldo_final: resultado.saldoFinal,
      novas, duplicadas,
      created_by: profile?.id || null,
    }).select('id').single();
    if (impErr || !imp) {
      setImportando(null);
      toast.error(`Erro ao registrar a importação: ${impErr?.message}`);
      return;
    }

    // upsert ignorando os hashes que já existem: reimportar nunca duplica
    const linhas = resultado.linhas.map(l => ({
      data: l.data, descricao: l.descricao, tipo: l.tipo,
      identificacao: l.identificacao, valor: l.valor,
      hash_dedup: l.hash, import_id: imp.id, origem: 'extrato',
      created_by: profile?.id || null,
    }));
    const { error } = await supabase.from('bank_transactions')
      .upsert(linhas, { onConflict: 'hash_dedup', ignoreDuplicates: true });
    setImportando(null);
    if (error) { toast.error(`Erro ao gravar: ${error.message}`); return; }
    // Regras só nas linhas desta importação. Sem a migration (função ausente), a importação segue normal.
    let categorizadas = 0;
    const regras = await supabase.rpc('aplicar_regras_categorizacao', { p_import_id: imp.id });
    if (!regras.error) categorizadas = Number(regras.data) || 0;
    else if (!erroDeEstruturaAusente(regras.error)) toast.warning(`Extrato importado, mas as regras não rodaram: ${regras.error.message}`);
    const textoRegras = categorizadas ? ` ${categorizadas} categorizada${categorizadas === 1 ? '' : 's'} pelas regras.` : '';
    toast.success(`Extrato importado ✓ ${novas} nova${novas === 1 ? '' : 's'}, ${duplicadas} já existia${duplicadas === 1 ? '' : 'm'}.${textoRegras}`);
    load();
  };

  const aplicarRegras = async () => {
    if (aplicandoRegras) return;
    const args = { p_import_id: null, p_inicio: intervalo.inicio, p_fim: intervalo.fim };
    setAplicandoRegras(true);
    try {
      const previa = await supabase.rpc('previa_regras_categorizacao', args);
      if (previa.error) {
        toast.error(erroDeEstruturaAusente(previa.error)
          ? 'As regras ainda não estão disponíveis: falta aplicar a migration 2026123003.'
          : `Erro ao conferir as regras: ${previa.error.message}`);
        return;
      }
      const n = Number(previa.data) || 0;
      if (n === 0) { toast.warning('Nenhuma movimentação sem categoria casa com as regras neste período.'); return; }
      const onde = intervalo.inicio || intervalo.fim ? 'no período filtrado' : 'em todo o extrato';
      const ok = await confirmar({
        title: 'Aplicar regras',
        message: `${n} movimentaç${n === 1 ? 'ão' : 'ões'} ${onde} ${n === 1 ? 'será preenchida' : 'serão preenchidas'}. O que já está preenchido não muda.`,
        confirmLabel: 'Aplicar',
      });
      if (!ok) return;
      const { data, error } = await supabase.rpc('aplicar_regras_categorizacao', args);
      if (error) { toast.error(`Erro ao aplicar as regras: ${error.message}`); return; }
      toast.success(`${data} movimentaç${data === 1 ? 'ão atualizada' : 'ões atualizadas'} pelas regras ✓`);
      load();
    } finally {
      setAplicandoRegras(false);
    }
  };

  // ── Edição inline ────────────────────────────────────────────────────────
  // Sem a coluna icp (migration pendente) o ICP nunca vai no update/insert.
  const semIcpSeIndisponivel = (patch: Record<string, unknown>) => {
    if (icpDisponivel) return patch;
    const { icp: _icp, ...resto } = patch;
    return resto;
  };

  // Tudo que vem da tela é 'manual': as regras nunca passam por cima.
  const patchDeDespesa = (valor: string | null) => ({ categoria_despesa: valor, categoria_despesa_origem: 'manual' });

  const atualizar = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await supabase.from('bank_transactions')
      .update({ ...semIcpSeIndisponivel(patch), updated_at: new Date().toISOString() }).eq('id', id);
    if (error) toast.error(`Erro: ${error.message}`);
    else load();
  };

  // Vincular (ou desvincular) projeto: leva categoria e ICP do projeto, só o que ele tem.
  const patchDoProjeto = (projectId: string | null) => {
    const r = patchDeVinculo(projectId, mapaProjetos, icpDisponivel);
    if (r.avisar) toast.warning('Projeto sem categoria/ICP em Projetos; classifique manualmente.');
    return r.patch;
  };

  // ── Ações em lote (desktop) ──────────────────────────────────────────────
  const alternarSelecao = (id: string) => setSel(prev => {
    const novo = new Set(prev);
    if (novo.has(id)) novo.delete(id); else novo.add(id);
    return novo;
  });
  const alternarTodas = () => setSel(todasSelecionadas ? new Set() : new Set(filtradas.map(mv => mv.id)));

  const aplicarLote = async (patchBase: Record<string, unknown>) => {
    const ids = [...sel];
    if (ids.length === 0 || aplicando) return;
    const patch = { ...semIcpSeIndisponivel(patchBase), updated_at: new Date().toISOString() };
    setAplicando(true);
    let feitas = 0;
    let erroMsg: string | null = null;
    for (let i = 0; i < ids.length; i += TAMANHO_BLOCO_LOTE) {
      const bloco = ids.slice(i, i + TAMANHO_BLOCO_LOTE);
      const { error } = await supabase.from('bank_transactions').update(patch).in('id', bloco);
      if (error) { erroMsg = error.message; break; }
      feitas += bloco.length;
    }
    setAplicando(false);
    if (erroMsg) {
      toast.error(`Atualizei ${feitas} de ${ids.length} movimentações. Erro: ${erroMsg}`);
    } else {
      toast.success(`${feitas} movimentaç${feitas === 1 ? 'ão atualizada' : 'ões atualizadas'} ✓`);
      setSel(new Set());
    }
    load();
  };

  const marcarLumosAdm = () => {
    const comProjeto = movs.filter(mv => sel.has(mv.id) && mv.project_id).length;
    if (comProjeto > 0 && !confirm(`${comProjeto} das selecionadas estão ligadas a projeto. Marcar como Lumos ADM remove o vínculo com o projeto e limpa o ICP. Continuar?`)) return;
    aplicarLote({ categoria: 'Lumos ADM', icp: null, project_id: null });
  };

  const excluir = async (mv: Movimentacao) => {
    const nLigacoes = conc.porMov.get(mv.id)?.length ?? 0;
    const aviso = nLigacoes > 0
      ? `Esta movimentação está conciliada com ${nLigacoes} ${nLigacoes === 1 ? 'item' : 'itens'}; a ligação será removida.\n\n`
      : '';
    if (!confirm(`${aviso}Excluir o lançamento de ${brl(Number(mv.valor))} (${mv.identificacao || mv.descricao})?`)) return;
    const { error } = await supabase.from('bank_transactions').delete().eq('id', mv.id);
    if (error) toast.error('Não foi possível excluir.');
    else { load(); if (nLigacoes > 0) conc.recarregar(); }
  };

  // Conciliação: vincular a movimentação ao projeto do item (leva categoria/ICP que o projeto tem; nunca apaga).
  const vincularMovAoProjeto = async (movId: string, projectId: string): Promise<boolean> => {
    const { error } = await supabase.from('bank_transactions')
      .update({ ...patchDoProjeto(projectId), updated_at: new Date().toISOString() }).eq('id', movId);
    if (error) return false;
    load();
    return true;
  };
  const movAberta = movAbertaId ? movs.find(mv => mv.id === movAbertaId) ?? null : null;

  // Chip da coluna "Conciliação": abre o drawer.
  const chipConciliacao = (mv: Movimentacao) => {
    if (!concAtiva) return null;
    const st = statusConc.get(mv.id);
    const situacao = situacaoConc(mv.id);
    const rotulo = situacao === 'sim' ? `Conciliada${st && st.n > 1 ? ` · ${st.n}` : ''}`
      : situacao === 'parcial' ? 'Parcial'
      : situacao === 'sugestao' ? `${st!.sugs.length} sugest${st!.sugs.length === 1 ? 'ão' : 'ões'}`
      : '—';
    const tom = situacao === 'sim' ? 'ok' : situacao === 'parcial' ? 'warn' : situacao === 'sugestao' ? 'info' : 'neutral';
    return (
      <button onClick={() => setMovAbertaId(mv.id)} className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-lumos-yellow"
        title="Conciliar com Projetos" aria-label={`Conciliação: ${rotulo}`}>
        <StatusChip tone={tom} className="cursor-pointer hover:brightness-110">{rotulo}</StatusChip>
      </button>
    );
  };

  const salvarManual = async () => {
    if (!editando) return;
    if (!editando.data || !editando.valor || !editando.identificacao?.trim()) {
      toast.error('Preencha data, descrição e valor.');
      return;
    }
    const valorNum = typeof editando.valor === 'string'
      ? Number((editando.valor as string).replace(/\./g, '').replace(',', '.'))
      : Number(editando.valor);
    if (!Number.isFinite(valorNum) || valorNum === 0) {
      toast.error('Valor inválido.');
      return;
    }
    const despesaAntes = editando.id ? movs.find(mv => mv.id === editando.id)?.categoria_despesa ?? null : null;
    const despesaDepois = editando.categoria_despesa || null;
    const payload = {
      ...(despesaDisponivel && despesaDepois !== despesaAntes ? patchDeDespesa(despesaDepois) : {}),
      data: editando.data,
      descricao: editando.descricao?.trim() || 'Lançamento manual',
      tipo: valorNum >= 0 ? 'credito' : 'debito',
      identificacao: editando.identificacao.trim(),
      valor: valorNum,
      categoria: editando.categoria || null,
      ...(icpDisponivel ? { icp: editando.icp || null } : {}),
      project_id: editando.project_id || null,
    };
    // Editar não muda a origem nem quem criou: uma linha importada do extrato continua 'extrato'.
    // Só o lançamento NOVO nasce como 'manual', com o autor.
    const { error } = editando.id
      ? await supabase.from('bank_transactions').update(payload).eq('id', editando.id)
      : await supabase.from('bank_transactions').insert({ ...payload, origem: 'manual', created_by: profile?.id || null });
    if (error) { toast.error(`Erro ao salvar: ${error.message}`); return; }
    setEditando(null);
    toast.success('Lançamento salvo ✓');
    load();
  };

  const CHIPS: { id: typeof fluxo; label: string }[] = [
    { id: 'todas', label: 'Todas' },
    { id: 'entradas', label: 'Entradas' },
    { id: 'saidas', label: 'Saídas' },
  ];
  const classeChip = (ativo: boolean) => clsx('chip-lumos px-3 h-8 rounded-full text-[11px] font-black uppercase tracking-wider border transition-colors',
    ativo
      ? 'bg-lumos-yellow/15 text-lumos-yellow border-lumos-yellow/40'
      : 'text-lumos-text-secondary border-lumos-border hover:text-lumos-text-primary');

  return (
    <div className="space-y-5 font-work-sans">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-lumos-text-primary tracking-tight">Movimentações</h1>
          <p className="text-lumos-text-secondary text-sm">O extrato da Lumos dentro do app, importado direto do banco.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept=".csv,.pdf" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) receberArquivo(f); e.target.value = ''; }} />
          <button onClick={() => fileRef.current?.click()} className="btn-primary h-10 px-4 flex items-center gap-2 text-xs">
            <Upload className="w-4 h-4" /> Importar extrato
          </button>
          <button onClick={() => setEditando({ data: hojeLocalISO() })}
            className="btn-secondary h-10 px-4 flex items-center gap-2 text-xs">
            <Plus className="w-4 h-4" /> Novo lançamento
          </button>
          {regrasDisponiveis && (
            <>
              <button onClick={aplicarRegras} disabled={aplicandoRegras}
                className="btn-secondary h-10 px-4 flex items-center gap-2 text-xs disabled:opacity-60">
                {aplicandoRegras ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />} Aplicar regras
              </button>
              <button onClick={() => setPainelDeRegras({ sugestao: null })}
                className="btn-secondary h-10 px-4 flex items-center gap-2 text-xs">
                <ListChecks className="w-4 h-4" /> Regras
              </button>
            </>
          )}
        </div>
      </div>

      {!loading && !indisponivel && !icpDisponivel && (
        <p className="text-[11px] text-lumos-text-secondary">
          ICP indisponível: a migration 2026121600 ainda não foi aplicada neste ambiente.
        </p>
      )}

      {!loading && !indisponivel && isAdmin && conc.estado === 'indisponivel' && (
        <p className="text-[11px] text-lumos-text-secondary">{AVISO_CONCILIACAO_INDISPONIVEL}</p>
      )}

      {/* KPIs do período */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="card p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary flex items-center gap-1.5">
            <ArrowDownCircle className="w-3.5 h-3.5 text-green-500" /> Entradas
          </p>
          <p className="text-2xl font-black text-green-500 tabular-nums mt-1">{brl(kpis.entradas)}</p>
        </div>
        <div className="card p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary flex items-center gap-1.5">
            <ArrowUpCircle className="w-3.5 h-3.5 text-red-500" /> Saídas
          </p>
          <p className="text-2xl font-black text-red-500 tabular-nums mt-1">{brl(kpis.saidas)}</p>
        </div>
        <div className="card p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">Resultado</p>
          <p className={clsx('text-2xl font-black tabular-nums mt-1', kpis.resultado >= 0 ? 'text-lumos-text-primary' : 'text-red-500')}>
            {brl(kpis.resultado)}
          </p>
        </div>
      </div>

      {concAtiva && !loading && !indisponivel && baseFiltrada.length > 0 && (
        <p className="text-[11px] text-lumos-text-secondary flex items-center gap-1.5" data-testid="kpi-conciliadas">
          <Link2 className="w-3 h-3" />
          {qtdConciliadas} de {baseFiltrada.length} movimentaç{baseFiltrada.length === 1 ? 'ão conciliada' : 'ões conciliadas'} com Projetos neste filtro
        </p>
      )}

      {/* Filtros: período no modelo do benchmark + fluxo + busca */}
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="w-44">
          <Select value={preset} onChange={v => mudarPreset(v as PeriodoPreset)} className="input-lumos h-9 w-full text-xs"
            options={(Object.keys(PERIODO_LABELS) as PeriodoPreset[]).map(p => ({ value: p, label: PERIODO_LABELS[p] }))} />
        </div>
        {preset === 'personalizado' && (
          <div className="flex items-center gap-1.5">
            <input type="date" value={customIni} onChange={e => setCustomIni(e.target.value)} className="input-lumos h-9 text-xs" />
            <span className="text-xs text-lumos-text-secondary">até</span>
            <input type="date" value={customFim} onChange={e => setCustomFim(e.target.value)} className="input-lumos h-9 text-xs" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {CHIPS.map(c => (
            <button key={c.id} onClick={() => setFluxo(c.id)} aria-pressed={fluxo === c.id} className={classeChip(fluxo === c.id)}>
              {c.label}
            </button>
          ))}
          <span className="w-px h-5 bg-lumos-border mx-1" aria-hidden />
          <button onClick={() => setSoPendentes(v => !v)} aria-pressed={soPendentes} className={classeChip(soPendentes)}
            title="Só as movimentações sem categoria">
            Pendentes ({qtdPendentes})
          </button>
          {despesaDisponivel && (
            <button onClick={() => setSoSemDespesa(v => !v)} aria-pressed={soSemDespesa} className={classeChip(soSemDespesa)}
              title="Só as movimentações sem categoria de despesa">
              Sem categoria de despesa ({qtdSemDespesa})
            </button>
          )}
          {concAtiva && (
            <>
              <span className="w-px h-5 bg-lumos-border mx-1" aria-hidden />
              {([['todas', 'Conciliação: todas'], ['nao', 'Não conciliadas'], ['sim', 'Conciliadas'], ['sugestao', 'Com sugestão']] as const).map(([id, rotulo]) => (
                <button key={id} onClick={() => setFiltroConc(id)} aria-pressed={filtroConc === id} className={classeChip(filtroConc === id)}>
                  {rotulo}
                </button>
              ))}
            </>
          )}
        </div>
        <div className="relative ml-auto">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-lumos-text-secondary pointer-events-none" />
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar…"
            className="input-lumos pl-9 h-9 w-full sm:w-56 text-xs" />
        </div>
      </div>

      {loading ? (
        <EsqueletoItens n={4} />
      ) : indisponivel ? (
        <div className="card p-10 text-center space-y-2">
          <p className="text-sm font-bold text-lumos-text-primary">Movimentações ainda não ativadas</p>
          <p className="text-xs text-lumos-text-secondary">Falta rodar a migration da reforma do financeiro no Supabase.</p>
        </div>
      ) : filtradas.length === 0 ? (
        <div className="card p-10 text-center space-y-2">
          <FileUp className="w-8 h-8 text-lumos-text-secondary mx-auto" />
          <p className="text-sm font-bold text-lumos-text-primary">
            {soPendentes ? 'Nenhuma movimentação pendente de classificar neste período.' : 'Nenhuma movimentação neste período.'}
          </p>
          <p className="text-xs text-lumos-text-secondary max-w-md mx-auto">
            Suba o extrato mensal do banco (CSV ou PDF) no botão Importar extrato: os lançamentos entram sozinhos,
            sem duplicar nada mesmo se o mesmo arquivo subir duas vezes.
          </p>
        </div>
      ) : (
        <>
          {/* Barra de ação em lote (desktop) */}
          {algumaSelecionada && (
            <div className="card p-3 hidden lg:flex flex-wrap items-center gap-2 sticky top-2 z-20 border-lumos-yellow/40 shadow-lg">
              <span className="text-xs font-black uppercase tracking-wider text-lumos-yellow mr-1">
                {sel.size} selecionada{sel.size === 1 ? '' : 's'}
              </span>
              <button onClick={marcarLumosAdm} disabled={aplicando} className="btn-secondary h-9 px-3 text-xs disabled:opacity-60">
                Marcar como Lumos ADM
              </button>
              <div className="w-52">
                <Select value="" onChange={v => { if (v) aplicarLote(patchDoProjeto(v)); }} disabled={aplicando} searchable
                  searchPlaceholder="Buscar projeto…" className="input-lumos h-9 w-full text-xs" placeholder="Vincular a projeto…"
                  options={projetos.map(pr => ({ value: pr.id, label: pr.name }))} />
              </div>
              <div className="w-44">
                <Select value="" onChange={v => { if (v) aplicarLote({ categoria: v }); }} disabled={aplicando}
                  className="input-lumos h-9 w-full text-xs" placeholder="Definir categoria…"
                  options={CATEGORIAS_MOV.map(c => ({ value: c, label: c }))} />
              </div>
              {despesaDisponivel && (
                <div className="w-64">
                  <Select value="" onChange={v => { if (v) aplicarLote(patchDeDespesa(v === LIMPAR_DESPESA ? null : v)); }} disabled={aplicando}
                    className="input-lumos h-9 w-full text-xs" placeholder="Definir categoria de despesa…"
                    options={[{ value: LIMPAR_DESPESA, label: 'Sem categoria' }, ...CATEGORIAS_DESPESA.map(c => ({ value: c, label: c }))]} />
                </div>
              )}
              {icpDisponivel && (
                <div className="w-40">
                  <Select value="" onChange={v => { if (v) aplicarLote({ icp: v }); }} disabled={aplicando}
                    className="input-lumos h-9 w-full text-xs" placeholder="Definir ICP…" options={ICP_OPTIONS} />
                </div>
              )}
              {aplicando && <Loader2 className="w-4 h-4 animate-spin text-lumos-text-secondary" />}
              <button onClick={() => setSel(new Set())} disabled={aplicando}
                className="ml-auto text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary">
                Limpar seleção
              </button>
            </div>
          )}

          {/* Desktop */}
          <div className="card overflow-hidden hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-lumos-bg/40 border-b border-lumos-border">
                  <tr className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">
                    <th className="pl-4 pr-1 py-3 w-8">
                      <input type="checkbox" checked={todasSelecionadas} onChange={alternarTodas}
                        ref={el => { if (el) el.indeterminate = algumaSelecionada && !todasSelecionadas; }}
                        aria-label="Selecionar todas as movimentações visíveis" className="accent-lumos-yellow cursor-pointer" />
                    </th>
                    <th className="px-4 py-3">Data</th>
                    <th className="px-4 py-3">Contraparte</th>
                    <th className="px-4 py-3">Transação</th>
                    <th className="px-4 py-3">Categoria</th>
                    {despesaDisponivel && <th className="px-2 py-3 w-40">Categoria de despesa</th>}
                    {icpDisponivel && <th className="px-4 py-3">ICP</th>}
                    <th className="px-4 py-3">Projeto</th>
                    {concAtiva && <th className="px-4 py-3">Conciliação</th>}
                    <th className="px-4 py-3 text-right">Valor</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-lumos-border/50">
                  {filtradas.map(mv => (
                    <tr key={mv.id} className={clsx('hover:bg-lumos-text-secondary/[0.03] transition-colors', sel.has(mv.id) && 'bg-lumos-yellow/[0.06]')}>
                      <td className="pl-4 pr-1 py-2">
                        <input type="checkbox" checked={sel.has(mv.id)} onChange={() => alternarSelecao(mv.id)}
                          aria-label={`Selecionar ${mv.identificacao || mv.descricao}`} className="accent-lumos-yellow cursor-pointer" />
                      </td>
                      <td className="px-4 py-2 text-xs text-lumos-text-secondary whitespace-nowrap">{brData(mv.data)}</td>
                      <td className="px-4 py-2">
                        <span className="text-xs font-bold text-lumos-text-primary block max-w-[240px] truncate" title={mv.identificacao || ''}>
                          {mv.identificacao || '—'}
                        </span>
                        {mv.origem === 'manual' && <span className="text-[9px] font-black uppercase text-lumos-text-secondary">manual</span>}
                      </td>
                      <td className="px-4 py-2 text-[11px] text-lumos-text-secondary whitespace-nowrap">{mv.descricao}</td>
                      <td className="px-4 py-2">
                        <Select value={mv.categoria || ''} onChange={v => atualizar(mv.id, { categoria: v || null })}
                          className="input-lumos h-8 w-40 text-[11px]" placeholder="Sem categoria"
                          options={opcoesCategoria(mv.categoria)} />
                      </td>
                      {despesaDisponivel && (
                        <td className="px-2 py-2">
                          <div className="w-44">
                            <Select value={mv.categoria_despesa || ''} onChange={v => atualizar(mv.id, patchDeDespesa(v || null))}
                              className="input-lumos h-8 w-full text-[11px]" placeholder="Sem categoria" ariaLabel="Categoria de despesa"
                              options={OPCOES_CATEGORIA_DESPESA} />
                          </div>
                          {mv.categoria_despesa_origem === 'regra' && (
                            <span className="text-[9px] font-black uppercase text-lumos-text-secondary">por regra</span>
                          )}
                        </td>
                      )}
                      {icpDisponivel && (
                        <td className="px-4 py-2">
                          <Select value={mv.icp || ''} onChange={v => atualizar(mv.id, { icp: v || null })}
                            className="input-lumos h-8 w-28 text-[11px]" placeholder="Sem ICP" options={OPCOES_ICP} />
                        </td>
                      )}
                      <td className="px-4 py-2">
                        <Select value={mv.project_id || ''} onChange={v => atualizar(mv.id, patchDoProjeto(v || null))}
                          className="input-lumos h-8 w-44 text-[11px]" placeholder="Sem projeto" searchable searchPlaceholder="Buscar projeto…"
                          options={[{ value: '', label: 'Sem projeto' }, ...projetos.map(pr => ({ value: pr.id, label: pr.name }))]} />
                      </td>
                      {concAtiva && <td className="px-4 py-2">{chipConciliacao(mv)}</td>}
                      <td className={clsx('px-4 py-2 text-right text-sm font-black tabular-nums whitespace-nowrap',
                        mv.tipo === 'credito' ? 'text-green-500' : 'text-red-500')}>
                        {brl(Number(mv.valor))}
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-end gap-1">
                          {regrasDisponiveis && mv.identificacao && (
                            <button onClick={() => setPainelDeRegras({ sugestao: {
                              contraparte: mv.identificacao!, sentido: Number(mv.valor) > 0 ? 'entrada' : 'saida',
                              categoria_despesa: mv.categoria_despesa,
                            } })}
                              className="p-1.5 text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/10 rounded-full" title="Criar regra a partir desta">
                              <Wand2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {mv.origem === 'manual' && (
                            <button onClick={() => setEditando(mv)}
                              className="p-1.5 text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/10 rounded-full" title="Editar">
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button onClick={() => excluir(mv)}
                            className="p-1.5 text-lumos-text-secondary hover:text-red-500 hover:bg-red-500/10 rounded-full" title="Excluir">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile */}
          <div className="lg:hidden">
            <MobileCardList>
              {filtradas.map(mv => (
                <MobileCard key={mv.id}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-lumos-text-primary truncate text-[13px]">{mv.identificacao || mv.descricao}</span>
                    <span className={clsx('text-sm font-black tabular-nums flex-shrink-0',
                      mv.tipo === 'credito' ? 'text-green-500' : 'text-red-500')}>
                      {brl(Number(mv.valor))}
                    </span>
                  </div>
                  <div className="text-[11px] text-lumos-text-secondary truncate mt-0.5">
                    {brData(mv.data)} · {mv.descricao}{mv.categoria ? ` · ${mv.categoria}` : ''}{icpDisponivel && mv.icp ? ` · ${icpLabel(mv.icp)}` : ''}{mv.projeto?.name ? ` · ${mv.projeto.name}` : ''}
                  </div>
                  {despesaDisponivel && (
                    <div className="text-[11px] text-lumos-text-secondary truncate mt-0.5">
                      Despesa: {mv.categoria_despesa || 'sem categoria'}
                    </div>
                  )}
                  {concAtiva && <div className="mt-1.5">{chipConciliacao(mv)}</div>}
                </MobileCard>
              ))}
            </MobileCardList>
          </div>
          <p className="text-[10.5px] text-lumos-text-secondary">
            {filtradas.length} lançamento{filtradas.length === 1 ? '' : 's'} no período.
          </p>
        </>
      )}

      {dialogoConfirmar}

      {painelDeRegras && (
        <RegrasCategorizacaoModal
          onClose={() => setPainelDeRegras(null)}
          projetos={projetos}
          movs={movs}
          sugestao={painelDeRegras.sugestao}
          profileId={profile?.id ?? null}
        />
      )}

      {concAtiva && (
        <ConciliacaoDrawer
          mov={movAberta}
          dados={conc}
          projetos={projetos}
          profileId={profile?.id ?? null}
          onClose={() => setMovAbertaId(null)}
          onVincular={vincularMovAoProjeto}
          onMudou={() => conc.recarregar()}
        />
      )}

      {/* Modal de importação: preview antes de gravar */}
      {importando && (
        <Modal isOpen onClose={() => !importando.gravando && setImportando(null)} title="Importar extrato" maxWidth="max-w-md">
          <div className="space-y-4">
            <p className="text-sm font-bold text-lumos-text-primary flex items-center gap-2">
              <FileUp className="w-4 h-4 text-lumos-yellow flex-shrink-0" /> {importando.filename}
            </p>
            <div className="rounded-lumos border border-lumos-border p-4 space-y-2 text-sm">
              {importando.resultado.periodo && (
                <div className="flex justify-between"><span className="text-lumos-text-secondary">Período</span><span className="font-bold">{importando.resultado.periodo}</span></div>
              )}
              <div className="flex justify-between"><span className="text-lumos-text-secondary">Movimentações no arquivo</span><span className="font-bold">{importando.resultado.linhas.length}</span></div>
              <div className="flex justify-between"><span className="text-lumos-text-secondary">Novas (vão entrar)</span><span className="font-bold text-green-500">{importando.novas}</span></div>
              <div className="flex justify-between"><span className="text-lumos-text-secondary">Já existiam (ignoradas)</span><span className="font-bold">{importando.duplicadas}</span></div>
              {importando.resultado.saldoFinal != null && (
                <div className="flex justify-between border-t border-lumos-border pt-2">
                  <span className="text-lumos-text-secondary">Saldo final do extrato</span>
                  <span className="font-black text-lumos-text-primary">{brl(importando.resultado.saldoFinal)}</span>
                </div>
              )}
            </div>
            <div className="flex gap-3">
              <button onClick={() => setImportando(null)} disabled={importando.gravando} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={confirmarImport} disabled={importando.gravando || importando.novas === 0}
                className="btn-primary flex-1 disabled:opacity-60 flex items-center justify-center gap-2">
                {importando.gravando ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {importando.novas === 0 ? 'Nada novo pra importar' : `Importar ${importando.novas}`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Lançamento manual */}
      {editando && (
        <Modal isOpen onClose={() => setEditando(null)} title={editando.id ? 'Editar lançamento' : 'Novo lançamento'} maxWidth="max-w-md">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Data *</label>
                <input type="date" value={editando.data || ''} onChange={e => setEditando({ ...editando, data: e.target.value })}
                  className="input-lumos w-full h-10 text-sm" />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Valor (R$) *</label>
                <input value={typeof editando.valor === 'number' ? String(editando.valor).replace('.', ',') : (editando.valor ?? '')} inputMode="decimal" placeholder="-500,00 saída · 500,00 entrada"
                  onChange={e => setEditando({ ...editando, valor: e.target.value as unknown as number })}
                  className="input-lumos w-full h-10 text-sm" />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Descrição / contraparte *</label>
              <input value={editando.identificacao || ''} onChange={e => setEditando({ ...editando, identificacao: e.target.value })}
                placeholder="Ex: Freela de edição, recebimento do cliente X…" className="input-lumos w-full h-10 text-sm" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Projeto</label>
              <Select value={editando.project_id || ''} onChange={v => setEditando({ ...editando, ...(patchDoProjeto(v || null) as Partial<Movimentacao>) })}
                className="input-lumos w-full h-10 text-sm" placeholder="Sem projeto" searchable searchPlaceholder="Buscar projeto…"
                options={[{ value: '', label: 'Sem projeto' }, ...projetos.map(pr => ({ value: pr.id, label: pr.name }))]} />
            </div>
            <div className={clsx('grid gap-3', icpDisponivel ? 'grid-cols-2' : 'grid-cols-1')}>
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Categoria</label>
                <Select value={editando.categoria || ''} onChange={v => setEditando({ ...editando, categoria: v || null })}
                  className="input-lumos w-full h-10 text-sm" placeholder="Sem categoria"
                  options={opcoesCategoria(editando.categoria)} />
              </div>
              {icpDisponivel && (
                <div className="space-y-1">
                  <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">ICP</label>
                  <Select value={editando.icp || ''} onChange={v => setEditando({ ...editando, icp: (v || null) as Icp | null })}
                    className="input-lumos w-full h-10 text-sm" placeholder="Sem ICP" options={OPCOES_ICP} />
                </div>
              )}
            </div>
            {despesaDisponivel && (
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-lumos-text-secondary tracking-wider block">Categoria de despesa</label>
                <Select value={editando.categoria_despesa || ''} onChange={v => setEditando({ ...editando, categoria_despesa: v || null })}
                  className="input-lumos w-full h-10 text-sm" placeholder="Sem categoria" options={OPCOES_CATEGORIA_DESPESA} />
              </div>
            )}
            <p className="text-[11px] text-lumos-text-secondary flex items-start gap-1.5">
              <X className="w-3 h-3 mt-0.5 flex-shrink-0 opacity-0" />
              Valor negativo é saída, positivo é entrada.
            </p>
            <div className="flex gap-3 pt-1">
              <button onClick={() => setEditando(null)} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={salvarManual} className="btn-primary flex-1">Salvar</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
