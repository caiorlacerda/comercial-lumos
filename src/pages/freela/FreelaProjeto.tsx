import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Film } from 'lucide-react';
import { acessoAoProjetoInteiro, detalheDoProjeto, meusProjetos, tarefasParaEnvio } from '@/lib/freela/api';
import {
  agruparVideosPorTarefa, dataCurta, ehSemAcesso, horaCurta, linkSeguro, mensagemDeErro, podeEnviarSemTarefaNaTela,
  rotuloDaVersao, rotuloDoStatusDoVideo,
} from '@/lib/freela/regras';
import type { DetalheDoProjeto, FlagsDoAcesso, ProjetoDoFreela, TarefaDoFreela, TarefaParaEnvio, VideoDoFreela } from '@/lib/freela/tipos';
import { taskLabel } from '@/lib/taskStatus';
import PortalTextoRico from '@/components/freela/PortalTextoRico';
import PortalOrdemDoDia from '@/components/freela/PortalOrdemDoDia';
import PortalEnviarVideo from '@/components/freela/PortalEnviarVideo';
import { SERIF } from '@/components/publico/PaginaPublica';
import StatusChip from '@/components/ui/StatusChip';
import Button from '@/components/ui/Button';
import { EsqueletoItens } from '@/components/ui/Esqueleto';

const CARTAO = 'rounded-lumos border border-lumos-border bg-lumos-surface/70 backdrop-blur-xl';

function Bloco({ titulo, vazio, quantos, children }: { titulo: string; vazio: string; quantos: number; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {quantos === 0 ? <p className="text-sm text-lumos-text-secondary">{vazio}</p> : children}
    </section>
  );
}

function CartaoDoVideo({ video }: { video: VideoDoFreela }) {
  return (
    <Link to={`/freela/revisao/${video.id}`} className={`${CARTAO} block overflow-hidden transition-colors hover:border-lumos-yellow/60 focus-visible:outline-2 focus-visible:outline-lumos-yellow`}>
      <div className="flex aspect-video items-center justify-center bg-black">
        {video.thumb_url
          ? <img src={video.thumb_url} alt="" loading="lazy" className="h-full w-full object-contain" />
          : <Film className="h-7 w-7 text-white/40" />}
      </div>
      <div className="space-y-1.5 p-3">
        <p className="truncate text-sm font-medium" title={video.file_name}>{video.file_name}</p>
        <div className="flex flex-wrap gap-1.5">
          <StatusChip tone="brand">{rotuloDaVersao(video.versao)}</StatusChip>
          {video.status && <StatusChip tone={video.status === 'APROVADO' ? 'ok' : 'neutral'}>{rotuloDoStatusDoVideo(video.status)}</StatusChip>}
        </div>
      </div>
    </Link>
  );
}

