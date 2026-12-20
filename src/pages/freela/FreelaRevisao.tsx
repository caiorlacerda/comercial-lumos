import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { ArrowLeft, ArrowUpRight, CheckCircle2, Download, Pencil, Plug, RotateCcw, Square, Undo2 } from 'lucide-react';
import { assinarVideo, comentar, marcarResolvido, revisaoDoVideo } from '@/lib/freela/api';
import {
  ehSemAcesso, filtrarComentarios, mensagemDeErro, rotuloDaVersao, rotuloDoAutor, rotuloDoStatusDoVideo,
  type FiltroDeOrigem,
} from '@/lib/freela/regras';
import type { ComentarioDaRevisao, Revisao } from '@/lib/freela/tipos';
import { COLORS, timecode, type Shape } from '@/lib/reviewCanvas';
import PortalPlayer from '@/components/freela/PortalPlayer';
import RespostasDoComentario from '@/components/producao/RespostasDoComentario';
import { mesclarResposta, mesclarRespostas, normalizarRespostas, type RespostaDoComentario } from '@/lib/respostasDeComentario';
import { responderComoFreela } from '@/lib/respostasDeComentarioApi';
import ExportarMarcadoresModal from '@/components/producao/ExportarMarcadoresModal';
import { normalizarFps, type ComentarioParaExportar } from '@/lib/exportarMarcadoresRevisao';
import { SERIF } from '@/components/publico/PaginaPublica';
import { useToast } from '@/context/ToastContext';
import Button from '@/components/ui/Button';
import StatusChip, { type StatusTone } from '@/components/ui/StatusChip';
import { SegmentedControl } from '@/components/ui/Tabs';
import { EsqueletoItens } from '@/components/ui/Esqueleto';

const CARTAO = 'rounded-lumos border border-lumos-border bg-lumos-surface/70 backdrop-blur-xl';
const TOM_DO_AUTOR: Record<string, StatusTone> = { equipe: 'brand', cliente: 'info', freela: 'review' };
const ORIGENS: { id: FiltroDeOrigem; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'equipe', label: 'Equipe' },
  { id: 'cliente', label: 'Cliente' },
  { id: 'freela', label: 'Freela' },
];
const FERRAMENTAS = [
  { id: 'draw' as const, nome: 'Desenho livre', Icone: Pencil },
  { id: 'arrow' as const, nome: 'Seta', Icone: ArrowUpRight },
  { id: 'rect' as const, nome: 'Retângulo', Icone: Square },
];

/** freela_get_review devolve 'respostas' em cada comentário depois da migration das respostas; antes dela o campo não existe. */
type ComentarioComRespostas = ComentarioDaRevisao & { respostas?: unknown };

const desenhosDoComentario = (c: ComentarioDaRevisao): Shape[] =>
  (c.review_annotations ?? []).map(a => ({ type: a.type, color: a.data?.color || COLORS[0], points: a.data?.points || [] }));

export default function FreelaRevisao() {
  const { versionId = '' } = useParams();
  // A chave zera o player e o rascunho quando se troca de versão.
  return <RevisaoDaVersao key={versionId} versionId={versionId} />;
}

