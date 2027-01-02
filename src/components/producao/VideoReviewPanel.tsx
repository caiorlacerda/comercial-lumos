import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import { haQuanto, textoEnvio } from '@/lib/dataEnvio';
import { createPortal } from 'react-dom';
import { Ban, Lock, Film, ExternalLink, Check, AlertTriangle, RotateCcw, CircleCheckBig, Clock, Link2, Copy, Droplet, DownloadCloud, MessageSquare, FolderUp, RefreshCw, ChevronDown, Pencil, Layers, Scissors, Upload, Play, Trash2, Search, MoreHorizontal, Send, UserCheck, Users, LayoutGrid, List, Loader2, Folder, FolderPlus, FolderInput, ChevronRight, Star } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import InternalReviewModal from './InternalReviewModal';
import EscolherTarefaDosVideos from './EscolherTarefaDosVideos';
import { juntarPerguntas, videosSemTarefaDoEnvio, FOLGA_DO_RELOGIO_MS, type EnvioFeito, type VideoSemTarefa } from '@/lib/tarefaDoUpload';
import SeloPortfolio from '@/components/portfolio/SeloPortfolio';
import PromoverPortfolioModal, { type AlvoDoPortfolio } from '@/components/portfolio/PromoverPortfolioModal';
import IndicadorDeAcessos from '@/components/producao/IndicadorDeAcessos';
import { agruparPorVideo, type LinhaDeAcesso } from '@/lib/acessosDaRevisao';
import { portfolioDasVersoes, removerDoPortfolio, type PortfolioRow } from '@/lib/portfolioDados';
import { urlDoVideo } from '@/lib/portfolio';
import { useConfirm, usePrompt } from '@/components/ui/useConfirm';
import { usePastasDeEntregas } from '@/hooks/usePastasDeEntregas';
import { ARRASTE_DE_ENTREGA, agruparPorMes, nomeDePasta, separarPorPasta, type PastaDeEntregas } from '@/lib/pastasDeEntregas';
import Select from '@/components/ui/Select';
import SeletorMes from '@/components/common/SeletorMes';
import { chaveMes } from '@/lib/filtroMes';
import { type ReviewStatus, STATUS_UI, taskStatusToVideo } from '@/lib/reviewStatus';
import { sincronizarTarefa } from '@/lib/reviewTransition';
import { caminhoComoCliente, urlDaRevisaoInterna } from '@/lib/linkDeRevisao';
import { captureVideoThumb, capaDoStream, copiaACaminho, valeCapturarCapa, capaJaFalhou, marcarCapaFalhou } from '@/lib/videoThumb';
import { moverEtapa, moverEtapaEmLote, mensagemDaEtapa, atualizacaoDeEtapa, garantirLinkDoCliente, obterOuCriarLinkDoCliente } from '@/lib/reviewTransition';
import { ORDEM_DOS_LINKS, primeiroPorGrupo, type LinkDoCliente } from '@/lib/linkDoCliente';

const STREAM_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/review-stream`;

type ItemFila = { id: string; file: File; pct: number; status: 'espera' | 'subindo' | 'ok' | 'erro'; erro?: string };

interface VideoVersion {
  id: string;
  project_id: string;
  task_id: string | null;
  group_id: string | null;
  versao: number;
  file_name: string;
  drive_file_id: string;
  drive_web_link: string | null;
  status: ReviewStatus;
  approved_file_id: string | null;
  created_at: string;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  size_bytes: number | null;
  mime_type: string | null;
  uploaded_by: string | null;
  uploaded_at: string | null;
  /** Muda quando a etapa muda — é a régua de "mexeu por último". */
  updated_at: string | null;
  fps: number | null;
  /** Não vem na consulta da lista: é imagem inteira dentro da linha. Ver `capas`. */
  thumb_url?: string | null;
  stream_status?: string | null;
  stream_hls?: string | null;
  client_decision: string | null;
  client_decided_by: string | null;
  client_decided_at: string | null;
}

interface Group { id: string; versions: VideoVersion[]; current: VideoVersion; count: number; }

const fmtDur = (ms: number | null) => { if (!ms) return null; const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtSize = (b: number | null) => b ? `${(b / 1048576).toFixed(1)} MB` : null;
const fmtDate = (s: string | null) => s ? new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';
const vLabel = (n: number) => `v${String(n).padStart(2, '0')}`;
const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`;
const normTxt = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface Props {
  projectId: string;
  tasks: { id: string; titulo: string; status?: string }[];
  /** Id da versão a abrir direto, vindo do link da notificação de menção. */
  abrirVersao?: string | null;
  /** Com `abrirVersao`: abre esta versão (número) em vez da mais nova do vídeo. */
  abrirNumeroDaVersao?: number | null;
}

