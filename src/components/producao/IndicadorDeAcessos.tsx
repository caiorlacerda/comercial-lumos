import { useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import { clsx } from 'clsx';
import AcessosDoLinkModal from '@/components/producao/AcessosDoLinkModal';
import { dicaDosAcessos, resumirAcessos, type LinhaDeAcesso } from '@/lib/acessosDaRevisao';

/**
 * Ao lado do "Link do cliente": quantos acessos o link teve e, ao clicar, quem informou o nome e quando.
 * Só a administração vê (o painel decide; o banco também só entrega para admin).
 */
export default function IndicadorDeAcessos({ titulo, linhas, compact }: { titulo: string; linhas: LinhaDeAcesso[]; compact?: boolean }) {
  const [aberto, setAberto] = useState(false);
  const resumo = useMemo(() => resumirAcessos(linhas), [linhas]);
  return (<>
    <button type="button" onClick={() => setAberto(true)}
      title={`${dicaDosAcessos(resumo)} — clique para ver quem`}
      aria-label={`Acessos ao link do cliente: ${dicaDosAcessos(resumo)}`}
      className={clsx(compact ? 'h-7 px-2' : 'h-8 px-2.5', 'flex-shrink-0 rounded-lumos border border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/50 text-[11px] font-black flex items-center justify-center gap-1.5 whitespace-nowrap')}>
      <Eye className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
      <span data-testid="rotulo-acessos">{resumo.registros}</span>
    </button>
    {aberto && <AcessosDoLinkModal titulo={titulo} resumo={resumo} onClose={() => setAberto(false)} />}
  </>);
}
