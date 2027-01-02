import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, Maximize, Pencil, MoveUpRight, Square, Eraser, Send, Clock, X, Volume2, VolumeX, Sun, Moon, MoreVertical, Trash2, AlertTriangle, ChevronDown, Check, RotateCcw, Search, SlidersHorizontal, Frame, ClipboardPaste, ChevronLeft, ChevronRight, Download, Plug } from 'lucide-react';
import { clsx } from 'clsx';
import { useConfirm } from '@/components/ui/useConfirm';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import UserAvatar from '@/components/common/UserAvatar';
import MenuDoComentario from '@/components/producao/MenuDoComentario';
import RespostasDoComentario from '@/components/producao/RespostasDoComentario';
import { mesclarResposta, removerResposta, type RespostaDoComentario } from '@/lib/respostasDeComentario';
import { apagarRespostaDaEquipe, carregarRespostasDaEquipe, responderComoEquipe } from '@/lib/respostasDeComentarioApi';
import { caminhoComoCliente } from '@/lib/linkDeRevisao';
import { COLORS, SPEEDS, STREAM_BASE, timecode, estimarFps, drawShape, type Shape, type Point } from '@/lib/reviewCanvas';
import { STATUS_UI, type ReviewStatus } from '@/lib/reviewStatus';
import { captureVideoThumb, capaDoStream, copiaACaminho, valeCapturarCapa, capaJaFalhou, marcarCapaFalhou } from '@/lib/videoThumb';
import { useVideoFonte } from '@/hooks/useVideoFonte';
import GuiasDeEnquadramento, { PROPORCOES, type GuiaId } from '@/components/producao/GuiasDeEnquadramento';
import ColarComentarios from '@/components/producao/ColarComentarios';
import ExportarMarcadoresModal from '@/components/producao/ExportarMarcadoresModal';
import { normalizarFps, type ComentarioParaExportar } from '@/lib/exportarMarcadoresRevisao';
import FundoDeck from '@/components/common/FundoDeck';
import { carregarFontesDeck } from '@/lib/fontesDeck';
import { useAlturaVisivel } from '@/hooks/useAlturaVisivel';
import { semBot } from '@/lib/bot';

const SERIF = "'Instrument Serif', Georgia, serif";

interface TeamComment {
  id: string; author_name: string; is_team: boolean; timecode_ms: number; body: string; created_at: string;
  resolved?: boolean;
  author_tipo?: 'equipe' | 'cliente' | 'freela';
  author_user_id: string | null; edited_at: string | null; // dono do comentário + marca de edição
  annotations: { type: string; data: { color?: string; points?: Point[] } }[];
}

interface Props {
  versionId: string;
  token: string;
  fileName: string;
  versao: number;
  projectName?: string;
  /** Etapa atual do vídeo — decide qual decisão faz sentido oferecer. */
  status?: string;
  /** Só quem tem 'revisao_interna' decide. O editor sobe, mas não aprova o próprio trabalho. */
  podeDecidir?: boolean;
  /** Executa a transição no painel: status do vídeo, da tarefa e link do cliente. */
  onDecidir?: (proximo: 'EM_REVISAO_CLIENTE' | 'ALTERACOES_INTERNAS') => Promise<void> | void;
  onClose: () => void;
}

