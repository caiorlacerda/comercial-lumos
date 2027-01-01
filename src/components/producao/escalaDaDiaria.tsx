import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CircleDashed, Search, UserPlus } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { inicial } from '@/lib/iniciais';
import { camposDaConfirmacao, chaveDoNome, conflitosPorPessoa, nomesNosDoisCadastros, semColunaDeConfirmacao, type DiariaDoDia, type VinculoDaEscala } from '@/lib/regrasDaEscala';
import { semBot } from '@/lib/bot';

/**
 * ESCALA DA DIÁRIA — o que os cards e o painel da diária usam em comum: quem está
 * escalado, quem pode ser escalado e a lista de busca para escolher a pessoa.
 */

export interface MembroDiaria {
  id: string;
  diaria_id: string;
  funcao: string | null;
  user: { id: string; full_name: string } | null;
  freela: { id: string; nome: string } | null;
  /** Quando a pessoa foi confirmada nesta diária; vazio = a confirmar. */
  confirmado_em?: string | null;
}

export interface PessoaCatalogo { tipo: 'user' | 'freela'; id: string; nome: string; funcao?: string | null; doProjeto?: boolean }

export const SELECT_DE_MEMBROS = 'id, diaria_id, funcao, user:app_users!user_id(id, full_name), freela:fornecedores(id, nome)';

/**
 * Escala das diárias, com a confirmação quando o banco já tem a coluna. Antes da migration
 * (2026112800), a consulta com a coluna falha: aí busca sem ela e a confirmação fica escondida.
 */
export async function buscarEscala(diariaIds: string[]): Promise<{ membros: MembroDiaria[]; comConfirmacao: boolean; erro: { message: string } | null }> {
  const completa = await supabase.from('diaria_members').select(`${SELECT_DE_MEMBROS}, confirmado_em`).in('diaria_id', diariaIds);
  if (!completa.error) return { membros: (completa.data as unknown as MembroDiaria[]) || [], comConfirmacao: true, erro: null };
  if (!semColunaDeConfirmacao(completa.error)) return { membros: [], comConfirmacao: false, erro: completa.error };
  const simples = await supabase.from('diaria_members').select(SELECT_DE_MEMBROS).in('diaria_id', diariaIds);
  return { membros: (simples.data as unknown as MembroDiaria[]) || [], comConfirmacao: false, erro: simples.error };
}

/** O banco já tem a coluna? (para a diária nova, que ainda não tem escala para consultar) */
export function useConfirmacaoDisponivel() {
  const [disponivel, setDisponivel] = useState(false);
  useEffect(() => {
    let vivo = true;
    supabase.from('diaria_members').select('confirmado_em').limit(1).then(({ error }) => { if (vivo) setDisponivel(!error); });
    return () => { vivo = false; };
  }, []);
  return disponivel;
}

/** Marca ou desmarca uma pessoa. Erro também quando nenhuma linha muda. */
export async function gravarConfirmacao(membroId: string, confirmar: boolean): Promise<boolean> {
  const { data, error } = await supabase.from('diaria_members').update(camposDaConfirmacao(confirmar)).eq('id', membroId).select('id');
  return !error && !!data?.length;
}

/** A data mudou e quem salvou pediu: a equipe inteira da diária volta para “a confirmar”. */
export async function voltarConfirmacoesDaDiaria(diariaId: string): Promise<boolean> {
  const { error } = await supabase.from('diaria_members').update(camposDaConfirmacao(false)).eq('diaria_id', diariaId);
  return !error;
}
export const AVISO_CONFIRMACOES_NAO_VOLTARAM = 'Diária salva, mas as confirmações não voltaram para “a confirmar”. Confira a equipe.';

/** O status de uma pessoa na diária. Um clique alterna. `compacto` = só o ícone (cartões). */
export function SeloDeConfirmacao({ confirmado, nome, onAlternar, compacto }: {
  confirmado: boolean;
  nome: string;
  /** Sem ele, o selo é só leitura. */
  onAlternar?: () => void;
  compacto?: boolean;
}) {
  const rotulo = confirmado ? 'Confirmado' : 'A confirmar';
  const Icone = confirmado ? Check : CircleDashed;
  const classe = clsx(
    'inline-flex items-center justify-center gap-1 rounded-full border font-black flex-shrink-0 transition-colors',
    compacto ? 'w-4 h-4' : 'h-6 px-2 text-[9.5px] uppercase tracking-wide whitespace-nowrap',
    confirmado ? 'border-green-500/50 bg-green-500/15 text-green-600 dark:text-green-400' : 'border-dashed border-amber-500/60 text-amber-600 dark:text-amber-400',
    onAlternar && (confirmado ? 'hover:bg-green-500/25' : 'hover:bg-amber-500/10'),
  );
  const conteudo = <><Icone className="w-3 h-3" />{!compacto && rotulo}</>;
  if (!onAlternar) return <span className={classe} title={rotulo} aria-label={`${nome}: ${rotulo}`} role="img">{conteudo}</span>;
  return (
    <button type="button" onClick={onAlternar} aria-pressed={confirmado} aria-label={`${nome}: ${rotulo}. Clique para ${confirmado ? 'voltar para a confirmar' : 'marcar como confirmado'}`}
      title={confirmado ? 'Confirmado. Clique para voltar para “a confirmar”.' : 'A confirmar. Clique para marcar como confirmado.'} className={classe}>
      {conteudo}
    </button>
  );
}

