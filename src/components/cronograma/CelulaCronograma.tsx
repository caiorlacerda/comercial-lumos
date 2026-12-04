import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { clsx } from 'clsx';
import { Link2, Plus, Unlink, X } from 'lucide-react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { type Item, type TarefaCatalogo, type TipoItem, type Vinculo, CORES_LIVRES, TIPOS, buscarTarefasArroba, linkDoItem, sugerirTarefas, tipoDoItem, vinculoDeTarefa } from '@/lib/cronograma';
import StatusTarefa from '@/components/cronograma/StatusTarefa';
import ProgressoDoChecklist from '@/components/producao/ProgressoDoChecklist';
import { useTarefasCatalogo } from '@/components/cronograma/TarefasCatalogo';
import type { ItemAutomatico } from '@/lib/cronogramaAutomatico';
import ItemAutomaticoView from '@/components/cronograma/ItemAutomaticoView';

/**
 * Uma célula do cronograma (linha × dia): a lista de itens, digitada no ritmo da planilha.
 *  · clique num item para editar; Enter grava; texto vazio apaga o item
 *  · "+" no fim da célula adiciona; Enter grava e abre o próximo; Esc ou vazio fecha
 *  · "@" abre a busca de tarefas (como uma menção): escolha com ↑↓ e Enter/Tab/clique; o item é gravado ligado a ela e o texto segue livre
 *  · o ponto colorido troca o tipo (a cor da legenda) e vincula o item a um projeto/tarefa
 *  · ao digitar, aparecem tarefas parecidas da plataforma: Enter/clique liga o item à tarefa; o ícone de corrente (ao passar o mouse) abre a busca
 *  · arraste um item para mudar a ordem, o dia ou a pessoa (o DndContext fica na página)
 *  · cartão tracejado de prazo ou entrega também arrasta, e a data muda na própria tarefa
 * Sem permissão de edição a célula só mostra.
 */

interface Props {
  linhaId: string;
  dia: string;
  itens: Item[];
  podeEditar: boolean;
  tipoPadrao: TipoItem;
  fimDeSemana?: boolean;
  destaque?: boolean;          // é a célula onde o item arrastado vai cair
  automaticos?: ItemAutomatico[];   // diárias/entregas/prazos que vêm sozinhos
  podeArrastarAuto?: (a: ItemAutomatico) => boolean;
  salvandoAuto?: ReadonlySet<string>;   // cartões com gravação em andamento
  userId?: string | null;      // a pessoa da linha (as tarefas dela são sugeridas primeiro)
  onAdicionar: (texto: string, tipo: TipoItem, vinculo?: Vinculo) => void;
  onAtualizar: (id: string, patch: Partial<Pick<Item, 'texto' | 'tipo'>>) => void;
  onRemover: (id: string) => void;
  onVincular: (item: Item) => void;
  onDesvincular: (id: string) => void;
  onLigar: (id: string, vinculo: Vinculo) => void;
}

