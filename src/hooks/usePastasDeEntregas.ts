import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { ordenarPastas, semTabelaDePastas, type PastaDeEntregas } from '@/lib/pastasDeEntregas';

/**
 * Pastas da aba Entregas de um projeto. Só organização no app: não mexe nos vídeos nem no Drive,
 * e o banco só deixa a equipe ler ou escrever.
 */
export function usePastasDeEntregas(projectId: string) {
  const [pastas, setPastas] = useState<PastaDeEntregas[]>([]);
  /** Grupo de versões → pasta. Entrega fora do mapa está solta. */
  const [pastaDe, setPastaDe] = useState<Record<string, string>>({});
  /** Falso enquanto não carregou, ou se o banco ainda não tem as tabelas: a aba fica sem pastas. */
  const [disponivel, setDisponivel] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const atual = useRef(projectId);
  atual.current = projectId;

  const carregar = useCallback(async () => {
    const id = projectId;
    const { data, error } = await supabase.from('project_delivery_folders')
      .select('id, project_id, nome, created_at').eq('project_id', id);
    if (atual.current !== id) return;
    if (error) { if (!semTabelaDePastas(error)) setFalhou(true); return; }
    const lista = ordenarPastas((data as PastaDeEntregas[]) || []);
    const mapa: Record<string, string> = {};
    if (lista.length) {
      const pastaIds = lista.map(p => p.id);
      // Em páginas de 1000: é o teto de linhas por resposta.
      for (let de = 0; ; de += 1000) {
        const r = await supabase.from('project_delivery_folder_items')
          .select('group_id, folder_id').in('folder_id', pastaIds).order('group_id').range(de, de + 999);
        if (atual.current !== id) return;
        if (r.error) { setFalhou(true); return; }
        for (const i of (r.data as { group_id: string; folder_id: string }[]) || []) mapa[i.group_id] = i.folder_id;
        if ((r.data?.length || 0) < 1000) break;
      }
    }
    setPastas(lista);
    setPastaDe(mapa);
    setDisponivel(true);
    setFalhou(false);
  }, [projectId]);

  useEffect(() => {
    setPastas([]); setPastaDe({}); setDisponivel(false); setFalhou(false);
    carregar();
    // Outra pessoa pode ter organizado enquanto a aba estava em segundo plano.
    const voltar = () => { if (document.visibilityState === 'visible') carregar(); };
    document.addEventListener('visibilitychange', voltar);
    return () => document.removeEventListener('visibilitychange', voltar);
  }, [carregar]);

  const criar = useCallback(async (nome: string, autor?: string | null): Promise<PastaDeEntregas | null> => {
    const { data, error } = await supabase.from('project_delivery_folders')
      .insert({ project_id: projectId, nome, created_by: autor ?? null })
      .select('id, project_id, nome, created_at').single();
    if (error || !data) return null;
    setPastas(prev => ordenarPastas([...prev, data as PastaDeEntregas]));
    return data as PastaDeEntregas;
  }, [projectId]);

  const renomear = useCallback(async (id: string, nome: string) => {
    const { error } = await supabase.from('project_delivery_folders').update({ nome }).eq('id', id);
    await carregar();
    return !error;
  }, [carregar]);

  /** Apaga a pasta; o banco apaga só os vínculos, e as entregas voltam para fora. */
  const excluir = useCallback(async (id: string) => {
    const { error } = await supabase.from('project_delivery_folders').delete().eq('id', id);
    await carregar();
    return !error;
  }, [carregar]);

  /** `pastaId` nulo tira da pasta. Uma entrega fica em uma pasta só. */
  const mover = useCallback(async (grupos: string[], pastaId: string | null, autor?: string | null) => {
    if (!grupos.length) return true;
    setPastaDe(prev => {
      const n = { ...prev };
      for (const g of grupos) { if (pastaId) n[g] = pastaId; else delete n[g]; }
      return n;
    });
    const { error } = pastaId
      ? await supabase.from('project_delivery_folder_items').upsert(
          grupos.map(g => ({ group_id: g, folder_id: pastaId, added_by: autor ?? null, added_at: new Date().toISOString() })),
          { onConflict: 'group_id' })
      : await supabase.from('project_delivery_folder_items').delete().in('group_id', grupos);
    if (error) await carregar();
    return !error;
  }, [carregar]);

  return { pastas, pastaDe, disponivel, falhou, criar, renomear, excluir, mover };
}