export const chaveDaPessoa = (p: PessoaCatalogo) => `${p.tipo}:${p.id}`;
export const chaveDoMembro = (m: MembroDiaria) => (m.freela ? `freela:${m.freela.id}` : `user:${m.user?.id}`);
export const nomeDoMembro = (m: MembroDiaria) => m.freela?.nome || m.user?.full_name || '';

export const iniciaisDe = (nome: string) =>
  nome.trim().split(/\s+/).slice(0, 2).map(x => inicial(x).toUpperCase()).join('');

export function AvatarDaPessoa({ nome, fornecedor }: { nome: string; fornecedor: boolean }) {
  return (
    <span className={clsx('w-7 h-7 rounded-full text-[10px] font-black flex items-center justify-center flex-shrink-0',
      fornecedor ? 'bg-lumos-yellow/15 text-lumos-yellow' : 'bg-lumos-text-secondary/15 text-lumos-text-secondary')}>
      {iniciaisDe(nome)}
    </span>
  );
}

/** Quem pode ser escalado: equipe do projeto em destaque, depois fornecedores e o time Lumos. */
export function useCatalogoDeEscala(projectId: string | null) {
  const [catalogo, setCatalogo] = useState<PessoaCatalogo[]>([]);
  useEffect(() => {
    let vivo = true;
    (async () => {
      const [pm, forn, users] = await Promise.all([
        projectId ? supabase.from('project_members').select('user_id, freela_id, funcao').eq('project_id', projectId) : Promise.resolve({ data: [] as any[] }),
        supabase.from('fornecedores').select('id, nome').order('nome'),
        supabase.from('app_users').select('id, full_name, role').eq('status', 'ativo').neq('role', 'freela').order('full_name'),
      ]);
      if (!vivo) return;
      const funcaoDe = new Map<string, string | null>();
      const doProjeto = new Set<string>();
      for (const m of (pm.data as any[]) || []) {
        const k = m.user_id ? `user:${m.user_id}` : `freela:${m.freela_id}`;
        doProjeto.add(k);
        funcaoDe.set(k, m.funcao || null);
      }
      setCatalogo([
        ...(((forn.data as any[]) || []).map(f => ({
          tipo: 'freela' as const, id: f.id, nome: f.nome,
          funcao: funcaoDe.get(`freela:${f.id}`) || null, doProjeto: doProjeto.has(`freela:${f.id}`),
        }))),
        ...(semBot<any>(users.data).map(u => ({
          tipo: 'user' as const, id: u.id, nome: u.full_name,
          funcao: funcaoDe.get(`user:${u.id}`) || null, doProjeto: doProjeto.has(`user:${u.id}`),
        }))),
      ]);
    })();
    return () => { vivo = false; };
  }, [projectId]);
  return catalogo;
}

/** Quem já está escalado em OUTRA diária na mesma data (qualquer projeto): chave da pessoa → onde. */
export function useConflitosDoDia(data: string | null | undefined, diariaId: string | null, projectId: string) {
  const [conflitos, setConflitos] = useState<Map<string, string[]>>(() => new Map());
  useEffect(() => {
    setConflitos(new Map());
    if (!data) return;
    let vivo = true;
    (async () => {
      const dias = await supabase.from('project_diarias').select('id, nome, project_id, projects(name)').eq('data', data);
      const outras: DiariaDoDia[] = (((dias.data as any[]) || []).filter(d => d.id !== diariaId))
        .map(d => ({ id: d.id, nome: d.nome, project_id: d.project_id, projeto: (Array.isArray(d.projects) ? d.projects[0]?.name : d.projects?.name) ?? null }));
      if (!vivo || outras.length === 0) return;
      const escala = await supabase.from('diaria_members').select('diaria_id, user_id, freela_id').in('diaria_id', outras.map(d => d.id));
      if (vivo && !escala.error) setConflitos(conflitosPorPessoa(outras, (escala.data as VinculoDaEscala[]) || [], projectId));
    })();
    return () => { vivo = false; };
  }, [data, diariaId, projectId]);
  return conflitos;
}

