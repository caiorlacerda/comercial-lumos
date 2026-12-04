/**
 * Progresso "X/N" do checklist das tarefas mostradas na tela. Cada cartão pede o seu; os pedidos
 * saem juntos numa busca só e ficam guardados para as outras telas.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { progressoPorTarefa, semTabelaDeEntregas, type Progresso } from '@/lib/entregasPorArea';

const VALIDADE_MS = 15_000;
const LOTE = 150;

const dados = new Map<string, Progresso | null>();   // null = tarefa sem checklist
const buscadoEm = new Map<string, number>();
const naTela = new Map<string, number>();            // quantos cartões estão mostrando cada tarefa
const fila = new Set<string>();
const ouvintes = new Set<() => void>();
let agendado = false;
let semTabela = false;
let escutandoFoco = false;

const avisar = () => ouvintes.forEach(f => f());
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };

function guardar(id: string, p: Progresso | undefined) {
  const antes = dados.get(id);
  const depois = p && p.total > 0 ? p : null;
  // Mantém o mesmo objeto quando nada mudou, para a tela não redesenhar à toa.
  if (antes !== undefined && antes?.feitas === depois?.feitas && antes?.total === depois?.total) return;
  dados.set(id, depois);
}

async function buscar() {
  agendado = false;
  const ids = [...fila];
  fila.clear();
  for (let i = 0; i < ids.length && !semTabela; i += LOTE) {
    const lote = ids.slice(i, i + LOTE);
    const { data, error } = await supabase.from('task_area_entregas').select('task_id, feito').in('task_id', lote);
    if (error) {
      if (semTabelaDeEntregas(error)) semTabela = true;
      else lote.forEach(id => buscadoEm.delete(id));
      continue;
    }
    const mapa = progressoPorTarefa((data as { task_id: string; feito: boolean }[]) || []);
    lote.forEach(id => guardar(id, mapa[id]));
    avisar();
  }
}

function pedir(id: string, forcar = false) {
  if (semTabela || (!forcar && Date.now() - (buscadoEm.get(id) ?? 0) < VALIDADE_MS)) return;
  buscadoEm.set(id, Date.now());
  fila.add(id);
  if (!agendado) { agendado = true; setTimeout(buscar, 30); }
}

/** Quem marcou foi outra pessoa: ao voltar para a aba, o que está na tela é buscado de novo. */
function escutarFoco() {
  if (escutandoFoco || typeof window === 'undefined') return;
  escutandoFoco = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') naTela.forEach((_, id) => pedir(id));
  });
}

/** A seção da tarefa já tem as linhas em mãos: atualiza o contador na hora. */
export function atualizarProgresso(taskId: string, linhas: { feito: boolean }[]) {
  buscadoEm.set(taskId, Date.now());
  guardar(taskId, { feitas: linhas.filter(l => l.feito).length, total: linhas.length });
  avisar();
}

export function useProgressoDoChecklist(taskId: string | null | undefined): Progresso | null {
  const ler = useCallback(() => (taskId ? dados.get(taskId) ?? null : null), [taskId]);
  useEffect(() => {
    if (!taskId) return;
    escutarFoco();
    naTela.set(taskId, (naTela.get(taskId) ?? 0) + 1);
    pedir(taskId);
    return () => {
      const n = (naTela.get(taskId) ?? 1) - 1;
      if (n > 0) naTela.set(taskId, n); else naTela.delete(taskId);
    };
  }, [taskId]);
  return useSyncExternalStore(assinar, ler, ler);
}
