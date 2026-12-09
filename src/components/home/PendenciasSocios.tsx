import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { clsx } from 'clsx';
import BlocoCartao from '@/components/home/BlocoCartao';
import EscopoVisual from '@/components/ui/EscopoVisual';
import { Tabs } from '@/components/ui/Tabs';
import { useConfirm } from '@/components/ui/useConfirm';
import { useToast } from '@/context/ToastContext';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { recarregarSeAntiga, useSociosTodos } from '@/hooks/useSociosTodos';
import AdicionarPendencia from '@/components/home/pendencias/AdicionarPendencia';
import CartaoPendencia, { CorpoDoCartao } from '@/components/home/pendencias/CartaoPendencia';
import ArquivoPendencias from '@/components/home/pendencias/ArquivoPendencias';
import ColunaPendencias from '@/components/home/pendencias/ColunaPendencias';
import EditarPendencia from '@/components/home/pendencias/EditarPendencia';
import { COR_PRIORIDADE, TIPOS } from '@/components/home/pendencias/comum';
import {
  COLUNAS, NOME, PRIORIDADES, arquivo as arquivadas, ROTULO_PRIORIDADE, ROTULO_TIPO, SEM_FILTRO,
  contarAbertas, hojeLocal, passaNosFiltros, quadro,
  type Apelido, type CamposEditaveis, type Filtros, type Pendencia, type Prioridade, type Responsavel,
} from '@/lib/sociosTodos';

const NAO_SALVOU = 'Não consegui salvar. Tente de novo.';

type Lista = ReturnType<typeof useSociosTodos>;

/** Quadro no topo da Home. Para quem não está na lista de acesso, não desenha nada. */
export default function PendenciasSocios() {
  const lista = useSociosTodos();
  if (lista.acesso !== 'sim' || !lista.eu) return null;
  return <Quadro lista={lista} eu={lista.eu} />;
}

