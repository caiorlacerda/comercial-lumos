import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Lock, Upload } from 'lucide-react';
import { useEnvioDeVideoDaTarefa } from '@/hooks/useEnvioDeVideoDaTarefa';
import { useToast } from '@/context/ToastContext';
import {
  ajudaDoEnvio, AJUDA_ENVIO_SEM_TAREFA, CONFIRMACAO_ENVIO_SEM_TAREFA, dataCurta, mensagemDoBloqueio,
  MENSAGEM_SEM_TAREFA_MAS_PODE_ENVIAR_NO_PROJETO, MENSAGEM_SEM_TAREFA_PARA_ENVIAR, motivoDoBloqueio,
  ROTULO_VIDEOS_SEM_TAREFA, tarefasParaEntregar, TITULO_ENVIO_SEM_TAREFA,
} from '@/lib/freela/regras';
import type { ProjetoDoFreela, TarefaDoFreela, TarefaParaEnvio, VideoDoFreela } from '@/lib/freela/tipos';
import {
  avisoDeNome, AVISO_NOME_JA_EXISTE_NO_PROJETO, LIMITE_DO_FREELA_BYTES, separarArquivos, videoComMesmoNomeEmOutraTarefa,
  videoComMesmoNomeNoProjeto,
} from '@/lib/uploadVideoDaTarefa';
import { taskLabel } from '@/lib/taskStatus';
import StatusChip from '@/components/ui/StatusChip';

const CARTAO = 'rounded-lumos border border-lumos-border bg-lumos-surface/70 backdrop-blur-xl';

interface CartaoProps {
  projectId: string;
  tarefa: TarefaDoFreela;
  motivo: ReturnType<typeof motivoDoBloqueio>;
  videosDaTarefa: VideoDoFreela[];
  todosOsVideos: VideoDoFreela[];
  renderVideo: (v: VideoDoFreela) => React.ReactNode;
  onConcluido: () => void | Promise<void>;
}

function CartaoDeEnvio({ projectId, tarefa, motivo, videosDaTarefa, todosOsVideos, renderVideo, onConcluido }: CartaoProps) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const { enviando, progresso, enviar } = useEnvioDeVideoDaTarefa({ projectId, taskId: tarefa.id, limiteDeBytes: LIMITE_DO_FREELA_BYTES, onConcluido });

  const escolher = (arquivos: File[]) => {
    if (enviando) return; // soltar ou clicar durante um envio é ignorado
    // Só avisa: o arquivo do freela nunca é renomeado.
    const { videos } = separarArquivos(arquivos);
    const avisos = new Set<string>();
    for (const f of videos) {
      const a = avisoDeNome(f.name, tarefa.titulo);
      if (a) avisos.add(`${f.name}: ${a}`);
      const igual = videoComMesmoNomeEmOutraTarefa(f.name, todosOsVideos, tarefa.id);
      if (igual) avisos.add(`${f.name}: já existe um vídeo com este nome em outra tarefa. Confira o nome para a Lumos não juntar os dois como versões do mesmo vídeo.`);
    }
    if (avisos.size) toast.warning([...avisos].join(' '));
    enviar(arquivos);
  };

  const prazo = tarefa.data_fim ? `Prazo: ${dataCurta(tarefa.data_fim)}` : '';
  const pct = Math.round((progresso?.pct ?? 0) * 100);
  const idDoTitulo = `envio-titulo-${tarefa.id}`;

  return (
    // O cartão inteiro recebe o arquivo solto. Soltar fora de um lugar que aceite faria o navegador ABRIR o
    // arquivo e sair da página (perdendo o envio em andamento), então o drop é sempre segurado aqui.
    <li className={`${CARTAO} space-y-3 p-4`} aria-labelledby={idDoTitulo}
      onDragOver={e => { e.preventDefault(); if (!motivo && !enviando) setArrastando(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastando(false); }}
      onDrop={e => { e.preventDefault(); setArrastando(false); if (!motivo) escolher(Array.from(e.dataTransfer.files)); }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={idDoTitulo} className="break-words font-medium">{tarefa.titulo}</h3>
          {prazo && <p className="text-sm text-lumos-text-secondary">{prazo}</p>}
        </div>
        {tarefa.status && <StatusChip>{taskLabel(tarefa.status)}</StatusChip>}
      </div>

      {videosDaTarefa.length > 0 && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{videosDaTarefa.map(v => <div key={v.id}>{renderVideo(v)}</div>)}</div>
      )}

      {motivo ? (
        <p className="flex items-start gap-2 rounded-lumos border border-lumos-border bg-lumos-bg/40 p-3 text-sm text-lumos-text-secondary" role="note">
          <Lock className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{mensagemDoBloqueio(motivo)}</span>
        </p>
      ) : enviando && progresso ? (
        <div className="rounded-lumos border border-lumos-border bg-lumos-bg/40 p-3" aria-live="polite">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-lumos-yellow" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium" title={progresso.nome}>{progresso.nome}</span>
            <span className="text-sm font-bold tabular-nums text-lumos-text-secondary">
              {progresso.fase === 'vinculando' ? 'Vinculando…' : `${pct}%`}
            </span>
          </div>
          {progresso.total > 1 && <p className="mt-1 text-xs text-lumos-text-secondary">Arquivo {progresso.indice} de {progresso.total}</p>}
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-lumos-text-secondary/15"
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Enviando ${progresso.nome}`}>
            <div className="h-full rounded-full bg-lumos-yellow transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-lumos-text-secondary">
            {progresso.fase === 'vinculando' ? 'Enviado. Vinculando à tarefa…' : 'Não feche esta aba até chegar a 100%.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-lumos-text-secondary">{ajudaDoEnvio(tarefa.titulo)}</p>
          <input ref={inputRef} type="file" accept="video/*,.mkv" multiple className="hidden" tabIndex={-1} aria-hidden="true"
            onChange={e => { escolher(Array.from(e.target.files ?? [])); e.currentTarget.value = ''; }} />
          <button type="button" disabled={enviando}
            aria-label={`${videosDaTarefa.length ? 'Enviar outro formato' : 'Enviar vídeo desta tarefa'}: ${tarefa.titulo}`}
            onClick={() => inputRef.current?.click()}
            className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-lumos border border-dashed px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-lumos-yellow disabled:opacity-50 ${
              arrastando ? 'border-lumos-yellow bg-lumos-yellow/10 text-lumos-text-primary' : 'border-lumos-border text-lumos-text-secondary hover:border-lumos-yellow/60 hover:text-lumos-text-primary'}`}>
            <Upload className="h-4 w-4" aria-hidden="true" /> {videosDaTarefa.length ? 'Enviar outro formato' : 'Enviar vídeo desta tarefa'}
          </button>
        </div>
      )}
    </li>
  );
}

