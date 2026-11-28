import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { analisarLinkDeDrive, ondeOLinkJaEstaEmUso, pastaGeralAutomatica, semTabelaDeBrutos, type DiariaDoBruto } from '@/lib/bruto';
import { nomeDaPastaDoBruto } from '../../../../supabase/functions/drive-bruto/nome';

export interface Bruto {
  id: string; project_id: string; diaria_id: string | null; nome: string; url: string; drive_folder_id: string;
  origem: 'link' | 'pasta_criada'; created_at: string; updated_at: string;
  autor?: { full_name: string } | null; editor?: { full_name: string } | null;
}
interface ProjetoNoDrive { drive_folder_id?: string | null; drive_layout?: string | null; drive_pastas?: unknown }

/** Avisa as outras partes da tela (topo do projeto, tarefa, diária) que um link mudou. */
const EVENTO = 'lumos:brutos';

/** Tudo sobre o bruto de um projeto: pasta geral, links por diária e as ações. */
export function useBrutos(projectId: string | null) {
  const { profile } = useAuth();
  const toast = useToast();
  const [carregando, setCarregando] = useState(true);
  /** false = a migration 2026112801 ainda não rodou: sem links por diária. */
  const [comTabela, setComTabela] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const [brutos, setBrutos] = useState<Bruto[]>([]);
  const [diarias, setDiarias] = useState<DiariaDoBruto[]>([]);
  const [projeto, setProjeto] = useState<ProjetoNoDrive | null>(null);
  const carga = useRef(0);

  const carregar = useCallback(async () => {
    if (!projectId) return;
    const vez = ++carga.current;
    const buscarProjeto = async () => {
      const completo = await supabase.from('projects').select('drive_folder_id, drive_layout, drive_pastas').eq('id', projectId).maybeSingle();
      return completo.error ? await supabase.from('projects').select('drive_folder_id').eq('id', projectId).maybeSingle() : completo;
    };
    const [p, d, b] = await Promise.all([
      buscarProjeto(),
      supabase.from('project_diarias').select('id, nome, data, local').eq('project_id', projectId).order('data', { ascending: true }),
      supabase.from('project_brutos').select('*, autor:app_users!created_by(full_name), editor:app_users!updated_by(full_name)').eq('project_id', projectId).order('created_at', { ascending: true }),
    ]);
    if (vez !== carga.current) return;   // resposta de um projeto que já não está na tela
    setProjeto((p.data as ProjetoNoDrive) || null);
    setDiarias((d.data as DiariaDoBruto[]) || []);
    if (b.error) {
      setBrutos([]);
      setComTabela(false);
      setFalhou(!semTabelaDeBrutos(b.error));
    } else {
      setBrutos((b.data as unknown as Bruto[]) || []);
      setComTabela(true);
      setFalhou(false);
    }
    setCarregando(false);
  }, [projectId]);

  useEffect(() => { setCarregando(true); setBrutos([]); setDiarias([]); setProjeto(null); setComTabela(false); void carregar(); }, [carregar]);
  useEffect(() => {
    const aoMudar = () => { void carregar(); };
    window.addEventListener(EVENTO, aoMudar);
    return () => window.removeEventListener(EVENTO, aoMudar);
  }, [carregar]);
  useRealtimeRefetch(['project_brutos', 'project_diarias'], () => { void carregar(); }, { enabled: !!projectId });

  const avisarMudanca = () => window.dispatchEvent(new Event(EVENTO));
  const geralAutomatica = pastaGeralAutomatica(projeto);
  const porDiaria = new Map(brutos.filter(x => x.diaria_id).map(x => [x.diaria_id as string, x]));
  const outros = brutos.filter(x => !x.diaria_id);

  /** Grava (ou troca) um link. `diaria` null = outro bruto do projeto. true = gravou. */
  const salvarLink = async (alvo: { diaria: DiariaDoBruto | null; atual?: Bruto | null; nome?: string }, texto: string): Promise<boolean> => {
    const link = analisarLinkDeDrive(texto);
    if (!link.ok) { toast.error(link.motivo); return false; }
    const emUso = ondeOLinkJaEstaEmUso(link.folderId, brutos, geralAutomatica, alvo.atual?.id);
    if (emUso && !confirm(`Essa pasta já está ${emUso}.\n\nQuer usar o mesmo link mesmo assim?`)) return false;
    const campos = { url: link.url, drive_folder_id: link.folderId, origem: 'link', updated_by: profile?.id ?? null };
    const nome = (alvo.diaria?.nome || alvo.nome || alvo.atual?.nome || 'Bruto do projeto').trim();
    const res = alvo.atual
      ? await supabase.from('project_brutos').update({ ...campos, nome, updated_at: new Date().toISOString() }).eq('id', alvo.atual.id).select('id')
      : await supabase.from('project_brutos').insert({ ...campos, nome, project_id: projectId, diaria_id: alvo.diaria?.id ?? null, created_by: profile?.id ?? null }).select('id');
    if (res.error || !res.data?.length) {
      toast.error(res.error?.code === '23505'
        ? 'Alguém acabou de registrar o bruto desta diária. Atualizei a tela: confira antes de trocar.'
        : `Não foi possível salvar o link${res.error ? `: ${res.error.message}` : '.'}`);
      avisarMudanca();
      return false;
    }
    toast.success('Link do bruto salvo ✓');
    avisarMudanca();
    return true;
  };

  const remover = async (b: Bruto) => {
    if (!confirm(`Tirar o link do bruto “${b.nome}” do app?\n\nA pasta e os arquivos continuam no Drive.`)) return;
    const { data, error } = await supabase.from('project_brutos').delete().eq('id', b.id).select('id');
    if (error || !data?.length) toast.error('Não foi possível tirar o link.');
    avisarMudanca();
  };

  /** Pede à edge function para criar a pasta da diária dentro da 01_Bruto. */
  const criarPasta = async (diaria: DiariaDoBruto): Promise<void> => {
    const nome = nomeDaPastaDoBruto(diaria);
    if (!confirm(`Criar no Drive, dentro da 01_Bruto deste projeto, a pasta:\n\n${nome}`)) return;
    const { data, error } = await supabase.functions.invoke('drive-bruto', { body: { diaria_id: diaria.id } });
    if (error) {
      // Quando a função responde com erro, o motivo vem no corpo; sem resposta, ela provavelmente não foi publicada.
      const resposta = (error as { context?: Response }).context;
      const corpo = resposta && typeof resposta.json === 'function' ? await resposta.json().catch(() => null) : null;
      toast.error(corpo?.error || 'A criação automática não respondeu (ela ainda não foi publicada?). Crie a pasta no Drive e use “Adicionar link”.');
    } else if ((data as { ok?: boolean })?.ok) {
      toast.success((data as { criada?: boolean }).criada ? 'Pasta do bruto criada no Drive ✓' : 'A pasta já existia: link registrado ✓');
    } else {
      toast.error((data as { error?: string })?.error || 'Não foi possível criar a pasta.');
    }
    avisarMudanca();
  };

  return { carregando, comTabela, falhou, brutos, porDiaria, outros, diarias, projeto, geralAutomatica, salvarLink, remover, criarPasta };
}

export type BrutosDoProjeto = ReturnType<typeof useBrutos>;
