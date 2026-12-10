import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Mail, Plus, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/components/ui/useConfirm';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { logAudit } from '@/hooks/useAuditLog';
import Modal from '@/components/common/Modal';
import { BottomSheet } from '@/components/ui/BottomSheet';
import Button, { IconButton } from '@/components/ui/Button';
import StatusChip from '@/components/ui/StatusChip';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import AcessoFreelaForm from '@/components/freela/AcessoFreelaForm';
import {
  FLAGS, DICA_SO_PROJETO_INTEIRO, SELECT_ACESSO, escopoDoAcesso, mensagemDoAcesso, podeConvidarFreela,
  prazoParaBanco, prazoParaCampo, prazoVencido, reenviarAcessoFreela, ultimoAcesso, type FreelaAcesso,
} from '@/lib/gestaoFreela';

export interface LoginDeFreela {
  id: string; full_name: string; email: string; status: 'ativo' | 'inativo';
  fornecedor_id: string | null; joined_at: string | null; last_seen: string | null;
}

interface Props {
  login: LoginDeFreela;
  fornecedor: { id: string; nome: string; tipo: string | null; cidade: string | null } | null;
  onFechar: () => void;
  /** O login mudou (ativado/desativado): quem abriu o painel recarrega a lista. */
  onMudou: () => void;
}