interface CartaoSemTarefaProps {
  projectId: string;
  videos: VideoDoFreela[];
  renderVideo: (v: VideoDoFreela) => React.ReactNode;
  onConcluido: () => void | Promise<void>;
}

/** Envio para o PROJETO, sem escolher tarefa: a equipe da Lumos vincula depois na Revisão de Vídeos. */
function CartaoEnvioSemTarefa({ projectId, videos, renderVideo, onConcluido }: CartaoSemTarefaProps) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  // Nomes enviados nesta visita (ficam até o freela sair da página, mesmo depois de novos lotes).
  const [enviadosNestaVisita, setEnviadosNestaVisita] = useState<string[]>([]);
  const { enviando, progresso, enviar, resultados } = useEnvioDeVideoDaTarefa({ projectId, taskId: null, limiteDeBytes: LIMITE_DO_FREELA_BYTES, onConcluido });

  // O hook devolve os resultados do último lote quando ele termina: junta os que deram certo.
  useEffect(() => {
    const certos = resultados.filter(r => r.ok).map(r => r.nome);
    if (certos.length) setEnviadosNestaVisita(antes => [...antes, ...certos.filter(n => !antes.includes(n))]);
  }, [resultados]);

  const escolher = (arquivos: File[]) => {
    if (enviando) return; // soltar ou clicar durante um envio é ignorado
    // Só avisa: o arquivo do freela nunca é renomeado nem bloqueado.
    const { videos: soVideos } = separarArquivos(arquivos);
    const avisos = new Set<string>();
    for (const f of soVideos) {
      const a = avisoDeNome(f.name, null);
      if (a) avisos.add(`${f.name}: ${a}`);
      if (videoComMesmoNomeNoProjeto(f.name, videos)) avisos.add(`${f.name}: ${AVISO_NOME_JA_EXISTE_NO_PROJETO}`);
    }
    if (avisos.size) toast.warning([...avisos].join(' '));
    enviar(arquivos);
  };

  const semTarefa = videos.filter(v => !v.task_id);
  const pct = Math.round((progresso?.pct ?? 0) * 100);

  return (
    <li className={`${CARTAO} space-y-3 p-4`} aria-labelledby="envio-sem-tarefa-titulo"
      onDragOver={e => { e.preventDefault(); if (!enviando) setArrastando(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastando(false); }}
      onDrop={e => { e.preventDefault(); setArrastando(false); escolher(Array.from(e.dataTransfer.files)); }}>
      <h3 id="envio-sem-tarefa-titulo" className="font-medium">{TITULO_ENVIO_SEM_TAREFA}</h3>

      {enviando && progresso ? (
        <div className="rounded-lumos border border-lumos-border bg-lumos-bg/40 p-3" aria-live="polite">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-lumos-yellow" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium" title={progresso.nome}>{progresso.nome}</span>
            <span className="text-sm font-bold tabular-nums text-lumos-text-secondary">
              {progresso.fase === 'vinculando' ? 'Registrando…' : `${pct}%`}
            </span>
          </div>
          {progresso.total > 1 && <p className="mt-1 text-xs text-lumos-text-secondary">Arquivo {progresso.indice} de {progresso.total}</p>}
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-lumos-text-secondary/15"
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Enviando ${progresso.nome}`}>
            <div className="h-full rounded-full bg-lumos-yellow transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-lumos-text-secondary">
            {progresso.fase === 'vinculando' ? 'Enviado. Registrando no projeto…' : 'Não feche esta aba até chegar a 100%.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-lumos-text-secondary">{AJUDA_ENVIO_SEM_TAREFA}</p>
          <input ref={inputRef} type="file" accept="video/*,.mkv" multiple className="hidden" tabIndex={-1} aria-hidden="true"
            onChange={e => { escolher(Array.from(e.target.files ?? [])); e.currentTarget.value = ''; }} />
          <button type="button" disabled={enviando} aria-label={TITULO_ENVIO_SEM_TAREFA}
            onClick={() => inputRef.current?.click()}
            className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-lumos border border-dashed px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-lumos-yellow disabled:opacity-50 ${
              arrastando ? 'border-lumos-yellow bg-lumos-yellow/10 text-lumos-text-primary' : 'border-lumos-border text-lumos-text-secondary hover:border-lumos-yellow/60 hover:text-lumos-text-primary'}`}>
            <Upload className="h-4 w-4" aria-hidden="true" /> Enviar vídeo para o projeto
          </button>
        </div>
      )}

      {/* Fica na tela (não só no aviso que some) até o freela sair da página. */}
      {enviadosNestaVisita.length > 0 && (
        <div role="status" aria-live="polite" className="rounded-lumos border border-lumos-yellow/40 bg-lumos-yellow/10 p-3 text-sm">
          <p className="flex items-start gap-2 font-medium">
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-lumos-yellow" aria-hidden="true" />
            <span>{CONFIRMACAO_ENVIO_SEM_TAREFA}</span>
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-9 text-xs text-lumos-text-secondary">
            {enviadosNestaVisita.map(n => <li key={n} className="break-all">{n}</li>)}
          </ul>
        </div>
      )}

      {semTarefa.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium text-lumos-text-secondary">{ROTULO_VIDEOS_SEM_TAREFA}</h4>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{semTarefa.map(v => <div key={v.id}>{renderVideo(v)}</div>)}</div>
        </div>
      )}
    </li>
  );
}

