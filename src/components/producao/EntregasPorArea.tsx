import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ListChecks, Loader2, Plus, X } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/components/ui/useConfirm';
import Select from '@/components/ui/Select';
import AssigneePicker, { type AssigneeValue, type PickableUser } from '@/components/common/AssigneePicker';
import { atualizarProgresso } from '@/lib/progressoDoChecklist';
import {
  AREAS, LINHA_EM_BRANCO, avisoDeRepetida, linhaRepetida, linhasIniciais, mesmaCombinacao, ordenarLinhas,
  progressoDe, proximaOrdem, semTabelaDeEntregas, tirarCompleta,
  type AreaId, type Combinacao, type LinhaDeEntrega, type LinhaNova,
} from '@/lib/entregasPorArea';

type Linha = LinhaDeEntrega & { autor?: { full_name: string } | null };

interface Props {
  task: { id: string; status: string; responsavel_id: string | null; responsavel_freela_id: string | null };
  colaboradores: string[];
  users: PickableUser[];
  freelancers: PickableUser[];
  onQuickAddFreela?: (nome: string) => Promise<PickableUser | null>;
  /** Cria, tira e edita linhas. Marcar e desmarcar vale para qualquer pessoa da equipe. */
  canManage: boolean;
  /** O banco pode ter avançado a tarefa: devolve a etapa que está gravada. */
  onEtapa: (status: string) => void;
}

const quando = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' ·');