function MenuDeTipo({ item, ancora, onEscolher, onVincular, onDesvincular, onFechar }: {
  item: Item;
  ancora: RefObject<HTMLElement | null>;
  onEscolher: (t: TipoItem) => void;
  onVincular: () => void;
  onDesvincular: () => void;
  onFechar: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  // O menu sai da grade (que rola e corta o que passa da borda): fica solto na tela, junto da bolinha,
  // e abre para cima quando não cabe embaixo.
  useLayoutEffect(() => {
    const a = ancora.current?.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 0;
    if (!a) return;
    const left = Math.max(8, Math.min(a.left, window.innerWidth - 216));
    setPos(a.bottom + 4 + h > window.innerHeight - 8 ? { left, bottom: window.innerHeight - a.top + 4 } : { left, top: a.bottom + 4 });
  }, [ancora]);
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onFechar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    const fecha = () => onFechar();
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', fecha, true);
    window.addEventListener('resize', fecha);
    return () => {
      document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', fecha, true); window.removeEventListener('resize', fecha);
    };
  }, [onFechar]);
  const ligado = !!item.project_id;
  return createPortal(
    <div ref={ref} style={{ position: 'fixed', ...(pos ?? { top: -9999, left: 0 }) }}
      className="z-[60] w-52 rounded-lumos border border-lumos-border bg-lumos-surface shadow-xl py-1">
      {TIPOS.map(t => (
        <button key={t.id} type="button" onClick={() => { onEscolher(t.id); onFechar(); }}
          className={clsx('w-full flex items-center gap-2 px-3 py-1.5 text-left text-[11px] font-bold hover:bg-lumos-text-primary/5',
            item.tipo === t.id ? 'text-lumos-yellow' : 'text-lumos-text-primary')}>
          <span className={clsx('w-2.5 h-2.5 rounded-full flex-shrink-0', t.ponto)} /> {t.label}
        </button>
      ))}
      <div className="px-3 pt-1.5 pb-1">
        <p className="text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary mb-1.5">Mais cores</p>
        <div className="flex items-center gap-1.5">
          {CORES_LIVRES.map(c => (
            <button key={c.id} type="button" title={c.label} aria-label={c.label}
              onClick={() => { onEscolher(c.id); onFechar(); }}
              className={clsx('w-5 h-5 rounded-full border-2 transition-transform hover:scale-110', c.ponto,
                item.tipo === c.id ? 'border-lumos-text-primary' : 'border-transparent')} />
          ))}
        </div>
      </div>
      <div className="my-1 border-t border-lumos-border/60" />
      <button type="button" onClick={() => { onVincular(); onFechar(); }}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[11px] font-bold text-lumos-text-primary hover:bg-lumos-text-primary/5">
        <Link2 className="w-3 h-3 flex-shrink-0" /> {ligado ? 'Trocar projeto/tarefa…' : 'Vincular a projeto/tarefa…'}
      </button>
      {ligado && (
        <button type="button" onClick={() => { onDesvincular(); onFechar(); }}
          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[11px] font-bold text-lumos-text-secondary hover:bg-lumos-text-primary/5">
          <Unlink className="w-3 h-3 flex-shrink-0" /> Remover vínculo
        </button>
      )}
    </div>,
    document.body,
  );
}