/** Aviso (não impede de escalar): a pessoa já está em outra diária no mesmo dia. */
export function AvisoDeConflito({ onde }: { onde?: string[] }) {
  if (!onde?.length) return null;
  return (
    <span className="flex items-start gap-1 text-[10px] font-bold text-amber-500 leading-snug">
      <AlertTriangle className="w-3 h-3 flex-shrink-0 mt-px" />
      <span className="min-w-0 break-words">Já escalado em {onde.join(', ')} neste dia</span>
    </span>
  );
}

/** Diz de que cadastro a pessoa é. Fornecedor chama mais atenção porque agenda cobrança de nota. */
export function SeloDoCadastro({ fornecedor }: { fornecedor: boolean }) {
  return (
    <span className={clsx('inline-block rounded-full border px-1.5 py-px text-[9px] font-black uppercase tracking-wide flex-shrink-0',
      fornecedor ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-400' : 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-400')}>
      {fornecedor ? 'Fornecedor' : 'Time'}
    </span>
  );
}

/** Busca + lista agrupada de quem ainda não está escalado. */
export function ListaDeEscalaveis({ catalogo, jaEscalados, onEscolher, conflitos, alturaMax = 'max-h-72' }: {
  catalogo: PessoaCatalogo[];
  jaEscalados: Set<string>;
  conflitos?: Map<string, string[]>;
  onEscolher: (p: PessoaCatalogo) => void;
  alturaMax?: string;
}) {
  const [busca, setBusca] = useState('');
  const q = busca.trim().toLowerCase();
  // Olha o catálogo inteiro: o aviso continua mesmo depois que o "outro" já foi escalado.
  const repetidos = nomesNosDoisCadastros(catalogo);
  const disponiveis = catalogo.filter(p => !jaEscalados.has(chaveDaPessoa(p)) && (!q || p.nome.toLowerCase().includes(q)));
  const grupos: { titulo: string; itens: PessoaCatalogo[] }[] = [
    { titulo: 'Equipe do projeto', itens: disponiveis.filter(p => p.doProjeto) },
    { titulo: 'Fornecedores', itens: disponiveis.filter(p => !p.doProjeto && p.tipo === 'freela') },
    { titulo: 'Time Lumos', itens: disponiveis.filter(p => !p.doProjeto && p.tipo === 'user') },
  ].filter(g => g.itens.length > 0);

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-lumos-text-secondary pointer-events-none" />
        <input autoFocus value={busca} onChange={e => setBusca(e.target.value)}
          placeholder="Buscar pessoa ou fornecedor…" className="input-lumos pl-9 w-full h-10 text-sm" />
      </div>
      <p className="text-[10.5px] text-lumos-text-secondary">
        Fornecedor escalado em diária com data já agenda a cobrança de nota sozinho.
      </p>
      <div className={clsx('border border-lumos-border rounded-lumos overflow-y-auto custom-scrollbar divide-y divide-lumos-border/40', alturaMax)}>
        {grupos.length === 0 && (
          <p className="text-xs text-lumos-text-secondary italic p-4 text-center">Ninguém encontrado.</p>
        )}
        {grupos.map(g => (
          <div key={g.titulo}>
            <p className="text-[9px] font-black uppercase tracking-widest text-lumos-text-secondary bg-lumos-bg/60 px-3 py-1.5 sticky top-0">{g.titulo}</p>
            {g.itens.map(pessoa => (
              // Escolheu, a busca limpa: o termo antigo não fica dizendo "Ninguém encontrado".
              <button key={chaveDaPessoa(pessoa)} type="button" onClick={() => { setBusca(''); onEscolher(pessoa); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-lumos-text-primary/5 transition-colors">
                <AvatarDaPessoa nome={pessoa.nome} fornecedor={pessoa.tipo === 'freela'} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-bold text-lumos-text-primary truncate">{pessoa.nome}</span>
                    <SeloDoCadastro fornecedor={pessoa.tipo === 'freela'} />
                  </span>
                  {pessoa.funcao && <span className="text-[10px] text-lumos-text-secondary block truncate">{pessoa.funcao}</span>}
                  {repetidos.has(chaveDoNome(pessoa.nome)) && (
                    <span className={clsx('block text-[10px] leading-snug', pessoa.tipo === 'freela' ? 'font-bold text-amber-700 dark:text-amber-400' : 'text-lumos-text-secondary')}>
                      {pessoa.tipo === 'freela' ? 'Este nome também está no Time. Aqui agenda cobrança de nota.' : 'Este nome também está em Fornecedores.'}
                    </span>
                  )}
                  <AvisoDeConflito onde={conflitos?.get(chaveDaPessoa(pessoa))} />
                </span>
                <UserPlus className="w-3.5 h-3.5 text-lumos-text-secondary flex-shrink-0" />
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