interface Props {
  projectId: string;
  projeto: ProjetoDoFreela | null;
  tarefas: TarefaDoFreela[] | undefined;
  videos: VideoDoFreela[];
  paraEnvio: TarefaParaEnvio[];
  /** O cartão "sem tarefa" só aparece com acesso ao projeto inteiro; a regra de verdade é do servidor. */
  podeEnviarSemTarefa: boolean;
  renderVideo: (v: VideoDoFreela) => React.ReactNode;
  /** Recarrega o detalhe do projeto depois de um lote de envios (ou de uma recusa do servidor). */
  onConcluido: () => void | Promise<void>;
}

/** "Minhas tarefas para entregar": um cartão por tarefa atribuída ao freela, com o botão de enviar quando permitido. */
export default function PortalEnviarVideo({ projectId, projeto, tarefas, videos, paraEnvio, podeEnviarSemTarefa, renderVideo, onConcluido }: Props) {
  const minhas = tarefasParaEntregar(tarefas, paraEnvio);
  return (
    <section className="space-y-3" aria-label="Enviar vídeo">
      <h2 className="text-lg font-semibold">Minhas tarefas para entregar</h2>
      {minhas.length === 0 && (
        <p className="text-sm text-lumos-text-secondary">
          {podeEnviarSemTarefa ? MENSAGEM_SEM_TAREFA_MAS_PODE_ENVIAR_NO_PROJETO : MENSAGEM_SEM_TAREFA_PARA_ENVIAR}
        </p>
      )}
      {(minhas.length > 0 || podeEnviarSemTarefa) && (
        <ul className="space-y-2">
          {minhas.map(t => (
            <CartaoDeEnvio key={t.id} projectId={projectId} tarefa={t}
              motivo={motivoDoBloqueio(t, { projeto, paraEnvio })}
              videosDaTarefa={videos.filter(v => v.task_id === t.id)}
              todosOsVideos={videos} renderVideo={renderVideo} onConcluido={onConcluido} />
          ))}
          {podeEnviarSemTarefa && (
            <CartaoEnvioSemTarefa projectId={projectId} videos={videos} renderVideo={renderVideo} onConcluido={onConcluido} />
          )}
        </ul>
      )}
    </section>
  );
}