function RevisaoDaVersao({ versionId }: { versionId: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);

  const [revisao, setRevisao] = useState<Revisao | null>(null);
  const [arquivoUrl, setArquivoUrl] = useState('');
  const [erro, setErro] = useState<{ texto: string; semAcesso: boolean } | null>(null);

  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [fps, setFps] = useState(25);

  const [origem, setOrigem] = useState<FiltroDeOrigem>('todos');
  const [mostrarResolvidos, setMostrarResolvidos] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const [mudando, setMudando] = useState<string | null>(null);
  // Respostas que este freela acabou de enviar: aparecem na hora, sem recarregar; a carga seguinte do servidor traz as mesmas (sem duplicar).
  const [respostasNovas, setRespostasNovas] = useState<Record<string, RespostaDoComentario[]>>({});

  const [texto, setTexto] = useState('');
  const [noTempoAtual, setNoTempoAtual] = useState(true);
  const [ferramenta, setFerramenta] = useState<Shape['type'] | null>(null);
  const [cor, setCor] = useState(COLORS[0]);
  const [desenhos, setDesenhos] = useState<Shape[]>([]);
  const [tempoDoDesenho, setTempoDoDesenho] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [exportando, setExportando] = useState(false);

  const falhar = (e: unknown) =>
    setErro({ texto: mensagemDeErro(e, 'Não foi possível carregar o vídeo.'), semAcesso: ehSemAcesso(e) });

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      // O endereço do arquivo é o plano B enquanto a cópia rápida não fica pronta: se falhar,
      // a tela abre do mesmo jeito.
      const [r, url] = await Promise.all([revisaoDoVideo(versionId), assinarVideo(versionId).catch(() => '')]);
      setArquivoUrl(url);
      setDurationMs(d => d || r.video.duration_ms || 0);
      if (r.video.fps) setFps(Number(r.video.fps));
      setRevisao(r);
    } catch (e) {
      falhar(e);
    }
  }, [versionId]);
  useEffect(() => { carregar(); }, [carregar]);

  // Depois de comentar ou resolver: só os dados, sem recarregar o player.
  const atualizar = async () => {
    try {
      setRevisao(await revisaoDoVideo(versionId));
    } catch (e) {
      if (ehSemAcesso(e)) falhar(e);
    }
  };

  const comentarios = revisao?.comentarios ?? [];
  const visiveis = useMemo(
    () => filtrarComentarios(revisao?.comentarios ?? [], { origem, mostrarResolvidos }),
    [revisao, origem, mostrarResolvidos],
  );
  const desenhando = !!ferramenta || desenhos.length > 0;
  const doComentarioAberto = useMemo(() => {
    const c = revisao?.comentarios.find(x => x.id === aberto);
    return c ? desenhosDoComentario(c) : [];
  }, [revisao, aberto]);

  const abrir = (id: string) => {
    const c = comentarios.find(x => x.id === id); if (!c) return;
    const v = videoRef.current;
    if (v) { v.pause(); v.currentTime = c.timecode_ms / 1000; }
    setCurrentMs(c.timecode_ms);
    setFerramenta(null); setDesenhos([]);
    setAberto(id);
    // No celular o vídeo pode estar fora da tela.
    v?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const escolherFerramenta = (f: Shape['type']) => {
    videoRef.current?.pause();
    setAberto(null);
    setFerramenta(atual => (atual === f ? null : f));
  };

  const enviar = async () => {
    const corpo = texto.trim();
    if (!corpo || enviando) return;
    setEnviando(true);
    // Com desenho, o comentário vale para o quadro em que foi desenhado.
    const tempo = desenhos.length ? tempoDoDesenho : noTempoAtual ? currentMs : 0;
    try {
      await comentar(versionId, Math.round(tempo), corpo,
        desenhos.map(s => ({ type: s.type, data: { color: s.color, points: s.points } })));
      setTexto(''); setDesenhos([]); setFerramenta(null);
      await atualizar();
    } catch (e) {
      toast.error(mensagemDeErro(e, 'Não foi possível enviar o comentário. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  };

  const responder = async (c: ComentarioDaRevisao, textoDaResposta: string) => {
    const nova = await responderComoFreela(c.id, textoDaResposta);
    setRespostasNovas(m => ({ ...m, [c.id]: mesclarResposta(m[c.id] ?? [], nova) }));
  };

  // Enter envia; Shift+Enter quebra linha. No celular o Enter só quebra linha.
  const aoTeclar = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    e.preventDefault();
    enviar();
  };

  const alternarResolvido = async (c: ComentarioDaRevisao) => {
    setMudando(c.id);
    try {
      await marcarResolvido(c.id, !c.resolved);
      await atualizar();
    } catch (e) {
      toast.error(mensagemDeErro(e, `Não foi possível atualizar: ${(e as { message?: string }).message ?? 'erro desconhecido'}`));
    } finally {
      setMudando(null);
    }
  };

  const baixar = async () => {
    setBaixando(true);
    try {
      const a = document.createElement('a');
      a.href = await assinarVideo(versionId, true);
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(mensagemDeErro(e, 'Não foi possível baixar agora. Tente de novo.'));
    } finally {
      setBaixando(false);
    }
  };

  if (erro) {
    return (
      <div className={`${CARTAO} px-6 py-12 text-center`}>
        <p className="mb-4 text-sm text-lumos-text-secondary">{erro.texto}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {!erro.semAcesso && <Button variant="secondary" onClick={carregar}>Tentar de novo</Button>}
          <Link to="/freela" className="inline-flex h-10 items-center rounded-lumos bg-lumos-yellow px-4 text-sm font-semibold text-[#161616]">
            Voltar aos projetos
          </Link>
        </div>
      </div>
    );
  }
  if (!revisao) return <EsqueletoItens n={5} />;

  const { video } = revisao;
  const versoes = [...revisao.versoes].sort((a, b) => a.versao - b.versao);
  const escondidos = comentarios.filter(c => c.resolved).length;

  // EXPORTAR MARCADORES. O servidor (freela_get_review) já entrega comentário de cliente só a quem tem
  // ver_comentarios_cliente. Defesa extra aqui: sem nenhum comentário de cliente recebido, a opção "Apenas cliente"
  // some e nada de cliente pode entrar em arquivo nenhum (permitirCliente=false).
  const permitirCliente = comentarios.some(c => c.author_tipo === 'cliente');
  const comentariosParaExportar: ComentarioParaExportar[] = comentarios.map(c => ({
    id: c.id, timecode_ms: c.timecode_ms, body: c.body, author_name: c.author_name, author_tipo: c.author_tipo,
    resolved: c.resolved ?? false, created_at: c.created_at, temDesenho: (c.review_annotations ?? []).length > 0,
  }));
  const fpsGravado = normalizarFps(video.fps);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={video.project_id ? `/freela/projeto/${video.project_id}` : '/freela'}
            className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-lumos-text-secondary hover:text-lumos-text-primary"
          >
            <ArrowLeft className="h-4 w-4" /> {video.project_id ? 'Voltar ao projeto' : 'Meus projetos'}
          </Link>
          <h1 className="break-words text-3xl font-normal leading-tight" style={{ fontFamily: SERIF }}>
            {video.task_titulo || video.file_name}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-lumos-text-secondary">
            {video.status && <StatusChip tone={video.status === 'APROVADO' ? 'ok' : 'neutral'}>{rotuloDoStatusDoVideo(video.status)}</StatusChip>}
            {video.task_titulo && <span className="min-w-0 truncate">{video.file_name}</span>}
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {versoes.length > 1 ? (
            <div className="max-w-full overflow-x-auto no-scrollbar">
              <SegmentedControl
                items={versoes.map(v => ({ id: v.id, label: rotuloDaVersao(v.versao) }))}
                value={video.id}
                onChange={id => { if (id !== video.id) navigate(`/freela/revisao/${id}`, { replace: true }); }}
              />
            </div>
          ) : (
            <StatusChip tone="brand">{rotuloDaVersao(video.versao)}</StatusChip>
          )}
          {revisao.pode_baixar && (
            <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} loading={baixando} onClick={baixar}>Baixar</Button>
          )}
          <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} onClick={() => setExportando(true)}>Exportar marcadores</Button>
          {/* Guia do plugin do Premiere em outra aba (não sai da revisão). */}
          <a
            href="/plugin"
            target="_blank"
            rel="noopener noreferrer"
            title="Plugin Premiere e DaVinci (abre em outra aba)"
            className="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-lumos border border-lumos-border bg-lumos-surface px-3 text-xs font-semibold text-lumos-text-primary transition-colors duration-150 hover:bg-lumos-text-secondary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumos-yellow"
          >
            <Plug className="h-4 w-4" />
            Plugin Premiere e DaVinci
          </a>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* No celular em pé o vídeo fica preso no topo enquanto se lê os comentários. */}
        <div className="min-w-0 retrato:sticky retrato:top-[calc(3.5rem+env(safe-area-inset-top))] retrato:z-20">
          <PortalPlayer
            videoRef={videoRef}
            hlsUrl={video.stream_status === 'pronto' ? video.stream_hls : null}
            arquivoUrl={arquivoUrl}
            currentMs={currentMs}
            onCurrentMs={setCurrentMs}
            durationMs={durationMs}
            onDurationMs={setDurationMs}
            fps={fps}
            onFps={video.fps ? undefined : setFps}
            marcadores={visiveis.map(c => ({ id: c.id, timecode_ms: c.timecode_ms, titulo: `${c.author_name ?? ''} · ${timecode(c.timecode_ms, fps)}` }))}
            onMarcador={abrir}
            desenhos={desenhando ? desenhos : doComentarioAberto}
            ferramenta={ferramenta}
            cor={cor}
            onDesenhar={s => {
              if (!desenhos.length) setTempoDoDesenho(currentMs);
              setDesenhos(d => [...d, s]);
            }}
            onPlay={() => setAberto(null)}
          />
        </div>

        <aside className="min-w-0 space-y-3">
          <div className={`${CARTAO} space-y-2 p-3`}>
            <textarea
              value={texto}
              onChange={e => setTexto(e.target.value)}
              onKeyDown={aoTeclar}
              onFocus={() => videoRef.current?.pause()}
              maxLength={5000}
              rows={3}
              placeholder="Escreva um comentário…"
              aria-label="Novo comentário"
              className="input-lumos w-full resize-y text-base lg:text-sm"
            />
            <div className="flex flex-wrap items-center gap-1">
              {FERRAMENTAS.map(({ id, nome, Icone }) => (
                <button key={id} type="button" onClick={() => escolherFerramenta(id)} aria-pressed={ferramenta === id} aria-label={nome} title={nome}
                  className={clsx('rounded-lumos p-2.5 lg:p-2', ferramenta === id ? 'bg-lumos-yellow text-[#161616]' : 'text-lumos-text-secondary hover:bg-lumos-text-secondary/10')}>
                  <Icone className="h-4 w-4" />
                </button>
              ))}
              {desenhando && COLORS.map(c => (
                <button key={c} type="button" onClick={() => setCor(c)} aria-label={`Cor ${c}`} aria-pressed={cor === c}
                  className={clsx('h-6 w-6 rounded-full border-2', cor === c ? 'border-lumos-text-primary' : 'border-transparent')}
                  style={{ backgroundColor: c }} />
              ))}
              {desenhos.length > 0 && (
                <button type="button" onClick={() => setDesenhos(d => d.slice(0, -1))} aria-label="Desfazer desenho" title="Desfazer"
                  className="rounded-lumos p-2.5 text-lumos-text-secondary hover:bg-lumos-text-secondary/10 lg:p-2">
                  <Undo2 className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm text-lumos-text-secondary">
                <input type="checkbox" checked={noTempoAtual || desenhos.length > 0} disabled={desenhos.length > 0}
                  onChange={e => setNoTempoAtual(e.target.checked)} className="h-4 w-4 accent-lumos-yellow" />
                Marcar no tempo atual
                {(noTempoAtual || desenhos.length > 0) && (
                  <span className="font-mono text-xs tabular-nums">{timecode(desenhos.length ? tempoDoDesenho : currentMs, fps)}</span>
                )}
              </label>
              <Button size="sm" onClick={enviar} loading={enviando} disabled={!texto.trim()}>Comentar</Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="max-w-full overflow-x-auto no-scrollbar">
              <SegmentedControl items={ORIGENS} value={origem} onChange={id => setOrigem(id as FiltroDeOrigem)} />
            </div>
            <label className="flex items-center gap-2 text-sm text-lumos-text-secondary">
              <input type="checkbox" checked={mostrarResolvidos} onChange={e => setMostrarResolvidos(e.target.checked)} className="h-4 w-4 accent-lumos-yellow" />
              Mostrar resolvidos{escondidos > 0 && ` (${escondidos})`}
            </label>
          </div>

          {visiveis.length === 0 ? (
            <p className="py-6 text-center text-sm text-lumos-text-secondary">
              {comentarios.length === 0 ? 'Nenhum comentário nesta versão ainda.' : 'Nenhum comentário com esse filtro.'}
            </p>
          ) : (
            <ul className="space-y-2 lg:max-h-[60dvh] lg:overflow-y-auto">
              {visiveis.map(c => (
                <li key={c.id} className={clsx(CARTAO, 'p-3', aberto === c.id && '!border-lumos-yellow', c.resolved && 'opacity-60')}>
                  <button type="button" onClick={() => abrir(c.id)} className="block w-full text-left">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold tabular-nums text-lumos-gold">{timecode(c.timecode_ms, fps)}</span>
                      <span className="min-w-0 truncate text-sm font-semibold">{c.author_name}</span>
                      <StatusChip tone={TOM_DO_AUTOR[c.author_tipo ?? 'equipe']}>{rotuloDoAutor(c.author_tipo)}</StatusChip>
                    </span>
                    <span className="mt-1.5 block whitespace-pre-wrap break-words text-sm">{c.body}</span>
                  </button>
                  <RespostasDoComentario
                    respostas={mesclarRespostas(normalizarRespostas((c as ComentarioComRespostas).respostas, c.id), respostasNovas[c.id] ?? [])}
                    podeResponder={Array.isArray((c as ComentarioComRespostas).respostas)}
                    onResponder={t => responder(c, t)}
                  />
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs text-lumos-text-secondary">
                    <span>
                      {new Date(c.created_at).toLocaleDateString('pt-BR')}
                      {c.edited_at && ' · editado'}
                      {c.review_annotations?.length > 0 && ' · com desenho'}
                    </span>
                    <Button variant="ghost" size="sm" loading={mudando === c.id} onClick={() => alternarResolvido(c)}
                      icon={c.resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}>
                      {c.resolved ? 'Reabrir' : 'Marcar resolvido'}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
      <ExportarMarcadoresModal
        aberto={exportando} onClose={() => setExportando(false)}
        comentarios={comentariosParaExportar}
        fileName={video.file_name} versao={video.versao}
        fpsPadrao={fpsGravado ?? fps} fpsVeioDoBanco={fpsGravado !== null}
        durationMs={video.duration_ms || durationMs || null}
        permitirCliente={permitirCliente}
      />
    </div>
  );
}
