import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, KeyRound, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import Button from '@/components/ui/Button';
import StatusChip from '@/components/ui/StatusChip';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import AcessoFreelaForm from '@/components/freela/AcessoFreelaForm';
import { FLAGS, SELECT_ACESSO, escopoDoAcesso, prazoVencido, type FreelaAcesso } from '@/lib/gestaoFreela';

/** Aba Equipe do projeto: quais freelas enxergam este projeto no portal, e o quê. */
export default function ProjectAcessoFreela({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const toast = useToast();
  const [acessos, setAcessos] = useState<FreelaAcesso[] | null>(null);
  const [adicionando, setAdicionando] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('freela_acessos').select(SELECT_ACESSO)
      .eq('project_id', projectId).order('created_at', { ascending: true });
    if (error) toast.error('Não foi possível carregar o acesso de freelas.');
    setAcessos((data as FreelaAcesso[] | null) ?? []);
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, [carregar]);

  const situacao = (a: FreelaAcesso) => {
    if (a.freela?.status !== 'ativo') return { tom: 'danger' as const, texto: 'Login inativo' };
    if (!a.ativo) return { tom: 'neutral' as const, texto: 'Desligado' };
    if (prazoVencido(a.valido_ate)) return { tom: 'danger' as const, texto: 'Vencido' };
    return { tom: 'ok' as const, texto: 'Ativo' };
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-widest text-lumos-text-primary">
            <KeyRound className="w-4 h-4 text-lumos-yellow" /> Acesso de freelas
          </h3>
          <p className="text-xs text-lumos-text-secondary">O que cada freela enxerga deste projeto no portal.</p>
        </div>
        {canManage && (
          <Button size="sm" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setAdicionando(true)}>Dar acesso</Button>
        )}
      </div>

      {acessos === null ? (
        <EsqueletoItens n={1} />
      ) : acessos.length === 0 ? (
        <p className="rounded-lumos border border-dashed border-lumos-border py-6 text-center text-sm text-lumos-text-secondary">
          Nenhum freela tem acesso a este projeto.
        </p>
      ) : (
        <ul className="card divide-y divide-lumos-border/50 overflow-hidden">
          {acessos.map(a => {
            const s = situacao(a);
            const liberado = FLAGS.filter(f => a[f.chave] && !(a.task_id && f.soProjetoInteiro)).map(f => f.rotulo);
            return (
              <li key={a.id}>
                <Link to={`/equipe?aba=freelas&freela=${a.app_user_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-lumos-text-secondary/[0.04] transition-colors">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-lumos-text-primary truncate">{a.freela?.full_name ?? 'Freela'}</span>
                    <span className="block text-xs text-lumos-text-secondary truncate">
                      {escopoDoAcesso(a)} · {a.valido_ate ? `até ${new Date(a.valido_ate).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : 'sem prazo'}
                    </span>
                    <span className="block text-xs text-lumos-text-secondary">{liberado.length ? liberado.join(' · ') : 'Nada liberado'}</span>
                  </span>
                  <StatusChip tone={s.tom}>{s.texto}</StatusChip>
                  <ChevronRight className="w-4 h-4 text-lumos-text-secondary flex-shrink-0" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {adicionando && (
        <AcessoFreelaForm
          projetoId={projectId}
          onFechar={() => setAdicionando(false)}
          onSalvo={() => { setAdicionando(false); carregar(); }}
        />
      )}
    </section>
  );
}
