import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FolderOpen, Plug } from 'lucide-react';
import { meusProjetos } from '@/lib/freela/api';
import { liberadosNoProjeto, mensagemDeErro, rotuloDoStatusDoProjeto } from '@/lib/freela/regras';
import type { ProjetoDoFreela } from '@/lib/freela/tipos';
import { SERIF } from '@/components/publico/PaginaPublica';
import StatusChip from '@/components/ui/StatusChip';
import Button from '@/components/ui/Button';
import { EsqueletoItens } from '@/components/ui/Esqueleto';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export default function FreelaInicio() {
  const [projetos, setProjetos] = useState<ProjetoDoFreela[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // Aviso vindo de outra tela (ex.: link de tarefa sem acesso).
  const aviso = (useLocation().state as { aviso?: string } | null)?.aviso;

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setProjetos(await meusProjetos());
    } catch (e) {
      setErro(mensagemDeErro(e, 'Não foi possível carregar seus projetos.'));
    }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-4xl font-normal leading-none" style={{ fontFamily: SERIF }}>Meus projetos</h1>
        {/* Guia e download do plugin (Premiere Pro e DaVinci Resolve Studio). */}
        <Link
          to="/plugin"
          className="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-lumos border border-lumos-border bg-lumos-surface px-3 text-xs font-semibold text-lumos-text-primary transition-colors duration-150 hover:bg-lumos-text-secondary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumos-yellow"
        >
          <Plug className="h-4 w-4" />
          Plugin Premiere e DaVinci
        </Link>
      </div>
      {aviso && (
        <p role="status" className="rounded-lumos border border-lumos-border bg-lumos-surface/70 px-4 py-3 text-sm text-lumos-text-secondary">{aviso}</p>
      )}

      {erro ? (
        <div className="rounded-lumos border border-lumos-border bg-lumos-surface/70 p-6 text-center">
          <p className="mb-4 text-sm text-lumos-text-secondary">{erro}</p>
          <Button variant="secondary" onClick={carregar}>Tentar de novo</Button>
        </div>
      ) : projetos === null ? (
        <EsqueletoItens n={4} />
      ) : projetos.length === 0 ? (
        <div className="rounded-lumos border border-lumos-border bg-lumos-surface/70 px-6 py-12 text-center backdrop-blur-xl">
          <FolderOpen className="mx-auto mb-3 h-8 w-8 text-lumos-text-secondary" />
          <p className="mx-auto max-w-sm text-sm leading-relaxed text-lumos-text-secondary">
            Nenhum projeto liberado para você no momento. Assim que a equipe Lumos liberar, ele aparece aqui.
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {projetos.map(p => (
            <li key={p.id}>
              <Link
                to={`/freela/projeto/${p.id}`}
                className="flex h-full flex-col gap-3 rounded-lumos border border-lumos-border bg-lumos-surface/70 p-4 backdrop-blur-xl transition-colors hover:border-lumos-yellow/60 focus-visible:outline-2 focus-visible:outline-lumos-yellow"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {p.code && <p className="text-xs font-semibold uppercase tracking-widest text-lumos-text-secondary">{p.code}</p>}
                    <h2 className="break-words text-2xl font-normal leading-tight" style={{ fontFamily: SERIF }}>{p.name}</h2>
                    <p className="text-sm text-lumos-text-secondary">{[p.client_name, p.marca].filter(Boolean).join(' · ')}</p>
                  </div>
                  {p.status && <StatusChip tone={p.status === 'concluido' ? 'ok' : 'neutral'}>{rotuloDoStatusDoProjeto(p.status)}</StatusChip>}
                </div>
                {(p.qtd_videos !== undefined || p.qtd_tarefas !== undefined) && (
                  <p className="text-sm">
                    {[
                      p.ver_videos && p.qtd_videos !== undefined && plural(p.qtd_videos, 'vídeo', 'vídeos'),
                      p.ver_tarefas && p.qtd_tarefas !== undefined && plural(p.qtd_tarefas, 'tarefa', 'tarefas'),
                    ].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-1.5">
                  {liberadosNoProjeto(p).map(nome => <StatusChip key={nome} tone="brand">{nome}</StatusChip>)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