function CampoDeTexto({ inicial, placeholder, userId, onGravar, onCancelar, onApagarVazio }: {
  inicial: string; placeholder?: string; userId?: string | null;
  onGravar: (texto: string, continuar: boolean, tarefa?: TarefaCatalogo) => void;
  onCancelar: () => void;
  onApagarVazio?: () => void;
}) {
  const [texto, setTexto] = useState(inicial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const feito = useRef(false);
  const catalogo = useTarefasCatalogo();
  const [indice, setIndice] = useState(-1);
  const [fechada, setFechada] = useState(false);
  const [cursor, setCursor] = useState(inicial.length);
  const proxCursor = useRef<number | null>(null);
  // Tarefa marcada com "@": o item é gravado ligado a ela (o texto continua livre).
  const [marcada, setMarcada] = useState<TarefaCatalogo | null>(null);

  // Menção: um "@" no começo ou depois de espaço abre a busca; o que vem depois dele, até o cursor, é a consulta.
  const arroba = useMemo(() => {
    const m = /(^|\s)@([^\n@]{0,40})$/.exec(texto.slice(0, cursor));
    return m ? { inicio: cursor - m[2].length - 1, consulta: m[2] } : null;
  }, [texto, cursor]);
  const mencoes = useMemo(() => {
    if (fechada || !arroba) return [];
    return buscarTarefasArroba(arroba.consulta, catalogo, userId);
  },[fechada, arroba, catalogo, userId]);
  // Sugestões automáticas só depois que a pessoa mexe no texto (clicar para editar não abre nada) e fora da menção.
  const sugestoes = useMemo(
    () => (!fechada && !arroba && texto.trim() !== inicial.trim() ? sugerirTarefas(texto, catalogo, userId) : []),
    [fechada, arroba, texto, inicial, catalogo, userId]);
  const emMencao = !!arroba && !fechada;
  const lista = emMencao ? mencoes : sugestoes;
  // Na menção o primeiro resultado já vem marcado (a pessoa pediu a busca); nas sugestões, só depois de ↑↓.
  useEffect(() => { setIndice(emMencao ? 0 : -1); setFechada(false); }, [texto]); // eslint-disable-line react-hooks/exhaustive-deps

  // A caixa cresce com o texto (a planilha também deixava a célula crescer).
  useEffect(() => {
    const el = ref.current; if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [texto]);
  useEffect(() => { ref.current?.focus(); ref.current?.setSelectionRange(texto.length, texto.length); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Depois de inserir uma menção, o cursor volta para logo depois dela.
  useEffect(() => {
    if (proxCursor.current == null) return;
    ref.current?.setSelectionRange(proxCursor.current, proxCursor.current);
    proxCursor.current = null;
  }, [texto]);

  const gravar = (continuar: boolean) => {
    if (feito.current) return;
    feito.current = true;
    const t = texto.trim();
    if (!t) { if (onApagarVazio) onApagarVazio(); else onCancelar(); return; }
    onGravar(t, continuar, marcada ?? undefined);
  };

  // "@": troca o "@consulta" pelo nome da tarefa e guarda a tarefa; o texto segue editável e Enter grava ligado a ela.
  const marcar = (t: TarefaCatalogo) => {
    if (!arroba) return;
    const depois = texto.slice(cursor);
    const novo = `${texto.slice(0, arroba.inicio)}${t.titulo}${depois.startsWith(' ') || !depois ? '' : ' '}`;
    proxCursor.current = novo.length;
    setTexto(`${novo}${depois}`);
    setCursor(novo.length);
    setMarcada(t);
  };

  // Escolher uma tarefa sugerida: grava o item já ligado a ela (o texto vira "Projeto · Tarefa", editável depois).
  const escolher = (t: TarefaCatalogo) => {
    if (feito.current) return;
    feito.current = true;
    onGravar(t.projeto ? `${t.projeto} · ${t.titulo}` : t.titulo, true, t);
  };

  return (
    <>
      <textarea
        ref={ref} rows={1} value={texto} placeholder={placeholder}
        onChange={e => { setTexto(e.target.value); setCursor(e.target.selectionStart ?? e.target.value.length); }}
        onSelect={e => setCursor(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={e => {
          if (lista.length && e.key === 'ArrowDown') { e.preventDefault(); setIndice(i => (i + 1) % lista.length); }
          else if (lista.length && e.key === 'ArrowUp') { e.preventDefault(); setIndice(i => (i <= 0 ? lista.length - 1 : i - 1)); }
          else if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && emMencao && lista.length)) {
            e.preventDefault();
            if (emMencao && lista[indice]) marcar(lista[indice]);
            else if (e.key === 'Enter') {
              if (indice >= 0 && sugestoes[indice]) escolher(sugestoes[indice]); else gravar(true);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            if (lista.length || emMencao) setFechada(true); else { feito.current = true; onCancelar(); }
          }
        }}
        onBlur={() => gravar(false)}
        className="w-full resize-none overflow-hidden bg-transparent outline-none text-[12px] leading-snug text-lumos-text-primary placeholder:text-lumos-text-secondary/60"
      />
      {marcada && (
        <div className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-lumos-yellow min-w-0">
          <Link2 className="w-2.5 h-2.5 flex-shrink-0" />
          <span className="truncate">{marcada.projeto ? `${marcada.projeto} · ${marcada.titulo}` : marcada.titulo}</span>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => setMarcada(null)} title="Tirar a ligação com a tarefa"
            className="flex-shrink-0 text-lumos-text-secondary hover:text-red-500"><X className="w-2.5 h-2.5" /></button>
        </div>
      )}
      {emMencao && lista.length === 0 && arroba && arroba.consulta !== '' && !arroba.consulta.includes(' ') && (
        <p className="mt-1 pt-1 border-t border-lumos-border/60 text-[10px] text-lumos-text-secondary">Nenhuma tarefa em aberto com “{arroba.consulta}”.</p>
      )}
      {lista.length > 0 && (
        <div className="mt-1 pt-1 border-t border-lumos-border/60 space-y-0.5">
          <p className="text-[9px] font-black uppercase tracking-wider text-lumos-text-secondary">
            {emMencao ? 'Marcar tarefa (↑↓ e Enter)' : 'Ligar a uma tarefa (↑↓ e Enter)'}
          </p>
          {lista.map((t, i) => (
            // mouseDown sem foco: o campo não perde o foco (e não grava o texto solto) antes do clique valer.
            <button key={t.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => (emMencao ? marcar(t) : escolher(t))}
              className={clsx('w-full text-left rounded px-1.5 py-1 border transition-colors', i === indice ? 'border-lumos-yellow/70 bg-lumos-yellow/15' : 'border-transparent hover:bg-lumos-text-primary/5')}>
              <span className="block text-[11px] font-bold leading-snug text-lumos-text-primary break-words">{t.titulo}</span>
              <span className="flex items-center gap-1 text-[9px] text-lumos-text-secondary min-w-0">
                <span className="truncate">{t.projeto}</span><StatusTarefa status={t.status} />
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Projeto e tarefa aos quais o item está ligado; clicar abre a TAREFA (ou o projeto, se não houver tarefa) e mostra o andamento dela. */
function AtalhoDoVinculo({ item }: { item: Item }) {
  const navigate = useNavigate();
  const link = linkDoItem(item);
  if (!link) return null;
  const nome = item.project?.name || 'Projeto';
  const rotulo = item.task?.titulo ? `${nome} · ${item.task.titulo}` : nome;
  return (
    <button type="button" onClick={() => navigate(link)} title={`Abrir ${item.task_id ? 'a tarefa' : 'o projeto'}: ${rotulo}`}
      className="mt-0.5 flex items-center gap-1 max-w-full text-[10px] font-bold text-lumos-text-secondary hover:text-lumos-yellow transition-colors">
      <Link2 className="w-2.5 h-2.5 flex-shrink-0" /> <span className="truncate">{rotulo}</span>
      {item.task_id && <StatusTarefa status={item.task?.status} className="flex-shrink-0" />}
      <ProgressoDoChecklist taskId={item.task_id} />
    </button>
  );
}

/** O item "no ar", que acompanha o mouse enquanto se arrasta (usado no DragOverlay da página). */
export function ItemFlutuante({ item }: { item: Item }) {
  const t = tipoDoItem(item.tipo);
  return (
    <div className={clsx('flex items-start gap-1.5 rounded border px-1.5 py-1 shadow-2xl ring-1 ring-lumos-yellow/60 cursor-grabbing bg-lumos-surface', t.caixa)}>
      <span className={clsx('mt-[3px] w-2.5 h-2.5 rounded-full flex-shrink-0', t.ponto)} />
      <p className="min-w-0 flex-1 text-[12px] leading-snug text-lumos-text-primary whitespace-pre-wrap break-words">{item.texto}</p>
    </div>
  );
}

function LinhaDeItem({ item, linhaId, dia, userId, podeEditar, onAtualizar, onRemover, onVincular, onDesvincular, onLigar }: {
  item: Item; linhaId: string; dia: string; userId?: string | null; podeEditar: boolean;
  onAtualizar: Props['onAtualizar']; onRemover: Props['onRemover'];
  onVincular: Props['onVincular']; onDesvincular: Props['onDesvincular']; onLigar: Props['onLigar'];
}) {
  const [editando, setEditando] = useState(false);
  const [menu, setMenu] = useState(false);
  const bolinha = useRef<HTMLButtonElement>(null);
  const t = tipoDoItem(item.tipo);
  // Enquanto o texto está sendo editado o item não arrasta (senão o mouse não selecionaria o texto).
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id, data: { tipo: 'item', linhaId, dia }, disabled: !podeEditar || editando,
  });

  return (
    <div ref={setNodeRef} {...(podeEditar && !editando ? { ...attributes, ...listeners } : {})}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx('group relative flex items-start gap-1.5 rounded border px-1.5 py-1', t.caixa,
        podeEditar && !editando && 'cursor-grab active:cursor-grabbing', isDragging && 'opacity-30',
        // O vidro (backdrop-filter) do item cria um empilhamento próprio: sem isto o menu aberto ficaria atrás dos vizinhos.
        menu && 'z-20')}>
      {podeEditar ? (
        <button ref={bolinha} type="button" onClick={() => setMenu(m => !m)} title="Trocar o tipo ou vincular a um projeto"
          className={clsx('mt-[3px] w-2.5 h-2.5 rounded-full flex-shrink-0 ring-1 ring-black/10 hover:scale-125 transition-transform', t.ponto)} />
      ) : (
        <span className={clsx('mt-[3px] w-2 h-2 rounded-full flex-shrink-0', t.ponto)} />
      )}
      {menu && (
        <MenuDeTipo item={item} ancora={bolinha} onEscolher={tipo => onAtualizar(item.id, { tipo })}
          onVincular={() => onVincular(item)} onDesvincular={() => onDesvincular(item.id)} onFechar={() => setMenu(false)} />
      )}

      <div className="min-w-0 flex-1">
        {editando ? (
          <CampoDeTexto
            inicial={item.texto} userId={userId}
            onGravar={(texto, _continuar, tarefa) => {
              setEditando(false);
              if (texto !== item.texto) onAtualizar(item.id, { texto });
              if (tarefa) onLigar(item.id, vinculoDeTarefa(tarefa));
            }}
            onCancelar={() => setEditando(false)}
            onApagarVazio={() => { setEditando(false); onRemover(item.id); }}
          />
        ) : (
          <p onClick={() => podeEditar && setEditando(true)} title={podeEditar ? 'Clique para editar · arraste para mover' : undefined}
            className="text-[12px] leading-snug text-lumos-text-primary whitespace-pre-wrap break-words">
            {item.texto}
          </p>
        )}
        {!editando && <AtalhoDoVinculo item={item} />}
      </div>

      {podeEditar && !editando && (
        <div className="flex items-center gap-0.5 flex-shrink-0">
          {!item.project_id && (
            <button type="button" onClick={() => onVincular(item)} title="Vincular a uma tarefa"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-lumos-text-secondary hover:text-lumos-yellow transition-opacity">
              <Link2 className="w-3 h-3" />
            </button>
          )}
          <button type="button" onClick={() => onRemover(item.id)} title="Remover item"
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-lumos-text-secondary hover:text-red-500 transition-opacity">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Cartão tracejado que dá para arrastar. Sem o gatilho de teclado: Enter e espaço continuam abrindo a tarefa. */
function AutomaticoArrastavel({ item, linhaId, dia, salvando }: { item: ItemAutomatico; linhaId: string; dia: string; salvando: boolean }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `auto|${linhaId}|${item.id}`, data: { tipo: 'auto', linhaId, dia, auto: item }, disabled: salvando,
  });
  const { onKeyDown: _teclado, ...ponteiro } = listeners ?? {};
  return <ItemAutomaticoView ref={setNodeRef} {...ponteiro} item={item} arrastavel salvando={salvando} className={isDragging ? 'opacity-30' : undefined} />;
}

export default function CelulaCronograma({ linhaId, dia, itens, automaticos = [], podeArrastarAuto, salvandoAuto, userId, podeEditar, tipoPadrao, fimDeSemana, destaque, onAdicionar, onAtualizar, onRemover, onVincular, onDesvincular, onLigar }: Props) {
  const [novo, setNovo] = useState(false);
  // Depois de gravar com Enter o campo é remontado limpo, pronto para o próximo item.
  const [chave, setChave] = useState(0);
  // A célula inteira é um alvo para soltar um item (mesmo vazia).
  const { setNodeRef } = useDroppable({ id: `cel|${linhaId}|${dia}`, data: { tipo: 'celula', linhaId, dia }, disabled: !podeEditar });

  return (
    <div ref={setNodeRef}
      className={clsx('flex-1 min-h-[64px] p-1.5 space-y-1 transition-colors', fimDeSemana && 'bg-lumos-text-secondary/[0.07]',
        destaque && 'bg-lumos-yellow/15 ring-2 ring-inset ring-lumos-yellow/60')}>
      <SortableContext items={itens.map(i => i.id)} strategy={verticalListSortingStrategy}>
        {itens.map(i => (
          <LinhaDeItem key={i.id} item={i} linhaId={linhaId} dia={dia} userId={userId} podeEditar={podeEditar}
            onAtualizar={onAtualizar} onRemover={onRemover} onVincular={onVincular} onDesvincular={onDesvincular} onLigar={onLigar} />
        ))}
      </SortableContext>

      {automaticos.map(a => podeArrastarAuto?.(a)
        ? <AutomaticoArrastavel key={a.id} item={a} linhaId={linhaId} dia={dia} salvando={!!salvandoAuto?.has(a.id)} />
        : <ItemAutomaticoView key={a.id} item={a} />)}

      {podeEditar && novo && (
        <div className={clsx('rounded border border-dashed border-lumos-yellow/60 px-1.5 py-1', tipoDoItem(tipoPadrao).caixa)}>
          <CampoDeTexto
            key={chave} inicial="" placeholder="Escreva e dê Enter · @ para tarefa" userId={userId}
            onGravar={(texto, continuar, tarefa) => { onAdicionar(texto, tipoPadrao, tarefa ? vinculoDeTarefa(tarefa) : undefined); if (continuar) setChave(c => c + 1); else setNovo(false); }}
            onCancelar={() => setNovo(false)}
          />
        </div>
      )}

      {podeEditar && !novo && (
        <button type="button" onClick={() => setNovo(true)} aria-label="Adicionar item"
          className={clsx('w-full flex items-center justify-center rounded text-lumos-text-secondary/60 hover:text-lumos-yellow hover:bg-lumos-yellow/10 transition-colors',
            itens.length + automaticos.length === 0 ? 'h-10' : 'h-5 opacity-0 hover:opacity-100 focus:opacity-100')}>
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
