import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { contarPessoaisAbertas, usePendenciasPessoais } from '@/hooks/usePendenciasPessoais';
import {
  camposAlterados, camposAoMover, contarAbertas, cortesDaLimpeza, pendenciasDaHome, vencidasParaApagar,
  type Apelido, type CamposEditaveis, type Pendencia, type Responsavel,
} from '@/lib/sociosTodos';

/**
 * Pendências Caio & Vini: um estado só, compartilhado entre o quadro da Home e o número no menu.
 * Quem não está em socios_todo_acesso recebe lista vazia do banco (RLS) e não vê nada na tela.
 */

interface Estado {
  dono: string | null;                      // app_users.id de quem está logado
  acesso: 'verificando' | 'nao' | 'sim';
  eu: Apelido | null;
  socios: Record<string, Apelido>;          // app_users.id → apelido
  itens: Pendencia[] | null;                // null = ainda não carregou
  falhou: boolean;
}

const VAZIO: Estado = { dono: null, acesso: 'verificando', eu: null, socios: {}, itens: null, falhou: false };

let estado: Estado = VAZIO;
const ouvintes = new Set<() => void>();
let carga: { dono: string; promessa: Promise<void> } | null = null;
let ultimaCarga = 0;
let versao = 0;          // muda a cada gravação: uma leitura que começou antes dela é descartada

function definir(parcial: Partial<Estado>) {
  estado = { ...estado, ...parcial };
  ouvintes.forEach(o => o());
}

async function ler(dono: string): Promise<void> {
  const v = versao;
  const acesso = await supabase.from('socios_todo_acesso').select('user_id, apelido');
  if (estado.dono !== dono) return;
  if (acesso.error) { definir({ falhou: true }); return; }   // sem resposta não muda quem vê

  const linhas = (acesso.data || []) as { user_id: string; apelido: Apelido }[];
  const minha = linhas.find(l => l.user_id === dono);
  if (!minha) { definir({ acesso: 'nao', eu: null, socios: {}, itens: null, falhou: false }); return; }

  const socios = Object.fromEntries(linhas.map(l => [l.user_id, l.apelido]));
  const itens = await supabase.from('socios_todos').select('*');
  if (estado.dono !== dono) return;
  if (itens.error) { definir({ acesso: 'sim', eu: minha.apelido, socios, falhou: true }); return; }
  if (v !== versao) { await ler(dono); return; }
  definir({ acesso: 'sim', eu: minha.apelido, socios, itens: (itens.data || []) as Pendencia[], falhou: false });
  void apagarVencidas(dono);
}

/**
 * Concluída de dia anterior (Arquivo) com mais de 14 dias desde a CRIAÇÃO é apagada de vez. Roda quando um dos
 * sócios abre o quadro, sem job no banco. O banco confere os cortes de novo: item aberto (ou reaberto no meio
 * tempo) e item concluído hoje nunca entram.
 */
async function apagarVencidas(dono: string) {
  const agora = new Date();
  const ids = vencidasParaApagar(estado.itens || [], agora).map(p => p.id);
  if (!ids.length) return;
  const { criadasAntesDe, concluidasAntesDe } = cortesDaLimpeza(agora);
  const { data, error } = await supabase.from('socios_todos').delete()
    .in('id', ids)
    .not('concluido_em', 'is', null)
    .lt('concluido_em', concluidasAntesDe)
    .lt('created_at', criadasAntesDe)
    .select('id');
  if (error || estado.dono !== dono) return;
  const apagados = new Set((data || []).map(r => (r as { id: string }).id));
  if (apagados.size) definir({ itens: (estado.itens || []).filter(p => !apagados.has(p.id)) });
}

function recarregarPendencias(): Promise<void> {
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
  void recarregarPendencias();
}

// O outro sócio mexe no mesmo quadro: ao voltar para a aba ou à Home, rebusca (no máximo a cada 15 s).
export function recarregarSeAntiga() {
  if (estado.acesso === 'nao' || Date.now() - ultimaCarga <= 15_000) return;
  void recarregarPendencias();
}

function aoVoltar() {
  if (document.visibilityState === 'visible') recarregarSeAntiga();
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

const trocar = (id: string, novo: Pendencia) =>
  definir({ itens: (estado.itens || []).map(p => (p.id === id ? novo : p)) });

/** Muda na tela na hora; se o banco recusar (ou o item não existir mais), desfaz e rebusca. */
async function mudar(id: string, campos: Partial<Pendencia>): Promise<boolean> {
  const antes = estado.itens?.find(p => p.id === id);
  if (!antes) return false;
  versao++;
  trocar(id, { ...antes, ...campos });
  const { data, error } = await supabase.from('socios_todos').update(campos).eq('id', id).select('*').single();
  versao++;
  if (error || !data) {
    trocar(id, antes);
    void recarregarPendencias();
    return false;
  }
  trocar(id, data as Pendencia);
  return true;
}

async function adicionar(nova: CamposEditaveis): Promise<boolean> {
  versao++;
  const { data, error } = await supabase.from('socios_todos')
    .insert({ ...nova, titulo: nova.titulo.trim(), criado_por: estado.dono })
    .select('*').single();
  versao++;
  if (error || !data) return false;
  definir({ itens: [...(estado.itens || []), data as Pendencia] });
  return true;
}

async function excluir(id: string): Promise<boolean> {
  versao++;
  const { error } = await supabase.from('socios_todos').delete().eq('id', id);
  versao++;
  if (error) return false;
  definir({ itens: (estado.itens || []).filter(p => p.id !== id) });
  return true;
}

const concluir = (id: string, feito: boolean) =>
  mudar(id, { concluido_em: feito ? new Date().toISOString() : null, concluido_por: feito ? estado.dono : null });

/** Arrastar (ou "Mover para…"): troca o responsável. */
async function mover(id: string, destino: Responsavel): Promise<boolean> {
  const item = estado.itens?.find(p => p.id === id);
  if (!item || !estado.eu) return false;
  const campos = camposAoMover(item, destino, estado.eu, estado.dono);
  return campos ? mudar(id, campos) : true;
}

/** Salvar da janela de edição. `original` é o item como foi aberto: o que o outro mudou nesse meio-tempo não é desfeito. */
async function editar(original: Pendencia, novo: CamposEditaveis): Promise<boolean> {
  if (!estado.eu) return false;
  const campos = camposAlterados(original, novo, estado.eu, estado.dono);
  return Object.keys(campos).length ? mudar(original.id, campos) : true;
}

export function useSociosTodos() {
  const { profile } = useAuth();
  const dono = profile?.id ?? null;
  const atual = useSyncExternalStore(assinar, () => estado);
  useEffect(() => { if (dono) assumir(dono); }, [dono]);
  // Enquanto o estado é de outra pessoa (troca de conta), nada aparece.
  const meu = dono && atual.dono === dono ? atual : VAZIO;
  return { ...meu, adicionar, concluir, mover, editar, excluir, recarregar: recarregarPendencias };
}

/**
 * Número de pendências abertas para o menu (badge de "Início"). Sócios: as abertas do quadro dos sócios.
 * Os demais membros ativos: as abertas da lista pessoal. 0 enquanto a checagem de acesso não termina.
 */
export function usePendenciasAbertas(): number {
  const { acesso, itens } = useSociosTodos();
  const { profile } = useAuth();
  const qual = pendenciasDaHome(acesso, profile?.status);
  const pessoais = usePendenciasPessoais(qual === 'pessoais');
  if (qual === 'socios') return itens ? contarAbertas(itens) : 0;
  return qual === 'pessoais' ? contarPessoaisAbertas(pessoais.itens) : 0;
}