export default function InternalReviewModal({ versionId, token, fileName, versao, projectName, status, podeDecidir, onDecidir, onClose }: Props) {
  const { profile } = useAuth();
  const areaVisivel = useAlturaVisivel();
  const toast = useToast();
  useEffect(() => { carregarFontesDeck(); }, []);
  const authorName = profile?.full_name || 'Equipe';

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const [comments, setComments] = useState<TeamComment[]>([]);
  // O que o CLIENTE pediu nas versões anteriores deste vídeo. Sem isso o editor
  // abre a v03 e não enxerga o pedido feito na v02 — que é justamente o que ele
  // precisa atender. Só leitura: pertence a outro corte.
  const [historico, setHistorico] = useState<{ versao: number; comments: TeamComment[] }[]>([]);
  const [verHistorico, setVerHistorico] = useState<number | null>(null);
  const [decidindo, setDecidindo] = useState(false);
  // Decide pelo painel e SEMPRE destrava o botão: se a mudança de etapa falhar, o
  // modal continua aberto e o botão ficava preso em "Enviando…" para sempre.
  const decidir = async (proximo: Parameters<NonNullable<Props['onDecidir']>>[0]) => {
    if (!onDecidir) return;
    setDecidindo(true);
    try { await onDecidir(proximo); } finally { setDecidindo(false); }
  };
  const { confirm, dialog: dialogoConfirmar } = useConfirm();

  // Achar o comentário certo numa lista de 40 é o trabalho de verdade da
  // revisão. Busca, ordem e filtro moram aqui.
  const [busca, setBusca] = useState('');
  const [ordem, setOrdem] = useState<'timecode' | 'novos' | 'antigos' | 'autor'>('timecode');
  const [filtro, setFiltro] = useState<'todos' | 'pendentes' | 'resolvidos' | 'anotados' | 'meus'>('todos');
  const [painelFiltro, setPainelFiltro] = useState(false);
  // Ferramentas de enquadramento: a mesma peça sai em 16:9, 9:16 e 1:1, e sem
  // guia a conferência do corte é no olho.
  const [guia, setGuia] = useState<GuiaId>(null);
  const [mascara, setMascara] = useState(false);
  const [menuVisual, setMenuVisual] = useState(false);
  const [dimVideo, setDimVideo] = useState({ w: 0, h: 0 });

  /**
   * COMPARAR VERSÕES sem sair do player.
   *
   * Ver o que mudou da v01 pra v02 exigia fechar, achar o outro card e abrir de
   * novo — na prática ninguém comparava. Aqui a versão exibida é um estado, e o
   * resto (comentários, anotações, decisão) segue ela.
   *
   * Versão ANTIGA entra em modo leitura: comentar ou aprovar sobre um corte que
   * já foi substituído confunde mais do que ajuda. Para agir, volta pra atual.
   */
  const [versoes, setVersoes] = useState<{ id: string; versao: number; file_name: string; status: string; stream_hls: string | null; stream_status: string | null; fps?: number | string | null; duration_ms?: number | null }[]>([]);
  // Vídeo sem grupo de versões: o fps/duração gravados vêm direto da linha dele (só para exportar marcadores).
  const [versaoSolo, setVersaoSolo] = useState<{ fps: number | string | null; duration_ms: number | null } | null>(null);
  const [exportando, setExportando] = useState(false);
  const [versaoAtiva, setVersaoAtiva] = useState(versionId);
  const [menuVersao, setMenuVersao] = useState(false);
  const [colando, setColando] = useState(false);
  const atual = versoes.find(v => v.id === versaoAtiva);
  const maisNova = versoes.length ? versoes[0].id : versionId;
  const vendoAntiga = versaoAtiva !== maisNova;
  const indice = versoes.findIndex(v => v.id === versaoAtiva);
  const temAnterior = indice >= 0 && indice < versoes.length - 1;   // mais antiga
  const temProxima = indice > 0;                                    // mais nova
  const irPara = (i: number) => {
    const alvo = versoes[i];
    if (!alvo) return;
    setVersaoAtiva(alvo.id); setMenuVersao(false); setViewingShapes([]); resetComposer();
  };
  // Zoom pra conferir detalhe (legenda cortada, logo torto, ruído). Escala o
  // conjunto vídeo+canvas junto, então a anotação continua caindo no mesmo
  // ponto da imagem: as coordenadas são normalizadas sobre o retângulo, que a
  // transformação também escala.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const arrastando = useRef<{ x: number; y: number } | null>(null);

  const meuNome = (profile?.full_name || '').toLowerCase();
  const visiveis = (() => {
    const q = busca.trim().toLowerCase();
    let lista = comments.filter(c => {
      if (filtro === 'pendentes' && c.resolved) return false;
      if (filtro === 'resolvidos' && !c.resolved) return false;
      if (filtro === 'anotados' && !c.annotations.length) return false;
      // "me citaram": pega tanto a menção com @ quanto comentário endereçado.
      if (filtro === 'meus' && !(c.body || '').toLowerCase().includes('@' + meuNome)) return false;
      if (!q) return true;
      return (c.body || '').toLowerCase().includes(q) || (c.author_name || '').toLowerCase().includes(q);
    });
    const porTempo = (x: TeamComment, y: TeamComment) => x.timecode_ms - y.timecode_ms;
    if (ordem === 'timecode') lista = [...lista].sort(porTempo);
    if (ordem === 'novos') lista = [...lista].sort((x, y) => y.created_at.localeCompare(x.created_at));
    if (ordem === 'antigos') lista = [...lista].sort((x, y) => x.created_at.localeCompare(y.created_at));
    if (ordem === 'autor') lista = [...lista].sort((x, y) => (x.author_name || '').localeCompare(y.author_name || '', 'pt-BR') || porTempo(x, y));
    return lista;
  })();

  /** Resolver passa por RPC: a policy de UPDATE só deixa o autor editar o
   *  próprio texto, e quem atende o pedido quase nunca é quem pediu. */
  const alternarResolvido = async (c: TeamComment) => {
    const { data, error } = await supabase.rpc('review_marcar_resolvido', {
      p_comment_id: c.id, p_resolvido: !c.resolved,
    });
    if (error || !(data as any)?.ok) {
      toast.error(/function|schema/i.test(String(error?.message))
        ? 'Falta rodar a migration 2026093317.'
        : 'Não deu pra marcar.');
      return;
    }
    setComments(cs => cs.map(x => (x.id === c.id ? { ...x, resolved: !c.resolved } : x)));
  };
  const [pedindoAlteracao, setPedindoAlteracao] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [fps, setFps] = useState(25);
  const fpsMedido = useRef(false);
  const [durationMs, setDurationMs] = useState(0);

  // EXPORTAR MARCADORES: sempre a versão que está na tela (`comments` já é a da `versaoAtiva`; o `historico` de versões
  // anteriores pertence a outro corte e fica de fora). FPS: o gravado da versão ativa; sem ele, o medido pelo player.
  const fpsGravado = normalizarFps(atual ? atual.fps : versaoSolo?.fps);
  const comentariosParaExportar = useMemo<ComentarioParaExportar[]>(() => comments.map(c => ({
    id: c.id, timecode_ms: c.timecode_ms, body: c.body, author_name: c.author_name, author_tipo: c.author_tipo ?? null,
    is_team: c.is_team, resolved: c.resolved ?? false, created_at: c.created_at, temDesenho: c.annotations.length > 0,
  })), [comments]);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  // Tema local do player: começa sempre no escuro (melhor pra revisar vídeo)
  const [rtheme, setRtheme] = useState<'dark' | 'light'>('dark');

  const [composing, setComposing] = useState(false);
  const [commentText, setCommentText] = useState('');
  // Seletor de @: guarda onde o @ começou pra trocar exatamente aquele pedaço
  // do texto quando a pessoa escolher alguém.
  const [mencao, setMencao] = useState<{ busca: string; inicio: number } | null>(null);
  const comentarioRef = useRef<HTMLTextAreaElement>(null);
  // Equipe (para avatar + status nos comentários, casando pelo nome do autor)
  const [team, setTeam] = useState<{ id: string; full_name: string; avatar_url?: string | null }[]>([]);
  const userByName = useMemo(() => {
    const m: Record<string, { id: string; full_name: string; avatar_url?: string | null }> = {};
    team.forEach(u => { if (u.full_name) m[u.full_name.trim().toLowerCase()] = u; });
    return m;
  }, [team]);

  // Largura do painel de comentários — redimensionável e lembrada por usuário
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    const s = Number(localStorage.getItem('lumos-review-panel-w'));
    return s >= 300 && s <= 720 ? s : 360;
  });
  const [tool, setTool] = useState<'draw' | 'arrow' | 'rect' | null>(null);
  const [mostrarFerramentas, setMostrarFerramentas] = useState(false);   // celular: recolhidas até pedir
  const ferramentasVisiveis = mostrarFerramentas || !!tool;
  const [color, setColor] = useState(COLORS[0]);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [viewingShapes, setViewingShapes] = useState<Shape[]>([]);
  const drawingRef = useRef<Shape | null>(null);
  const [sending, setSending] = useState(false);

  const streamUrl = useMemo(
    () => `${STREAM_BASE}?token=${encodeURIComponent(token)}${versaoAtiva !== versionId ? `&versao=${encodeURIComponent(versaoAtiva)}` : ''}`,
    [token, versaoAtiva, versionId],
  );
  const [poster, setPoster] = useState<string | null>(null);
  const [driveLink, setDriveLink] = useState<string | null>(null);
  // O navegador não conseguiu exibir a imagem do vídeo (codec não suportado, ex.:
  // ProRes/.mov — toca o áudio mas não mostra vídeo).
  const [videoUnsupported, setVideoUnsupported] = useState(false);
  const [hlsUrl, setHlsUrl] = useState<string | null | undefined>(undefined);   // undefined = o banco ainda não respondeu
  const [menuQualidade, setMenuQualidade] = useState(false);

  // Thumbnail + link do Drive (fallback). A thumb usa a salva se existir; senão
  // captura um frame e persiste (o Drive não gera thumbnail para arquivos da
  // service account). Backfill natural: cada vídeo ganha thumb ao ser aberto.
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase.from('video_versions').select('thumb_url, drive_web_link, drive_file_id, stream_hls, stream_status, size_bytes, file_name, mime_type, created_at').eq('id', versionId).maybeSingle();
      if (!alive) return;
      setHlsUrl((data as any)?.stream_status === 'pronto' ? ((data as any)?.stream_hls || null) : null);
      setDriveLink((data as any)?.drive_web_link || ((data as any)?.drive_file_id ? `https://drive.google.com/file/d/${(data as any).drive_file_id}/view` : null));
      if (data?.thumb_url) { setPoster(data.thumb_url); return; }
      // Já no Stream: usa a capa de lá. Arquivo grande, .mov ou captura que já falhou:
      // não baixa o vídeo só para isso (sai da cota de egress do Supabase).
      const doStream = capaDoStream((data as any)?.stream_hls, (data as any)?.stream_status);
      if (doStream) { setPoster(doStream); return; }
      if (!data || copiaACaminho(data as any) || !valeCapturarCapa(data as any) || capaJaFalhou(versionId)) return;
      const thumb = await captureVideoThumb(streamUrl);
      if (!thumb) { marcarCapaFalhou(versionId); return; }
      if (!alive) return;
      setPoster(thumb);
      await supabase.from('video_versions').update({ thumb_url: thumb }).eq('id', versionId);
    })();
    return () => { alive = false; };
  }, [versionId, streamUrl]);

  const load = useCallback(async () => {
    const campos = 'id, author_name, is_team, author_tipo, timecode_ms, body, created_at, author_user_id, edited_at, resolved, review_annotations(type, data)';
    const arrumar = (lista: any[]) => (lista || []).map((c: any) => ({
      ...c, annotations: (c.review_annotations || []).map((a: any) => ({ type: a.type, data: a.data })),
    }));

    const { data } = await supabase.from('review_comments').select(campos)
      .eq('video_version_id', versaoAtiva).order('timecode_ms', { ascending: true });
    setComments(arrumar(data || []));

    // Versões anteriores do MESMO vídeo, com o que o cliente pediu em cada uma.
    const { data: essa } = await supabase.from('video_versions')
      .select('group_id, versao').eq('id', versaoAtiva).maybeSingle();
    if (!essa?.group_id) { setHistorico([]); return; }
    const { data: irmas } = await supabase.from('video_versions')
      .select('id, versao').eq('group_id', essa.group_id).neq('id', versionId);
    if (!irmas?.length) { setHistorico([]); return; }

    const { data: antigos } = await supabase.from('review_comments').select(campos + ', video_version_id')
      .in('video_version_id', irmas.map(i => i.id))
      .eq('is_team', false)
      .order('timecode_ms', { ascending: true });

    const versaoDe: Record<string, number> = {};
    irmas.forEach(i => { versaoDe[i.id] = i.versao; });
    const porVersao: Record<number, TeamComment[]> = {};
    arrumar(antigos || []).forEach((c: any) => {
      const n = versaoDe[c.video_version_id];
      (porVersao[n] ||= []).push(c);
    });
    setHistorico(Object.entries(porVersao)
      .map(([n, cs]) => ({ versao: Number(n), comments: cs }))
      .sort((x, y) => y.versao - x.versao));
  }, [versaoAtiva]);

  useEffect(() => { load(); }, [load]);

  // Respostas (thread) dos comentários. Consulta SEPARADA da dos comentários: se a tabela ainda não existe
  // (migration não aplicada) ou falhar, a revisão segue como sempre, sem respostas e sem o "Responder".
  const [respostas, setRespostas] = useState<Record<string, RespostaDoComentario[]>>({});
  const [respostasDisponiveis, setRespostasDisponiveis] = useState(true);
  useEffect(() => {
    let vivo = true;
    if (!comments.length) { setRespostas({}); return; }
    carregarRespostasDaEquipe(comments.map(c => c.id)).then(r => {
      if (!vivo) return;
      setRespostas(r.porComentario);
      setRespostasDisponiveis(r.disponivel);
    });
    return () => { vivo = false; };
  }, [comments]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data: essa } = await supabase.from('video_versions').select('group_id').eq('id', versionId).maybeSingle();
      if (!essa?.group_id) {
        const { data: solo } = await supabase.from('video_versions').select('fps, duration_ms').eq('id', versionId).maybeSingle();
        if (vivo && solo) setVersaoSolo(solo as any);
        return;
      }
      const { data } = await supabase.from('video_versions')
        .select('id, versao, file_name, status, stream_hls, stream_status, fps, duration_ms')
        .eq('group_id', essa.group_id).order('versao', { ascending: false });
      if (vivo && data) setVersoes(data as any);
    })();
    return () => { vivo = false; };
  }, [versionId]);
  useEffect(() => {
    supabase.from('app_users').select('id, full_name, avatar_url, role').eq('status', 'ativo').neq('role', 'freela').order('full_name')
      .then(({ data }) => setTeam(semBot(data)));
  }, []);
  useEffect(() => {
    const ch = supabase.channel(`rc:${versionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_comments', filter: `video_version_id=eq.${versionId}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [versionId, load]);

  // --- Player ---
  // Fonte do vídeo: CDN quando a cópia existe, arquivo direto enquanto não.
  // Cada versão tem a própria cópia na CDN; ao trocar, o player segue a dela.
  const hlsDaVersao = atual
    ? (atual.stream_status === 'pronto' ? atual.stream_hls : null)
    : hlsUrl;
  const { qualidades, qualidadeAtual, trocarQualidade, viaCdn } =
    useVideoFonte(videoRef, hlsDaVersao, streamUrl);

  const togglePlay = () => { const v = videoRef.current; if (!v) return; if (v.paused) { v.play(); setPlaying(true); } else { v.pause(); setPlaying(false); } };
  const changeSpeed = () => { const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(next); if (videoRef.current) videoRef.current.playbackRate = next; };
  // Tela cheia. No celular o iPhone não deixa pôr um <div> em tela cheia (só o próprio <video>, pelo
  // webkitEnterFullscreen), então o botão não fazia nada. No toque o vídeo vai sozinho para a tela
  // cheia do aparelho, com os controles nativos ligados só enquanto durar; no computador segue como era.
  const fullscreen = () => {
    const doc = document as any;
    if (document.fullscreenElement || doc.webkitFullscreenElement) { (document.exitFullscreen || doc.webkitExitFullscreen)?.call(document); return; }
    const v = videoRef.current as any;
    if (v && window.matchMedia?.('(pointer: coarse)').matches) {
      try {
        if (v.webkitEnterFullscreen) { v.controls = true; v.webkitEnterFullscreen(); return; }
        if (v.requestFullscreen) {
          v.controls = true;
          v.requestFullscreen().catch(() => { v.controls = false; });
          // Aparelho que ignora o pedido sem avisar: não deixa os controles nativos presos no player pequeno.
          window.setTimeout(() => { if (!document.fullscreenElement) v.controls = false; }, 1500);
          return;
        }
      } catch { v.controls = false; }
    }
    wrapRef.current?.requestFullscreen?.();
  };
  // Saiu da tela cheia: desliga os controles nativos (a tela tem os próprios).
  useEffect(() => {
    const v = videoRef.current as any;
    const sair = () => { const el = videoRef.current; if (el && !document.fullscreenElement && !(document as any).webkitFullscreenElement) el.controls = false; };
    document.addEventListener('fullscreenchange', sair);
    v?.addEventListener('webkitendfullscreen', sair);
    return () => { document.removeEventListener('fullscreenchange', sair); v?.removeEventListener('webkitendfullscreen', sair); };
  }, []);
  const seekTo = (ms: number) => { const v = videoRef.current; if (v) { v.currentTime = ms / 1000; setCurrentMs(ms); v.pause(); setPlaying(false); } };
  const toggleMute = () => { const v = videoRef.current; if (!v) return; v.muted = !v.muted; setMuted(v.muted); };
  const setVol = (val: number) => { const v = videoRef.current; if (v) { v.volume = val; v.muted = val === 0; } setVolume(val); setMuted(val === 0); };
  const seekFromClientX = (clientX: number) => {
    const r = barRef.current?.getBoundingClientRect(); if (!r || durationMs <= 0) return;
    const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const v = videoRef.current; if (v) { v.currentTime = (frac * durationMs) / 1000; setCurrentMs(frac * durationMs); }
  };
  const onBarDown = (e: React.PointerEvent) => {
    seekFromClientX(e.clientX);
    const move = (ev: PointerEvent) => seekFromClientX(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  // Pula alguns segundos sem pausar (mantém o estado de play atual)
  const seekRelative = (deltaSec: number) => {
    const v = videoRef.current; if (!v) return;
    v.currentTime = Math.min(v.duration || Infinity, Math.max(0, v.currentTime + deltaSec));
    setCurrentMs(v.currentTime * 1000);
  };
  // Aumenta/diminui a velocidade dentro dos passos de SPEEDS (lê a taxa ao vivo)
  const bumpSpeed = (dir: 1 | -1) => {
    const v = videoRef.current; if (!v) return;
    const idx = SPEEDS.indexOf(v.playbackRate);
    const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + dir))];
    v.playbackRate = next; setSpeed(next);
  };

  // Atalhos de teclado do player (ignora quando digitando em campos)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      switch (e.key) {
        case ' ': case 'k': e.preventDefault(); togglePlay(); break;
        case 'ArrowLeft': e.preventDefault(); seekRelative(e.shiftKey ? -10 : -5); break;
        case 'ArrowRight': e.preventDefault(); seekRelative(e.shiftKey ? 10 : 5); break;
        case 'ArrowUp': e.preventDefault(); bumpSpeed(1); break;
        case 'ArrowDown': e.preventDefault(); bumpSpeed(-1); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Enter envia o comentário; Shift/Cmd/Ctrl+Enter quebra linha
  const onCommentKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter') return;
    // No celular o Enter do teclado quebra linha (não dá para apertar Shift+Enter); o envio é só pelo botão.
    // Com a lista de menções aberta o Enter segue o fluxo de antes.
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      e.preventDefault();
      const ta = e.currentTarget; const s = ta.selectionStart, en = ta.selectionEnd;
      setCommentText(commentText.slice(0, s) + '\n' + commentText.slice(en));
      requestAnimationFrame(() => { try { ta.selectionStart = ta.selectionEnd = s + 1; } catch { /* noop */ } });
    } else {
      e.preventDefault();
      submit();
    }
  };

  // --- Canvas ---
  const redraw = useCallback(() => {
    const cv = canvasRef.current, v = videoRef.current; if (!cv || !v) return;
    cv.width = v.clientWidth; cv.height = v.clientHeight;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const sh of (composing ? shapes : viewingShapes)) drawShape(ctx, sh, cv.width, cv.height);
    if (drawingRef.current) drawShape(ctx, drawingRef.current, cv.width, cv.height);
  }, [composing, shapes, viewingShapes]);
  useEffect(() => { redraw(); }, [redraw]);
  useEffect(() => { const onR = () => redraw(); window.addEventListener('resize', onR); return () => window.removeEventListener('resize', onR); }, [redraw]);

  const canvasPoint = (e: React.PointerEvent): Point => { const r = canvasRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const onCanvasDown = (e: React.PointerEvent) => {
    if (!composing || !tool) return;
    // Captura o dedo/mouse neste desenho: o traço continua mesmo se sair da área, e o iOS não o troca por rolagem.
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* noop */ }
    drawingRef.current = { type: tool, color, points: [canvasPoint(e)] };
  };
  const onCanvasMove = (e: React.PointerEvent) => { if (!drawingRef.current) return; const p = canvasPoint(e); if (tool === 'draw') drawingRef.current.points.push(p); else drawingRef.current.points[1] = p; redraw(); };
  // Um toque sem arrastar não é desenho: não vira anotação invisível.
  const onCanvasUp = () => { const s = drawingRef.current; if (s) { if (s.points.length > 1) setShapes(prev => [...prev, s]); drawingRef.current = null; } };

  const ensureComposing = () => { if (composing) return; videoRef.current?.pause(); setPlaying(false); setViewingShapes([]); setShapes([]); setComposing(true); };
  const resetComposer = () => { setComposing(false); setShapes([]); setTool(null); setCommentText(''); setMostrarFerramentas(false); };

  // Redimensiona o painel de comentários (arrasta a borda esquerda no desktop)
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelWidth;
    let lastW = startW;
    const move = (ev: PointerEvent) => {
      lastW = Math.min(720, Math.max(300, startW + (startX - ev.clientX)));
      setPanelWidth(lastW);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      localStorage.setItem('lumos-review-panel-w', String(Math.round(lastW)));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Enquanto digita: se houver um "@" ainda em aberto na palavra atual, abre a
  // lista. Fecha ao dar espaço, porque aí virou texto comum.
  const aoDigitar = (valor: string, cursor: number) => {
    setCommentText(valor);
    const antes = valor.slice(0, cursor);
    const at = antes.lastIndexOf('@');
    if (at < 0) { setMencao(null); return; }
    const trecho = antes.slice(at + 1);
    if (/\s{2,}|\n/.test(trecho) || trecho.length > 24) { setMencao(null); return; }
    if (at > 0 && !/[\s(]/.test(antes[at - 1])) { setMencao(null); return; }
    setMencao({ busca: trecho.toLowerCase(), inicio: at });
  };

  const escolherMencao = (u: { id: string; full_name: string }) => {
    if (!mencao) return;
    const cursor = comentarioRef.current?.selectionStart ?? commentText.length;
    const novo = commentText.slice(0, mencao.inicio) + '@' + u.full_name + ' ' + commentText.slice(cursor);
    setCommentText(novo);
    setMencao(null);
    requestAnimationFrame(() => {
      const pos = mencao.inicio + u.full_name.length + 2;
      comentarioRef.current?.focus();
      comentarioRef.current?.setSelectionRange(pos, pos);
    });
  };

  // Quem foi realmente mencionado: casa pelo nome completo, do mais longo pro
  // mais curto, pra "Ana Paula" não virar "Ana".
  const acharMencionados = (texto: string) => {
    const ids: string[] = [];
    [...team].sort((x, y) => y.full_name.length - x.full_name.length).forEach(u => {
      const tag = ('@' + u.full_name).replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      if (new RegExp(`(^|\\s)${tag}(\\s|$|[,.!?])`).test(texto) && !ids.includes(u.id)) ids.push(u.id);
    });
    return ids;
  };

  const submit = async () => {
    if (!commentText.trim() && shapes.length === 0) return;
    setSending(true);
    const { data: c, error } = await supabase.from('review_comments')
      .insert({ video_version_id: versionId, author_name: authorName, author_user_id: profile?.id ?? null, is_team: true, timecode_ms: Math.round(currentMs), body: commentText.trim() })
      .select('id').single();
    if (!error && c && shapes.length) {
      await supabase.from('review_annotations').insert(shapes.map(s => ({ comment_id: c.id, type: s.type, data: { color: s.color, points: s.points } })));
    }
    if (!error && c) {
      const mencionados = acharMencionados(commentText);
      if (mencionados.length) {
        // Falhar aqui não pode derrubar o comentário: o aviso é importante, o
        // registro do pedido é mais.
        const { error: eM } = await supabase.from('review_comment_mentions')
          .insert(mencionados.map(uid => ({ comment_id: c.id, mentioned_user_id: uid })));
        if (eM) console.error('menções na revisão:', eM.message);
        else toast.success(`${mencionados.length} pessoa(s) avisada(s) ✓`);
      }
    }
    setSending(false);
    if (error) { toast.error('Não foi possível comentar.'); return; }
    resetComposer(); await load();
  };

  /** Cria em lote o que veio colado. Uma inserção só: se falhar, falha inteiro,
   *  em vez de deixar metade do feedback do cliente dentro e metade fora. */
  const criarColados = async (itens: { ms: number; texto: string }[]) => {
    const { error } = await supabase.from('review_comments').insert(
      itens.map(i => ({
        video_version_id: versaoAtiva, author_name: authorName,
        author_user_id: profile?.id ?? null, is_team: true,
        timecode_ms: Math.round(i.ms), body: i.texto,
      })),
    );
    if (error) { toast.error('Não deu pra criar os comentários.'); return; }
    toast.success(`${itens.length} comentário(s) criados ✓`);
    await load();
  };

  // No celular o vídeo fica acima da lista: sem isto, tocar num comentário pulava o vídeo fora da vista.
  const trazerVideoParaVista = () => {
    // No computador os dois lados cabem; em pé o player já fica preso no topo e sempre à vista.
    if (window.matchMedia?.('(min-width: 1024px)').matches || window.matchMedia?.('(orientation: portrait)').matches) return;
    wrapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const viewComment = (c: TeamComment) => {
    seekTo(c.timecode_ms); setComposing(false);
    trazerVideoParaVista();
    setViewingShapes(c.annotations.map(a => ({ type: (a.type as any) || 'draw', color: a.data?.color || COLORS[0], points: a.data?.points || [] })));
  };

  // --- Editar/excluir o PRÓPRIO comentário ---------------------------------
  // Dono = author_user_id igual ao meu perfil. O RLS no banco também só permite
  // UPDATE/DELETE dos próprios, então a interface e o banco concordam.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuAncora = useRef<HTMLElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const isMine = (c: TeamComment) => !!profile?.id && c.author_user_id === profile.id;

  const startEdit = (c: TeamComment) => { setMenuFor(null); setEditingId(c.id); setEditText(c.body || ''); };
  const cancelEdit = () => { setEditingId(null); setEditText(''); };

  const saveEdit = async (c: TeamComment) => {
    if (!editText.trim()) return;
    setSavingEdit(true);
    const { error } = await supabase.from('review_comments')
      .update({ body: editText.trim(), edited_at: new Date().toISOString() })
      .eq('id', c.id);
    setSavingEdit(false);
    if (error) { toast.error('Não foi possível editar o comentário.'); return; }
    cancelEdit(); await load();
  };

  /** Responde pelo painel e atualiza só a thread local. Lança se falhar (o campo mostra o erro e guarda o texto). */
  const responderComentario = async (c: TeamComment, texto: string) => {
    const nova = await responderComoEquipe({ commentId: c.id, authorName, authorUserId: profile?.id ?? null, texto });
    setRespostas(m => ({ ...m, [c.id]: mesclarResposta(m[c.id] ?? [], nova) }));
  };
  const apagarResposta = async (c: TeamComment, r: RespostaDoComentario) => {
    if (!await confirm({ title: 'Apagar resposta', message: 'Não dá para desfazer.', confirmLabel: 'Apagar', danger: true })) return;
    try {
      if (!await apagarRespostaDaEquipe(r.id)) { toast.error('Não foi possível apagar a resposta.'); return; }
      setRespostas(m => ({ ...m, [c.id]: removerResposta(m[c.id] ?? [], r.id) }));
    } catch {
      toast.error('Não foi possível apagar a resposta.');
    }
  };
  // Só a equipe interna apaga, e só a própria resposta (a RLS do banco também só deixa ao autor).
  const minhaResposta = (r: RespostaDoComentario) => !!profile?.id && r.author_tipo === 'equipe' && r.author_user_id === profile.id;

  const removeComment = async (c: TeamComment) => {
    setMenuFor(null);
    if (!await confirm({ title: 'Excluir comentário', message: 'Não dá para desfazer.', confirmLabel: 'Excluir', danger: true })) return;
    const { error } = await supabase.from('review_comments').delete().eq('id', c.id);
    if (error) { toast.error('Não foi possível excluir o comentário.'); return; }
    setViewingShapes([]); await load();
  };

  /**
   * Captura o frame atual, na resolução nativa do vídeo.
   *
   * Serve pra duas coisas: baixar o still (pra levar pra reunião, pro cliente,
   * pro roteiro) e trocar a capa do vídeo. A capa hoje é o primeiro frame que
   * o app conseguiu pegar, e primeiro frame costuma ser preto ou claquete.
   */
  const capturarFrame = (larguraMax?: number): string | null => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const cv = document.createElement('canvas');
    // Sem largura pedida, tamanho cheio: é o caso do "baixar este frame", que
    // vai pra reunião ou pro retorno e precisa de resolução.
    const escala = larguraMax && v.videoWidth > larguraMax ? larguraMax / v.videoWidth : 1;
    cv.width = Math.round(v.videoWidth * escala);
    cv.height = Math.round(v.videoHeight * escala);
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    try { ctx.drawImage(v, 0, 0, cv.width, cv.height); } catch { return null; }
    try { return cv.toDataURL('image/jpeg', escala === 1 ? 0.9 : 0.6); } catch { return null; }
  };

  const baixarFrame = () => {
    const img = capturarFrame();
    if (!img) { toast.error('Não deu pra capturar o frame.'); return; }
    const a = document.createElement('a');
    a.href = img;
    a.download = `${fileName.replace(/\.[^.]+$/, '')} ${timecode(currentMs, fps).replace(/:/g, '-')}.jpg`;
    a.click();
    setMenuVisual(false);
  };

  const definirCapa = async () => {
    // Capa vai reduzida (480px, qualidade 0.6), como as automáticas. Em tamanho
    // cheio a imagem ia inteira pra dentro da linha do banco — chegamos a ter
    // capa de 304 KB, e é isso que fazia a lista de entregas pesar megabytes.
    const img = capturarFrame(480);
    if (!img) { toast.error('Não deu pra capturar o frame.'); return; }
    const { error } = await supabase.from('video_versions').update({ thumb_url: img }).eq('id', versionId);
    if (error) { toast.error('Não deu pra salvar a capa.'); return; }
    setPoster(img);
    setMenuVisual(false);
    toast.success('Capa do vídeo atualizada ✓');
  };

  const pct = durationMs > 0 ? Math.min(100, (currentMs / durationMs) * 100) : 0;

  /**
   * Vai pro body em portal, e não no meio da árvore da página.
   *
   * O player é fixed inset-0 e ocupa a tela inteira, mas nascia dentro do
   * conteúdo — e a barra lateral do app acabava ganhando o clique na faixa da
   * esquerda do cabeçalho. Enquanto ali só havia texto, ninguém notou; virou
   * bug no dia em que o seletor de versões foi parar nesse canto.
   */
  return createPortal(
    <div style={areaVisivel ? ({ ['--vvh']: `${areaVisivel.altura}px`, ['--vvt']: `${areaVisivel.topo}px` } as React.CSSProperties) : undefined}
      className={clsx('fixed inset-0 z-[200] isolate text-lumos-text-primary flex flex-col font-work-sans retrato:h-[var(--vvh)] retrato:top-[var(--vvt)]', rtheme === 'dark' ? 'dark' : 'theme-light')}>
      <div className="absolute inset-0 -z-10" aria-hidden><FundoDeck tema={rtheme === 'dark' ? 'dark' : 'light'} /></div>
      {/* Sem isto o confirm() nunca aparecia e a promessa ficava pendurada:
          excluir comentário simplesmente não acontecia, em silêncio. */}
      {dialogoConfirmar}
      <ExportarMarcadoresModal
        aberto={exportando} onClose={() => setExportando(false)}
        comentarios={comentariosParaExportar}
        fileName={atual?.file_name ?? fileName} versao={atual?.versao ?? versao}
        fpsPadrao={fpsGravado ?? fps} fpsVeioDoBanco={fpsGravado !== null}
        durationMs={(atual ? atual.duration_ms : versaoSolo?.duration_ms) || durationMs || null}
        permitirCliente
      />
      {colando && (
        <ColarComentarios fps={fps} duracaoMs={durationMs}
          onConfirmar={criarColados} onClose={() => setColando(false)} />
      )}
      <header className="h-16 paisagem-curta:h-12 px-4 flex items-center justify-between border-b border-lumos-border bg-lumos-surface/55 backdrop-blur-xl flex-shrink-0">
        {/* O truncate vale só pro NOME DO ARQUIVO. Quando ele estava aqui no
            contêiner, o overflow:hidden cortava o menu de versões, que abre pra
            fora da caixa: o botão clicava e nada aparecia. */}
        <span className="text-sm font-black flex items-center gap-2 min-w-0">
          {/* Antes este selo dizia "Revisão interna" FIXO, em qualquer vídeo — era
              o nome da tela, não o estado da peça. Deu no que tinha que dar:
              abrir um vídeo que já estava com o cliente e procurar o botão de
              aprovar que, corretamente, não existe nessa etapa. Agora o selo diz
              onde a peça está. */}
          {(atual?.status ?? status) && STATUS_UI[(atual?.status ?? status) as ReviewStatus] ? (
            <span className={clsx('text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border', STATUS_UI[(atual?.status ?? status) as ReviewStatus].color)}>
              {STATUS_UI[(atual?.status ?? status) as ReviewStatus].label}
            </span>
          ) : (
            <span className="text-[9px] font-black uppercase tracking-widest bg-purple-500/15 text-purple-400 px-2 py-0.5 rounded-full">Revisão interna</span>
          )}
          {projectName && <span className="text-xl font-normal leading-none" style={{ fontFamily: SERIF }}>{projectName}</span>}

          {versoes.length > 1 ? (
            <span className="relative inline-flex items-center gap-0.5">
              {/* Setas: pular pra anterior e pra próxima sem abrir lista, que é
                  como se compara de verdade — indo e voltando. A lista continua
                  ali pra quando se sabe qual versão se quer. */}
              <button type="button" onClick={() => irPara(indice + 1)} disabled={!temAnterior}
                title="Versão anterior"
                className="p-3 lg:p-1 rounded-lumos text-lumos-text-secondary hover:text-lumos-text-primary disabled:opacity-30 disabled:cursor-not-allowed">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setMenuVersao(o => !o)}
                title="Trocar de versão"
                className={clsx('inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-sm font-black transition-colors',
                  vendoAntiga ? 'border-amber-500 text-amber-500' : 'border-lumos-border hover:border-lumos-yellow/60')}>
                v{String(atual?.versao ?? versao).padStart(2, '0')}
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {menuVersao && (
                <>
                  <div className="fixed inset-0 z-[300]" onClick={() => setMenuVersao(false)} />
                  <div className="absolute left-0 top-8 z-[301] w-64 rounded-lumos bg-lumos-surface border border-lumos-border shadow-2xl p-1">
                    {versoes.map((v, i) => (
                      <button key={v.id} type="button"
                        onClick={() => { setVersaoAtiva(v.id); setMenuVersao(false); setViewingShapes([]); resetComposer(); }}
                        className={clsx('w-full text-left px-2 py-1.5 rounded hover:bg-lumos-text-secondary/10',
                          v.id === versaoAtiva ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>
                        <span className="text-[11px] font-black">v{String(v.versao).padStart(2, '0')}</span>
                        {i === 0 && <span className="ml-1.5 text-[9px] font-black uppercase text-green-500">atual</span>}
                        <span className="block text-[10.5px] font-normal text-lumos-text-secondary truncate normal-case tracking-normal">{v.file_name}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <button type="button" onClick={() => irPara(indice - 1)} disabled={!temProxima}
                title="Versão mais nova"
                className="p-3 lg:p-1 rounded-lumos text-lumos-text-secondary hover:text-lumos-text-primary disabled:opacity-30 disabled:cursor-not-allowed">
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="text-[10px] font-bold text-lumos-text-secondary/70 normal-case tracking-normal ml-0.5">
                {versoes.length - indice} de {versoes.length}
              </span>
            </span>
          ) : (
            <>v{String(versao).padStart(2, '0')}</>
          )}

          <span className="text-lumos-text-secondary font-bold normal-case tracking-normal hidden md:inline truncate min-w-0">· {atual?.file_name ?? fileName}</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setExportando(true)} title="Exportar marcadores" aria-label="Exportar marcadores"
            className="h-9 lg:h-8 px-3 rounded-full border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 transition-colors flex items-center gap-1.5 whitespace-nowrap">
            <Download className="w-3.5 h-3.5" /><span className="hidden md:inline">Exportar marcadores</span>
          </button>
          {/* Guia do plugin do Premiere em outra aba (não fecha a revisão). */}
          <a href="/plugin" target="_blank" rel="noopener noreferrer" title="Plugin Premiere e DaVinci (abre em outra aba)" aria-label="Plugin Premiere e DaVinci"
            className="h-9 lg:h-8 px-3 rounded-full border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 transition-colors flex items-center gap-1.5 whitespace-nowrap">
            <Plug className="w-3.5 h-3.5" /><span className="hidden md:inline">Plugin Premiere e DaVinci</span>
          </a>
          {/* Mesmo link do cliente, em modo "ver como o cliente" (?cliente=1 não redireciona para cá). */}
          <a href={caminhoComoCliente(token)} target="_blank" rel="noopener noreferrer" title="Abre a página que o cliente vê, em outra aba"
            className="h-9 lg:h-8 px-3 rounded-full border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 transition-colors flex items-center whitespace-nowrap">
            Ver como o cliente
          </a>
          <button onClick={() => setRtheme(t => t === 'dark' ? 'light' : 'dark')} title="Tema claro/escuro"
            className="p-3.5 lg:p-2 rounded-full border border-lumos-border text-lumos-text-secondary hover:text-lumos-yellow transition-colors">
            {rtheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button onClick={onClose} className="p-3.5 lg:p-2 rounded-full border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary transition-colors"><X className="w-4 h-4" /></button>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row paisagem-curta:flex-row min-h-0 retrato:overflow-y-auto retrato:overscroll-contain">
        {/* Player */}
        {/* No celular o player vai de ponta a ponta (sem a moldura de cartão), para o vídeo ficar o maior possível. */}
        <div className="retrato:sticky retrato:top-0 retrato:z-20 retrato:bg-lumos-bg/95 retrato:backdrop-blur-xl flex-shrink-0 lg:flex-1 paisagem-curta:flex-1 paisagem-curta:min-h-0 flex flex-col min-w-0 m-0 lg:m-4 lg:mr-2 p-0 lg:p-3 gap-2 lg:rounded-[18px] lg:border border-lumos-border lg:bg-lumos-surface/40 lg:backdrop-blur-xl">
          <div ref={wrapRef} className="relative w-full aspect-video max-h-[60dvh] paisagem-curta:max-h-[calc(100dvh-12rem)] lg:max-h-none bg-black rounded-none lg:rounded-[18px] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)] ring-1 ring-white/10 overflow-hidden select-none"
            onPointerDown={e => { if (zoom === 1 || (composing && tool)) return; arrastando.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }; }}
            onPointerMove={e => { if (!arrastando.current) return; setPan({ x: e.clientX - arrastando.current.x, y: e.clientY - arrastando.current.y }); }}
            onPointerUp={() => { arrastando.current = null; }}
            onPointerLeave={() => { arrastando.current = null; }}
            style={{ cursor: zoom > 1 && !(composing && tool) ? 'grab' : undefined, touchAction: zoom > 1 || (composing && tool) ? 'none' : undefined }}>
          <div className="absolute inset-0 origin-center transition-transform duration-100"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
            <video ref={videoRef} poster={poster || undefined} preload="metadata" className="w-full h-full object-contain block"
              onTimeUpdate={e => setCurrentMs(e.currentTarget.currentTime * 1000)}
              onLoadedMetadata={e => { setDurationMs(e.currentTarget.duration * 1000); setDimVideo({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight }); redraw(); }}
              // videoWidth 0 depois de carregar = o navegador não decodifica a trilha
              // de vídeo (codec, ex.: ProRes/.mov): toca o áudio mas não mostra imagem.
              onLoadedData={e => { setReady(true); setDimVideo({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight }); if (e.currentTarget.videoWidth === 0) setVideoUnsupported(true); }}
              onCanPlay={e => { setReady(true); if (e.currentTarget.videoWidth === 0) setVideoUnsupported(true); }}
              onError={() => { setReady(true); setVideoUnsupported(true); }}
              onPlay={e => { setPlaying(true); if (!fpsMedido.current) { fpsMedido.current = true; estimarFps(e.currentTarget, setFps); } }} onPause={() => setPlaying(false)} onClick={togglePlay} playsInline />
            <canvas ref={canvasRef} className={clsx('absolute inset-0 w-full h-full', composing && tool ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
              onPointerDown={onCanvasDown} onPointerMove={onCanvasMove} onPointerUp={onCanvasUp} onPointerLeave={onCanvasUp} onPointerCancel={onCanvasUp} />
            {/* Dentro da transformação, junto do vídeo: com zoom, moldura parada
                sobre imagem ampliada apontaria um corte que não existe. */}
            <GuiasDeEnquadramento guia={guia} mascara={mascara} larguraVideo={dimVideo.w} alturaVideo={dimVideo.h} />
          </div>

            {!ready && !videoUnsupported && <div className="absolute inset-0 flex items-center justify-center bg-black pointer-events-none"><div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-lumos-yellow" /></div>}

            {/* Fallback: o navegador não conseguiu exibir o vídeo (codec). Some o
                preto silencioso e dá um caminho: abrir no Drive (transcodifica). */}
            {videoUnsupported && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/90 text-center px-6 z-10">
                <AlertTriangle className="w-8 h-8 text-lumos-yellow" />
                <p className="text-sm font-bold text-white max-w-sm">Não foi possível exibir este vídeo no navegador.</p>
                <p className="text-xs text-white/60 max-w-sm leading-relaxed">
                  Provável formato/codec não suportado (ex.: .mov/ProRes). Para revisar aqui, exporte em <b>MP4 (H.264)</b>. Enquanto isso, dá para abrir no Drive.
                </p>
                {driveLink && (
                  <a href={driveLink} target="_blank" rel="noopener noreferrer"
                    className="btn-primary h-9 px-4 flex items-center gap-2 text-xs font-black uppercase tracking-widest rounded-lumos">
                    Abrir no Google Drive
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Barra de progresso com marcadores */}
          <div className="px-4 lg:px-1 pt-1">
            <div ref={barRef} onPointerDown={onBarDown} className="relative h-9 lg:h-5 flex items-center cursor-pointer group touch-none">
              <div className="absolute left-0 right-0 h-1.5 rounded-full bg-lumos-text-secondary/20" />
              <div className="absolute left-0 h-1.5 rounded-full bg-lumos-yellow" style={{ width: `${pct}%` }} />
              {durationMs > 0 && comments.map(c => (
                <button key={c.id} onClick={e => { e.stopPropagation(); viewComment(c); }} title={`${c.author_name} · ${timecode(c.timecode_ms, fps)}`}
                  aria-label="Abrir comentário"
                  className="group/marcador absolute -translate-x-1/2 w-7 h-7 lg:w-2.5 lg:h-2.5 flex items-center justify-center z-10"
                  style={{ left: `${(c.timecode_ms / durationMs) * 100}%` }}>
                  <span className="block w-2.5 h-2.5 rounded-full bg-lumos-yellow ring-2 ring-lumos-bg group-hover/marcador:scale-150 transition-transform" />
                </button>
              ))}
              <div className="absolute -translate-x-1/2 w-5 h-5 lg:w-3.5 lg:h-3.5 rounded-full bg-lumos-text-primary shadow opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100 transition-opacity pointer-events-none" style={{ left: `${pct}%` }} />
            </div>
          </div>

          {/* Controles */}
          <div className={clsx('flex items-center gap-2 flex-wrap px-3 pb-2 lg:px-0 lg:pb-0', composing && 'retrato:hidden')}>
            <button onClick={togglePlay} className="p-3.5 lg:p-2 rounded-lumos hover:bg-lumos-text-secondary/10 transition-colors">{playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}</button>
            <div className="hidden sm:flex paisagem-curta:hidden items-center gap-1.5">
              <button onClick={toggleMute} className="p-3.5 lg:p-2 rounded-lumos hover:bg-lumos-text-secondary/10 transition-colors">{muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}</button>
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={e => setVol(Number(e.target.value))} className="hidden sm:block w-16 accent-lumos-yellow cursor-pointer" />
            </div>
            <span className="text-xs font-mono font-bold text-lumos-text-secondary tabular-nums">{timecode(currentMs, fps)} <span className="opacity-50">/ {durationMs ? timecode(durationMs, fps) : '—'}</span></span>
            <div className="flex-1" />
            <button onClick={changeSpeed} className="min-w-11 lg:min-w-0 px-3 py-3.5 lg:px-2.5 lg:py-1.5 rounded-lumos hover:bg-lumos-text-secondary/10 text-[11px] font-black transition-colors">{speed}x</button>

            {/* Qualidade: só aparece quando o vídeo vem da CDN, que é quem tem
                mais de uma. No arquivo direto não existe o que escolher. */}
            {viaCdn && qualidades.length > 1 && (
              <div className="relative">
                <button type="button" onClick={() => setMenuQualidade(o => !o)}
                  className="min-w-11 lg:min-w-0 px-3 py-3.5 lg:px-2.5 lg:py-1.5 rounded-lumos hover:bg-lumos-text-secondary/10 text-[11px] font-black transition-colors text-lumos-text-primary">
                  {qualidadeAtual === -1
                    ? 'AUTO'
                    : (qualidades.find(q => q.id === qualidadeAtual)?.rotulo || 'AUTO')}
                </button>
                {menuQualidade && (
                  <>
                    <div className="fixed inset-0 z-[300]" onClick={() => setMenuQualidade(false)} />
                    <div className="absolute bottom-full right-0 mb-2 z-[301] w-28 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl p-1">
                      <button type="button"
                        onClick={() => { trocarQualidade(-1); setMenuQualidade(false); }}
                        className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                          qualidadeAtual === -1 ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>
                        Automática
                      </button>
                      {qualidades.map(q => (
                        <button key={q.id} type="button"
                          onClick={() => { trocarQualidade(q.id); setMenuQualidade(false); }}
                          className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                            qualidadeAtual === q.id ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>
                          {q.rotulo}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            {/* Ferramentas de enquadramento e frame. Ficam num menu só pra não
                encher a barra: são coisas que se usa de vez em quando, não a
                cada play. */}
            <div className="relative">
              <button onClick={() => setMenuVisual(o => !o)} title="Guias, máscara e frame"
                className={clsx('p-3.5 lg:p-2 rounded-lumos transition-colors',
                  guia ? 'text-lumos-yellow' : 'hover:bg-lumos-text-secondary/10')}>
                <Frame className="w-4 h-4" />
              </button>
              {menuVisual && (
                <>
                  <div className="fixed inset-0 z-[300]" onClick={() => setMenuVisual(false)} />
                  <div className="absolute bottom-full right-0 mb-2 z-[301] w-52 rounded-lumos bg-lumos-surface border border-lumos-border shadow-2xl p-1">
                    <p className="px-2 py-1 text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/60">Guias de enquadramento</p>
                    <button type="button" onClick={() => setGuia(null)}
                      className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                        !guia ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>Nenhuma</button>
                    {PROPORCOES.map(p => (
                      <button key={p.id} type="button" onClick={() => setGuia(p.id)}
                        className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                          guia === p.id ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>{p.label}</button>
                    ))}
                    <button type="button" onClick={() => setMascara(m => !m)} disabled={!guia}
                      className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10 disabled:opacity-40',
                        mascara ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>
                      {mascara ? '✓ ' : ''}Escurecer o que fica de fora
                    </button>
                    <div className="h-px bg-lumos-border my-1" />
                    <p className="px-2 py-1 text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/60">Zoom</p>
                    <div className="flex gap-1 px-1 pb-1">
                      {([1, 1.5, 2, 4] as const).map(z => (
                        <button key={z} type="button"
                          onClick={() => { setZoom(z); if (z === 1) setPan({ x: 0, y: 0 }); }}
                          className={clsx('flex-1 py-1.5 text-[11px] font-black rounded transition-colors',
                            zoom === z ? 'bg-lumos-yellow/20 text-lumos-yellow' : 'text-lumos-text-primary hover:bg-lumos-text-secondary/10')}>
                          {z === 1 ? 'Ajustar' : `${z}x`}
                        </button>
                      ))}
                    </div>
                    {zoom > 1 && (
                      <p className="px-2 pb-1 text-[9.5px] text-lumos-text-secondary/60 leading-snug">
                        Arraste a imagem pra navegar. A anotação continua caindo no mesmo ponto.
                      </p>
                    )}
                    <div className="h-px bg-lumos-border my-1" />
                    <button type="button" onClick={baixarFrame}
                      className="w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded text-lumos-text-primary hover:bg-lumos-text-secondary/10">
                      Baixar este frame
                    </button>
                    <button type="button" onClick={definirCapa}
                      className="w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded text-lumos-text-primary hover:bg-lumos-text-secondary/10">
                      Usar como capa do vídeo
                    </button>
                  </div>
                </>
              )}
            </div>

            <button onClick={fullscreen} title="Tela cheia" aria-label="Tela cheia" className="p-3.5 lg:p-2 rounded-lumos hover:bg-lumos-text-secondary/10 transition-colors"><Maximize className="w-5 h-5 lg:w-4 lg:h-4" /></button>
          </div>
        </div>

        {/* Comentários do time — painel redimensionável (largura lembrada) */}
        <aside
          style={{ ['--rpw' as any]: `${panelWidth}px` }}
          className="relative w-full lg:w-[var(--rpw)] paisagem-curta:w-[320px] paisagem-curta:border-t-0 paisagem-curta:border-l paisagem-curta:overflow-y-auto flex-shrink-0 border-t lg:border border-lumos-border bg-lumos-surface/55 backdrop-blur-xl flex flex-col min-h-0 lg:my-4 lg:mr-4 lg:rounded-[14px] lg:overflow-hidden"
        >
          {/* Handle de redimensionamento (só desktop) */}
          <div
            onPointerDown={startResize}
            title="Arraste para redimensionar"
            className="hidden lg:block absolute left-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-lumos-yellow/40 active:bg-lumos-yellow/60 transition-colors z-20"
          />
          <div className="px-4 py-3 border-b border-lumos-border flex-shrink-0 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-widest text-lumos-text-secondary">Comentários do time</span>
              <span className="text-[10px] font-bold text-lumos-text-secondary/70">
                {visiveis.length === comments.length ? comments.length : `${visiveis.length} de ${comments.length}`}
              </span>
            </div>

            {comments.length > 0 && (
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-lumos-text-secondary/60 pointer-events-none" />
                  <input value={busca} onChange={e => setBusca(e.target.value)}
                    placeholder="Buscar no texto ou por quem escreveu…"
                    className="input-lumos w-full h-11 lg:h-8 text-base lg:text-[11px] pl-7 pr-10 lg:pr-6" />
                  {busca && (
                    <button type="button" onClick={() => setBusca('')} title="Limpar"
                      className="absolute right-0 lg:right-1.5 top-1/2 -translate-y-1/2 p-3 lg:p-0 text-lumos-text-secondary hover:text-lumos-text-primary">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <button type="button" onClick={() => setColando(true)} disabled={vendoAntiga}
                  title="Colar retorno do cliente (e-mail, WhatsApp)"
                  className="h-11 w-11 lg:h-8 lg:w-8 flex-shrink-0 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary flex items-center justify-center disabled:opacity-40">
                  <ClipboardPaste className="w-3.5 h-3.5" />
                </button>

                <div className="relative flex-shrink-0">
                  <button type="button" onClick={() => setPainelFiltro(o => !o)}
                    title="Ordenar e filtrar"
                    className={clsx('h-11 w-11 lg:h-8 lg:w-8 rounded-lumos border flex items-center justify-center transition-colors',
                      filtro !== 'todos' || ordem !== 'timecode'
                        ? 'border-lumos-yellow text-lumos-yellow'
                        : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary')}>
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                  {painelFiltro && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setPainelFiltro(false)} />
                      <div className="absolute right-0 top-9 z-50 w-52 rounded-lumos bg-lumos-surface border border-lumos-border shadow-2xl p-1">
                        <p className="px-2 py-1 text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/60">Ordenar por</p>
                        {([['timecode','Tempo no vídeo'],['novos','Mais recentes'],['antigos','Mais antigos'],['autor','Quem escreveu']] as const).map(([v, l]) => (
                          <button key={v} type="button" onClick={() => setOrdem(v)}
                            className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                              ordem === v ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>{l}</button>
                        ))}
                        <div className="h-px bg-lumos-border my-1" />
                        <p className="px-2 py-1 text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/60">Mostrar</p>
                        {([['todos','Todos'],['pendentes','Só pendentes'],['resolvidos','Só resolvidos'],['anotados','Com desenho'],['meus','Onde me citaram']] as const).map(([v, l]) => (
                          <button key={v} type="button" onClick={() => setFiltro(v)}
                            className={clsx('w-full text-left px-2 py-2.5 lg:py-1.5 text-[11px] font-bold rounded hover:bg-lumos-text-secondary/10',
                              filtro === v ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>{l}</button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Decisão da revisão interna, no mesmo lugar onde ela acontece. Antes
              era preciso fechar o player, achar o card e caçar o menu ⋯ — e
              decisão longe de onde se decide é decisão que não se toma.
              A transição em si continua sendo a do painel: status do vídeo, da
              tarefa e link do cliente saem de um lugar só. */}
          {/* Fora da fase interna não existe o que aprovar aqui — mas silêncio
              vira "sumiu o botão". Então a área diz onde a peça está e o que
              dá pra fazer. */}
          {!vendoAntiga && podeDecidir && onDecidir && status && status !== 'EM_REVISAO_INTERNA' && status !== 'ALTERACOES_INTERNAS' && (
            <div className="px-3 py-2.5 border-b border-lumos-border flex-shrink-0">
              <p className="text-[11.5px] text-lumos-text-secondary leading-snug">
                {status === 'EM_REVISAO_CLIENTE' && 'Este vídeo já foi aprovado internamente e está com o cliente. A decisão agora é dele.'}
                {status === 'ALTERACOES_CLIENTE' && 'O cliente pediu ajustes. Assim que a nova versão subir, ela volta para a revisão interna.'}
                {status === 'APROVADO' && 'Vídeo aprovado pelo cliente. Nada a decidir por aqui.'}
              </p>
              {status === 'EM_REVISAO_CLIENTE' && (
                <button type="button" disabled={decidindo}
                  onClick={async () => {
                    if (!await confirm({
                      title: 'Voltar para revisão interna',
                      message: 'O vídeo sai da mão do cliente e volta para a equipe. O link do cliente para de mostrar o vídeo até você liberar de novo.',
                      confirmLabel: 'Voltar',
                    })) return;
                    await decidir('ALTERACOES_INTERNAS');
                  }}
                  className="mt-2 h-11 lg:h-8 px-3 rounded-lumos border border-lumos-border text-[11px] font-bold text-lumos-text-primary hover:border-amber-500/60 disabled:opacity-60">
                  Trazer de volta pra revisão interna
                </button>
              )}
            </div>
          )}

          {!vendoAntiga && podeDecidir && onDecidir && (status === 'EM_REVISAO_INTERNA' || status === 'ALTERACOES_INTERNAS') && (
            <div className="px-3 py-3 border-b border-lumos-border flex-shrink-0">
              {pedindoAlteracao ? (
                <div className="rounded-lumos border border-lumos-border px-3 py-2.5">
                  <p className="text-[12px] font-bold text-lumos-text-primary">Comente no vídeo o que precisa mudar e confirme.</p>
                  <p className="text-[11px] text-lumos-text-secondary mt-0.5">O editor recebe seus comentários junto com o pedido.</p>
                  <div className="flex gap-2 mt-2.5">
                    <button onClick={() => setPedindoAlteracao(false)} disabled={decidindo}
                      className="flex-1 h-11 lg:h-8 rounded-lumos border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary">
                      Cancelar
                    </button>
                    <button disabled={decidindo}
                      onClick={() => decidir('ALTERACOES_INTERNAS')}
                      className="flex-1 h-11 lg:h-8 rounded-lumos bg-amber-500 text-black text-[11px] font-black hover:brightness-95 disabled:opacity-60">
                      {decidindo ? 'Enviando…' : 'Confirmar alteração'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button disabled={decidindo}
                    onClick={() => decidir('EM_REVISAO_CLIENTE')}
                    className="flex-1 min-h-12 lg:min-h-10 py-1.5 px-3 rounded-full bg-green-500 text-white text-[12.5px] font-black leading-tight text-center flex items-center justify-center gap-2 hover:brightness-110 disabled:opacity-60">
                    <Check className="w-4 h-4 flex-shrink-0" /> <span>{decidindo ? 'Enviando…' : 'Aprovar e liberar pro cliente'}</span>
                  </button>
                  <button onClick={() => setPedindoAlteracao(true)} disabled={decidindo}
                    className="flex-1 min-h-12 lg:min-h-10 py-1.5 px-3 rounded-full border border-lumos-border text-lumos-text-primary text-[12.5px] font-black leading-tight text-center flex items-center justify-center gap-2 hover:border-amber-500/60 disabled:opacity-60">
                    <RotateCcw className="w-4 h-4 flex-shrink-0" /> <span>Pedir alteração</span>
                  </button>
                </div>
              )}
              <p className="text-[9.5px] text-lumos-text-secondary/60 mt-2 leading-snug">
                Aprovar move o vídeo e a tarefa de etapa, e cria o link do cliente.
              </p>
            </div>
          )}

          <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2 min-h-[120px]">
            {visiveis.length === 0 ? (
              <p className="text-xs text-lumos-text-secondary italic text-center py-8">
                {comments.length ? 'Nada encontrado com esse filtro.' : 'Nenhum comentário ainda. Pause no ponto que quiser e escreva abaixo.'}
              </p>
            ) : visiveis.map(c => (
              <div
                key={c.id}
                onClick={() => editingId !== c.id && viewComment(c)}
                className={clsx(
                  'relative w-full text-left p-3 rounded-xl border transition-all bg-lumos-surface/50',
                  editingId === c.id
                    ? 'border-lumos-yellow/60 bg-lumos-text-secondary/[0.03]'
                    : 'border-lumos-border hover:border-lumos-yellow/40 hover:bg-lumos-text-secondary/[0.03] cursor-pointer',
                  // Resolvido some do primeiro plano sem sumir da lista: o olho
                  // vai pro que ainda falta.
                  c.resolved && editingId !== c.id && 'opacity-55',
                )}
              >
                <div className="flex items-start gap-2">
                  <UserAvatar
                    user={userByName[(c.author_name || '').trim().toLowerCase()] || { full_name: c.author_name }}
                    size={24}
                    showStatus={c.is_team}
                    className="mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="text-[11px] font-black text-lumos-text-primary truncate">{c.author_name}{!c.is_team && <span className="ml-1 text-[8px] uppercase text-amber-400">Cliente</span>}{c.author_tipo === 'freela' && <span className="ml-1 text-[8px] uppercase text-review-fg">Freela</span>}</span>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        {/* Resolver é de QUALQUER um da equipe, não só de quem
                            escreveu: quem atende o pedido raramente é quem pediu,
                            e comentário de cliente não tem autor interno. */}
                        <button type="button" title={c.resolved ? 'Marcar como pendente' : 'Marcar como resolvido'}
                          onClick={e => { e.stopPropagation(); alternarResolvido(c); }}
                          aria-label={c.resolved ? 'Marcar como pendente' : 'Marcar como resolvido'}
                          className="w-11 h-11 lg:w-4 lg:h-4 flex items-center justify-center flex-shrink-0">
                          <span className={clsx('w-6 h-6 lg:w-4 lg:h-4 rounded border flex items-center justify-center transition-colors',
                            c.resolved
                              ? 'bg-green-500 border-green-500 text-white'
                              : 'border-lumos-border text-transparent hover:border-green-500/60')}>
                            <Check className="w-4 h-4 lg:w-3 lg:h-3" />
                          </span>
                        </button>
                        <span className="text-[10px] font-mono font-bold text-lumos-yellow">{timecode(c.timecode_ms, fps)}</span>

                        {/* Três pontinhos: só no MEU comentário */}
                        {isMine(c) && editingId !== c.id && (
                          <div className="relative">
                            <button
                              onClick={e => { e.stopPropagation(); menuAncora.current = e.currentTarget; setMenuFor(m => (m === c.id ? null : c.id)); }}
                              title="Opções" aria-label="Opções do comentário"
                              className="p-3 lg:p-0.5 rounded text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/10 transition-colors"
                            >
                              <MoreVertical className="w-5 h-5 lg:w-3.5 lg:h-3.5" />
                            </button>
                            {menuFor === c.id && (
                              <MenuDoComentario ancora={menuAncora} tema={rtheme === 'dark' ? 'dark' : 'theme-light'}
                                onEditar={() => startEdit(c)} onExcluir={() => removeComment(c)} onFechar={() => setMenuFor(null)} />
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {editingId === c.id ? (
                      <div onClick={e => e.stopPropagation()} className="space-y-1.5 mt-1">
                        <textarea
                          value={editText}
                          onChange={e => setEditText(e.target.value)}
                          rows={2}
                          autoFocus
                          className="input-lumos w-full text-base lg:text-[11px] resize-none min-h-[44px] max-h-28 py-1.5 leading-snug"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => saveEdit(c)}
                            disabled={savingEdit || !editText.trim()}
                            className="btn-primary h-11 lg:h-7 px-4 lg:px-3 text-[10px] font-black uppercase tracking-widest rounded-lumos disabled:opacity-40"
                          >
                            {savingEdit ? 'Salvando…' : 'Salvar'}
                          </button>
                          <button
                            onClick={cancelEdit}
                            className="h-11 lg:h-7 px-4 lg:px-3 rounded-lumos border border-lumos-border text-[10px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {c.body && <p className="text-[11px] text-lumos-text-secondary leading-snug whitespace-pre-line break-words">{c.body}</p>}
                        <div className="flex items-center gap-2 mt-1">
                          {c.annotations.length > 0 && (
                            <span className="text-[9px] text-lumos-text-secondary/60 flex items-center gap-1"><Pencil className="w-2.5 h-2.5" /> {c.annotations.length} anotação(ões)</span>
                          )}
                          {c.edited_at && <span className="text-[9px] text-lumos-text-secondary/50 italic">editado</span>}
                        </div>
                        <RespostasDoComentario
                          tamanho="compacto"
                          respostas={respostas[c.id] ?? []}
                          podeResponder={respostasDisponiveis && !vendoAntiga}
                          onResponder={texto => responderComentario(c, texto)}
                          podeApagar={minhaResposta}
                          onApagar={r => apagarResposta(c, r)}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}

            {/* O que o cliente pediu antes. O editor precisa disso na mão pra
                atender o pedido da versão passada sem ter que caçar no link. */}
            {!!historico.length && (
              <div className="pt-3 mt-1 border-t border-lumos-border/60 space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary/70 px-0.5">
                  Pedidos do cliente em versões anteriores
                </p>
                {historico.map(h => (
                  <div key={h.versao} className="rounded-lumos border border-lumos-border/50 overflow-hidden">
                    <button type="button"
                      onClick={() => setVerHistorico(x => (x === h.versao ? null : h.versao))}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-lumos-text-secondary/[0.04]">
                      <span className="text-[11px] font-bold text-lumos-text-primary">
                        v{String(h.versao).padStart(2, '0')}
                        <span className="ml-1.5 font-normal text-lumos-text-secondary">
                          {h.comments.length} {h.comments.length === 1 ? 'pedido' : 'pedidos'}
                        </span>
                      </span>
                      <ChevronDown className={clsx('w-3.5 h-3.5 text-lumos-text-secondary transition-transform',
                        verHistorico === h.versao && 'rotate-180')} />
                    </button>
                    {verHistorico === h.versao && (
                      <div className="px-2.5 pb-2.5 space-y-1.5">
                        {h.comments.map(c => (
                          <div key={c.id} className="rounded border border-lumos-border/40 bg-lumos-text-secondary/[0.03] p-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10.5px] font-bold text-lumos-text-secondary truncate">{c.author_name}</span>
                              <span className="text-[10px] font-mono font-bold text-lumos-text-secondary/70 flex-shrink-0">
                                {timecode(c.timecode_ms, fps)}
                              </span>
                            </div>
                            {c.body && (
                              <p className="text-[11px] text-lumos-text-secondary/90 leading-snug whitespace-pre-line break-words mt-0.5">
                                {c.body}
                              </p>
                            )}
                          </div>
                        ))}
                        <p className="text-[9.5px] text-lumos-text-secondary/60 leading-snug pt-0.5">
                          Tempos referentes à v{String(h.versao).padStart(2, '0')}, que era outro corte.
                        </p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Compositor */}
          <div className="border-t border-lumos-border p-3 bg-lumos-surface/50 flex-shrink-0 space-y-2 scroll-mt-64">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-widest text-lumos-yellow flex items-center gap-1"><Clock className="w-3 h-3" /> em {timecode(currentMs, fps)}</span>
              {composing && (
                <button onClick={resetComposer} title="Cancelar anotação" className="text-[10px] font-bold flex items-center gap-1 text-lumos-text-secondary hover:text-red-400 transition-colors py-3 -my-3 px-1 lg:py-0 lg:my-0 lg:px-0">
                  <X className="w-3 h-3" /> Cancelar
                </button>
              )}
            </div>

            {/* Ferramentas de anotação — sempre visíveis */}
            {/* No celular as ferramentas ficam recolhidas atrás deste botão: com elas abertas o campo de comentário não cabe na tela com o teclado. */}
            {!(ferramentasVisiveis || shapes.length > 0) && (
              <button type="button" onClick={() => setMostrarFerramentas(true)}
                className="lg:hidden w-full h-11 rounded-xl border border-dashed border-lumos-border text-[12px] font-bold text-lumos-text-secondary flex items-center justify-center gap-2">
                <Pencil className="w-4 h-4" /> Desenhar no vídeo
              </button>
            )}
            <div className={clsx('flex items-center gap-1.5 flex-wrap p-2 bg-lumos-bg/40 rounded-xl', !(ferramentasVisiveis || shapes.length > 0) && 'max-lg:hidden')}>
              {([['draw', Pencil], ['arrow', MoveUpRight], ['rect', Square]] as const).map(([t, Icon]) => (
                <button key={t} onClick={() => { ensureComposing(); setTool(tool === t ? null : t); }}
                  title={t === 'draw' ? 'Desenho livre' : t === 'arrow' ? 'Seta' : 'Retângulo'}
                  className={clsx('p-3 lg:p-1.5 rounded-lumos border transition-colors', tool === t ? 'bg-lumos-yellow/15 border-lumos-yellow text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary')}>
                  <Icon className="w-5 h-5 lg:w-3.5 lg:h-3.5" />
                </button>
              ))}
              <div className="flex items-center gap-1 ml-1">
                {COLORS.map(c => (
                  <button key={c} onClick={() => setColor(c)} title="Cor" aria-label="Cor" className="w-11 h-11 lg:w-4 lg:h-4 flex items-center justify-center">
                    <span style={{ background: c }} className={clsx('block w-6 h-6 lg:w-4 lg:h-4 rounded-full border-2', color === c ? 'border-lumos-text-primary' : 'border-transparent')} />
                  </button>
                ))}
              </div>
              <button onClick={() => setShapes([])} className="p-3 lg:p-1.5 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-red-400 ml-auto" title="Limpar desenhos"><Eraser className="w-5 h-5 lg:w-3.5 lg:h-3.5" /></button>
            </div>

            {vendoAntiga && (
              <div className="mb-2 rounded-lumos border border-amber-500/40 bg-amber-500/10 px-2.5 py-2">
                <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                  Você está vendo a v{String(atual?.versao ?? 0).padStart(2, '0')}, uma versão antiga.
                </p>
                <p className="text-[10.5px] text-lumos-text-secondary mt-0.5">
                  Dá pra assistir e ler o que foi pedido nela. Pra comentar ou aprovar, volte para a versão atual.
                </p>
                <button type="button" onClick={() => { setVersaoAtiva(maisNova); setViewingShapes([]); resetComposer(); }}
                  className="mt-1.5 py-2.5 lg:py-0 text-[11px] font-black text-amber-600 dark:text-amber-400 underline underline-offset-2">
                  Voltar para a versão atual
                </button>
              </div>
            )}
            <div className={clsx('flex items-end gap-2', vendoAntiga && 'opacity-40 pointer-events-none')}>
              <div className="flex-1 relative">
                <textarea ref={comentarioRef} disabled={vendoAntiga} value={commentText} onFocus={ensureComposing}
                  onChange={e => aoDigitar(e.target.value, e.target.selectionStart ?? e.target.value.length)}
                  onKeyDown={onCommentKey}
                  rows={2} placeholder={`Comentar em ${timecode(currentMs, fps)}… use @ para chamar alguém`}
                  className="input-lumos w-full text-base lg:text-xs resize-none min-h-[44px] max-h-28 py-2 leading-snug" />

                {/* Lista de quem chamar. Só gente ativa do app — a menção existe
                    pra virar notificação, então nome solto não serve. */}
                {mencao && (() => {
                  // Sem corte de quantidade: cortar a lista escondia justamente
                  // quem a pessoa procurava, e ela não tinha como saber que havia
                  // mais. A caixa rola, então lista inteira e ordem alfabética.
                  const achados = team
                    .filter(u => u.full_name.toLowerCase().includes(mencao.busca))
                    .sort((x, y) => x.full_name.localeCompare(y.full_name, 'pt-BR'));
                  if (!achados.length) {
                    return (
                      <div className="absolute bottom-full left-0 mb-1 w-64 rounded-lumos bg-lumos-surface border border-lumos-border shadow-2xl z-50 px-3 py-2">
                        <p className="text-[11px] text-lumos-text-secondary">Ninguém com esse nome no app.</p>
                      </div>
                    );
                  }
                  return (
                    <div className="absolute bottom-full left-0 mb-1 w-64 max-h-72 overflow-y-auto custom-scrollbar rounded-lumos bg-lumos-surface border border-lumos-border shadow-2xl z-50 p-1">
                      <p className="px-2 py-1 text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary/60">
                        {achados.length} {achados.length === 1 ? 'pessoa' : 'pessoas'}
                      </p>
                      {achados.map(u => (
                        <button key={u.id} type="button" onClick={() => escolherMencao(u)}
                          className="w-full flex items-center gap-2 px-2 py-3 lg:py-1.5 rounded text-left hover:bg-lumos-text-secondary/10">
                          <UserAvatar user={u} size={20} />
                          <span className="text-[11.5px] font-bold text-lumos-text-primary truncate">{u.full_name}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
              <button onClick={submit} disabled={sending || (!commentText.trim() && shapes.length === 0)}
                className="btn-primary h-11 w-11 flex-shrink-0 flex items-center justify-center rounded-lumos disabled:opacity-40">
                {sending ? <span className="w-4 h-4 border-2 border-black/30 border-t-black rounded-full animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[9px] text-lumos-text-secondary/50 px-0.5 max-lg:hidden">
              <span className="[@media(pointer:coarse)]:hidden">Enter envia · Shift+Enter quebra linha</span>
              <span className="hidden [@media(pointer:coarse)]:inline">Toque no botão para enviar</span>
            </p>
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