function Quadro({ lista, eu }: { lista: Lista; eu: Apelido }) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTRO);
  const [aba, setAba] = useState<Responsavel>(eu);                       // só no celular
  const [adicionando, setAdicionando] = useState<Responsavel | null>(null);
  const [editando, setEditando] = useState<Pendencia | null>(null);      // o item como estava ao abrir
  const [arrastandoId, setArrastandoId] = useState<string | null>(null);
  // No celular aparece uma coluna por vez, então não há para onde arrastar: lá se move pelo menu do cartão.
  const celular = useMediaQuery('(max-width: 767px)');

  const sensores = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // No toque, segurar um instante pega o cartão; deslizar continua rolando a página.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  useEffect(() => { recarregarSeAntiga(); }, []);

  const hoje = hojeLocal();
  const colunas = lista.itens ? quadro(lista.itens, filtros) : null;
  const total = contarAbertas(lista.itens || []);
  const abertasEm = (r: Responsavel) => contarAbertas(colunas?.[r] || []);
  const arrastando = arrastandoId ? lista.itens?.find(p => p.id === arrastandoId) : undefined;
  const filtrando = filtros.prioridades.length > 0 || filtros.tipo !== 'todos' || filtros.soAtrasados;

  const avisarSeFalhar = async (gravacao: Promise<boolean>) => { if (!(await gravacao)) toast.error(NAO_SALVOU); };

  const adicionar = async (nova: CamposEditaveis) => {
    const ok = await lista.adicionar(nova);
    if (!ok) toast.error(NAO_SALVOU);
    else if (!passaNosFiltros({ ...nova, concluido_em: null }, filtros, hoje)) toast.info('Adicionado. Os filtros atuais estão escondendo este item.');
    return ok;
  };

  const salvar = async (campos: CamposEditaveis) => {
    if (!editando) return;
    if (await lista.editar(editando, campos)) setEditando(null);
    else toast.error(NAO_SALVOU);
  };

  const excluir = async (p: Pendencia) => {
    const ok = await confirm({
      title: 'Excluir pendência',
      message: `Excluir "${p.titulo}"?\nNão dá para desfazer.`,
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    if (await lista.excluir(p.id)) setEditando(null);
    else toast.error(NAO_SALVOU);
  };

  const soltar = ({ active, over }: DragEndEvent) => {
    setArrastandoId(null);
    const destino = over?.data.current?.coluna as Responsavel | undefined;
    if (destino) void avisarSeFalhar(lista.mover(String(active.id), destino));
  };

  const alternarPrioridade = (pr: Prioridade) => setFiltros(f => ({
    ...f,
    prioridades: f.prioridades.includes(pr) ? f.prioridades.filter(x => x !== pr) : [...f.prioridades, pr],
  }));

  return (
    <section aria-label="Pendências Caio & Vini" className="text-lumos-text-primary">
      {dialog}
      {editando && (
        <EditarPendencia
          key={editando.id}
          item={editando}
          pegoPor={editando.pego_por ? lista.socios[editando.pego_por] : undefined}
          onSalvar={salvar}
          onExcluir={() => void excluir(editando)}
          onFechar={() => setEditando(null)}
        />
      )}
      <BlocoCartao
        titulo="Pendências Caio & Vini"
        direita={lista.itens && (
          <span className="text-[10px] uppercase tracking-[2px] text-lumos-text-secondary whitespace-nowrap">
            {total} {total === 1 ? 'aberta' : 'abertas'}
          </span>
        )}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Filtrar por prioridade" className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-lumos-text-secondary">Prioridade</span>
            {PRIORIDADES.map(pr => (
              <Chip key={pr} ligado={filtros.prioridades.includes(pr)} onClick={() => alternarPrioridade(pr)} corLigado={COR_PRIORIDADE[pr].cheia}>
                <span className={clsx('h-2 w-2 rounded-full', filtros.prioridades.includes(pr) ? 'bg-current' : COR_PRIORIDADE[pr].ponto)} />
                {ROTULO_PRIORIDADE[pr]}
              </Chip>
            ))}
          </div>
          <div role="group" aria-label="Filtrar por tipo" className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-lumos-text-secondary">Tipo</span>
            {(['todos', ...TIPOS] as Filtros['tipo'][]).map(t => (
              <Chip key={t} ligado={filtros.tipo === t} onClick={() => setFiltros(f => ({ ...f, tipo: t }))}>
                {t === 'todos' ? 'Todos' : t === 'discutir' ? 'Pauta' : ROTULO_TIPO[t]}
              </Chip>
            ))}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={filtros.soAtrasados}
            onClick={() => setFiltros(f => ({ ...f, soAtrasados: !f.soAtrasados }))}
            className="flex h-7 items-center gap-2 text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary"
          >
            <span className={clsx('relative h-4 w-7 rounded-full transition-colors', filtros.soAtrasados ? 'bg-red-500' : 'bg-lumos-text-secondary/30')}>
              <span className={clsx('absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all', filtros.soAtrasados ? 'left-3.5' : 'left-0.5')} />
            </span>
            Só atrasados
          </button>
          {filtrando && (
            <button type="button" onClick={() => setFiltros(SEM_FILTRO)} className="text-[11px] font-bold text-lumos-text-secondary underline hover:text-lumos-text-primary">
              Limpar filtros
            </button>
          )}
        </div>

        {lista.falhou && (
          <p className="text-xs text-lumos-text-secondary">
            Não deu para atualizar o quadro.{' '}
            <button type="button" onClick={() => void lista.recarregar()} className="font-bold text-lumos-text-primary underline">Tentar de novo</button>
          </p>
        )}

        {colunas && (
          <>
            <Tabs
              className="md:hidden"
              value={aba}
              onChange={v => setAba(v as Responsavel)}
              items={COLUNAS.map(c => ({ id: c, label: NOME[c], count: abertasEm(c) }))}
            />
            <DndContext
              sensors={sensores}
              collisionDetection={pointerWithin}
              onDragStart={e => setArrastandoId(String(e.active.id))}
              onDragCancel={() => setArrastandoId(null)}
              onDragEnd={soltar}
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {COLUNAS.map(c => (
                  <ColunaPendencias
                    key={c}
                    responsavel={c}
                    ativa={aba === c}
                    abertas={abertasEm(c)}
                    vazia={colunas[c].length === 0}
                    adicionar={(
                      <AdicionarPendencia
                        responsavel={c}
                        aberto={adicionando === c}
                        onAbrir={() => setAdicionando(c)}
                        onFechar={() => setAdicionando(null)}
                        onAdicionar={adicionar}
                      />
                    )}
                  >
                    {colunas[c].map(p => (
                      <CartaoPendencia
                        key={p.id}
                        p={p}
                        hoje={hoje}
                        arrastavel={!celular}
                        onAbrir={() => setEditando(p)}
                        onConcluir={() => void avisarSeFalhar(lista.concluir(p.id, !p.concluido_em))}
                        onMover={destino => void avisarSeFalhar(lista.mover(p.id, destino))}
                        onExcluir={() => void excluir(p)}
                      />
                    ))}
                  </ColunaPendencias>
                ))}
              </div>
              {/* No <body>: dentro do cartão de vidro, o que "voa" ficaria deslocado do ponteiro. */}
              {createPortal(
                <EscopoVisual>
                  <DragOverlay dropAnimation={null}>
                    {arrastando && (
                      <div className="rotate-1 cursor-grabbing rounded-lumos border border-lumos-yellow bg-lumos-surface px-3 py-2 shadow-2xl">
                        <CorpoDoCartao p={arrastando} hoje={hoje} />
                      </div>
                    )}
                  </DragOverlay>
                </EscopoVisual>,
                document.body,
              )}
            </DndContext>
            <ArquivoPendencias itens={arquivadas(lista.itens || [])} />
          </>
        )}
      </BlocoCartao>
    </section>
  );
}

function Chip({ ligado, onClick, corLigado = 'bg-lumos-yellow text-black', children }: {
  ligado: boolean; onClick: () => void; corLigado?: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={ligado}
      onClick={onClick}
      className={clsx(
        'flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition-colors',
        ligado ? `${corLigado} border-transparent` : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary',
      )}
    >
      {children}
    </button>
  );
}
