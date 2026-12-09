import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import {
  camposAlteradosPessoais, contarAbertas, cortesDaLimpeza, semTabelaDePendenciasPessoais, vencidasParaApagar,
  type CamposPessoais, type PendenciaBase, type PendenciaPessoal,
} from '@/lib/sociosTodos';

/**
 * "Minhas pendências": a lista pessoal de quem não é sócio. Um estado só, compartilhado entre a Home e o
 * número no menu. A tabela é 100% privada (RLS: só o dono, só se estiver ativo); aqui não há filtro de quem vê.
 * Só carrega quando `ativo` é verdadeiro (quem é sócio nunca chega a consultar a tabela).
 */

interface Estado {
  dono: string | null;                 // app_users.id de quem está logado
  itens: PendenciaPessoal[] | null;    // null = ainda não carregou
  falhou: boolean;
  indisponivel: boolean;               // tabela ainda não existe no banco: nada é desenhado
}

const VAZIO: Estado = { dono: null, itens: null, falhou: false, indisponivel: false };

let estado: Estado = VAZIO;
const ouvintes = new Set<() => void>();
let carga: { dono: string; promessa: Promise<void> } | null = null;
let ultimaCarga = 0;
let versao = 0;          // muda a cada gravação: uma leitura que começou antes dela é descartada

function definir(parcial: Partial<Estado>) {
  estado = { ...estado, ...parcial };
  ouvintes.forEach(o => o());
}

/**
 * Concluída de dia anterior (Arquivo) com 14 dias ou mais desde a CRIAÇÃO é apagada de vez, ao carregar a lista.
 * O banco confere os cortes de novo: item aberto (ou reaberto no meio tempo) e item concluído hoje nunca entram.
 */
async function apagarVencidas(dono: string) {
  const agora = new Date();
  const ids = vencidasParaApagar(estado.itens || [], agora).map(p => p.id);
  if (!ids.length) return;
  const { criadasAntesDe, concluidasAntesDe } = cortesDaLimpeza(agora);
  const { data, error } = await supabase.from('pendencias_pessoais').delete()
    .in('id', ids)
    .not('concluido_em', 'is', null)
    .lt('concluido_em', concluidasAntesDe)
    .lt('created_at', criadasAntesDe)
    .select('id');
  if (error || estado.dono !== dono) return;
  const apagados = new Set((data || []).map(r => (r as { id: string }).id));
  if (apagados.size) definir({ itens: (estado.itens || []).filter(p => !apagados.has(p.id)) });
}

async function ler(dono: string): Promise<void> {
  const v = versao;
  const r = await supabase.from('pendencias_pessoais').select('*');
  if (estado.dono !== dono) return;
  if (r.error) {
    if (semTabelaDePendenciasPessoais(r.error)) definir({ indisponivel: true, falhou: false });
    else definir({ falhou: true });
    return;
  }
  if (v !== versao) { await ler(dono); return; }
  definir({ itens: (r.data || []) as PendenciaPessoal[], falhou: false, indisponivel: false });
  void apagarVencidas(dono);
}

function recarregar(): Promise<void> {
  const dono = estado.dono;
  if (!dono) return Promise.resolve();
  if (carga?.dono === dono) return carga.promessa;
  ultimaCarga = Date.now();
  const promessa = ler(dono)
    .catch(() => { if (estado.dono === dono) definir({ falhou: true }); })
    .finally(() => { if (carga?.promessa === promessa) carga = null; });
  carga = { dono, promessa };
  return promessa;
}

function assumir(dono: string) {
  if (estado.dono === dono) return;
  definir({ ...VAZIO, dono });
  void recarregar();
}

// A mesma pessoa pode mexer pelo celular: ao voltar para a aba, rebusca (no máximo a cada 15 s).
export function recarregarPessoaisSeAntiga() {
  if (estado.indisponivel || Date.now() - ultimaCarga <= 15_000) return;
  void recarregar();
}

function aoVoltar() {
  if (document.visibilityState === 'visible') recarregarPessoaisSeAntiga();
}

function assinar(ouvinte: () => void) {
  if (!ouvintes.size) {
    window.addEventListener('focus', aoVoltar);
    document.addEventListener('visibilitychange', aoVoltar);
  }
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
    if (!ouvintes.size) {
      window.removeEventListener('focus', aoVoltar);
      document.removeEventListener('visibilitychange', aoVoltar);
    }
  };
}

const trocar = (id: string, novo: PendenciaPessoal) =>
  definir({ itens: (estado.itens || []).map(p => (p.id === id ? novo : p)) });

/** Muda na tela na hora; se o banco recusar (ou o item não existir mais), desfaz e rebusca. */
async function mudar(id: string, campos: Partial<PendenciaBase>): Promise<boolean> {
  const antes = estado.itens?.find(p => p.id === id);
  if (!antes) return false;
  versao++;
  trocar(id, { ...antes, ...campos });
  const { data, error } = await supabase.from('pendencias_pessoais').update(campos).eq('id', id).select('*').single();
  versao++;
  if (error || !data) {
    trocar(id, antes);
    void recarregar();
    return false;
  }
  trocar(id, data as PendenciaPessoal);
  return true;
}

/** O dono vem do padrão da coluna no banco (a linha ativa do app_users de quem está logado), não do cliente. */
async function adicionar(nova: CamposPessoais): Promise<boolean> {
  versao++;
  const { data, error } = await supabase.from('pendencias_pessoais')
    .insert({ ...nova, titulo: nova.titulo.trim() })
    .select('*').single();
  versao++;
  if (error || !data) return false;
  definir({ itens: [...(estado.itens || []), data as PendenciaPessoal] });
  return true;
}

async function excluir(id: string): Promise<boolean> {
  versao++;
  const { error } = await supabase.from('pendencias_pessoais').delete().eq('id', id);
  versao++;
  if (error) return false;
  definir({ itens: (estado.itens || []).filter(p => p.id !== id) });
  return true;
}

const concluir = (id: string, feito: boolean) => mudar(id, { concluido_em: feito ? new Date().toISOString() : null });

/** Salvar da janela de edição. `original` é o item como foi aberto. */
async function editar(original: PendenciaBase, novo: CamposPessoais): Promise<boolean> {
  const campos = camposAlteradosPessoais(original, novo);
  return Object.keys(campos).length ? mudar(original.id, campos) : true;
}

export function usePendenciasPessoais(ativo: boolean) {
  const { profile } = useAuth();
  const dono = ativo && profile?.status === 'ativo' ? profile.id : null;
  const atual = useSyncExternalStore(assinar, () => estado);
  useEffect(() => { if (dono) assumir(dono); }, [dono]);
  // Enquanto o estado é de outra pessoa (troca de conta) ou a lista não vale para quem está logado, nada aparece.
  const meu = dono && atual.dono === dono ? atual : VAZIO;
  return { ...meu, adicionar, concluir, editar, excluir, recarregar };
}

/** Número de pendências pessoais abertas (0 enquanto não carregou ou se a lista não vale para a pessoa). */
export function contarPessoaisAbertas(itens: PendenciaPessoal[] | null): number {
  return itens ? contarAbertas(itens) : 0;
}