/** Checklist da tarefa: uma linha por área + responsável, cada um marca a sua parte. */
export default function EntregasPorArea({ task, colaboradores, users, freelancers, onQuickAddFreela, canManage, onEtapa }: Props) {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [indisponivel, setIndisponivel] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  /** Linhas que já estão na tela e ainda não voltaram do banco. */
  const [chegando, setChegando] = useState<string[]>([]);
  /** Linha que precisa ficar à vista (a nova, ou a que impediu criar outra). */
  const [mostrar, setMostrar] = useState<string | null>(null);
  const lista = useRef<HTMLUListElement>(null);
  /** Uma gravação por vez. É ref porque dois toques podem chegar antes de a tela redesenhar. */
  const emCurso = useRef(false);
  const carregou = useRef(false);
  const atual = useRef(task.id);
  atual.current = task.id;

  const carregar = useCallback(async () => {
    const taskId = task.id;
    const { data, error } = await supabase
      .from('task_area_entregas')
      .select('*, autor:app_users!task_area_entregas_feito_por_fkey(full_name)')
      .eq('task_id', taskId);
    if (atual.current !== taskId) return;
    if (error) {
      if (!semTabelaDeEntregas(error)) toast.error('Não consegui carregar as entregas por área.');
      // Falha numa releitura não some com a seção que já está aberta.
      if (!carregou.current) setIndisponivel(true);
      return;
    }
    const doBanco = ordenarLinhas((data as Linha[]) || []);
    carregou.current = true;
    setIndisponivel(false);
    setLinhas(doBanco);
    atualizarProgresso(taskId, doBanco);
  }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregou.current = false; setLinhas(null); setIndisponivel(false); carregar(); }, [carregar]);

  useEffect(() => {
    if (!mostrar) return;
    lista.current?.querySelector(`[data-linha="${mostrar}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setMostrar(null);
  }, [mostrar]);

  const conferirEtapa = async () => {
    const taskId = task.id;
    const antes = task.status;
    const { data } = await supabase.from('project_tasks').select('status').eq('id', taskId).maybeSingle();
    const status = (data as { status: string } | null)?.status;
    if (!status || status === antes || atual.current !== taskId) return;
    onEtapa(status);
    if (status === 'revisao_interna') toast.success('Todas as partes entregues: a tarefa foi para Revisão interna.');
  };

  /**
   * Mostra a mudança na hora, grava, relê as linhas (o carimbo vem do banco) e, se pode ter fechado
   * o checklist, a etapa. Se a gravação falhar, a tela volta ao que era.
   */
  const gravar = async (
    acao: () => PromiseLike<{ error: unknown }>,
    erro: string,
    { podeAvancar = false, naTela, novas = [] }: { podeAvancar?: boolean; naTela?: (l: Linha[]) => Linha[]; novas?: string[] } = {},
  ) => {
    if (emCurso.current) return;
    emCurso.current = true;
    const antes = linhas;
    setOcupado(true);
    setChegando(novas);
    if (naTela) setLinhas(prev => naTela(prev ?? []));
    try {
      const { error } = await acao();
      if (error) { toast.error(erro); setLinhas(antes); }
      await carregar();
      if (!error && podeAvancar) await conferirEtapa();
    } finally {
      emCurso.current = false;
      setOcupado(false);
      setChegando([]);
    }
  };

  const tabela = () => supabase.from('task_area_entregas');

  /** As linhas aparecem antes de o banco responder: o id nasce aqui e é o mesmo que vai gravado. */
  const incluir = (dados: LinhaNova[], erro: string) => {
    const gravadas = dados.map(d => ({ ...d, id: crypto.randomUUID(), task_id: task.id }));
    const agora = new Date().toISOString();
    const novas: Linha[] = gravadas.map(g => ({ ...g, area: null, feito: false, feito_por: null, feito_em: null, created_at: agora }));
    // Na tela estreita a linha nova pode nascer fora do que está visível.
    if (novas.length === 1) setMostrar(novas[0].id);
    return gravar(() => tabela().insert(gravadas), erro, {
      naTela: prev => ordenarLinhas([...prev, ...novas]),
      novas: novas.map(n => n.id),
    });
  };

  const criar = () => incluir(linhasIniciais(task, colaboradores), 'Não consegui criar o checklist.');

  const adicionar = () => {
    if (!linhas || emCurso.current) return;
    const emBranco = linhaRepetida(linhas, LINHA_EM_BRANCO);
    if (emBranco) { toast.warning(avisoDeRepetida(LINHA_EM_BRANCO)); setMostrar(emBranco.id); return; }
    return incluir([{ responsavel_id: null, responsavel_freela_id: null, ordem: proximaOrdem(linhas) }], 'Não consegui adicionar a linha.');
  };

  const marcar = (l: Linha) => gravar(
    () => tabela().update({ feito: !l.feito }).eq('id', l.id),
    'Não consegui salvar a marcação.',
    { podeAvancar: !l.feito, naTela: prev => prev.map(x => x.id === l.id ? { ...x, feito: !l.feito, feito_em: null, feito_por: null, autor: null } : x) },
  );

  const editar = (l: Linha, mudanca: Partial<Combinacao>) => {
    const depois: Combinacao = { area: l.area, responsavel_id: l.responsavel_id, responsavel_freela_id: l.responsavel_freela_id, ...mudanca };
    if (mesmaCombinacao(l, depois)) return;
    const repetida = linhaRepetida(linhas ?? [], depois, l.id);
    if (repetida) { toast.warning(avisoDeRepetida(depois)); setMostrar(repetida.id); return; }
    return gravar(
      () => tabela().update(mudanca).eq('id', l.id),
      'Não consegui salvar a linha.',
      { naTela: prev => prev.map(x => x.id === l.id ? { ...x, ...mudanca } : x) },
    );
  };

  const tirar = async (l: Linha) => {
    const fecha = tirarCompleta(linhas ?? [], l.id) && ['na_fila', 'roteiro', 'captacao', 'em_progresso'].includes(task.status);
    if (fecha && !await confirm({ title: 'Tirar a linha', message: 'As outras partes já estão entregues. Tirando esta linha, a tarefa vai para Revisão interna.', confirmLabel: 'Tirar' })) return;
    if (l.feito && !await confirm({ title: 'Tirar a linha', message: 'Esta parte já foi marcada como entregue. O registro de quem marcou e quando se perde.', confirmLabel: 'Tirar', danger: true })) return;
    return gravar(() => tabela().delete().eq('id', l.id), 'Não consegui tirar a linha.', { podeAvancar: !l.feito });
  };

  if (indisponivel || linhas === null) return null;

  if (linhas.length === 0) {
    if (!canManage) return null;
    return (
      <div className="space-y-1.5">
        <span className="text-[9px] font-black uppercase text-lumos-text-secondary tracking-wider block">Entregas por área</span>
        <button type="button" onClick={criar} disabled={ocupado}
          className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-lumos-text-secondary/40 px-3 py-1.5 text-[10px] font-bold text-lumos-text-secondary hover:text-lumos-yellow hover:border-lumos-yellow disabled:opacity-50">
          <ListChecks className="w-3.5 h-3.5" /> Criar checklist por área
        </button>
      </div>
    );
  }

  const p = progressoDe(linhas);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-[9px] font-black uppercase text-lumos-text-secondary tracking-wider">Entregas por área</span>
        <span className={clsx('text-[10px] font-black tabular-nums', p.feitas === p.total ? 'text-green-500' : 'text-lumos-text-primary')}>{p.feitas}/{p.total}</span>
        <div className="flex-1 h-1 rounded-full bg-lumos-border overflow-hidden max-w-[140px]">
          <div className={clsx('h-full transition-all', p.feitas === p.total ? 'bg-green-500' : 'bg-lumos-yellow')} style={{ width: `${(p.feitas / p.total) * 100}%` }} />
        </div>
      </div>

      <ul ref={lista} className="rounded-lumos border border-lumos-border/60 divide-y divide-lumos-border/40">
        {linhas.map(l => {
          const responsavel: AssigneeValue = l.responsavel_id ? { type: 'user', id: l.responsavel_id }
            : l.responsavel_freela_id ? { type: 'freela', id: l.responsavel_freela_id } : null;
          const autor = l.autor?.full_name || users.find(u => u.id === l.feito_por)?.full_name;
          return (
            <li key={l.id} data-linha={l.id} className={clsx('flex items-start gap-2.5 px-2.5 py-2', chegando.includes(l.id) && 'opacity-60')}>
              <button type="button" role="checkbox" aria-checked={l.feito} disabled={ocupado} onClick={() => marcar(l)}
                title={l.feito ? 'Desmarcar' : 'Marcar como entregue'}
                className={clsx('mt-1 w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors disabled:opacity-60',
                  l.feito ? 'bg-green-500 border-green-500 text-white' : 'border-lumos-text-secondary/60 bg-lumos-surface text-transparent hover:border-green-500 hover:text-green-500')}>
                <Check className="w-3.5 h-3.5" />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                  <Select
                    value={l.area ?? ''}
                    disabled={!canManage || ocupado}
                    ariaLabel="Área"
                    placeholder="Escolher a área"
                    onChange={v => editar(l, { area: (v || null) as AreaId | null })}
                    options={AREAS.map(a => ({ value: a.id, label: a.nome }))}
                    className={clsx('!min-w-0 w-full sm:w-40 border border-lumos-border/40 rounded px-2 py-1.5 text-[11px] font-bold', l.area ? 'text-lumos-text-primary' : 'text-lumos-text-secondary')}
                  />
                  <div className="min-w-0 sm:flex-1 border border-lumos-border/40 rounded px-2 py-1">
                    <AssigneePicker
                      value={responsavel}
                      disabled={!canManage || ocupado}
                      onChange={v => editar(l, { responsavel_id: v?.type === 'user' ? v.id : null, responsavel_freela_id: v?.type === 'freela' ? v.id : null })}
                      users={users}
                      freelancers={freelancers}
                      onQuickAddFreela={onQuickAddFreela}
                      className="text-[11px] font-medium text-lumos-text-primary py-0.5"
                    />
                  </div>
                </div>
                {l.feito && l.feito_em && (
                  <p className="mt-1 text-[10px] font-semibold text-green-500">Entregue · marcado por {autor || 'alguém da equipe'} · {quando(l.feito_em)}</p>
                )}
              </div>
              {canManage && (
                <button type="button" onClick={() => tirar(l)} disabled={ocupado} title="Tirar a linha"
                  className="mt-1 p-1 rounded text-lumos-text-secondary hover:text-red-400 flex-shrink-0 disabled:opacity-50">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {canManage && (
        <button type="button" onClick={adicionar} disabled={ocupado} aria-busy={ocupado}
          className="inline-flex items-center gap-1 py-1 text-[10px] font-bold text-lumos-text-secondary hover:text-lumos-yellow disabled:opacity-60 disabled:cursor-wait disabled:hover:text-lumos-text-secondary">
          {ocupado ? <><Loader2 className="w-3 h-3 animate-spin" /> Salvando…</> : <><Plus className="w-3 h-3" /> Adicionar linha</>}
        </button>
      )}
      {dialog}
    </div>
  );
}