function CartaoDaTarefa({ tarefa }: { tarefa: TarefaDoFreela }) {
  const prazos = [
    tarefa.data_fim && `Prazo: ${dataCurta(tarefa.data_fim)}`,
    tarefa.data_entrega_cliente &&
      `Entrega ao cliente: ${dataCurta(tarefa.data_entrega_cliente)}${tarefa.hora_entrega ? ` às ${horaCurta(tarefa.hora_entrega)}` : ''}`,
  ].filter(Boolean);
  return (
    <li className={`${CARTAO} p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words font-medium">{tarefa.titulo}</h3>
        {tarefa.status && <StatusChip>{taskLabel(tarefa.status)}</StatusChip>}
      </div>
      {prazos.length > 0 && <p className="mt-1 text-sm text-lumos-text-secondary">{prazos.join(' · ')}</p>}
      {tarefa.descricao && tarefa.descricao !== '<p></p>' && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-medium text-lumos-text-secondary">Descrição</summary>
          <PortalTextoRico texto={tarefa.descricao} className="mt-2" />
        </details>
      )}
    </li>
  );
}

export default function FreelaProjeto() {
  const { projectId = '' } = useParams();
  const [projeto, setProjeto] = useState<ProjetoDoFreela | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheDoProjeto | null>(null);
  const [paraEnvio, setParaEnvio] = useState<TarefaParaEnvio[]>([]);
  const [acessoInteiro, setAcessoInteiro] = useState<FlagsDoAcesso | null>(null);
  const [erro, setErro] = useState<{ texto: string; semAcesso: boolean } | null>(null);

  const carregar = useCallback(async (silencioso = false) => {
    setErro(null);
    // Depois de um envio recarrega por baixo, sem trocar a tela por esqueleto (o freela perderia o lugar).
    if (!silencioso) setDetalhe(null);
    try {
      // O detalhe não traz o nome do projeto; ele vem da lista.
      const [d, todos, envio, inteiro] = await Promise.all([
        detalheDoProjeto(projectId), meusProjetos(),
        // Sem a função nova no banco (migration pendente) a tela segue sem o bloco de envio, em vez de quebrar.
        tarefasParaEnvio(projectId).catch(() => [] as TarefaParaEnvio[]),
        // Falha aqui = não mostra o cartão do envio sem tarefa (o servidor decide de qualquer jeito).
        acessoAoProjetoInteiro(projectId).catch(() => null),
      ]);
      setProjeto(todos.find(p => p.id === projectId) ?? null);
      setParaEnvio(envio);
      setAcessoInteiro(inteiro);
      setDetalhe(d);
    } catch (e) {
      setErro({ texto: mensagemDeErro(e, 'Não foi possível carregar o projeto.'), semAcesso: ehSemAcesso(e) });
    }
  }, [projectId]);
  useEffect(() => { carregar(); }, [carregar]);
  const recarregarSilencioso = useCallback(() => carregar(true), [carregar]);

  if (erro) {
    return (
      <div className={`${CARTAO} px-6 py-12 text-center`}>
        <p className="mb-4 text-sm text-lumos-text-secondary">{erro.texto}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {!erro.semAcesso && <Button variant="secondary" onClick={() => carregar()}>Tentar de novo</Button>}
          <Link to="/freela" className="inline-flex h-10 items-center rounded-lumos bg-lumos-yellow px-4 text-sm font-semibold text-[#161616]">
            Voltar aos projetos
          </Link>
        </div>
      </div>
    );
  }
  if (!detalhe) return <EsqueletoItens n={5} />;

  const grupos = agruparVideosPorTarefa(detalhe.videos ?? [], detalhe.tarefas);

  return (
    <div className="space-y-8">
      <div>
        <Link to="/freela" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-lumos-text-secondary hover:text-lumos-text-primary">
          <ArrowLeft className="h-4 w-4" /> Meus projetos
        </Link>
        <h1 className="break-words text-4xl font-normal leading-tight" style={{ fontFamily: SERIF }}>{projeto?.name ?? 'Projeto'}</h1>
        {projeto && <p className="text-sm text-lumos-text-secondary">{[projeto.code, projeto.client_name, projeto.marca].filter(Boolean).join(' · ')}</p>}
      </div>

      {/* Só quem enxerga vídeos e tarefas do projeto pode entregar; a regra de verdade é do banco. */}
      {detalhe.videos && detalhe.tarefas && (
        <PortalEnviarVideo projectId={projectId} projeto={projeto} tarefas={detalhe.tarefas} videos={detalhe.videos}
          paraEnvio={paraEnvio} podeEnviarSemTarefa={podeEnviarSemTarefaNaTela({ projeto, acessoInteiro })}
          renderVideo={v => <CartaoDoVideo video={v} />} onConcluido={recarregarSilencioso} />
      )}

      {detalhe.videos && (
        <Bloco titulo="Entregas e revisões" quantos={detalhe.videos.length} vazio="Ainda não há vídeo para revisar.">
          <div className="space-y-5">
            {grupos.map(g => (
              <div key={g.taskId ?? 'sem-tarefa'} className="space-y-2">
                {(grupos.length > 1 || g.taskId) && <h3 className="text-sm font-medium text-lumos-text-secondary">{g.titulo}</h3>}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                  {g.videos.map(v => <CartaoDoVideo key={v.id} video={v} />)}
                </div>
              </div>
            ))}
          </div>
        </Bloco>
      )}

      {detalhe.tarefas && (
        <Bloco titulo="Tarefas" quantos={detalhe.tarefas.length} vazio="Nenhuma tarefa por enquanto.">
          <ul className="space-y-2">{detalhe.tarefas.map(t => <CartaoDaTarefa key={t.id} tarefa={t} />)}</ul>
        </Bloco>
      )}

      {detalhe.diarias && (
        <Bloco titulo="Diárias" quantos={detalhe.diarias.length} vazio="Nenhuma diária marcada.">
          <ul className="grid gap-2 md:grid-cols-2">
            {detalhe.diarias.map(d => (
              <li key={d.id} className={`${CARTAO} p-4`}>
                <p className="font-medium">{d.nome || 'Diária'}</p>
                <p className="text-sm text-lumos-text-secondary">
                  {[dataCurta(d.data) || 'Data a definir', [horaCurta(d.hora_inicio), horaCurta(d.hora_fim)].filter(Boolean).join(' às '), d.local].filter(Boolean).join(' · ')}
                </p>
                {d.descricao && <PortalTextoRico texto={d.descricao} className="mt-2" />}
              </li>
            ))}
          </ul>
        </Bloco>
      )}

      {detalhe.ordens_do_dia && (
        <Bloco titulo="Ordem do dia" quantos={detalhe.ordens_do_dia.length} vazio="Nenhuma ordem do dia ainda.">
          <div className="space-y-2">{detalhe.ordens_do_dia.map(o => <PortalOrdemDoDia key={o.id} ordem={o} />)}</div>
        </Bloco>
      )}

      {detalhe.brutos && (
        <Bloco titulo="Brutos e arquivos" quantos={detalhe.brutos.length} vazio="Nenhum arquivo liberado ainda.">
          <ul className="space-y-2">
            {detalhe.brutos.map(b => {
              const url = linkSeguro(b.url);
              const nome = b.nome || 'Arquivos';
              return (
                <li key={b.id}>
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" className={`${CARTAO} flex items-center justify-between gap-3 p-4 transition-colors hover:border-lumos-yellow/60`}>
                      <span className="min-w-0 truncate font-medium">{nome}</span>
                      <ExternalLink className="h-4 w-4 flex-shrink-0 text-lumos-text-secondary" />
                    </a>
                  ) : (
                    <div className={`${CARTAO} p-4 text-lumos-text-secondary`}>{nome} (sem link)</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Bloco>
      )}

      {!detalhe.videos && !detalhe.tarefas && !detalhe.diarias && !detalhe.ordens_do_dia && !detalhe.brutos && (
        <p className="text-sm text-lumos-text-secondary">Nada deste projeto está liberado para você no momento.</p>
      )}
    </div>
  );
}
