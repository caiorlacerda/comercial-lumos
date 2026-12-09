import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, EyeOff, Film, Layers, Link2, Loader2, Pencil, Play, Search, Star, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/components/ui/useConfirm';
import PageHeader from '@/components/ui/PageHeader';
import { Tabs } from '@/components/ui/Tabs';
import EmptyState from '@/components/ui/EmptyState';
import Select from '@/components/ui/Select';
import Modal from '@/components/common/Modal';
import PlayerPortfolio from '@/components/portfolio/PlayerPortfolio';
import PromoverPortfolioModal, { type AlvoDoPortfolio } from '@/components/portfolio/PromoverPortfolioModal';
import SelecaoModal from '@/components/portfolio/SelecaoModal';
import { capaDoStream } from '@/lib/videoThumb';
import {
  filtrarPortfolio, formatarDuracao, opcoesDeFiltro, urlDaSelecao, urlDoVideo, type PortfolioItem,
} from '@/lib/portfolio';
import {
  criarSelecao, excluirSelecao, listarPortfolio, listarSelecoes, miniaturasDasVersoes, removerDoPortfolio, salvarSelecao,
  type PortfolioRow, type SelecaoRow,
} from '@/lib/portfolioDados';

const dataCurta = (s: string) => new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export default function Portfolio() {
  const { profile } = useAuth();
  const toast = useToast();
  const { confirm, dialog: dialogoConfirmar } = useConfirm();

  const [aba, setAba] = useState<'videos' | 'selecoes'>('videos');
  const [itens, setItens] = useState<PortfolioItem[] | null>(null);
  const [selecoes, setSelecoes] = useState<SelecaoRow[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [miniaturas, setMiniaturas] = useState<Record<string, string>>({});

  const [busca, setBusca] = useState('');
  const [cliente, setCliente] = useState('');
  const [tag, setTag] = useState('');

  const [assistindo, setAssistindo] = useState<PortfolioItem | null>(null);
  const [editando, setEditando] = useState<AlvoDoPortfolio | null>(null);

  // Modo de seleção (checkboxes nos cards) e janela de criar/editar seleção.
  const [escolhendo, setEscolhendo] = useState(false);
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const [selecaoModal, setSelecaoModal] = useState<{ editar: SelecaoRow | null; videos: string[] } | null>(null);
  const [salvandoSelecao, setSalvandoSelecao] = useState(false);

  const carregar = useCallback(async () => {
    const [v, s] = await Promise.all([listarPortfolio(), listarSelecoes()]);
    if (v === null || s === null) { setFalhou(true); setItens(v || []); setSelecoes(s || []); return; }
    setFalhou(false);
    setItens(v); setSelecoes(s);
    // Miniatura salva só para quem não tem capa do Stream (é uma imagem inteira dentro da linha).
    const sem = v.filter(x => !capaDoStream(x.stream_hls, x.stream_status)).map(x => x.video_version_id);
    if (sem.length) miniaturasDasVersoes(sem).then(m => setMiniaturas(prev => ({ ...prev, ...m })));
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const capa = (v: PortfolioItem) => capaDoStream(v.stream_hls, v.stream_status) || miniaturas[v.video_version_id] || null;
  const opcoes = useMemo(() => opcoesDeFiltro(itens || []), [itens]);
  const visiveis = useMemo(() => filtrarPortfolio(itens || [], { busca, cliente, tag }), [itens, busca, cliente, tag]);
  const filtrando = !!(busca || cliente || tag);

  const copiar = async (url: string, msg: string) => {
    try { await navigator.clipboard.writeText(url); toast.success(msg); }
    catch { toast.error('Não foi possível copiar. Copie o link manualmente: ' + url); }
  };

  const remover = async (v: PortfolioItem) => {
    const ok = await confirm({
      title: 'Remover do portfólio?',
      message: `“${v.titulo}” sai do portfólio, sai das seleções em que estiver e o link público deixa de funcionar. O vídeo e a revisão não são afetados.`,
      confirmLabel: 'Remover', danger: true,
    });
    if (!ok) return;
    if (!await removerDoPortfolio(v.id)) { toast.error('Não foi possível remover do portfólio.'); return; }
    setEscolhidos(e => e.filter(id => id !== v.id));
    toast.success('Removido do portfólio ✓');
    void carregar();
  };

  const abrirEdicao = (v: PortfolioItem) => {
    const item: PortfolioRow = {
      id: v.id, video_version_id: v.video_version_id, group_id: v.group_id, project_id: v.project_id,
      titulo: v.titulo, descricao: v.descricao, tags: v.tags, mostrar_cliente: v.mostrar_cliente, slug: v.slug,
    };
    setEditando({ modo: 'editar', item });
  };

  const alternar = (id: string) => setEscolhidos(l => l.includes(id) ? l.filter(x => x !== id) : [...l, id]);
  const sairDoModo = () => { setEscolhendo(false); setEscolhidos([]); };

  const salvarSelecaoModal = async (dados: { titulo: string; descricao: string | null }, ids: string[]) => {
    if (!selecaoModal || salvandoSelecao) return;
    setSalvandoSelecao(true);
    if (selecaoModal.editar) {
      const ok = await salvarSelecao(selecaoModal.editar, dados, ids);
      setSalvandoSelecao(false);
      if (!ok) { toast.error('Não foi possível salvar a seleção.'); return; }
      toast.success('Seleção atualizada ✓');
      setSelecaoModal(null);
      void carregar();
      return;
    }
    const nova = await criarSelecao(dados, ids, profile?.id ?? null);
    setSalvandoSelecao(false);
    if (!nova) { toast.error('Não foi possível criar a seleção.'); return; }
    setSelecaoModal(null); sairDoModo(); setAba('selecoes');
    void carregar();
    await copiar(urlDaSelecao(window.location.origin, nova.slug), 'Seleção criada e link copiado ✓');
  };

  const apagarSelecao = async (s: SelecaoRow) => {
    const ok = await confirm({
      title: 'Excluir a seleção?',
      message: `“${s.titulo}” e o link dela deixam de existir. Os vídeos continuam no portfólio.`,
      confirmLabel: 'Excluir', danger: true,
    });
    if (!ok) return;
    if (!await excluirSelecao(s.id)) { toast.error('Não foi possível excluir a seleção.'); return; }
    toast.success('Seleção excluída ✓');
    void carregar();
  };

  const ordenadosDaSelecao = (s: SelecaoRow) => [...s.itens].sort((a, b) => a.ordem - b.ordem).map(i => i.portfolio_video_id)
    .filter(id => (itens || []).some(v => v.id === id));

  return (
    <div className="mx-auto w-full max-w-7xl">
      <PageHeader
        title="Portfólio"
        subtitle="Vídeos aprovados que viram vitrine da Lumos, com link próprio para mandar a clientes."
        icon={<Star className="h-7 w-7 text-lumos-yellow" />}
        actions={aba === 'videos' && (itens?.length || 0) > 0 && (
          escolhendo ? (
            <button type="button" onClick={sairDoModo} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar seleção</button>
          ) : (
            <button type="button" onClick={() => setEscolhendo(true)} className="btn-primary h-10 px-4 text-xs font-bold inline-flex items-center gap-2">
              <Layers className="h-4 w-4" /> Criar link de seleção
            </button>
          )
        )}
        tabs={<Tabs value={aba} onChange={id => setAba(id as 'videos' | 'selecoes')}
          items={[{ id: 'videos', label: 'Vídeos', count: itens?.length }, { id: 'selecoes', label: 'Links de seleção', count: selecoes?.length }]} />}
      />

      {falhou && (
        <p className="mb-4 rounded-lumos border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          Não foi possível carregar tudo do portfólio. Se a atualização do banco ainda não foi aplicada, peça ao Caio.
          {' '}<button type="button" onClick={() => void carregar()} className="font-bold underline">Tentar de novo</button>
        </p>
      )}

      {itens === null ? (
        <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-lumos-text-secondary" /></div>
      ) : aba === 'videos' ? (
        <>
          {itens.length > 0 && (
            <div className="mb-5 flex flex-col gap-2 md:flex-row md:items-center">
              <div className="relative flex-1 md:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-lumos-text-secondary" />
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por título, cliente ou projeto"
                  aria-label="Buscar no portfólio" className="input-lumos h-10 w-full pl-9 text-sm" />
              </div>
              <div className="flex gap-2">
                <Select value={cliente} onChange={setCliente} ariaLabel="Filtrar por cliente" searchable searchPlaceholder="Buscar cliente…"
                  className="h-10 min-w-[160px] rounded-lumos border border-lumos-border bg-transparent px-3 text-sm"
                  options={[{ value: '', label: 'Todos os clientes' }, ...opcoes.clientes.map(c => ({ value: c, label: c }))]} />
                <Select value={tag} onChange={setTag} ariaLabel="Filtrar por tag"
                  className="h-10 min-w-[140px] rounded-lumos border border-lumos-border bg-transparent px-3 text-sm"
                  options={[{ value: '', label: 'Todas as tags' }, ...opcoes.tags.map(t => ({ value: t, label: t }))]} />
                {filtrando && (
                  <button type="button" onClick={() => { setBusca(''); setCliente(''); setTag(''); }}
                    className="inline-flex h-10 items-center gap-1 px-2 text-xs font-bold text-lumos-text-secondary hover:text-lumos-text-primary">
                    <X className="h-3.5 w-3.5" /> Limpar
                  </button>
                )}
              </div>
            </div>
          )}

          {itens.length === 0 ? (
            <EmptyState icon={<Star />} title="Nenhum vídeo no portfólio ainda"
              description="Em Revisão de vídeos, abra o menu ⋯ de um vídeo aprovado e escolha “Promover para portfólio”." />
          ) : visiveis.length === 0 ? (
            <EmptyState icon={<Search />} title="Nada encontrado" description="Ajuste a busca ou os filtros." />
          ) : (
            <div className={clsx('grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3', escolhendo && 'pb-24')}>
              {visiveis.map(v => {
                const marcado = escolhidos.indexOf(v.id);
                const dur = formatarDuracao(v.duration_ms);
                return (
                  <article key={v.id} className={clsx('flex flex-col overflow-hidden rounded-lumos border bg-lumos-surface transition-colors',
                    marcado >= 0 ? 'border-lumos-yellow/70' : 'border-lumos-border hover:border-lumos-yellow/30')}>
                    <button type="button" onClick={() => escolhendo ? alternar(v.id) : setAssistindo(v)}
                      aria-label={escolhendo ? `Selecionar ${v.titulo}` : `Assistir ${v.titulo}`}
                      className="group/thumb relative flex aspect-video items-center justify-center overflow-hidden bg-lumos-bg/70">
                      <Film className="h-8 w-8 text-lumos-text-secondary/25" />
                      {capa(v) && <img src={capa(v)!} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.style.display = 'none'; }} />}
                      {!escolhendo && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover/thumb:bg-black/25">
                          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-lumos-yellow/90 text-black opacity-0 transition-opacity group-hover/thumb:opacity-100">
                            <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                          </span>
                        </span>
                      )}
                      {dur && <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">{dur}</span>}
                      {escolhendo && (
                        <span className={clsx('absolute left-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full border-2 px-1 text-[11px] font-black',
                          marcado >= 0 ? 'border-lumos-yellow bg-lumos-yellow text-black' : 'border-white/80 bg-black/40 text-transparent')}>
                          {marcado >= 0 ? marcado + 1 : <Check className="h-3 w-3" />}
                        </span>
                      )}
                    </button>

                    <div className="flex flex-1 flex-col p-3">
                      <h3 className="truncate text-[14px] font-bold text-lumos-text-primary" title={v.titulo}>{v.titulo}</h3>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-lumos-text-secondary">
                        <span className="truncate">{v.cliente_nome || 'Sem cliente'}{v.projeto_nome ? ` · ${v.projeto_nome}` : ''}</span>
                        {!v.mostrar_cliente && (
                          <span title="O nome do cliente fica oculto no link público" className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-lumos-text-secondary/10 px-1.5 py-0.5 text-[9.5px] font-bold">
                            <EyeOff className="h-2.5 w-2.5" /> oculto no link
                          </span>
                        )}
                      </p>
                      {v.tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {v.tags.map(t => <span key={t} className="rounded-full border border-lumos-border px-2 py-0.5 text-[10px] font-semibold text-lumos-text-secondary">{t}</span>)}
                        </div>
                      )}
                      <div className="mt-3 flex items-center gap-1.5 pt-1">
                        <span className="mr-auto text-[10.5px] text-lumos-text-secondary">{dataCurta(v.promovido_em)}</span>
                        <button type="button" onClick={() => copiar(urlDoVideo(window.location.origin, v.slug), 'Link do vídeo copiado ✓')}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lumos border border-lumos-border px-2.5 text-[11px] font-black text-lumos-text-primary hover:border-lumos-yellow/50">
                          <Copy className="h-3.5 w-3.5" /> Copiar link
                        </button>
                        <button type="button" onClick={() => abrirEdicao(v)} title="Editar" aria-label={`Editar ${v.titulo}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lumos border border-lumos-border text-lumos-text-secondary hover:border-lumos-yellow/50 hover:text-lumos-text-primary">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => remover(v)} title="Remover do portfólio" aria-label={`Remover ${v.titulo} do portfólio`}
                          className="flex h-8 w-8 items-center justify-center rounded-lumos border border-lumos-border text-red-400 hover:border-red-500/50 hover:bg-red-500/10">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        (selecoes || []).length === 0 ? (
          <EmptyState icon={<Link2 />} title="Nenhum link de seleção ainda"
            description="Na aba Vídeos, use “Criar link de seleção” para juntar vários vídeos num link só."
            action={<button type="button" onClick={() => { setAba('videos'); setEscolhendo(true); }} className="btn-primary h-10 px-4 text-xs font-bold">Criar link de seleção</button>} />
        ) : (
          <ul className="divide-y divide-lumos-border/60 overflow-hidden rounded-lumos border border-lumos-border bg-lumos-surface">
            {(selecoes || []).map(s => {
              const qtd = ordenadosDaSelecao(s).length;
              return (
                <li key={s.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-bold text-lumos-text-primary">{s.titulo}</p>
                    <p className="mt-0.5 text-[11.5px] text-lumos-text-secondary">{qtd} {qtd === 1 ? 'vídeo' : 'vídeos'} · criada em {dataCurta(s.criado_em)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => copiar(urlDaSelecao(window.location.origin, s.slug), 'Link da seleção copiado ✓')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lumos border border-lumos-border px-2.5 text-[11px] font-black text-lumos-text-primary hover:border-lumos-yellow/50">
                      <Copy className="h-3.5 w-3.5" /> Copiar link
                    </button>
                    <a href={`/portfolio/selecao/${s.slug}`} target="_blank" rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lumos border border-lumos-border px-2.5 text-[11px] font-black text-lumos-text-primary hover:border-lumos-yellow/50">
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir
                    </a>
                    <button type="button" onClick={() => setSelecaoModal({ editar: s, videos: ordenadosDaSelecao(s) })}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lumos border border-lumos-border px-2.5 text-[11px] font-black text-lumos-text-primary hover:border-lumos-yellow/50">
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </button>
                    <button type="button" onClick={() => apagarSelecao(s)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lumos border border-lumos-border px-2.5 text-[11px] font-black text-red-400 hover:border-red-500/50 hover:bg-red-500/10">
                      <Trash2 className="h-3.5 w-3.5" /> Excluir
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      )}

      {/* Barra do modo de seleção */}
      {escolhendo && aba === 'videos' && (
        <div className="fixed inset-x-0 bottom-0 z-[60] flex items-center justify-center gap-3 border-t border-lumos-border bg-lumos-surface/95 px-4 py-3 backdrop-blur"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <span className="text-sm font-semibold text-lumos-text-primary">{escolhidos.length} {escolhidos.length === 1 ? 'vídeo escolhido' : 'vídeos escolhidos'}</span>
          <button type="button" onClick={sairDoModo} className="btn-secondary h-10 px-4 text-xs font-bold">Cancelar</button>
          <button type="button" disabled={escolhidos.length === 0}
            onClick={() => setSelecaoModal({ editar: null, videos: escolhidos })}
            className="btn-primary h-10 px-4 text-xs font-bold disabled:opacity-50">Continuar</button>
        </div>
      )}

      {/* Assistir */}
      {assistindo && (
        <Modal isOpen onClose={() => setAssistindo(null)} title={assistindo.titulo} size="xl" portal>
          <PlayerPortfolio key={assistindo.id} hls={assistindo.stream_status === 'pronto' ? assistindo.stream_hls : null}
            poster={capa(assistindo)} autoPlay className="aspect-video w-full overflow-hidden rounded-lumos" />
          {assistindo.descricao && <p className="mt-3 text-sm leading-relaxed text-lumos-text-secondary">{assistindo.descricao}</p>}
        </Modal>
      )}

      <PromoverPortfolioModal alvo={editando} onClose={() => setEditando(null)} onSalvo={() => void carregar()} />

      <SelecaoModal
        aberto={!!selecaoModal}
        editando={!!selecaoModal?.editar}
        titulo0={selecaoModal?.editar?.titulo || ''}
        descricao0={selecaoModal?.editar?.descricao || ''}
        videosIniciais={selecaoModal?.videos || []}
        todos={itens || []}
        miniaturas={miniaturas}
        salvando={salvandoSelecao}
        onClose={() => setSelecaoModal(null)}
        onSalvar={salvarSelecaoModal}
      />
      {dialogoConfirmar}
    </div>
  );
}
