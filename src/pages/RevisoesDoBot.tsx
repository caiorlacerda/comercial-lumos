import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, ChevronDown, ChevronRight } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { gravarCache, lerCache } from '@/lib/cacheDeTela';
import { useBarraDeCarregamento } from '@/lib/progressoDeCarregamento';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { STATUS_UI, type ReviewStatus } from '@/lib/reviewStatus';
import { EsqueletoPagina } from '@/components/ui/Esqueleto';
import DatePicker from '@/components/ui/DatePicker';
import Select from '@/components/ui/Select';
import StatusChip, { type StatusTone } from '@/components/ui/StatusChip';

/**
 * REVISÕES DO BOT — consulta da fila e do log do Revisor • Qualidade (tabela video_revisoes).
 * Só leitura: quem cria e cancela linhas é o banco; quem registra o resultado é o bot.
 */

type Situacao = 'pendente' | 'em_analise' | 'com_duvida' | 'com_ajuste' | 'liberado' | 'cancelado';

const SITUACOES: Record<Situacao, { label: string; tom: StatusTone }> = {
  pendente: { label: 'Pendente', tom: 'warn' },
  em_analise: { label: 'Em análise', tom: 'info' },
  com_duvida: { label: 'Com dúvida', tom: 'review' },
  com_ajuste: { label: 'Com ajuste', tom: 'danger' },
  liberado: { label: 'Liberado', tom: 'ok' },
  cancelado: { label: 'Cancelado', tom: 'neutral' },
};

interface Revisao {
  id: string;
  situacao: Situacao;
  recebido_em: string;
  iniciado_em: string | null;
  concluido_em: string | null;
  avisado_em: string | null;
  tentativas: number;
  blocos: unknown;
  medidas: unknown;
  apontamentos: number;
  alarmes_falsos: number;
  com_quem: string | null;
  observacao: string | null;
  video: {
    file_name: string;
    versao: number;
    status: ReviewStatus;
    project_id: string;
    projeto: { name: string } | null;
  } | null;
}

const CHAVE = 'revisoes-do-bot';
const PAGINA = 1000;
const COLUNAS = 'id, situacao, recebido_em, iniciado_em, concluido_em, avisado_em, tentativas, blocos, medidas, ' +
  'apontamentos, alarmes_falsos, com_quem, observacao, ' +
  'video:video_versions(file_name, versao, status, project_id, projeto:projects(name))';

const quando = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  : '—');