export default function VideoReviewPanel({ projectId, tasks, abrirVersao, abrirNumeroDaVersao }: Props) {
  const { isAdmin, profile, can } = useAuth();
  const toast = useToast();
  const canManage = isAdmin || can('ordem_do_dia');
  const { confirm, dialog: dialogoConfirmar } = useConfirm();
  // Quem dá o aval interno: admin, produção e quem receber 'revisao_interna'
  // (é assim que o atendimento entra, sem precisar de papel novo). O editor
  // sobe o vídeo, mas não aprova o próprio trabalho.
  const podeAvalInterno = isAdmin || can('revisao_interna');
  // Portfólio: ver o selo e promover vídeo aprovado. Pessoa a pessoa (permissão 'portfolio'); o banco confere de novo.
  const podePortfolio = can('portfolio');
  const [portfolioPorGrupo, setPortfolioPorGrupo] = useState<Record<string, PortfolioRow>>({});
  const [alvoPortfolio, setAlvoPortfolio] = useState<AlvoDoPortfolio | null>(null);

  const [versions, setVersions] = useState<VideoVersion[]>([]);
  const [linksByGroup, setLinksByGroup] = useState<Record<string, LinkDoCliente>>({});
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [driveFolders, setDriveFolders] = useState<{ root: string | null; upload: string | null }>({ root: null, upload: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; value: string; orig: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [stackMenuFor, setStackMenuFor] = useState<string | null>(null);
  // Posição dos menus flutuantes. Eles vão num PORTAL com position:fixed, porque
  // a lista/o card têm overflow-hidden (pros cantos arredondados) e cortavam o
  // dropdown no fim da seção.
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);

  // Depois que o menu monta, mede a altura REAL e encaixa na tela. Estimar a
  // altura não funciona (o menu muda de tamanho conforme a etapa do vídeo), e
  // era isso que fazia o dropdown vazar pro rodapé.
  // Guarda o menu aberto: o fechamento por rolagem precisa saber diferenciar
  // "a página rolou" (aí o menu descola do botão e tem que fechar) de "a pessoa
  // rolou a lista DENTRO do menu" (aí não pode fechar, senão não dá pra chegar
  // no item lá embaixo).
  const menuElRef = useRef<HTMLDivElement | null>(null);
  const fitMenu = useCallback((el: HTMLDivElement | null) => {
    menuElRef.current = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) {
      el.style.top = `${Math.max(8, window.innerHeight - 8 - r.height)}px`;
    }
  }, []);
  const [uploading, setUploading] = useState(false);
  const [fila, setFila] = useState<ItemFila[]>([]);
  const rodandoRef = useRef(false);
  const pendentesRef = useRef<ItemFila[]>([]);
  // Vídeos deste envio que entraram sem tarefa: a tela pergunta depois do scan.
  const [semTarefa, setSemTarefa] = useState<VideoSemTarefa[]>([]);
  const projetoAtualRef = useRef(projectId);
  projetoAtualRef.current = projectId;
  const [fileDragging, setFileDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Só admin: registros de acesso aos links do cliente, por vídeo (grupo). null = não carregou ou a migration ainda não foi aplicada.
  const [acessosPorVideo, setAcessosPorVideo] = useState<Record<string, LinhaDeAcesso[]> | null>(null);
  const [reviewModal, setReviewModal] = useState<{ versionId: string; token: string; fileName: string; versao: number; status: string; version: VideoVersion } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Filtros da grade
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  /**
   * ORDEM E FILTRO POR TAREFA.
   *
   * A lista vinha sempre na mesma ordem (envio mais recente primeiro) e só dava
   * pra separar por etapa. Num projeto com dezenas de entregas isso vira rolagem:
   * quem procura "o que mexeu hoje" e quem procura "as entregas daquela tarefa"
   * precisavam do olho.
   *
   * A ordem fica guardada no navegador porque é jeito de trabalhar de cada um;
   * o filtro por tarefa NÃO fica, porque é do projeto que está aberto agora —
   * voltar num outro projeto com uma tarefa antiga selecionada esconderia
   * entregas sem explicação.
   */
  type Ordem = 'recentes' | 'antigas' | 'mexidas' | 'nome' | 'tarefa' | 'etapa';
  const [ordem, setOrdem] = useState<Ordem>(() => {
    try { return (localStorage.getItem('lumos_entregas_ordem') as Ordem) || 'recentes'; } catch { return 'recentes'; }
  });
  useEffect(() => { try { localStorage.setItem('lumos_entregas_ordem', ordem); } catch { /* ignore */ } }, [ordem]);
  const [taskFilter, setTaskFilter] = useState('all');   // 'all' | 'none' | id da tarefa
  // Mês do envio ('AAAA-MM'; '' = todos). Não é lembrado: a aba sempre abre em "Todos os meses".
  const [mes, setMes] = useState('');
  // Some quando troca de projeto: tarefa e mês de outro projeto não filtram nada aqui.
  useEffect(() => { setTaskFilter('all'); setMes(''); }, [projectId]);
  // Grade (cards) ou lista (linhas compactas) — preferência persiste por navegador.
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try { return (localStorage.getItem('lumos_entregas_view') as 'grid' | 'list') || 'grid'; } catch { return 'grid'; }
  });
  useEffect(() => { try { localStorage.setItem('lumos_entregas_view', viewMode); } catch { /* ignore */ } }, [viewMode]);

  // ── Organização interna: pastas do projeto e blocos por mês (o cliente não vê nada disso) ──
  const pastas = usePastasDeEntregas(projectId);
  const { prompt: perguntar, dialog: dialogoPerguntar } = usePrompt();
  const [pastaMenuFor, setPastaMenuFor] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState<string | null>(null);   // entrega sendo arrastada
  const [alvo, setAlvo] = useState<string | null>(null);               // pasta (ou 'fora') sob o mouse
  /** Blocos recolhidos ("pasta:<id>" ou "mes:<AAAA-MM>"), lembrados por projeto neste navegador. */
  const chaveFechados = `lumos_entregas_fechados:${projectId}`;
  const lerFechados = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(chaveFechados) || '[]')); } catch { return new Set<string>(); } };
  const [fechados, setFechados] = useState<Set<string>>(lerFechados);
  useEffect(() => { setFechados(lerFechados()); setArrastando(null); setAlvo(null); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const alternarBloco = (chave: string) => setFechados(prev => {
    const n = new Set(prev);
    if (n.has(chave)) n.delete(chave); else n.add(chave);
    try { localStorage.setItem(chaveFechados, JSON.stringify([...n])); } catch { /* ignore */ }
    return n;
  });

  const toggleGroupOpen = (id: string) => setOpenGroups(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const uploadFolderUrl = driveFolders.upload || driveFolders.root
    ? `https://drive.google.com/drive/folders/${driveFolders.upload || driveFolders.root}`
    : null;

  const fetchVersions = useCallback(async () => {
    // Tudo menos thumb_url. A miniatura é uma imagem inteira guardada dentro da
    // linha: com ela, este projeto pedia 1,7 MB e levava 4 segundos só pra
    // desenhar a lista. Sem ela são 15 KB, e as capas entram em seguida.
    const COLUNAS = 'id, project_id, task_id, group_id, versao, file_name, drive_file_id, drive_web_link, '
      + 'status, approved_file_id, created_at, updated_at, width, height, duration_ms, size_bytes, mime_type, '
      + 'uploaded_by, uploaded_at, fps, client_decision, client_decided_by, client_decided_at, stream_status, stream_hls';
    const { data, error } = await supabase
      .from('video_versions').select(COLUNAS).eq('project_id', projectId).order('versao', { ascending: false });
    if (!error) {
      const vs = ((data as unknown) as VideoVersion[]) || [];
      setVersions(vs);
      const versionIds = vs.map(v => v.id);
      // Quais entregas já estão no portfólio (uma linha por versão promovida; o selo vale para o grupo todo).
      if (podePortfolio) {
        portfolioDasVersoes(versionIds).then(rows => {
          const porGrupo: Record<string, PortfolioRow> = {};
          for (const r of rows) {
            const v = vs.find(x => x.id === r.video_version_id);
            if (v) porGrupo[v.group_id || v.id] = r;
          }
          setPortfolioPorGrupo(porGrupo);
        });
      }
      const groupIds = [...new Set(vs.map(v => v.group_id).filter(Boolean))] as string[];
      const [linkRes, cmtRes] = await Promise.all([
        // Ordem fixa: com duplicata antiga, o painel mostra sempre o mesmo link (ver lib/linkDoCliente).
        groupIds.length
          ? supabase.from('review_links').select('*').in('group_id', groupIds).eq('active', true)
              .order(...ORDEM_DOS_LINKS[0]).order(...ORDEM_DOS_LINKS[1])
          : Promise.resolve({ data: [] as any[] }),
        versionIds.length ? supabase.from('review_comments').select('video_version_id, is_team').in('video_version_id', versionIds) : Promise.resolve({ data: [] as any[] }),
      ]);
      setLinksByGroup(primeiroPorGrupo((linkRes.data || []) as LinkDoCliente[]));
      const cmap: Record<string, number> = {};
      (cmtRes.data || []).forEach((c: any) => { cmap[c.video_version_id] = (cmap[c.video_version_id] || 0) + 1; });
      setCounts(cmap);
    }
    setLoading(false);
  }, [projectId, podePortfolio]);

  const publicUrl = (tk: string) => `${window.location.origin}/revisao/${tk}`;

  const generateLink = async (g: Group) => {
    setBusy(g.current.id);
    const { link, criou } = await obterOuCriarLinkDoCliente({ id: g.current.id, group_id: g.id }, profile?.id);
    setBusy(null);
    if (!link) { toast.error('Erro ao gerar link.'); return; }
    setLinksByGroup(prev => ({ ...prev, [g.id]: link }));
    await navigator.clipboard.writeText(publicUrl(link.token)).catch(() => {});
    toast.success(criou ? 'Link de revisão gerado e copiado ✓' : 'Link de revisão copiado ✓');
  };
  const copyLink = async (tk: string) => { await navigator.clipboard.writeText(publicUrl(tk)).catch(() => {}); toast.success('Link copiado ✓'); };
  // Link da revisão INTERNA: só leva ao vídeo quem está logado na equipe (o app confere permissão e RLS ao abrir) —
  // quem não está logado passa pelo login e volta. Não cria link do cliente nem mexe no status. Sem `rv`: abre a versão mais nova.
  const copiarLinkInterno = async (g: Group) => {
    const v = g.current;
    const url = urlDaRevisaoInterna(window.location.origin, { projectId: v.project_id, versionId: v.id });
    try { await navigator.clipboard.writeText(url); toast.success('Link da revisão interna copiado ✓'); }
    catch { toast.error('Não consegui copiar. Copie o link na barra de endereço do vídeo aberto.'); }
  };

  // ── Portfólio ──
  const noPortfolio = (g: Group): PortfolioRow | null => (podePortfolio ? portfolioPorGrupo[g.id] || null : null);
  const copiarLinkPortfolio = async (r: PortfolioRow) => {
    await navigator.clipboard.writeText(urlDoVideo(window.location.origin, r.slug)).catch(() => {});
    toast.success('Link do portfólio copiado ✓');
  };
  const removerPortfolio = async (g: Group) => {
    const r = noPortfolio(g); if (!r) return;
    const ok = await confirm({
      title: 'Remover do portfólio?',
      message: `“${r.titulo}” sai do portfólio e o link público deixa de funcionar. O vídeo e a revisão não são afetados.`,
      confirmLabel: 'Remover', danger: true,
    });
    if (!ok) return;
    if (!await removerDoPortfolio(r.id)) { toast.error('Não foi possível remover do portfólio.'); return; }
    setPortfolioPorGrupo(prev => { const n = { ...prev }; delete n[g.id]; return n; });
    toast.success('Removido do portfólio ✓');
  };
  const toggleLinkFlag = async (groupId: string, field: 'watermark' | 'allow_download') => {
    const link = linksByGroup[groupId]; if (!link) return;
    const next = !link[field];
    setLinksByGroup(prev => ({ ...prev, [groupId]: { ...link, [field]: next } }));
    // O grupo inteiro: com duplicata antiga, o link que está no Slack ou na planilha também acompanha.
    const mudanca = supabase.from('review_links').update({ [field]: next });
    const { error } = await (link.group_id
      ? mudanca.eq('group_id', groupId).eq('active', true)
      : mudanca.eq('id', link.id));
    if (error) { toast.error('Não foi possível salvar.'); setLinksByGroup(prev => ({ ...prev, [groupId]: link })); }
  };

  // Revoga o link do cliente: o endereço antigo para de abrir na hora (o vídeo, os
  // comentários e as decisões ficam). Gerar outro é só abrir a revisão do vídeo de
  // novo: ela cria um link com endereço diferente.
  const revogarLink = async (g: Group) => {
    setMenuFor(null);
    const ok = await confirm({
      title: 'Revogar o link do cliente?',
      message: 'Quem tiver o endereço atual deixa de conseguir abrir este vídeo. Os comentários e as decisões continuam salvos. Para gerar um link novo, abra a revisão do vídeo de novo.',
      confirmLabel: 'Revogar', danger: true,
    });
    if (!ok) return;
    const link = linksByGroup[g.id];
    const q = supabase.from('review_links').update({ active: false }).eq('active', true);
    const { error } = await (g.id ? q.or(`group_id.eq.${g.id}${link ? `,id.eq.${link.id}` : ''}`) : q.eq('video_version_id', g.current.id));
    if (error) { toast.error('Não foi possível revogar o link.'); return; }
    setLinksByGroup(prev => { const n = { ...prev }; delete n[g.id]; return n; });
    toast.success('Link revogado ✓ O endereço antigo não abre mais.');
  };

  // Abre a revisão interna (player + comentários do time). Garante um token de
  // stream (reusa o link do grupo ou cria um) para o <video> conseguir tocar.
  const openReview = async (g: Group, versaoPedida?: VideoVersion) => {
    setBusy(g.current.id);
    let link: LinkDoCliente | null = linksByGroup[g.id] ?? null;
    if (!link) {
      link = (await obterOuCriarLinkDoCliente({ id: g.current.id, group_id: g.id }, profile?.id)).link;
      if (link) { const novo = link; setLinksByGroup(prev => ({ ...prev, [g.id]: novo })); }
    }
    setBusy(null);
    if (!link) { toast.error('Não foi possível abrir a revisão.'); return; }
    const v = versaoPedida ?? g.current;
    setReviewModal({ versionId: v.id, token: link.token, fileName: v.file_name, versao: v.versao, status: v.status, version: v });
  };

  const toggleSelect = (id: string) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); setConfirmingDelete(false); return n; });

  const deleteSelected = async () => {
    const versionIds = groups.filter(g => selected.has(g.id)).flatMap(g => g.versions.map(v => v.id));
    if (!versionIds.length) return;
    setDeleting(true);
    try {
      const { error } = await supabase.functions.invoke('drive-delete', { body: { version_ids: versionIds } });
      if (error) throw error;
      toast.success(`${selected.size} vídeo(s) excluído(s) ✓`);
      setSelected(new Set()); setConfirmingDelete(false);
      await fetchVersions();
    } catch { toast.error('Não foi possível excluir.'); }
    finally { setDeleting(false); }
  };

  // ── Ações em LOTE (sobre os vídeos selecionados) ─────────────────────────
  const selectedGroups = () => groups.filter(g => selected.has(g.id));

  // Move a etapa de todos os selecionados (e espelha nas tarefas vinculadas).
  const batchTransition = async (next: ReviewStatus) => {
    const gs = selectedGroups();
    if (!gs.length) return;
    setBusy('batch');
    try {
      const r = await moverEtapaEmLote(gs.map(g => g.current), next, profile?.id);
      if (!r.ok) throw new Error(r.erro);
      toast.success(`${gs.length} vídeo(s) em ${STATUS_UI[next].label} ✓`);
      setSelected(new Set());
      await fetchVersions();
    } catch { toast.error('Não foi possível mudar a etapa.'); }
    finally { setBusy(null); }
  };

  // Vincula a MESMA tarefa a todos os selecionados (ou desvincula com '').
  const batchLinkTask = async (taskId: string) => {
    const gs = selectedGroups();
    if (!gs.length) return;
    setBusy('batch');
    try {
      const { error } = await supabase.from('video_versions')
        .update({ task_id: taskId || null }).in('group_id', gs.map(g => g.id));
      if (error) throw error;
      toast.success(taskId ? `Tarefa vinculada em ${gs.length} vídeo(s) ✓` : `Tarefa removida de ${gs.length} vídeo(s).`);
      setSelected(new Set());
      await fetchVersions();
    } catch { toast.error('Não foi possível vincular a tarefa.'); }
    finally { setBusy(null); }
  };

  // Garante link do cliente em todos os selecionados que ainda não têm.
  const batchGenerateLinks = async () => {
    const gs = selectedGroups();
    if (!gs.length) return;
    setBusy('batch');
    try {
      // Pergunta ao banco: a lista na tela pode estar velha (outra aba ou outra pessoa).
      const { data: ativos, error: erroBusca } = await supabase.from('review_links')
        .select('group_id').in('group_id', gs.map(g => g.id)).eq('active', true);
      if (erroBusca) throw erroBusca;
      const comLink = new Set((ativos || []).map((l: any) => l.group_id));
      const faltam = gs.filter(g => !comLink.has(g.id));
      if (!faltam.length) { toast.info('Todos os selecionados já têm link.'); await fetchVersions(); return; }
      const { error } = await supabase.from('review_links').insert(
        faltam.map(g => ({ video_version_id: g.current.id, group_id: g.id, created_by: profile?.id }))
      );
      if (error) {
        if (error.code !== '23505') throw error;
        // Alguém criou um deles no meio do caminho e o insert em lote não gravou nenhum: vai um a um.
        const um = await Promise.all(faltam.map(g => obterOuCriarLinkDoCliente({ id: g.current.id, group_id: g.id }, profile?.id)));
        if (um.some(r => !r.link)) throw error;
      }
      toast.success(`${faltam.length} link(s) do cliente gerado(s) ✓`);
      await fetchVersions();
    } catch { toast.error('Não foi possível gerar os links.'); }
    finally { setBusy(null); }
  };

  // Liga/desliga marca d'água ou download nos links dos selecionados.
  const batchLinkFlag = async (field: 'watermark' | 'allow_download', value: boolean) => {
    const groupIds = selectedGroups().filter(g => !!linksByGroup[g.id]).map(g => g.id);
    if (!groupIds.length) { toast.error('Os selecionados ainda não têm link do cliente.'); return; }
    setBusy('batch');
    try {
      const { error } = await supabase.from('review_links').update({ [field]: value }).in('group_id', groupIds).eq('active', true);
      if (error) throw error;
      const nome = field === 'watermark' ? 'Marca d’água' : 'Download';
      toast.success(`${nome} ${value ? 'ligada' : 'desligada'} em ${groupIds.length} vídeo(s) ✓`);
      await fetchVersions();
    } catch { toast.error('Não foi possível salvar.'); }
    finally { setBusy(null); }
  };

  const scanNow = async () => {
    setScanning(true);
    try {
      const { data, error } = await supabase.functions.invoke('review-scan', { body: { project_id: projectId } });
      if (error) throw error;
      await fetchVersions();
      // Pasta de revisão na lixeira sem substituta: avisa em vez de dizer "tudo em dia".
      const problema = (data as any)?.problemas?.[0]?.mensagem;
      if (problema) { toast.error(problema); return; }
      const found = (data as any)?.found ?? 0;
      toast.success(found > 0 ? `${found} vídeo(s) encontrado(s) ✓` : 'Tudo em dia — nenhum vídeo novo.');
    } catch { toast.error('Não foi possível verificar o Drive agora.'); }
    finally { setScanning(false); }
  };

  const VIDEO_EXT = /\.(mp4|mov|m4v|webm|avi|mkv|mpg|mpeg|wmv|mts|m2ts)$/i;
  const ehVideo = (f: File) => f.type.startsWith('video/') || VIDEO_EXT.test(f.name);

  /** PUT com barra de progresso. Serve pros dois caminhos de upload. */
  const put = (url: string, body: File, headers: Record<string, string>, metodo: 'PUT' | 'POST', onPct: (p: number) => void) =>
    new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(metodo, url);
      Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
      xhr.upload.onprogress = e => { if (e.lengthComputable) onPct(e.loaded / e.total); };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300)
        ? resolve()
        : reject(Object.assign(new Error(`http ${xhr.status}`), { status: xhr.status }));
      // Sem status = não chegou resposta: rede caiu ou o CORS barrou.
      xhr.onerror = () => reject(Object.assign(new Error('rede'), { status: 0 }));
      xhr.send(body);
    });

  const enviarUm = async (item: ItemFila) => {
    const { file } = item;
    const { data: { session } } = await supabase.auth.getSession();
    const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
    const token = session?.access_token || anon;
    const mime = file.type || 'video/mp4';
    const base = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/drive-upload`
      + `?project_id=${encodeURIComponent(projectId)}&file_name=${encodeURIComponent(file.name)}&mime_type=${encodeURIComponent(mime)}`;
    const onPct = (p: number) => setFila(f => f.map(i => i.id === item.id ? { ...i, pct: p } : i));

    // Caminho principal: pedimos só o endereço da sessão e mandamos os bytes
    // direto pro Google. Assim o arquivo não atravessa a nossa função, que é o
    // que trava com vídeo grande e com vários ao mesmo tempo.
    let sessao: string | null = null;
    try {
      const r = await fetch(`${base}&mode=init&size=${file.size}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, apikey: anon },
      });
      const j = await r.json();
      if (!r.ok || !j?.upload_url) throw Object.assign(new Error(j?.error || 'init'), { status: r.status });
      sessao = j.upload_url as string;
      await put(sessao, file, { 'Content-Type': mime }, 'PUT', onPct);
      return;
    } catch (e: any) {
      // Se o Google não aceitou o envio direto do navegador, cai no caminho
      // antigo (bytes por dentro da nossa função). Mais lento, mas funciona.
      if (e?.status !== 0) throw e;
    }

    // Status 0 quase nunca quer dizer que o arquivo não subiu: o Google não
    // devolve CORS na resposta da sessão, então o navegador cega mesmo quando
    // recebeu tudo. Antes a gente reenviava por reflexo e o projeto ficava com
    // duas cópias do mesmo vídeo. Agora perguntamos ao Google, pelo servidor,
    // se ele já tem o arquivo inteiro — e só reenviamos se faltou pedaço.
    if (sessao) {
      try {
        const p = await fetch(`${base}&mode=probe`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, apikey: anon, 'Content-Type': 'application/json' },
          body: JSON.stringify({ upload_url: sessao, size: file.size }),
        });
        const pj = await p.json();
        if (p.ok && pj?.complete) { onPct(1); return; }
      } catch { /* não deu pra confirmar: segue pro plano B */ }
    }
    await put(base, file, { Authorization: `Bearer ${token}`, apikey: anon, 'Content-Type': mime }, 'POST', onPct);
  };

  // O envio pela tela do projeto não manda tarefa. O que o vínculo automático não resolveu, perguntamos agora.
  // Roda solto: o envio não espera por isto e, se falhar, o vídeo continua registrado (dá pra vincular pelo card).
  const perguntarTarefa = async (envio: EnvioFeito) => {
    if (!tasks.length) return;
    try {
      const { data } = await supabase.from('video_versions')
        .select('id, group_id, versao, file_name, task_id, created_at')
        .eq('project_id', projectId).is('task_id', null)
        .gte('created_at', new Date(envio.desde - FOLGA_DO_RELOGIO_MS).toISOString());
      const novos = videosSemTarefaDoEnvio((data || []) as VideoSemTarefa[], envio);
      // Trocou de projeto enquanto subia: as tarefas na tela já são de outro.
      if (novos.length && projetoAtualRef.current === projectId) setSemTarefa(abertos => juntarPerguntas(abertos, novos));
    } catch { /* ver acima */ }
  };

  /**
   * Sobe a fila, 2 por vez: rápido sem virar briga de banda entre eles.
   * A lista de pendentes vive num ref, não no estado, pra quem for solto no
   * meio do envio entrar na mesma leva em vez de ficar parado esperando.
   */
  const rodarFila = async () => {
    if (rodandoRef.current) return;
    rodandoRef.current = true;
    setUploading(true);
    let enviados = 0, erros = 0;
    let primeiroErro = '';
    const envio: EnvioFeito = { nomes: [], idsAntes: new Set(versions.map(v => v.id)), desde: Date.now() };

    const trabalhador = async () => {
      for (;;) {
        const item = pendentesRef.current.shift();
        if (!item) return;
        setFila(f => f.map(i => i.id === item.id ? { ...i, status: 'subindo' } : i));
        try {
          await enviarUm(item);
          enviados++;
          envio.nomes.push(item.file.name);
          setFila(f => f.map(i => i.id === item.id ? { ...i, status: 'ok', pct: 1 } : i));
        } catch (e: any) {
          erros++;
          if (!primeiroErro) primeiroErro = String(e?.message || '');
          setFila(f => f.map(i => i.id === item.id ? { ...i, status: 'erro', erro: String(e?.message || 'falhou') } : i));
        }
      }
    };
    // Enquanto entrar arquivo novo, continua trabalhando.
    while (pendentesRef.current.length) {
      await Promise.all([trabalhador(), trabalhador()]);
    }

    // Uma varredura só no fim, não uma por arquivo.
    if (enviados) {
      const { data: scan } = await supabase.functions.invoke('review-scan', { body: { project_id: projectId } });
      await fetchVersions();
      const problema = (scan as any)?.problemas?.[0]?.mensagem;
      if (problema) toast.error(problema);
      void perguntarTarefa(envio);
    }
    if (erros) toast.error(`${erros} arquivo(s) falharam${enviados ? ', os outros subiram' : ''}.${primeiroErro ? ` ${primeiroErro}` : ''}`);
    else toast.success(`${enviados} vídeo(s) enviados ✓`);

    rodandoRef.current = false;
    setUploading(false);
    // Deixa a lista na tela um tempinho pra pessoa ver o resultado.
    setTimeout(() => setFila(f => (rodandoRef.current ? f : [])), 6000);
  };

  const enfileirar = (arquivos: FileList | File[] | null) => {
    const todos = Array.from(arquivos || []);
    if (!todos.length) return;
    const videos = todos.filter(ehVideo);
    if (videos.length < todos.length) {
      toast.error(`${todos.length - videos.length} arquivo(s) ignorados, só entram vídeos.`);
    }
    if (!videos.length) return;
    const novos: ItemFila[] = videos.map((file, i) => ({
      id: `${Date.now()}-${i}-${file.name}`, file, pct: 0, status: 'espera',
    }));
    pendentesRef.current.push(...novos);
    setFila(f => [...f.filter(x => x.status !== 'ok'), ...novos]);
    void rodarFila();
  };

  const startRename = (v: VideoVersion) => { setMenuFor(null); setRenaming({ id: v.id, value: v.file_name, orig: v.file_name }); };
  const saveRename = async () => {
    const r = renaming; setRenaming(null);
    if (!r) return;
    const name = r.value.trim();
    if (!name || name === r.orig) return;
    setVersions(prev => prev.map(v => v.id === r.id ? { ...v, file_name: name } : v));
    const { error } = await supabase.functions.invoke('drive-rename', { body: { version_id: r.id, new_name: name } });
    if (error) { toast.error('Não foi possível renomear no Drive.'); fetchVersions(); }
    else toast.success('Renomeado no Drive ✓');
  };

  useEffect(() => {
    supabase.from('projects').select('drive_folder_id, drive_upload_folder_id').eq('id', projectId).single()
      .then(({ data }) => { if (data) setDriveFolders({ root: (data as any).drive_folder_id ?? null, upload: (data as any).drive_upload_folder_id ?? null }); });
  }, [projectId]);

  useEffect(() => {
    setLoading(true);
    setSemTarefa([]);
    fetchVersions();
    const channel = supabase
      .channel(`video_versions:${projectId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'video_versions', filter: `project_id=eq.${projectId}` }, () => fetchVersions())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [projectId, fetchVersions]);

  // Menus flutuantes (position:fixed): fecham com Esc ou quando o botão que os abriu
  // sai da tela; rolar ou redimensionar a janela só os REPOSICIONA junto do botão.
  //
  // Antes, qualquer evento de rolagem fechava o menu. Numa lista longa o navegador
  // rola sozinho o tempo todo (miniatura que carrega empurra o conteúdo, a rolagem
  // por inércia do trackpad, a lista atualizando), então o menu fechava no mesmo
  // instante em que abria e parecia que o "⋯" não respondia ao clique.
  useEffect(() => {
    if (!menuFor && !stackMenuFor && !pastaMenuFor) return;
    const close = () => { setMenuFor(null); setStackMenuFor(null); setPastaMenuFor(null); };
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    // Mexe direto no elemento, sem estado: a lista tem dezenas de vídeos e
    // renderizar tudo a cada passo de rolagem travaria a página.
    const acompanhar = () => {
      // O botão é procurado de novo a cada passo (data-menu-anchor): a linha do
      // vídeo é remontada quando a lista atualiza, e um botão guardado em
      // variável viraria um elemento que já não está na tela.
      const id = menuFor || stackMenuFor || pastaMenuFor;
      const a = id ? document.querySelector<HTMLElement>(`[data-menu-anchor="${id}"]`) : null;
      if (!a) { close(); return; }
      const r = a.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { close(); return; }
      const el = menuElRef.current;
      if (!el) return;
      const h = el.getBoundingClientRect().height;
      const abaixo = r.bottom + 4;
      const acima = r.top - h - 4;
      const top = abaixo + h > window.innerHeight - 8 && acima > 8 ? acima : abaixo;
      el.style.top = `${Math.max(8, Math.min(top, window.innerHeight - 8 - h))}px`;
      el.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    };
    // Rolagem de dentro do próprio menu não mexe em nada. O ouvinte é de captura
    // (pega a rolagem de qualquer elemento), então sem essa checagem a lista de
    // "Empilhar como versão de" ficaria se reposicionando enquanto se rola nela.
    const onScroll = (e: Event) => {
      const alvo = e.target as Node | null;
      if (alvo && menuElRef.current?.contains(alvo)) return;
      acompanhar();
    };
    document.addEventListener('keydown', onEsc);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', acompanhar);
    return () => {
      document.removeEventListener('keydown', onEsc);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', acompanhar);
    };
  }, [menuFor, stackMenuFor, pastaMenuFor]);

  // --- Agrupamento: 1 card por vídeo (grupo); versão atual = maior versão ---
  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, VideoVersion[]>();
    for (const v of versions) { const k = v.group_id || v.id; if (!map.has(k)) map.set(k, []); map.get(k)!.push(v); }
    // A ordem da lista é escolhida em shownGroups: aqui só agrupamos.
    return [...map.entries()].map(([id, vs]) => {
      const sorted = [...vs].sort((a, b) => b.versao - a.versao);
      return { id, versions: sorted, current: sorted[0], count: sorted.length };
    });
  }, [versions]);

  // Quem acessou o link do cliente (só admin). A função do banco também só responde a admin; sem ela (migration pendente) o indicador some.
  // Recarrega quando muda QUAIS vídeos existem (não a cada miniatura ou atualização de uma versão).
  const idsDosVideos = useMemo(() => versions.map(v => v.id).sort().join(','), [versions]);
  useEffect(() => {
    if (!isAdmin) { setAcessosPorVideo(null); return; }
    if (!idsDosVideos) return;                       // ainda sem vídeos carregados
    let cancelado = false;
    supabase.rpc('revisao_acessos_do_projeto', { p_project_id: projectId }).then(({ data, error }) => {
      if (cancelado) return;
      setAcessosPorVideo(error ? null : agruparPorVideo((data ?? []) as LinhaDeAcesso[]));
    });
    return () => { cancelado = true; };
  }, [isAdmin, projectId, idsDosVideos]);

  // Veio de uma menção: abre o vídeo citado assim que a lista carregar. Uma vez
  // só, senão fechar o modal faria ele reabrir sem parar.
  const jaAbriuPorLink = useRef(false);
  useEffect(() => {
    if (!abrirVersao || jaAbriuPorLink.current || loading) return;
    const alvo = groups.find(g => g.versions.some(v => v.id === abrirVersao));
    if (!alvo) {
      jaAbriuPorLink.current = true;
      toast.error('Não encontrei esse vídeo neste projeto. Ele pode ter sido excluído ou movido.');
      return;
    }
    jaAbriuPorLink.current = true;
    openReview(alvo, abrirNumeroDaVersao ? alvo.versions.find(v => v.versao === abrirNumeroDaVersao) : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirVersao, groups, loading]);

  // Ordem do fluxo, não alfabética: "onde a peça está" só faz sentido na
  // sequência em que o trabalho acontece.
  const ORDEM_FLUXO: ReviewStatus[] = ['EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS', 'EM_REVISAO_CLIENTE', 'ALTERACOES_CLIENTE', 'APROVADO'];

  const tituloDaTarefa = useCallback(
    (g: Group) => tasks.find(x => x.id === g.current.task_id)?.titulo || '',
    [tasks],
  );

  // Mês de cada vídeo (versão atual): quando foi enviado, ou a criação do registro se vazio.
  const mesesDosGrupos = useMemo(() => groups.map(g => chaveMes(g.current.uploaded_at || g.current.created_at)), [groups]);

  const shownGroups = useMemo(() => {
    const envio = (g: Group) => new Date(g.current.uploaded_at || g.current.created_at).getTime();
    const mexeu = (g: Group) => new Date(g.current.updated_at || g.current.uploaded_at || g.current.created_at).getTime();
    const recentesPrimeiro = (a: Group, b: Group) => envio(b) - envio(a);

    const lista = groups.filter(g => {
      if (statusFilter !== 'all' && g.current.status !== statusFilter) return false;
      if (mes && chaveMes(g.current.uploaded_at || g.current.created_at) !== mes) return false;
      if (taskFilter === 'none' && g.current.task_id) return false;
      if (taskFilter !== 'all' && taskFilter !== 'none' && g.current.task_id !== taskFilter) return false;
      if (search.trim()) {
        const t = tituloDaTarefa(g);
        if (!normTxt(g.current.file_name).includes(normTxt(search)) && !normTxt(t).includes(normTxt(search))) return false;
      }
      return true;
    });

    const porOrdem: Record<Ordem, (a: Group, b: Group) => number> = {
      recentes: recentesPrimeiro,
      antigas: (a, b) => envio(a) - envio(b),
      mexidas: (a, b) => mexeu(b) - mexeu(a),
      nome: (a, b) => a.current.file_name.localeCompare(b.current.file_name, 'pt-BR', { numeric: true }),
      // Entrega sem tarefa vai pro fim: ela é a exceção, não o começo da lista.
      tarefa: (a, b) => {
        const ta = tituloDaTarefa(a), tb = tituloDaTarefa(b);
        if (!ta !== !tb) return ta ? -1 : 1;
        return ta.localeCompare(tb, 'pt-BR') || recentesPrimeiro(a, b);
      },
      etapa: (a, b) =>
        (ORDEM_FLUXO.indexOf(a.current.status) - ORDEM_FLUXO.indexOf(b.current.status)) || recentesPrimeiro(a, b),
    };
    return [...lista].sort(porOrdem[ordem] || recentesPrimeiro);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, statusFilter, taskFilter, mes, search, ordem, tituloDaTarefa]);

  // Quantas entregas cada tarefa tem — o número no filtro evita escolher uma
  // tarefa que não tem entrega nenhuma e achar que a lista quebrou.
  const taskCounts = useMemo(() => {
    const c: Record<string, number> = {};
    groups.forEach(g => { const k = g.current.task_id || '__sem__'; c[k] = (c[k] || 0) + 1; });
    return c;
  }, [groups]);

  const statusCounts = useMemo(() => {
    const c: Record<string, number> = {};
    groups.forEach(g => { c[g.current.status] = (c[g.current.status] || 0) + 1; });
    return c;
  }, [groups]);

  // ── Thumbnails automáticas ────────────────────────────────────────────────
  // O Drive não gera thumbnail pra arquivo da service account, então capturamos
  // um frame no navegador (mesma função da revisão interna) e salvamos. Antes
  // isso só acontecia quando alguém ABRIA o vídeo — num projeto com 39 vídeos,
  // quase todos ficavam sem imagem. Agora roda em fila (1 por vez) pros vídeos
  // que estão na tela e ainda não têm thumb, e o resultado fica salvo.
  const thumbTriedRef = useRef<Set<string>>(new Set());
  const [thumbRunning, setThumbRunning] = useState(0);
  /**
   * Capas por versão, buscadas depois e só das que estão na tela.
   * `null` = já perguntamos e não tem (é o que libera a captura automática);
   * indefinido = ainda não perguntamos.
   */
  const [capas, setCapas] = useState<Record<string, string | null>>({});

  useEffect(() => {
    const faltando = shownGroups.map(g => g.current.id).filter(id => !(id in capas));
    if (!faltando.length) return;
    let vivo = true;
    (async () => {
      // Em blocos pequenos, na ordem da tela: as capas de cima aparecem
      // enquanto o resto ainda vem. Bloco grande junta o peso de todas as
      // imagens numa espera só, e aí ninguém vê nada até o fim.
      for (let i = 0; i < faltando.length && vivo; i += 5) {
        const lote = faltando.slice(i, i + 5);
        const { data } = await supabase.from('video_versions').select('id, thumb_url').in('id', lote);
        if (!vivo) return;
        const novo: Record<string, string | null> = {};
        lote.forEach(id => { novo[id] = null; });
        (data || []).forEach((r: any) => { novo[r.id] = r.thumb_url ?? null; });
        setCapas(prev => ({ ...prev, ...novo }));
      }
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownGroups]);

  // Capa a mostrar: a salva no banco, senão a do Cloudflare Stream (que não passa pelo Supabase).
  const capaDe = (v: VideoVersion) => capas[v.id] || capaDoStream(v.stream_hls, v.stream_status);

  // Todas as capas da tela já foram perguntadas ao banco?
  const capasProntas = shownGroups.every(g => g.current.id in capas);

  useEffect(() => {
    if (!canManage || loading) return;
    // Só depois que as capas existentes chegaram. Capturar frame significa
    // BAIXAR vídeo, e fazer isso enquanto as capas ainda vêm tira banda de
    // quem está esperando pra ver a lista: as primeiras capas chegavam depois
    // de mais de 20 segundos por causa disso.
    if (!capasProntas) return;
    let alive = true;

    (async () => {
      const alvo = shownGroups
        // capas[id] === null é "perguntamos e não tem". Sem essa checagem, a
        // fila sairia recapturando vídeo que já tem capa, agora que a consulta
        // da lista não traz mais a imagem.
        .filter(g => capas[g.current.id] === null && !thumbTriedRef.current.has(g.current.id)
          // Sem baixar o vídeo à toa: o que já está no Stream tem capa lá; arquivo grande
          // ou .mov quase sempre falha; e quem já falhou aqui não é tentado de novo.
          && !capaDoStream(g.current.stream_hls, g.current.stream_status)
          && !copiaACaminho(g.current)
          && valeCapturarCapa(g.current)
          && !capaJaFalhou(g.current.id))
        .slice(0, 12);   // teto por rodada: não sai baixando 39 vídeos de uma vez
      if (!alvo.length) return;
      setThumbRunning(alvo.length);

      for (const g of alvo) {
        if (!alive) break;
        thumbTriedRef.current.add(g.current.id);
        try {
          // Precisa de um token pra tocar o vídeo (mesma regra do player).
          let token = linksByGroup[g.id]?.token;
          if (!token) {
            const { link } = await obterOuCriarLinkDoCliente({ id: g.current.id, group_id: g.id }, profile?.id);
            if (link) { token = link.token; setLinksByGroup(prev => ({ ...prev, [g.id]: link })); }
          }
          if (!token) continue;
          const thumb = await captureVideoThumb(`${STREAM_BASE}?token=${encodeURIComponent(token)}`);
          if (!alive) break;
          if (thumb) {
            await supabase.from('video_versions').update({ thumb_url: thumb }).eq('id', g.current.id);
            setCapas(prev => ({ ...prev, [g.current.id]: thumb }));
          } else {
            marcarCapaFalhou(g.current.id);
          }
        } catch { /* segue pro próximo: thumb é enfeite, não pode travar a tela */ }
        finally { if (alive) setThumbRunning(n => Math.max(0, n - 1)); }
      }
      if (alive) setThumbRunning(0);
    })();

    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownGroups, loading, canManage, capasProntas]);

  const linkTask = async (g: Group, taskId: string) => {
    const value = taskId || null;
    const groupId = g.id;
    setVersions(prev => prev.map(v => (v.group_id === groupId ? { ...v, task_id: value } : v)));
    const anterior = g.current.task_id;
    const { error } = await supabase.from('video_versions').update({ task_id: value }).eq('group_id', groupId);
    if (error) { toast.error('Não foi possível vincular a tarefa.'); fetchVersions(); return; }
    // A tarefa de onde ele saiu também muda: talvez ela estivesse presa
    // esperando justamente por este formato.
    if (anterior && anterior !== value) await sincronizarTarefa(anterior);

    if (value) {
      const t = tasks.find(x => x.id === value);
      // Alinhar o vídeo ao status da tarefa só faz sentido quando ele é o
      // ÚNICO da tarefa. Com outros formatos já lá, cada um tem a própria
      // etapa, e puxar o novo pro status da tarefa apagaria justamente a
      // independência que os formatos precisam ter.
      const sozinho = !versions.some(v => v.task_id === value && (v.group_id || v.id) !== groupId);
      const next = sozinho && t?.status ? taskStatusToVideo(t.status, g.current.status) : null;
      if (next && next !== g.current.status) {
        await supabase.from('video_versions')
          .update(atualizacaoDeEtapa(next))
          .eq('id', g.current.id);
        if (next === 'EM_REVISAO_CLIENTE') await garantirLinkDoCliente(g.current, profile?.id);
        toast.success(`Vinculado. O vídeo assumiu o status da tarefa: ${STATUS_UI[next].label}.`);
      } else {
        toast.success('Tarefa vinculada ✓');
      }
    }
    fetchVersions();
  };

  // O link é DO CLIENTE. Antes do aval interno ele não deve nem existir: foi
  // exatamente daí que veio o erro humano de mandar material cru pra fora.
  const FASE_INTERNA: string[] = ['EM_REVISAO_INTERNA', 'ALTERACOES_INTERNAS'];
  const liberadoPraCliente = (st: string) => !FASE_INTERNA.includes(st);

  // A regra de mover etapa mora em lib/reviewTransition: é a mesma chamada do
  // menu do card, do player aberto aqui e do player aberto pela tarefa.
  const transition = async (v: VideoVersion, next: ReviewStatus) => {
    setBusy(v.id); setMenuFor(null);
    const r = await moverEtapa(v, next, profile?.id);
    setBusy(null);
    if (!r.ok) { toast.error(`Erro: ${r.erro}`); return; }
    toast.success(mensagemDaEtapa(next, r.criouLink));
    fetchVersions();
  };

  const stackInto = async (source: Group, target: Group) => {
    setStackMenuFor(null); setMenuFor(null); setBusy(source.current.id);
    try {
      let n = target.current.versao;
      const ordered = [...source.versions].sort((a, b) => new Date(a.uploaded_at || a.created_at).getTime() - new Date(b.uploaded_at || b.created_at).getTime());
      for (const v of ordered) { n++; await supabase.from('video_versions').update({ group_id: target.id, versao: n }).eq('id', v.id); }
      // Mantém o link do grupo de destino; o do grupo esvaziado deixa de existir.
      await supabase.from('review_links').delete().eq('group_id', source.id);
      if (pastas.pastaDe[source.id]) await pastas.mover([source.id], null);
      toast.success('Vídeos agrupados ✓');
      await fetchVersions();
    } catch { toast.error('Não foi possível agrupar.'); }
    finally { setBusy(null); }
  };

  const unstack = async (v: VideoVersion) => {
    setMenuFor(null); setBusy(v.id);
    const novoGrupo = crypto.randomUUID();
    const pasta = pastas.pastaDe[v.group_id || v.id];
    const { error } = await supabase.from('video_versions').update({ group_id: novoGrupo, versao: 1 }).eq('id', v.id);
    if (error) toast.error('Não foi possível desagrupar.');
    else {
      if (pasta) await pastas.mover([novoGrupo], pasta, profile?.id);   // a versão separada fica na mesma pasta
      toast.success('Desagrupado ✓'); await fetchVersions();
    }
    setBusy(null);
  };

  // ── Pastas ───────────────────────────────────────────────────────────────
  const podeOrganizar = canManage && pastas.disponivel;
  const filtrando = statusFilter !== 'all' || taskFilter !== 'all' || !!mes || !!search.trim();

  const moverEntregas = async (ids: string[], pastaId: string | null) => {
    const mudam = ids.filter(id => (pastas.pastaDe[id] ?? null) !== pastaId);
    if (!mudam.length) return;
    const ok = await pastas.mover(mudam, pastaId, profile?.id);
    if (!ok) { toast.error('Não foi possível mover.'); return; }
    const quantas = mudam.length > 1 ? `${mudam.length} entregas` : 'Entrega';
    toast.success(pastaId
      ? `${quantas} em “${pastas.pastas.find(p => p.id === pastaId)?.nome ?? 'pasta'}” ✓`
      : `${quantas} fora das pastas ✓`);
  };

  /** Devolve falso se a pessoa desistiu ou não deu certo. */
  const novaPasta = async (levar: string[] = []) => {
    const texto = await perguntar({ title: 'Nova pasta', label: 'Nome da pasta', placeholder: 'Ex.: Campanha de Natal', confirmLabel: 'Criar' });
    if (texto === null) return false;
    const nome = nomeDePasta(texto);
    if (!nome) { toast.error('Dê um nome para a pasta.'); return false; }
    const p = await pastas.criar(nome, profile?.id);
    if (!p) { toast.error('Não foi possível criar a pasta.'); return false; }
    if (levar.length && !await pastas.mover(levar, p.id, profile?.id)) { toast.error('A pasta foi criada, mas não consegui mover.'); return false; }
    toast.success(`Pasta “${nome}” criada ✓`);
    return true;
  };

  const renomearPasta = async (p: PastaDeEntregas) => {
    const texto = await perguntar({ title: 'Renomear pasta', label: 'Nome da pasta', value: p.nome, confirmLabel: 'Salvar' });
    const nome = texto === null ? null : nomeDePasta(texto);
    if (!nome || nome === p.nome) return;
    if (!await pastas.renomear(p.id, nome)) toast.error('Não foi possível renomear.');
  };

  const excluirPasta = async (p: PastaDeEntregas) => {
    const n = groups.filter(g => pastas.pastaDe[g.id] === p.id).length;
    const ok = await confirm({
      title: `Excluir a pasta “${p.nome}”?`,
      message: n === 0 ? 'A pasta está vazia.' : `${n === 1 ? 'A entrega volta' : `As ${n} entregas voltam`} para fora da pasta. Nenhum vídeo é apagado e nada muda no Google Drive.`,
      confirmLabel: 'Excluir pasta', danger: true,
    });
    if (!ok) return;
    if (!await pastas.excluir(p.id)) toast.error('Não foi possível excluir a pasta.');
  };

  // Arrastar uma entrega (não confundir com arrastar arquivo, que envia vídeo).
  const arrasto = (g: Group) => (!podeOrganizar || !pastas.pastas.length || renaming?.id === g.current.id) ? {} : {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(ARRASTE_DE_ENTREGA, g.id);
      e.dataTransfer.effectAllowed = 'move';
      // Depois do evento: mexer na tela durante o dragstart faz o navegador cancelar o arraste.
      setTimeout(() => setArrastando(g.id), 0);
    },
    onDragEnd: () => { setArrastando(null); setAlvo(null); },
  };

  const destinoDeArrasto = (destino: string) => !podeOrganizar ? {} : {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(ARRASTE_DE_ENTREGA)) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (alvo !== destino) setAlvo(destino);
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setAlvo(a => a === destino ? null : a); },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData(ARRASTE_DE_ENTREGA);
      if (!id) return;
      e.preventDefault(); e.stopPropagation();
      setArrastando(null); setAlvo(null);
      // Arrastar uma das selecionadas leva a seleção inteira.
      moverEntregas(selected.has(id) ? [...selected] : [id], destino === 'fora' ? null : destino);
    },
  };

  // ── Ações de um vídeo: 2 botões visíveis + menu ⋯ (compartilhado grade/lista) ──
  // Chamada como função ({RowActions({ g })}), nunca como <RowActions/>: declarado aqui dentro,
  // o React o trataria como componente novo a cada atualização e recriaria o botão ⋯ (e o clique
  // dele se perderia). Mesma razão de VideoCard e VideoRow lá embaixo. Não pode ter hooks.
  const RowActions = ({ g, compact }: { g: Group; compact?: boolean }) => {
    const v = g.current;
    const link = linksByGroup[g.id];
    const isBusy = busy === v.id;
    const h = compact ? 'h-7' : 'h-8';
    const iconSz = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';
    return (
      <div className={clsx('flex items-center gap-1.5', compact && 'flex-shrink-0')}>
        {v.status === 'APROVADO' && v.approved_file_id ? (
          <a href={driveFileUrl(v.approved_file_id)} target="_blank" rel="noopener noreferrer"
            className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos bg-green-500/15 border border-green-500/40 text-green-500 text-[11px] font-black flex items-center justify-center gap-1.5 hover:bg-green-500/25 whitespace-nowrap')}>
            <DownloadCloud className={iconSz} /> vFINAL
          </a>
        ) : v.status === 'APROVADO' ? (
          <span className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos border border-lumos-border text-lumos-text-secondary text-[11px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap')}>
            <Clock className="w-3 h-3 animate-pulse" /> {compact ? '…' : 'vFINAL…'}
          </span>
        ) : (
          <button type="button" onClick={() => openReview(g)} disabled={isBusy}
            className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos bg-lumos-yellow/15 border border-lumos-yellow/40 text-lumos-yellow text-[11px] font-black flex items-center justify-center gap-1.5 hover:bg-lumos-yellow/25 disabled:opacity-50 whitespace-nowrap')}>
            <Play className={iconSz} /> Revisar
          </button>
        )}

        <button type="button" onClick={() => copiarLinkInterno(g)}
          title="Copiar link da revisão interna — só a equipe logada abre; não muda o status do vídeo"
          aria-label="Copiar link da revisão interna"
          className={clsx(h, 'w-8 flex-shrink-0 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 flex items-center justify-center')}>
          <Users className={iconSz} />
        </button>

        {canManage && !liberadoPraCliente(v.status) ? (
          // Em revisão interna não existe link pra copiar. O botão fica visível
          // e travado, dizendo o porquê — some a chance de mandar material cru
          // pro cliente, e a pessoa entende o processo em vez de só ser barrada.
          <button type="button" disabled
            title="O link é do cliente. Aprove internamente primeiro (menu ··· → Aprovado internamente)."
            className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos border border-lumos-border/60 text-lumos-text-secondary/70 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-not-allowed whitespace-nowrap')}>
            <Lock className={clsx(iconSz, 'flex-shrink-0')} /> {compact ? '' : <span className="truncate">Só após aval interno</span>}
          </button>
        ) : canManage && link ? (
          <button type="button" onClick={() => copyLink(link.token)}
            title="Copia o link do cliente — não muda o status do vídeo"
            className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos border border-lumos-border text-lumos-text-primary text-[11px] font-black flex items-center justify-center gap-1.5 hover:border-lumos-yellow/50 whitespace-nowrap')}>
            <Copy className={clsx(iconSz, 'flex-shrink-0')} /> {compact ? '' : <span className="truncate">Link do cliente</span>}
          </button>
        ) : canManage ? (
          <button type="button" onClick={() => generateLink(g)} disabled={isBusy}
            className={clsx(h, compact ? 'px-2.5' : 'flex-1 min-w-0', 'rounded-lumos border border-lumos-border text-lumos-text-primary text-[11px] font-black flex items-center justify-center gap-1.5 hover:border-lumos-yellow/50 disabled:opacity-50 whitespace-nowrap')}>
            <Link2 className={clsx(iconSz, 'flex-shrink-0')} /> {compact ? '' : <span className="truncate">Gerar link do cliente</span>}
          </button>
        ) : null}

        {isAdmin && acessosPorVideo && liberadoPraCliente(v.status) && (link || acessosPorVideo[g.id]?.length) ? (
          <IndicadorDeAcessos titulo={v.file_name} linhas={acessosPorVideo[g.id] ?? []} compact={compact} />
        ) : null}

        {(canManage || podePortfolio) && (
          <div className="flex-shrink-0">
            <button type="button"
              onClick={e => {
                setStackMenuFor(null); setPastaMenuFor(null);
                if (menuFor === g.id) { setMenuFor(null); return; }
                // Posiciona o menu (fixed) abaixo ou acima do botão, conforme o espaço.
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const estH = 360;
                setMenuPos({
                  top: r.bottom + 4 + estH > window.innerHeight - 8 && r.top - estH - 4 > 8 ? r.top - estH - 4 : r.bottom + 4,
                  right: Math.max(8, window.innerWidth - r.right),
                });
                setMenuFor(g.id);
              }}
              data-menu-anchor={g.id}
              className={clsx(h, 'w-8 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 flex items-center justify-center')} title="Mais ações">
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {menuFor === g.id && menuPos && createPortal(<>
              <div className="fixed inset-0 z-[300]" onClick={() => setMenuFor(null)} />
              <div ref={fitMenu} style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
                className="z-[301] w-60 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl py-1 max-h-[70vh] overflow-y-auto custom-scrollbar">
                {canManage && (<>
                {/* Transições */}
                {v.status === 'EM_REVISAO_INTERNA' && podeAvalInterno && (<>
                  <MenuItem icon={Send} label="Aprovado internamente: enviar ao cliente" onClick={() => transition(v, 'EM_REVISAO_CLIENTE')} />
                  <MenuItem icon={RotateCcw} label="Pedir alteração (interna)" danger onClick={() => transition(v, 'ALTERACOES_INTERNAS')} />
                </>)}
                {v.status === 'EM_REVISAO_CLIENTE' && (<>
                  <MenuItem icon={CircleCheckBig} label="Marcar: cliente aprovou" onClick={() => transition(v, 'APROVADO')} />
                  <MenuItem icon={RotateCcw} label="Marcar: cliente pediu ajustes" danger onClick={() => transition(v, 'ALTERACOES_CLIENTE')} />
                </>)}
                {(v.status === 'ALTERACOES_INTERNAS' || v.status === 'ALTERACOES_CLIENTE') && podeAvalInterno && (<>
                  <MenuItem icon={Play} label="Voltar pra revisão interna" onClick={() => transition(v, 'EM_REVISAO_INTERNA')} />
                  <MenuItem icon={Send} label="Enviar ao cliente" onClick={() => transition(v, 'EM_REVISAO_CLIENTE')} />
                </>)}
                {v.status === 'APROVADO' && (
                  <MenuItem icon={RotateCcw} label="Reabrir (revisão interna)" onClick={() => transition(v, 'EM_REVISAO_INTERNA')} />
                )}
                <div className="h-px bg-lumos-border my-1" />

                {/* Link do cliente */}
                {link && (<>
                  <MenuItem icon={ExternalLink} label="Abrir link do cliente" onClick={() => { setMenuFor(null); window.open(caminhoComoCliente(link.token), '_blank'); }} />
                  <MenuItem icon={Droplet} label={link.watermark ? 'Marca d’água: ligada' : 'Marca d’água: desligada'} active={link.watermark} onClick={() => toggleLinkFlag(g.id, 'watermark')} />
                  <MenuItem icon={DownloadCloud} label={link.allow_download ? 'Download: liberado' : 'Download: bloqueado'} active={link.allow_download} onClick={() => toggleLinkFlag(g.id, 'allow_download')} />
                  {canManage && <MenuItem icon={Ban} label="Revogar link do cliente" danger onClick={() => revogarLink(g)} />}
                  <div className="h-px bg-lumos-border my-1" />
                </>)}
                {/* Arquivo */}
                <MenuItem icon={ExternalLink} label="Abrir no Google Drive" onClick={() => { setMenuFor(null); window.open(v.drive_web_link || driveFileUrl(v.drive_file_id), '_blank'); }} />
                <MenuItem icon={Pencil} label="Renomear" onClick={() => startRename(v)} />
                {g.count > 1 && <MenuItem icon={Scissors} label="Separar esta versão" onClick={() => unstack(v)} />}
                {groups.length > 1 && (
                  <MenuItem icon={Layers} label="Agrupar como versão de…" onClick={() => { setMenuFor(null); setStackMenuFor(g.id); }} />
                )}
                {pastas.disponivel && (
                  <MenuItem icon={FolderInput} label="Mover para pasta…" onClick={() => { setMenuFor(null); setPastaMenuFor(g.id); }} />
                )}
                <div className="h-px bg-lumos-border my-1" />
                <MenuItem icon={Trash2} label="Excluir vídeo" danger onClick={() => { setMenuFor(null); setSelected(new Set([g.id])); setConfirmingDelete(true); }} />
                </>)}

                {/* Portfólio: só vídeo APROVADO entra, e entra pela versão aprovada (a atual do grupo). */}
                {podePortfolio && (noPortfolio(g) ? (<>
                  {canManage && <div className="h-px bg-lumos-border my-1" />}
                  <MenuItem icon={Pencil} label="Editar no portfólio" onClick={() => { setMenuFor(null); setAlvoPortfolio({ modo: 'editar', item: noPortfolio(g)! }); }} />
                  <MenuItem icon={Copy} label="Copiar link do portfólio" onClick={() => { setMenuFor(null); copiarLinkPortfolio(noPortfolio(g)!); }} />
                  <MenuItem icon={Ban} label="Remover do portfólio" danger onClick={() => { setMenuFor(null); removerPortfolio(g); }} />
                </>) : v.status === 'APROVADO' ? (<>
                  {canManage && <div className="h-px bg-lumos-border my-1" />}
                  <MenuItem icon={Star} label="Promover para portfólio" onClick={() => { setMenuFor(null); setAlvoPortfolio({ modo: 'novo', video_version_id: v.id, group_id: v.group_id, project_id: v.project_id, file_name: v.file_name }); }} />
                </>) : (!canManage && (
                  <p className="px-3 py-2 text-[11px] text-lumos-text-secondary">Só vídeos aprovados entram no portfólio.</p>
                )))}
              </div>
            </>, document.body)}

            {pastaMenuFor === g.id && menuPos && createPortal(<>
              <div className="fixed inset-0 z-[300]" onClick={() => setPastaMenuFor(null)} />
              {/* A posição veio do menu ⋯ (alto): aberto para cima, este menu menor encosta no botão. */}
              <div ref={el => {
                  fitMenu(el);
                  const r = el && document.querySelector(`[data-menu-anchor="${g.id}"]`)?.getBoundingClientRect();
                  if (el && r && menuPos.top < r.top) el.style.top = `${Math.max(8, r.top - el.offsetHeight - 4)}px`;
                }} style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
                className="z-[301] w-60 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl py-1 max-h-[70vh] overflow-y-auto custom-scrollbar">
                <p className="text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/70 px-3 py-1.5">Mover para pasta</p>
                {pastas.pastas.map(p => (
                  <MenuItem key={p.id} icon={Folder} label={p.nome} active={pastas.pastaDe[g.id] === p.id}
                    onClick={() => { setPastaMenuFor(null); moverEntregas([g.id], p.id); }} />
                ))}
                {pastas.pastaDe[g.id] && (
                  <MenuItem icon={RotateCcw} label="Tirar da pasta" onClick={() => { setPastaMenuFor(null); moverEntregas([g.id], null); }} />
                )}
                <div className="h-px bg-lumos-border my-1" />
                <MenuItem icon={FolderPlus} label="Nova pasta…" onClick={() => { setPastaMenuFor(null); novaPasta([g.id]); }} />
              </div>
            </>, document.body)}

            {stackMenuFor === g.id && menuPos && createPortal(<>
              <div className="fixed inset-0 z-[300]" onClick={() => setStackMenuFor(null)} />
              <div ref={fitMenu} style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
                className="z-[301] w-60 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl p-1 max-h-[70vh] overflow-y-auto custom-scrollbar">
                <p className="text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/70 px-2 py-1.5">Empilhar como versão de:</p>
                {groups.filter(o => o.id !== g.id).map(o => (
                  <button key={o.id} type="button" onClick={() => stackInto(g, o)}
                    className="w-full text-left px-2 py-1.5 text-[11px] font-semibold text-lumos-text-primary hover:bg-lumos-text-secondary/10 rounded truncate">
                    {o.current.file_name}
                  </button>
                ))}
              </div>
            </>, document.body)}
          </div>
        )}
      </div>
    );
  };

  // ── Card de um vídeo (grade) ─────────────────────────────────────────────
  const VideoCard = ({ g }: { g: Group }) => {
    const v = g.current;
    const isBusy = busy === v.id;
    const linked = tasks.find(t => t.id === v.task_id);
    const meta = [fmtDur(v.duration_ms), v.width ? `${v.width}×${v.height}` : null, v.fps ? String(v.fps) : null, fmtSize(v.size_bytes)].filter(Boolean).join(' · ');
    const totalComments = g.versions.reduce((acc, x) => acc + (counts[x.id] || 0), 0);

    return (
      <div {...arrasto(g)} className={clsx('border rounded-lumos overflow-hidden bg-lumos-surface transition-colors flex flex-col',
        selected.has(g.id) ? 'border-lumos-yellow/60' : 'border-lumos-border hover:border-lumos-yellow/30', arrastando === g.id && 'opacity-50')}>
        {/* Thumb */}
        <button type="button" onClick={() => openReview(g)} disabled={isBusy}
          className="relative aspect-[16/10] bg-lumos-bg/70 flex items-center justify-center group/thumb overflow-hidden">
          {capaDe(v)
            ? <img src={capaDe(v)!} alt="" loading="lazy" draggable={false} className="w-full h-full object-cover"
                onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            : <Film className="w-8 h-8 text-lumos-text-secondary/25" />}
          <span className="absolute inset-0 bg-black/0 group-hover/thumb:bg-black/25 transition-colors flex items-center justify-center">
            <span className="w-10 h-10 rounded-full bg-lumos-yellow/90 text-black flex items-center justify-center opacity-0 group-hover/thumb:opacity-100 transition-opacity">
              <Play className="w-4 h-4 ml-0.5" fill="currentColor" />
            </span>
          </span>
          <span className="absolute top-2 left-2 flex items-center gap-1">
            <span className="text-[9px] font-black bg-black/60 text-white px-2 py-0.5 rounded-full tracking-wider">{vLabel(v.versao)}</span>
            {noPortfolio(g) && <SeloPortfolio />}
            {g.count > 1 && (
              <span onClick={e => { e.stopPropagation(); toggleGroupOpen(g.id); }}
                className="text-[9px] font-black bg-black/60 text-white px-1.5 py-0.5 rounded-full cursor-pointer hover:bg-black/80" title="Ver versões">
                {g.count} versões
              </span>
            )}
          </span>
          <span className={clsx('absolute top-2 right-2 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border backdrop-blur-sm', STATUS_UI[v.status].color)}>
            {STATUS_UI[v.status].label}
          </span>
          {canManage && (
            <span onClick={e => { e.stopPropagation(); toggleSelect(g.id); }}
              className="absolute bottom-2 left-2 w-5 h-5 rounded bg-black/50 flex items-center justify-center">
              <input type="checkbox" className="accent-lumos-yellow cursor-pointer pointer-events-none" checked={selected.has(g.id)} readOnly />
            </span>
          )}
          {totalComments > 0 && (
            <span className="absolute bottom-2 right-2 text-[9px] font-black bg-black/60 text-white px-2 py-0.5 rounded-full flex items-center gap-1">
              <MessageSquare className="w-2.5 h-2.5" /> {totalComments}
            </span>
          )}
        </button>

        {/* Corpo */}
        <div className="p-3 flex-1 flex flex-col">
          {renaming?.id === v.id ? (
            <input autoFocus value={renaming.value}
              onChange={e => setRenaming(r => r && { ...r, value: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
              onBlur={saveRename}
              className="input-lumos h-7 text-xs w-full" />
          ) : (
            <p className="text-[13px] font-bold text-lumos-text-primary truncate" title={v.file_name}>{v.file_name}</p>
          )}
          <p className="text-[10.5px] text-lumos-text-secondary truncate mt-0.5">
            {meta}{meta ? ' · ' : ''}<span title={`Enviado ${haQuanto(v.uploaded_at || v.created_at)}`}>{textoEnvio(v.uploaded_at, v.created_at, v.uploaded_by)}</span>
          </p>

          {/* Tarefa vinculada */}
          <div className="mt-2 min-h-[26px]">
            {canManage ? (
              <div className="flex items-center gap-1.5">
                <Select
                  value={v.task_id || ''}
                  onChange={val => linkTask(g, val)}
                  searchable searchPlaceholder="Buscar tarefa…"
                  placeholder="⚠ Sem tarefa"
                  menuClassName="min-w-[220px]"
                  className={clsx('w-full h-7 px-2 rounded text-[10.5px] font-bold border bg-transparent',
                    v.task_id ? 'border-lumos-border text-lumos-text-secondary hover:border-lumos-yellow/40' : 'border-red-500/40 text-red-400')}
                  options={[{ value: '', label: 'Sem tarefa' }, ...tasks.map(t => ({ value: t.id, label: t.titulo }))]}
                />
              </div>
            ) : (
              <p className="text-[10.5px] text-lumos-text-secondary truncate">
                {linked ? <>Tarefa: <span className="text-lumos-text-primary font-bold">{linked.titulo}</span></> : <span className="text-red-400 font-bold">Sem tarefa</span>}
              </p>
            )}
          </div>

          {/* Decisão do cliente (quando houver) */}
          {v.client_decision && (
            <p className={clsx('text-[10.5px] font-bold mt-2 flex items-center gap-1.5',
              v.client_decision === 'aprovado' ? 'text-green-500' : 'text-red-400')}>
              <UserCheck className="w-3 h-3 flex-shrink-0" />
              {v.client_decision === 'aprovado' ? 'Aprovado por' : 'Ajustes pedidos por'} {v.client_decided_by} · {fmtDate(v.client_decided_at)}
            </p>
          )}

          {/* Ações: 2 visíveis + menu */}
          <div className="mt-3">
            {RowActions({ g })}
          </div>

          {/* Versões (expandido) */}
          {openGroups.has(g.id) && g.count > 1 && (
            <div className="mt-3 pt-2 border-t border-dashed border-lumos-border space-y-1">
              {g.versions.map(ver => (
                <div key={ver.id} className="flex items-center gap-2 text-[10.5px]">
                  <span className="font-black text-lumos-text-primary w-8 flex-shrink-0">{vLabel(ver.versao)}</span>
                  <a href={ver.drive_web_link || driveFileUrl(ver.drive_file_id)} target="_blank" rel="noopener noreferrer"
                    className="text-lumos-text-secondary hover:text-lumos-yellow truncate flex-1">{ver.file_name}</a>
                  {(counts[ver.id] || 0) > 0 && <span className="text-lumos-text-secondary flex items-center gap-0.5 flex-shrink-0"><MessageSquare className="w-2.5 h-2.5" />{counts[ver.id]}</span>}
                  <span className="text-lumos-text-secondary/70 flex-shrink-0">{fmtDate(ver.uploaded_at || ver.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  // ── Linha de um vídeo (lista) — mesma informação do card, mais densa ─────
  const VideoRow = ({ g }: { g: Group }) => {
    const v = g.current;
    const linked = tasks.find(t => t.id === v.task_id);
    const meta = [fmtDur(v.duration_ms), v.width ? `${v.width}×${v.height}` : null, fmtSize(v.size_bytes)].filter(Boolean).join(' · ');
    const totalComments = g.versions.reduce((acc, x) => acc + (counts[x.id] || 0), 0);

    return (
      <div {...arrasto(g)} className={clsx('border-b border-lumos-border/60 last:border-b-0', arrastando === g.id && 'opacity-50')}>
      <div className={clsx('flex items-center gap-3 px-3 py-2.5 transition-colors',
        selected.has(g.id) ? 'bg-lumos-yellow/[0.06]' : 'hover:bg-lumos-text-secondary/[0.03]')}>
        {canManage && (
          <input type="checkbox" className="accent-lumos-yellow cursor-pointer flex-shrink-0" checked={selected.has(g.id)} onChange={() => toggleSelect(g.id)} />
        )}

        {/* Thumb pequena */}
        <button type="button" onClick={() => openReview(g)}
          className="relative w-16 h-10 rounded bg-lumos-bg/70 flex items-center justify-center overflow-hidden flex-shrink-0 group/thumb">
          {capaDe(v) ? <img src={capaDe(v)!} alt="" loading="lazy" draggable={false} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Film className="w-4 h-4 text-lumos-text-secondary/25" />}
          <span className="absolute inset-0 bg-black/0 group-hover/thumb:bg-black/30 transition-colors flex items-center justify-center">
            <Play className="w-3 h-3 text-white opacity-0 group-hover/thumb:opacity-100" fill="currentColor" />
          </span>
        </button>

        {/* Nome + meta */}
        <div className="min-w-0 flex-1 max-w-[260px]">
          {renaming?.id === v.id ? (
            <input autoFocus value={renaming.value}
              onChange={e => setRenaming(r => r && { ...r, value: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
              onBlur={saveRename}
              className="input-lumos h-7 text-xs w-full" onClick={e => e.stopPropagation()} />
          ) : (
            <p className="text-[12.5px] font-bold text-lumos-text-primary truncate" title={v.file_name}>{v.file_name}</p>
          )}
          <p className="text-[10px] text-lumos-text-secondary truncate">{meta || '—'}</p>
          {noPortfolio(g) && <span className="mt-0.5 inline-flex"><SeloPortfolio /></span>}
        </div>

        {/* Versão + comentários */}
        <div className="flex items-center gap-1.5 flex-shrink-0 w-20">
          <span className="text-[9px] font-black bg-lumos-text-secondary/10 text-lumos-text-secondary px-1.5 py-0.5 rounded-full">{vLabel(v.versao)}</span>
          {g.count > 1 && (
            <button type="button" onClick={() => toggleGroupOpen(g.id)} className="text-[9px] font-black text-lumos-text-secondary hover:text-lumos-yellow" title="Ver versões">×{g.count}</button>
          )}
          {totalComments > 0 && (
            <span className="text-[9px] font-bold text-lumos-text-secondary flex items-center gap-0.5"><MessageSquare className="w-2.5 h-2.5" />{totalComments}</span>
          )}
        </div>

        {/* Status */}
        {/* A coluna tem largura fixa (alinha as linhas); a pílula dentro dela
            mede o próprio texto. Com largura fixa NA pílula, o rótulo mais
            longo ("Alterações (cliente)") vazava pra fora do contorno. */}
        <div className="flex-shrink-0 w-[188px] flex justify-center">
          <span className={clsx('text-[9px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border whitespace-nowrap max-w-full',STATUS_UI[v.status].color)}>
            {STATUS_UI[v.status].label}
          </span>
        </div>

        {/* Tarefa */}
        <div className="w-40 flex-shrink-0">
          {canManage ? (
            <Select
              value={v.task_id || ''}
              onChange={val => linkTask(g, val)}
              searchable searchPlaceholder="Buscar tarefa…"
              placeholder="⚠ Sem tarefa"
              menuClassName="min-w-[220px]"
              className={clsx('w-full h-7 px-2 rounded text-[10.5px] font-bold border bg-transparent',
                v.task_id ? 'border-lumos-border text-lumos-text-secondary hover:border-lumos-yellow/40' : 'border-red-500/40 text-red-400')}
              options={[{ value: '', label: 'Sem tarefa' }, ...tasks.map(t => ({ value: t.id, label: t.titulo }))]}
            />
          ) : (
            <p className="text-[10.5px] text-lumos-text-secondary truncate">
              {linked ? linked.titulo : <span className="text-red-400 font-bold">Sem tarefa</span>}
            </p>
          )}
        </div>

        {/* Decisão do cliente */}
        <div className="w-8 flex-shrink-0 flex justify-center" title={v.client_decision ? `${v.client_decision === 'aprovado' ? 'Aprovado' : 'Ajustes pedidos'} por ${v.client_decided_by} · ${fmtDate(v.client_decided_at)}` : undefined}>
          {v.client_decision && (
            <UserCheck className={clsx('w-3.5 h-3.5', v.client_decision === 'aprovado' ? 'text-green-500' : 'text-red-400')} />
          )}
        </div>

        {RowActions({ g, compact: true })}
      </div>

      {/* Versões (expandido) */}
      {openGroups.has(g.id) && g.count > 1 && (
        <div className="px-4 pb-2.5 pl-[52px] space-y-1 bg-lumos-bg/20">
          {g.versions.map(ver => (
            <div key={ver.id} className="flex items-center gap-2 text-[10.5px]">
              <span className="font-black text-lumos-text-primary w-8 flex-shrink-0">{vLabel(ver.versao)}</span>
              <a href={ver.drive_web_link || driveFileUrl(ver.drive_file_id)} target="_blank" rel="noopener noreferrer"
                className="text-lumos-text-secondary hover:text-lumos-yellow truncate flex-1 max-w-xs">{ver.file_name}</a>
              {(counts[ver.id] || 0) > 0 && <span className="text-lumos-text-secondary flex items-center gap-0.5 flex-shrink-0"><MessageSquare className="w-2.5 h-2.5" />{counts[ver.id]}</span>}
              <span className="text-lumos-text-secondary/70 flex-shrink-0">{fmtDate(ver.uploaded_at || ver.created_at)}</span>
            </div>
          ))}
        </div>
      )}
      </div>
    );
  };

  // VideoCard e VideoRow são chamadas como função, não como <VideoCard/>: são declaradas DENTRO deste
  // componente, então a cada atualização de estado (abrir um menu, uma capa que chega) o React as via
  // como componentes novos e RECRIAVA todas as linhas. Com dezenas de vídeos isso engolia o clique no ⋯
  // (o botão era trocado entre o botão do mouse descer e subir) e a rolagem da página pulava.
  const listaDeVideos = (lista: Group[]) => viewMode === 'grid' ? (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
      {lista.map(g => <Fragment key={g.id}>{VideoCard({ g })}</Fragment>)}
    </div>
  ) : (
    <div className="border border-lumos-border rounded-lumos overflow-hidden">
      {lista.map(g => <Fragment key={g.id}>{VideoRow({ g })}</Fragment>)}
    </div>
  );

  const { nasPastas, soltas } = separarPorPasta(shownGroups, g => g.id, pastas.pastaDe, pastas.pastas);
  // Com busca ou filtro ligado: pasta sem resultado some e nada fica recolhido escondendo resultado.
  const pastasVisiveis = filtrando ? pastas.pastas.filter(p => nasPastas[p.id]?.length) : pastas.pastas;
  const blocosDeMes = agruparPorMes(soltas, g => g.current.uploaded_at || g.current.created_at, ordem === 'antigas');
  const aberto = (chave: string) => filtrando || !fechados.has(chave);

  const cabecalhoDeBloco = (chave: string, rotulo: string, quantas: number, icone?: React.ReactNode) => (
    <button type="button" onClick={() => alternarBloco(chave)} disabled={filtrando} aria-expanded={aberto(chave)}
      className="flex-1 min-w-0 flex items-center gap-2 py-1.5 text-left">
      {aberto(chave) ? <ChevronDown className="w-3.5 h-3.5 text-lumos-text-secondary flex-shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-lumos-text-secondary flex-shrink-0" />}
      {icone}
      <span className="text-[12px] font-black text-lumos-text-primary truncate">{rotulo}</span>
      <span className="text-[10px] font-bold text-lumos-text-secondary tabular-nums flex-shrink-0">{quantas}</span>
    </button>
  );

  const conteudoOrganizado = (
    <div className="space-y-4">
      {pastasVisiveis.length > 0 && (
        <div className="space-y-2">
          {pastasVisiveis.map(p => {
            const chave = `pasta:${p.id}`;
            const itens = nasPastas[p.id] || [];
            return (
              <div key={p.id} {...destinoDeArrasto(p.id)}
                className={clsx('rounded-lumos border px-2.5 transition-colors', alvo === p.id ? 'border-lumos-yellow bg-lumos-yellow/10' : 'border-lumos-border bg-lumos-bg/30')}>
                <div className="flex items-center gap-1">
                  {cabecalhoDeBloco(chave, p.nome, itens.length, <Folder className="w-4 h-4 text-lumos-yellow flex-shrink-0" />)}
                  {podeOrganizar && (<>
                    <button type="button" onClick={() => renomearPasta(p)} title="Renomear pasta" aria-label={`Renomear a pasta ${p.nome}`}
                      className="p-1.5 rounded text-lumos-text-secondary hover:text-lumos-yellow flex-shrink-0"><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => excluirPasta(p)} title="Excluir pasta (os vídeos ficam)" aria-label={`Excluir a pasta ${p.nome}`}
                      className="p-1.5 rounded text-lumos-text-secondary hover:text-red-400 flex-shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
                  </>)}
                </div>
                {aberto(chave) && (
                  <div className="pb-2.5">
                    {itens.length ? listaDeVideos(itens) : (
                      <p className="text-[11px] text-lumos-text-secondary italic px-1 pb-1">
                        Pasta vazia.{podeOrganizar && ' Arraste uma entrega para cá ou use ⋯ → Mover para pasta.'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {arrastando && pastas.pastaDe[arrastando] && (
        <div {...destinoDeArrasto('fora')}
          className={clsx('rounded-lumos border-2 border-dashed py-3 text-center text-[11px] font-bold', alvo === 'fora' ? 'border-lumos-yellow bg-lumos-yellow/10 text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary')}>
          Solte aqui para tirar da pasta
        </div>
      )}

      {blocosDeMes.map(b => {
        const chave = `mes:${b.chave}`;
        return (
          <div key={b.chave} {...(arrastando && pastas.pastaDe[arrastando] ? destinoDeArrasto('fora') : {})}>
            <div className="flex items-center gap-3 mb-1">
              <div className="flex min-w-0">{cabecalhoDeBloco(chave, b.rotulo, b.itens.length)}</div>
              <div className="flex-1 h-px bg-lumos-border/60" />
            </div>
            {aberto(chave) && listaDeVideos(b.itens)}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
    <div className="card p-5 md:p-6 relative"
      onDragOver={e => { if (canManage && !uploading && Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setFileDragging(true); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDragging(false); }}
      onDrop={e => { if (canManage && Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setFileDragging(false); enfileirar(e.dataTransfer.files); } }}
    >
      {fileDragging && (
        <div className="absolute inset-0 z-40 rounded-lumos border-2 border-dashed border-lumos-yellow bg-lumos-yellow/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <p className="text-sm font-black text-lumos-yellow flex items-center gap-2"><Upload className="w-5 h-5" /> Solte os vídeos aqui pra enviar</p>
        </div>
      )}
      <input ref={fileInputRef} type="file" accept="video/*" multiple className="hidden"
        onChange={e => { enfileirar(e.target.files); e.target.value = ''; }} />

      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <h3 className="text-xs font-black text-lumos-text-primary uppercase tracking-widest flex items-center gap-2">
          <Film className="w-4 h-4 text-lumos-yellow" /> Entregas de vídeo
          {groups.length > 0 && <span className="text-lumos-text-secondary font-bold normal-case tracking-normal">· {groups.length} vídeo{groups.length > 1 ? 's' : ''}</span>}
        </h3>

        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={scanNow} disabled={scanning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lumos text-[11px] font-bold border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary/40 transition-all disabled:opacity-60"
            title="Procura vídeos novos no Drive agora">
            <RefreshCw className={clsx('w-3.5 h-3.5', scanning && 'animate-spin')} /> {scanning ? 'Verificando…' : 'Verificar agora'}
          </button>
          {uploadFolderUrl && (
            <a href={uploadFolderUrl} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lumos text-[11px] font-bold border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary transition-all"
              title="Abre a pasta 06_ENTREGA/01_REVISAO no Google Drive">
              <FolderUp className="w-3.5 h-3.5" /> Drive
            </a>
          )}
          {podeOrganizar && (
            <button type="button" onClick={() => novaPasta()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lumos text-[11px] font-bold border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary/40 transition-all"
              title="Cria uma pasta para organizar as entregas aqui no app (o cliente não vê)">
              <FolderPlus className="w-3.5 h-3.5" /> Nova pasta
            </button>
          )}
          {canManage && (
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lumos text-[11px] font-bold bg-lumos-yellow text-black hover:brightness-95 transition-all disabled:opacity-60"
              title="Envia um vídeo do seu computador direto pro Drive e pra revisão">
              <Upload className="w-3.5 h-3.5" /> Enviar vídeo
            </button>
          )}
        </div>
      </div>

      {/* Busca + filtro por etapa */}
      {groups.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap mb-4">
          <div className="relative flex-1 min-w-[170px] max-w-xs">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-lumos-text-secondary pointer-events-none" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar vídeo ou tarefa…" className="input-lumos w-full h-9 pl-9 text-xs" />
          </div>
          <div className="w-44 flex-shrink-0">
            <Select value={statusFilter} onChange={setStatusFilter} ariaLabel="Filtrar por etapa" menuClassName="min-w-[190px]"
              className={clsx('w-full h-9 px-3 rounded-lumos border bg-lumos-surface text-[11px] font-bold transition-colors',
                statusFilter !== 'all' ? 'border-lumos-yellow/60 text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/40')}
              options={[{ value: 'all', label: 'Todas as etapas' },
                ...(Object.keys(STATUS_UI) as ReviewStatus[])
                  .filter(s => (statusCounts[s] || 0) > 0)
                  .map(s => ({ value: s, label: `${STATUS_UI[s].label} · ${statusCounts[s]}` }))]} />
          </div>

          {/* Mês do envio */}
          <div className="w-40 flex-shrink-0">
            <SeletorMes value={mes} onChange={setMes} chaves={mesesDosGrupos} ariaLabel="Filtrar por mês de envio"
              className={clsx('w-full h-9 px-3 rounded-lumos border bg-lumos-surface text-[11px] font-bold transition-colors',
                mes ? 'border-lumos-yellow/60 text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/40')} />
          </div>

          {/* Filtro por tarefa. Só aparece quando há tarefa em jogo: num projeto
              sem tarefa nenhuma seria um controle que não faz nada. */}
          {(tasks.length > 0 || taskCounts['__sem__'] !== groups.length) && (
            <div className="w-52 flex-shrink-0">
              <Select value={taskFilter} onChange={setTaskFilter} ariaLabel="Filtrar por tarefa" menuClassName="min-w-[240px]"
                searchable={tasks.length > 6} searchPlaceholder="Buscar tarefa…"
                className={clsx('w-full h-9 px-3 rounded-lumos border bg-lumos-surface text-[11px] font-bold transition-colors',
                  taskFilter !== 'all' ? 'border-lumos-yellow/60 text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/40')}
                options={[
                  { value: 'all', label: 'Todas as tarefas' },
                  ...tasks
                    .filter(t => (taskCounts[t.id] || 0) > 0)
                    .map(t => ({ value: t.id, label: `${t.titulo} · ${taskCounts[t.id]}` })),
                  ...(taskCounts['__sem__'] ? [{ value: 'none', label: `Sem tarefa · ${taskCounts['__sem__']}` }] : []),
                ]} />
            </div>
          )}

          {/* Ordem da lista */}
          <div className="w-52 flex-shrink-0" title="Ordem da lista">
            <Select value={ordem} onChange={v => setOrdem(v as Ordem)} ariaLabel="Ordenar as entregas" menuClassName="min-w-[210px]"
              className={clsx('w-full h-9 px-3 rounded-lumos border bg-lumos-surface text-[11px] font-bold transition-colors',
                ordem !== 'recentes' ? 'border-lumos-yellow/60 text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/40')}
              options={[
                { value: 'recentes', label: 'Mais recentes primeiro' },
                { value: 'antigas', label: 'Mais antigas primeiro' },
                { value: 'mexidas', label: 'Mexidas por último' },
                { value: 'nome', label: 'Nome do arquivo (A a Z)' },
                { value: 'tarefa', label: 'Agrupadas por tarefa' },
                { value: 'etapa', label: 'Etapa do fluxo' },
              ]} />
          </div>

          {/* Selecionar todos os visíveis (base pra ação em lote) */}
          {canManage && shownGroups.length > 0 && (
            <label className="flex items-center gap-2 h-9 px-3 rounded-lumos border border-lumos-border bg-lumos-surface text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary cursor-pointer flex-shrink-0">
              <input type="checkbox" className="accent-lumos-yellow cursor-pointer"
                checked={selected.size > 0 && shownGroups.every(g => selected.has(g.id))}
                onChange={e => {
                  setConfirmingDelete(false);
                  setSelected(e.target.checked ? new Set(shownGroups.map(g => g.id)) : new Set());
                }} />
              Selecionar {filtrando ? 'filtrados' : 'todos'}
            </label>
          )}

          {thumbRunning > 0 && (
            <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-lumos-text-secondary flex-shrink-0" title="Gerando as miniaturas dos vídeos que ainda não tinham">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-lumos-yellow" /> gerando miniaturas…
            </span>
          )}
          {/* Grade / Lista */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lumos border border-lumos-border bg-lumos-surface flex-shrink-0 ml-auto">
            <button type="button" onClick={() => setViewMode('grid')} title="Ver em grade"
              className={clsx('h-8 w-8 rounded flex items-center justify-center transition-colors', viewMode === 'grid' ? 'bg-lumos-yellow/15 text-lumos-yellow' : 'text-lumos-text-secondary hover:text-lumos-text-primary')}>
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => setViewMode('list')} title="Ver em lista"
              className={clsx('h-8 w-8 rounded flex items-center justify-center transition-colors', viewMode === 'list' ? 'bg-lumos-yellow/15 text-lumos-yellow' : 'text-lumos-text-secondary hover:text-lumos-text-primary')}>
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {fila.length > 0 && (
        <div className="mb-4 p-3 rounded-lumos border border-lumos-yellow/30 bg-lumos-yellow/5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-lumos-text-primary uppercase tracking-wide flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-lumos-yellow" />
              {uploading ? 'Enviando' : 'Envio concluído'}
            </span>
            <span className="text-[11px] font-mono font-bold text-lumos-yellow tabular-nums">
              {fila.filter(i => i.status === 'ok').length}/{fila.length}
            </span>
          </div>

          {fila.map(i => (
            <div key={i.id}>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-bold text-lumos-text-primary truncate flex items-center gap-1.5">
                  {i.status === 'ok' && <Check className="w-3 h-3 text-green-500 flex-shrink-0" />}
                  {i.status === 'erro' && <AlertTriangle className="w-3 h-3 text-red-500 flex-shrink-0" />}
                  <span className="truncate">{i.file.name}</span>
                </span>
                <span className={clsx('text-[10.5px] font-mono font-bold flex-shrink-0 tabular-nums',
                  i.status === 'erro' ? 'text-red-500' : i.status === 'ok' ? 'text-green-500' : 'text-lumos-yellow')}>
                  {i.status === 'erro' ? 'falhou' : i.status === 'espera' ? 'na fila' : `${Math.round(i.pct * 100)}%`}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-lumos-text-secondary/20 overflow-hidden">
                <div className={clsx('h-full transition-all', i.status === 'erro' ? 'bg-red-500' : i.status === 'ok' ? 'bg-green-500' : 'bg-lumos-yellow')}
                  style={{ width: `${i.status === 'erro' ? 100 : Math.round(i.pct * 100)}%` }} />
              </div>
            </div>
          ))}

          {fila.some(i => i.status === 'erro') && (
            <button type="button"
              onClick={() => enfileirar(fila.filter(i => i.status === 'erro').map(i => i.file))}
              className="text-[10.5px] font-black uppercase tracking-wide text-lumos-yellow hover:underline">
              Tentar de novo os que falharam
            </button>
          )}
        </div>
      )}

      {canManage && selected.size > 0 && (
        <div className="mb-3 p-2.5 rounded-lumos border border-lumos-yellow/40 bg-lumos-yellow/[0.06]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-black text-lumos-text-primary bg-lumos-yellow/20 rounded-full px-2.5 py-1">
              {selected.size} selecionado{selected.size > 1 ? 's' : ''}
            </span>

            {confirmingDelete ? (
              <>
                <span className="text-[11px] font-bold text-red-400">Excluir e mandar pra lixeira do Drive?</span>
                <button onClick={() => setConfirmingDelete(false)} className="text-[11px] font-bold px-2.5 py-1.5 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary">Cancelar</button>
                <button onClick={deleteSelected} disabled={deleting} className="text-[11px] font-bold px-2.5 py-1.5 rounded-lumos bg-red-500 text-white hover:brightness-110 disabled:opacity-60 flex items-center gap-1">
                  {deleting ? <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Confirmar
                </button>
              </>
            ) : (<>
              {/* Etapa */}
              <div className="w-40 flex-shrink-0">
                <Select value="" onChange={v => batchTransition(v as ReviewStatus)} placeholder="Mover etapa" ariaLabel="Mover etapa em lote" menuClassName="min-w-[200px]"
                  className="w-full h-8 px-2.5 rounded-lumos border border-lumos-border bg-lumos-surface text-[11px] font-bold text-lumos-text-primary hover:border-lumos-yellow/50"
                  options={[
                    { value: 'EM_REVISAO_INTERNA', label: 'Revisão interna' },
                    ...(podeAvalInterno ? [{ value: 'EM_REVISAO_CLIENTE', label: 'Enviar ao cliente' }] : []),
                    { value: 'APROVADO', label: 'Cliente aprovou' },
                    { value: 'ALTERACOES_CLIENTE', label: 'Cliente pediu ajustes' },
                    { value: 'ALTERACOES_INTERNAS', label: 'Alteração interna' },
                  ]} />
              </div>

              {/* Tarefa */}
              <div className="w-44 flex-shrink-0">
                <Select value="" onChange={batchLinkTask} placeholder="Vincular tarefa" ariaLabel="Vincular tarefa em lote"
                  searchable searchPlaceholder="Buscar tarefa…" menuClassName="min-w-[240px]"
                  className="w-full h-8 px-2.5 rounded-lumos border border-lumos-border bg-lumos-surface text-[11px] font-bold text-lumos-text-primary hover:border-lumos-yellow/50"
                  options={[{ value: '', label: 'Sem tarefa' }, ...tasks.map(t => ({ value: t.id, label: t.titulo }))]} />
              </div>

              {/* Pasta */}
              {pastas.disponivel && (
                <div className="w-44 flex-shrink-0">
                  <Select value="" placeholder="Mover para pasta" ariaLabel="Mover para pasta em lote" menuClassName="min-w-[220px]"
                    onChange={async v => {
                      const ids = selectedGroups().map(g => g.id);
                      if (v === '__nova') { if (!await novaPasta(ids)) return; }   // desistiu: a seleção fica
                      else await moverEntregas(ids, v === '__fora' ? null : v);
                      setSelected(new Set());
                    }}
                    className="w-full h-8 px-2.5 rounded-lumos border border-lumos-border bg-lumos-surface text-[11px] font-bold text-lumos-text-primary hover:border-lumos-yellow/50"
                    options={[
                      ...pastas.pastas.map(p => ({ value: p.id, label: p.nome })),
                      { value: '__fora', label: 'Tirar da pasta' },
                      { value: '__nova', label: 'Nova pasta…' },
                    ]} />
                </div>
              )}

              {/* Link do cliente */}
              <div className="w-40 flex-shrink-0">
                <Select value="" placeholder="Link do cliente" ariaLabel="Ações de link em lote" menuClassName="min-w-[210px]"
                  onChange={v => {
                    if (v === 'gerar') batchGenerateLinks();
                    else if (v === 'wm_on') batchLinkFlag('watermark', true);
                    else if (v === 'wm_off') batchLinkFlag('watermark', false);
                    else if (v === 'dl_on') batchLinkFlag('allow_download', true);
                    else if (v === 'dl_off') batchLinkFlag('allow_download', false);
                  }}
                  className="w-full h-8 px-2.5 rounded-lumos border border-lumos-border bg-lumos-surface text-[11px] font-bold text-lumos-text-primary hover:border-lumos-yellow/50"
                  options={[
                    { value: 'gerar', label: 'Gerar links que faltam' },
                    { value: 'wm_on', label: 'Marca d’água: ligar' },
                    { value: 'wm_off', label: 'Marca d’água: desligar' },
                    { value: 'dl_on', label: 'Download: liberar' },
                    { value: 'dl_off', label: 'Download: bloquear' },
                  ]} />
              </div>

              <button onClick={() => setConfirmingDelete(true)} className="text-[11px] font-bold px-2.5 py-1.5 rounded-lumos border border-red-500/40 text-red-400 hover:bg-red-500/10 flex items-center gap-1 flex-shrink-0">
                <Trash2 className="w-3.5 h-3.5" /> Excluir
              </button>
              <button onClick={() => setSelected(new Set())} className="text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary ml-auto flex-shrink-0">
                limpar seleção
              </button>
              {busy === 'batch' && <Loader2 className="w-4 h-4 animate-spin text-lumos-yellow flex-shrink-0" />}
            </>)}
          </div>
        </div>
      )}

      {pastas.falhou && <p className="mb-3 text-[11px] font-bold text-red-400">Não consegui carregar as pastas. Os vídeos aparecem todos abaixo.</p>}

      {loading ? (
        <EsqueletoItens n={4} />
      ) : groups.length === 0 ? (
        <>
          <div className="text-center py-8 border border-dashed border-lumos-border/50 rounded-lumos">
            <Film className="w-8 h-8 text-lumos-text-secondary/30 mx-auto mb-2" />
            <p className="text-xs text-lumos-text-secondary">Nenhum vídeo ainda.</p>
            <p className="text-[10px] text-lumos-text-secondary/60 mt-1">
              O editor sobe o corte em <b>06_ENTREGA/01_REVISAO</b> (qualquer nome) e ele aparece aqui — clique em <b>Verificar agora</b> pra trazer na hora.
            </p>
          </div>
          {pastas.pastas.length > 0 && <div className="mt-3">{conteudoOrganizado}</div>}
        </>
      ) : filtrando && shownGroups.length === 0 ? (
        <p className="text-center py-8 text-xs text-lumos-text-secondary italic">Nenhum vídeo com essa busca/filtro.</p>
      ) : conteudoOrganizado}
    </div>

    {dialogoConfirmar}
    <PromoverPortfolioModal alvo={alvoPortfolio} onClose={() => setAlvoPortfolio(null)}
      onSalvo={(row) => {
        const v = versions.find(x => x.id === row.video_version_id);
        if (v) setPortfolioPorGrupo(prev => ({ ...prev, [v.group_id || v.id]: row }));
      }} />
    {dialogoPerguntar}
    {semTarefa.length > 0 && (
      <EscolherTarefaDosVideos
        videos={semTarefa}
        tasks={tasks}
        onFechar={() => setSemTarefa([])}
        onSalvo={() => { setSemTarefa([]); void fetchVersions(); }}
      />
    )}
    {reviewModal && (
      <InternalReviewModal
        versionId={reviewModal.versionId}
        token={reviewModal.token}
        fileName={reviewModal.fileName}
        versao={reviewModal.versao}
        status={reviewModal.status}
        podeDecidir={podeAvalInterno}
        // Decidir de dentro do player usa a MESMA transição do menu ⋯: status do
        // vídeo, status da tarefa e link do cliente saem de um lugar só. Duas
        // cópias dessa regra viravam duas verdades na primeira mudança.
        onDecidir={async (proximo) => {
          await transition(reviewModal.version, proximo);
          setReviewModal(null);
        }}
        onClose={() => { setReviewModal(null); fetchVersions(); }}
      />
    )}
    </>
  );
}

// Item do menu ⋯ do card
function MenuItem({ icon: Icon, label, onClick, danger, active }: { icon: any; label: string; onClick: () => void; danger?: boolean; active?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={clsx('w-full flex items-center gap-2 px-3 py-2 text-[11px] font-bold text-left transition-colors',
        danger ? 'text-red-400 hover:bg-red-500/10' : active ? 'text-lumos-yellow hover:bg-lumos-yellow/10' : 'text-lumos-text-primary hover:bg-lumos-text-secondary/10')}>
      <Icon className="w-3.5 h-3.5 flex-shrink-0" /> {label}
      {active && <Check className="w-3 h-3 ml-auto" />}
    </button>
  );
}
