import { useEffect, useState } from 'react';
import { ExternalLink, Film, FolderOpen, ListVideo } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { hojeLocalISO } from '@/lib/dataSemHora';
import { contarPendentes } from '@/lib/bruto';
import PainelDoBruto, { BrutoDeUmaDiaria } from './PainelDoBruto';
import { BOTAO_ABRIR, CopiarLink } from './LinhaDoBruto';
import { useBrutos } from './useBrutos';

/** Topo do projeto: "Bruto" abre a pasta direto; ao lado, o bruto de cada diária. */
export function BotaoBrutoDoProjeto({ projectId, nomeDoProjeto, canManage }: { projectId: string; nomeDoProjeto: string; canManage: boolean }) {
  const dados = useBrutos(projectId);
  const [aberto, setAberto] = useState(false);
  // Pasta geral: a 01_Bruto (layout novo) ou o link avulso (projeto antigo). Com mais de um, a pessoa escolhe no painel.
  const geral = dados.geralAutomatica ?? (dados.outros.length === 1 ? dados.outros[0].url : null);
  const pendentes = dados.comTabela ? contarPendentes(dados.diarias, dados.brutos, hojeLocalISO()) : 0;
  const base = 'btn-secondary py-2 px-3 flex items-center gap-2 text-xs font-bold';

  return (
    <>
      <div className="flex items-stretch">
        {geral ? (
          <a href={geral} target="_blank" rel="noopener noreferrer" className={clsx(base, '!rounded-r-none')} title="Abre a pasta do bruto deste projeto no Drive">
            <Film className="w-3.5 h-3.5 text-lumos-yellow" /> Bruto
          </a>
        ) : (
          <button type="button" onClick={() => setAberto(true)} className={clsx(base, '!rounded-r-none')} title="Onde está o bruto deste projeto">
            <Film className="w-3.5 h-3.5 text-lumos-yellow" /> Bruto
          </button>
        )}
        <button type="button" onClick={() => setAberto(true)} className={clsx(base, '!rounded-l-none -ml-px !px-2.5')}
          title="Bruto de cada diária: abrir, adicionar ou trocar o link"
          aria-label={`Bruto por diária${pendentes ? `: ${pendentes} ${pendentes === 1 ? 'gravação sem link' : 'gravações sem link'}` : ''}`}>
          <ListVideo className="w-3.5 h-3.5" /> <span className="max-sm:sr-only">Por diária</span>
          {pendentes > 0 && <span className="min-w-4 h-4 px-1 rounded-full bg-amber-500 text-black text-[9.5px] font-black inline-flex items-center justify-center">{pendentes}</span>}
        </button>
      </div>
      {aberto && <PainelDoBruto dados={dados} nomeDoProjeto={nomeDoProjeto} canManage={canManage} onClose={() => setAberto(false)} />}
    </>
  );
}

/** Dentro do painel de UMA diária. */
export function BrutoDaDiaria({ projectId, diariaId, canManage, onRascunho }: { projectId: string; diariaId: string; canManage: boolean; onRascunho?: (temLinkDigitado: boolean) => void }) {
  const dados = useBrutos(projectId);
  const diaria = dados.diarias.find(d => d.id === diariaId);
  if (dados.carregando || !diaria) return null;
  // Antes do SQL: só o atalho para a pasta geral, quando o app a conhece.
  if (!dados.comTabela) {
    return dados.geralAutomatica ? (
      <a href={dados.geralAutomatica} target="_blank" rel="noopener noreferrer" className={BOTAO_ABRIR}><FolderOpen className="w-3.5 h-3.5" /> Abrir 01_Bruto do projeto <ExternalLink className="w-3 h-3" /></a>
    ) : null;
  }
  return (
    <div className="rounded-lumos border border-lumos-border px-3 py-1">
      <BrutoDeUmaDiaria dados={dados} diaria={diaria} canManage={canManage} titulo="Bruto desta diária" semDetalhe onRascunho={onRascunho} />
    </div>
  );
}

/** No detalhe da tarefa (onde a edição trabalha): os brutos do projeto à mão. */
export function BrutoNaTarefa({ projectId, nomeDoProjeto, canManage }: { projectId: string; nomeDoProjeto: string; canManage: boolean }) {
  const dados = useBrutos(projectId);
  const [aberto, setAberto] = useState(false);
  if (dados.carregando) return null;
  const nomeDaDiaria = new Map(dados.diarias.map(d => [d.id, d]));
  const links = [
    ...(dados.geralAutomatica ? [{ id: 'geral', rotulo: 'Pasta 01_Bruto', url: dados.geralAutomatica }] : []),
    ...dados.brutos
      .map(b => {
        const d = b.diaria_id ? nomeDaDiaria.get(b.diaria_id) : undefined;
        const data = d?.data ? `${d.data.slice(8, 10)}/${d.data.slice(5, 7)} · ` : '';
        return { id: b.id, rotulo: `${data}${d?.nome ?? b.nome}`, url: b.url, ordem: d?.data ?? '' };
      })
      .sort((a, b) => b.ordem.localeCompare(a.ordem)),
  ];
  if (links.length === 0 && dados.diarias.length === 0 && !dados.comTabela) return null;
  return (
    <div className="space-y-1.5">
      <span className="text-[9px] font-black uppercase text-lumos-text-secondary tracking-wider block">Bruto das gravações</span>
      <div className="flex items-center gap-2 flex-wrap">
        {links.map(l => (
          <span key={l.id} className="inline-flex items-center">
            <a href={l.url} target="_blank" rel="noopener noreferrer" className={clsx(BOTAO_ABRIR, 'max-w-[260px]')}><Film className="w-3.5 h-3.5 flex-shrink-0" /> <span className="truncate">{l.rotulo}</span> <ExternalLink className="w-3 h-3 flex-shrink-0" /></a>
            <CopiarLink url={l.url} rotulo={l.rotulo} />
          </span>
        ))}
        {links.length === 0 && <span className="text-[11px] text-lumos-text-secondary">Nenhum link de bruto neste projeto ainda.</span>}
        <button type="button" onClick={() => setAberto(true)} className="text-[11px] font-black text-lumos-yellow hover:underline">Ver por diária</button>
      </div>
      {aberto && <PainelDoBruto dados={dados} nomeDoProjeto={nomeDoProjeto} canManage={canManage} onClose={() => setAberto(false)} />}
    </div>
  );
}

/** Na ordem do dia que nasceu de uma diária: abrir o bruto dela, quando já houver. */
export function BotaoBrutoDaOrdem({ diariaId }: { diariaId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setUrl(null);
    supabase.from('project_brutos').select('url').eq('diaria_id', diariaId).maybeSingle()
      .then(({ data }) => { if (vivo) setUrl((data as { url?: string } | null)?.url ?? null); });
    return () => { vivo = false; };
  }, [diariaId]);
  if (!url) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" className={BOTAO_ABRIR} title="Bruto da gravação desta diária"><Film className="w-3.5 h-3.5" /> Bruto <ExternalLink className="w-3 h-3" /></a>;
}