const emTexto = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** blocos e medidas são JSON livre escrito pelo bot: vira uma lista "nome: valor" sem supor o formato. */
function Detalhe({ titulo, valor }: { titulo: string; valor: unknown }) {
  const itens = valor && typeof valor === 'object' ? Object.entries(valor as Record<string, unknown>) : [];
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary mb-1">{titulo}</p>
      {itens.length === 0 ? (
        <p className="text-xs text-lumos-text-secondary">{valor ? emTexto(valor) : 'Nada registrado.'}</p>
      ) : (
        <dl className="space-y-1">
          {itens.map(([nome, v]) => (
            <div key={nome} className="text-xs">
              <dt className="inline font-bold text-lumos-text-primary">{nome}: </dt>
              <dd className="inline text-lumos-text-secondary break-words">
                {v && typeof v === 'object' && !Array.isArray(v)
                  ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${emTexto(x)}`).join(' · ')
                  : emTexto(v)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

const Detalhes = ({ r }: { r: Revisao }) => (
  <div className="grid gap-4 md:grid-cols-2">
    <Detalhe titulo="Blocos" valor={r.blocos} />
    <Detalhe titulo="Medidas" valor={r.medidas} />
  </div>
);

const SeloDaSituacao = ({ s }: { s: Situacao }) => <StatusChip tone={SITUACOES[s].tom}>{SITUACOES[s].label}</StatusChip>;

export default function RevisoesDoBot() {
  const [linhas, setLinhas] = useState<Revisao[]>(() => lerCache<Revisao[]>(CHAVE) ?? []);
  const [loading, setLoading] = useState(() => !lerCache(CHAVE));
  const [falhou, setFalhou] = useState(false);
  const [projeto, setProjeto] = useState('');
  const [situacao, setSituacao] = useState('');
  const [de, setDe] = useState<string | null>(null);
  const [ate, setAte] = useState<string | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  useBarraDeCarregamento(loading);

  const carregar = useCallback(async () => {
    const todas: Revisao[] = [];
    // Em páginas: a API corta em 1000 linhas sem avisar.
    for (let inicio = 0; ; inicio += PAGINA) {
      const { data, error } = await supabase.from('video_revisoes').select(COLUNAS)
        .order('recebido_em', { ascending: false }).order('id').range(inicio, inicio + PAGINA - 1);
      if (error) {
        console.error('revisões do bot:', error.message);
        setFalhou(true);
        setLoading(false);
        return;
      }
      todas.push(...(data as unknown as Revisao[]));
      if (data.length < PAGINA) break;
    }
    gravarCache(CHAVE, todas);
    setLinhas(todas);
    setFalhou(false);
    setLoading(false);
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);
  useRealtimeRefetch(['video_versions'], () => { void carregar(); });

  const projetos = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const l of linhas) if (l.video) mapa.set(l.video.project_id, l.video.projeto?.name ?? 'Projeto');
    return [...mapa].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [linhas]);

  const lista = useMemo(() => {
    const inicio = de ? new Date(`${de}T00:00:00`).getTime() : -Infinity;
    const fim = ate ? new Date(`${ate}T23:59:59.999`).getTime() : Infinity;
    return linhas.filter(l => {
      const recebido = new Date(l.recebido_em).getTime();
      return (!projeto || l.video?.project_id === projeto) && (!situacao || l.situacao === situacao)
        && recebido >= inicio && recebido <= fim;
    });
  }, [linhas, projeto, situacao, de, ate]);

  const temFiltro = !!(projeto || situacao || de || ate);
  const limpar = () => { setProjeto(''); setSituacao(''); setDe(null); setAte(null); };
  const alternar = (id: string) => setAberta(a => (a === id ? null : id));
  const nomeDoVideo = (r: Revisao) => (r.video ? `${r.video.file_name} · v${r.video.versao}` : 'Vídeo');

  return (
    <div className="space-y-4 font-work-sans pb-16">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-lumos-text-primary tracking-tight font-heading flex items-center gap-2"><Bot className="w-6 h-6 text-lumos-yellow" /> Revisões do bot</h1>
        <p className="text-lumos-text-secondary text-sm mt-0.5">A fila e o histórico do Revisor • Qualidade: o que chegou para revisão, o que ele já começou e o resultado.</p>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="w-56 max-md:flex-1">
          <Select value={projeto} onChange={setProjeto} searchable ariaLabel="Projeto" className="input-lumos h-9 w-full text-xs"
            options={[{ value: '', label: 'Todos os projetos' }, ...projetos.map(([id, nome]) => ({ value: id, label: nome }))]} />
        </div>
        <div className="w-48 max-md:flex-1">
          <Select value={situacao} onChange={setSituacao} ariaLabel="Situação" className="input-lumos h-9 w-full text-xs"
            options={[{ value: '', label: 'Todas as situações' }, ...Object.entries(SITUACOES).map(([value, s]) => ({ value, label: s.label }))]} />
        </div>
        <div className="w-40 max-md:flex-1">
          <DatePicker value={de} onChange={setDe} max={ate ?? undefined} placeholder="Recebido de" className="h-9 w-full text-xs" />
        </div>
        <div className="w-40 max-md:flex-1">
          <DatePicker value={ate} onChange={setAte} min={de ?? undefined} placeholder="Recebido até" align="right" className="h-9 w-full text-xs" />
        </div>
        {temFiltro && <button type="button" onClick={limpar} className="text-[11px] font-bold text-lumos-yellow hover:underline">Limpar filtros</button>}
      </div>

      {falhou && (
        <div role="alert" className="card !p-4 flex items-center gap-3 flex-wrap border-danger/30">
          <p className="text-sm text-danger-fg">Não foi possível carregar as revisões.</p>
          <button type="button" onClick={() => void carregar()} className="text-xs font-bold text-lumos-yellow hover:underline">Tentar de novo</button>
        </div>
      )}

      {loading ? (
        <EsqueletoPagina />
      ) : lista.length === 0 ? (
        !falhou && (
          <div className="card p-10 text-center">
            <Bot className="w-8 h-8 text-lumos-text-secondary/30 mx-auto mb-3" />
            <p className="text-sm font-bold text-lumos-text-primary">{linhas.length === 0 ? 'Nenhuma revisão ainda' : 'Nenhuma revisão com esses filtros'}</p>
            {temFiltro && <button type="button" onClick={limpar} className="mt-2 text-xs font-bold text-lumos-yellow hover:underline">Limpar filtros</button>}
          </div>
        )
      ) : (
        <>
          {/* Desktop: tabela. Ela rola de lado dentro do cartão quando as 12 colunas não cabem. */}
          <div className="card !p-0 overflow-x-auto hidden lg:block">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-lumos-border text-left text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">
                  {['Recebido em', 'Projeto', 'Vídeo', 'Situação', 'Iniciado em', 'Concluído em', 'Tentativas', 'Avisado em', 'Apontamentos', 'Alarmes falsos', 'Com quem', 'Observação'].map(t => (
                    <th key={t} scope="col" className="px-3 py-2.5 whitespace-nowrap">{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lista.map(r => (
                  <Fragment key={r.id}>
                    <tr className="border-b border-lumos-border/60 align-top cursor-pointer hover:bg-lumos-text-secondary/5" onClick={() => alternar(r.id)}>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button type="button" aria-expanded={aberta === r.id} aria-label={`Blocos e medidas de ${nomeDoVideo(r)}`}
                          className="flex items-center gap-1 text-lumos-text-primary tabular-nums">
                          {aberta === r.id ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          {quando(r.recebido_em)}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-lumos-text-primary">{r.video?.projeto?.name ?? '—'}</td>
                      <td className="px-3 py-2.5 min-w-48">
                        <span className="block font-bold text-lumos-text-primary break-all">{nomeDoVideo(r)}</span>
                        {r.video && <span className="text-[10.5px] text-lumos-text-secondary">{STATUS_UI[r.video.status].label}</span>}
                      </td>
                      <td className="px-3 py-2.5"><SeloDaSituacao s={r.situacao} /></td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-lumos-text-secondary">{quando(r.iniciado_em)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-lumos-text-secondary">{quando(r.concluido_em)}</td>
                      <td className="px-3 py-2.5 tabular-nums text-lumos-text-primary">{r.tentativas}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-lumos-text-secondary">{quando(r.avisado_em)}</td>
                      <td className="px-3 py-2.5 tabular-nums text-lumos-text-primary">{r.apontamentos}</td>
                      <td className="px-3 py-2.5 tabular-nums text-lumos-text-primary">{r.alarmes_falsos}</td>
                      <td className="px-3 py-2.5 text-lumos-text-secondary">{r.com_quem ?? '—'}</td>
                      <td className="px-3 py-2.5 min-w-40 max-w-64 text-lumos-text-secondary break-words">{r.observacao ?? '—'}</td>
                    </tr>
                    {aberta === r.id && (
                      <tr className="border-b border-lumos-border/60 bg-lumos-text-secondary/5">
                        <td colSpan={12} className="px-3 py-3">
                          {/* Preso à esquerda: a tabela é mais larga que o cartão, o detalhe não precisa rolar. */}
                          <div className="sticky left-3 max-w-xl"><Detalhes r={r} /></div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular e tablet: um cartão por revisão. */}
          <div className="space-y-2 lg:hidden">
            {lista.map(r => (
              <div key={r.id} className="card !p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-lumos-text-primary break-all">{nomeDoVideo(r)}</p>
                    <p className="text-[11px] text-lumos-text-secondary">
                      {r.video?.projeto?.name ?? '—'}{r.video && ` · ${STATUS_UI[r.video.status].label}`}
                    </p>
                  </div>
                  <SeloDaSituacao s={r.situacao} />
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                  {([
                    ['Recebido em', quando(r.recebido_em)], ['Iniciado em', quando(r.iniciado_em)],
                    ['Concluído em', quando(r.concluido_em)], ['Avisado em', quando(r.avisado_em)],
                    ['Tentativas', r.tentativas], ['Apontamentos', r.apontamentos],
                    ['Alarmes falsos', r.alarmes_falsos], ['Com quem', r.com_quem ?? '—'],
                  ] as const).map(([rotulo, valor]) => (
                    <div key={rotulo}>
                      <dt className="text-lumos-text-secondary">{rotulo}</dt>
                      <dd className="text-lumos-text-primary tabular-nums break-words">{valor}</dd>
                    </div>
                  ))}
                </dl>
                {r.observacao && <p className="text-[11px] text-lumos-text-secondary break-words">{r.observacao}</p>}
                <button type="button" onClick={() => alternar(r.id)} aria-expanded={aberta === r.id}
                  className="text-[11px] font-bold text-lumos-yellow hover:underline">
                  {aberta === r.id ? 'Esconder blocos e medidas' : 'Ver blocos e medidas'}
                </button>
                {aberta === r.id && <Detalhes r={r} />}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