/** Tudo sobre o acesso de um freela. Folha no celular, janela no computador. */
export default function PainelAcessoFreela({ login, fornecedor, onFechar, onMudou }: Props) {
  const { profile, isAdmin } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const celular = useMediaQuery('(max-width: 1023px)');
  const [acessos, setAcessos] = useState<FreelaAcesso[] | null>(null);
  const [adicionando, setAdicionando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [mudandoLogin, setMudandoLogin] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('freela_acessos').select(SELECT_ACESSO)
      .eq('app_user_id', login.id).order('created_at', { ascending: true });
    if (error) toast.error('Não foi possível carregar os acessos.');
    setAcessos((data as FreelaAcesso[] | null) ?? []);
  }, [login.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, [carregar]);

  // A folha sai da frente enquanto há uma confirmação ou o formulário: duas janelas empilhadas
  // brigam pelo toque no celular.
  const perguntar = async (opts: Parameters<typeof confirm>[0]) => {
    setConfirmando(true);
    const ok = await confirm(opts);
    setConfirmando(false);
    return ok;
  };

  const alterar = async (a: FreelaAcesso, mudanca: Partial<FreelaAcesso>) => {
    setAcessos(lista => (lista ?? []).map(x => (x.id === a.id ? { ...x, ...mudanca } : x)));
    const { error } = await supabase.from('freela_acessos').update(mudanca).eq('id', a.id);
    if (error) { toast.error(mensagemDoAcesso(error)); carregar(); return; }
    logAudit('freela_acesso_alterado', `Acesso de "${login.full_name}" alterado`, {
      acesso_id: a.id, app_user_id: login.id, project_id: a.project_id, ...mudanca,
    });
  };

  const remover = async (a: FreelaAcesso) => {
    const ok = await perguntar({
      title: 'Remover acesso',
      message: `${login.full_name} deixa de ver "${a.project?.name ?? 'o projeto'}" (${escopoDoAcesso(a)}).`,
      confirmLabel: 'Remover', danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('freela_acessos').delete().eq('id', a.id);
    if (error) { toast.error('Não foi possível remover o acesso.'); return; }
    logAudit('freela_acesso_removido', `Acesso de "${login.full_name}" removido`, {
      acesso_id: a.id, app_user_id: login.id, project_id: a.project_id, task_id: a.task_id,
    });
    toast.success('Acesso removido.');
    carregar();
  };

  const reenviar = async () => {
    setReenviando(true);
    const erro = await reenviarAcessoFreela(login.id);
    setReenviando(false);
    if (erro) toast.error(erro); else toast.success(`Convite reenviado para ${login.email}.`);
  };

  const alternarLogin = async () => {
    const desativar = login.status === 'ativo';
    if (desativar && !(await perguntar({
      title: 'Desativar login',
      message: `${login.full_name} não consegue mais entrar até o login ser reativado.`,
      confirmLabel: 'Desativar', danger: true,
    }))) return;
    setMudandoLogin(true);
    const { error } = await supabase.from('app_users').update({ status: desativar ? 'inativo' : 'ativo' }).eq('id', login.id);
    setMudandoLogin(false);
    if (error) { toast.error(`Erro: ${error.message}`); return; }
    logAudit(desativar ? 'user_deactivated' : 'user_activated', `Freela "${login.full_name}" ${desativar ? 'desativado' : 'reativado'}`, { user_id: login.id });
    toast.success(desativar ? 'Login desativado.' : 'Login reativado.');
    onMudou();
  };

  const visivel = !adicionando && !confirmando;

  const corpo = (
    <div className="space-y-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={login.status === 'ativo' ? 'ok' : 'danger'}>{login.status === 'ativo' ? 'Ativo' : 'Login inativo'}</StatusChip>
          <span className="text-xs text-lumos-text-secondary">{ultimoAcesso(login)}</span>
        </div>
        <p className="text-sm text-lumos-text-primary break-all">{login.email}</p>
        {fornecedor && (
          <>
            {(fornecedor.tipo || fornecedor.cidade) && (
              <p className="text-xs text-lumos-text-secondary">{[fornecedor.tipo, fornecedor.cidade].filter(Boolean).join(' · ')}</p>
            )}
            <Link to={`/producao/fornecedores/${fornecedor.id}`} className="inline-flex items-center gap-1 text-xs font-bold text-lumos-text-primary underline underline-offset-2">
              Ver cadastro do fornecedor <ExternalLink className="w-3 h-3" />
            </Link>
          </>
        )}
      </div>

      {(podeConvidarFreela(profile?.role) || isAdmin) && (
        <div className="flex flex-wrap gap-2">
          {podeConvidarFreela(profile?.role) && (
            <Button variant="secondary" size="sm" icon={<Mail className="w-3.5 h-3.5" />} onClick={reenviar} loading={reenviando}>Reenviar acesso</Button>
          )}
          {/* Só admin: o banco recusa a mudança de status feita por outra pessoa. */}
          {isAdmin && (
            <Button variant={login.status === 'ativo' ? 'danger' : 'secondary'} size="sm" onClick={alternarLogin} loading={mudandoLogin}>
              {login.status === 'ativo' ? 'Desativar login' : 'Reativar login'}
            </Button>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-black uppercase tracking-widest text-lumos-text-secondary">Acessos</h3>
          <Button size="sm" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setAdicionando(true)}>Adicionar acesso</Button>
        </div>

        {acessos === null ? (
          <EsqueletoItens n={2} />
        ) : acessos.length === 0 ? (
          <p className="py-4 text-center text-sm text-lumos-text-secondary">Nenhum projeto liberado ainda.</p>
        ) : acessos.map(a => (
          <div key={a.id} className="rounded-lumos border border-lumos-border p-3 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-lumos-text-primary break-words">{a.project?.name ?? 'Projeto'}</p>
                <p className="text-xs text-lumos-text-secondary break-words">{escopoDoAcesso(a)}</p>
              </div>
              <IconButton aria-label="Remover acesso" size="sm" onClick={() => remover(a)}><Trash2 className="w-4 h-4" /></IconButton>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {FLAGS.map(f => {
                const travada = !!a.task_id && f.soProjetoInteiro;
                const ligada = !travada && a[f.chave];
                return (
                  <button
                    key={f.chave}
                    type="button"
                    aria-pressed={ligada}
                    disabled={travada}
                    title={travada ? DICA_SO_PROJETO_INTEIRO : undefined}
                    onClick={() => alterar(a, { [f.chave]: !a[f.chave] })}
                    className={clsx(
                      'min-h-8 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-40',
                      ligada ? 'border-lumos-yellow bg-lumos-yellow/15 text-lumos-text-primary' : 'border-lumos-border text-lumos-text-secondary',
                    )}
                  >
                    {ligada ? '✓ ' : ''}{f.rotulo}
                  </button>
                );
              })}
            </div>
            {a.task_id && <p className="text-[11px] text-lumos-text-secondary">Diárias, ordem do dia e brutos: {DICA_SO_PROJETO_INTEIRO}.</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs text-lumos-text-secondary">
                Válido até
                <input
                  key={a.valido_ate ?? 'sem'}
                  type="date"
                  defaultValue={prazoParaCampo(a.valido_ate)}
                  onBlur={e => { if (e.target.value !== prazoParaCampo(a.valido_ate)) alterar(a, { valido_ate: prazoParaBanco(e.target.value) }); }}
                  className="input-lumos h-8 text-xs"
                />
                {prazoVencido(a.valido_ate) && <StatusChip tone="danger">Vencido</StatusChip>}
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-lumos-text-primary cursor-pointer">
                <input type="checkbox" role="switch" checked={a.ativo} onChange={e => alterar(a, { ativo: e.target.checked })} className="h-4 w-4 accent-[#efc700]" />
                Ativo
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      {celular ? (
        <BottomSheet open={visivel} onOpenChange={aberta => { if (!aberta && visivel) onFechar(); }} title={login.full_name}>{corpo}</BottomSheet>
      ) : visivel && (
        <Modal isOpen onClose={onFechar} title={login.full_name} size="lg" padding="p-5">{corpo}</Modal>
      )}
      {adicionando && (
        <AcessoFreelaForm
          freela={{ id: login.id, nome: login.full_name }}
          onFechar={() => setAdicionando(false)}
          onSalvo={() => { setAdicionando(false); carregar(); }}
        />
      )}
      {dialog}
    </>
  );
}
