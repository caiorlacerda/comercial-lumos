import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronRight, Search, UserPlus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import { useConfirm } from '@/components/ui/useConfirm';
import Button from '@/components/ui/Button';
import { formatName } from '@/lib/format';
import StatusChip from '@/components/ui/StatusChip';
import { EsqueletoItens } from '@/components/ui/Esqueleto';
import PainelAcessoFreela, { type LoginDeFreela } from '@/components/freela/PainelAcessoFreela';
import { convidarFreela, podeConvidarFreela, ultimoAcesso } from '@/lib/gestaoFreela';

interface Fornecedor { id: string; nome: string; email: string | null; tipo: string | null; cidade: string | null }
interface Linha { chave: string; nome: string; email: string; fornecedor: Fornecedor | null; login: LoginDeFreela | null }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Equipe › Freelas: cada fornecedor e se ele tem (ou não) acesso à plataforma. */
export default function AbaFreelas() {
  const { profile } = useAuth();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const podeConvidar = podeConvidarFreela(profile?.role);
  const [params, setParams] = useSearchParams();
  const abertoId = params.get('freela');
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [busca, setBusca] = useState('');
  const [convidando, setConvidando] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const [f, u] = await Promise.all([
      supabase.from('fornecedores').select('id, nome, email, tipo, cidade').order('nome'),
      supabase.from('app_users').select('id, full_name, email, status, fornecedor_id, joined_at, last_seen').eq('role', 'freela'),
    ]);
    if (f.error || u.error) toast.error('Não foi possível carregar os freelas.');
    const fornecedores = (f.data ?? []) as Fornecedor[];
    const logins = (u.data ?? []) as LoginDeFreela[];
    const porFornecedor = new Map(logins.filter(l => l.fornecedor_id).map(l => [l.fornecedor_id!, l]));
    const ids = new Set(fornecedores.map(x => x.id));
    const todas: Linha[] = [
      // Empresa só aparece se já tiver um login vinculado: convite novo é para pessoa.
      ...fornecedores.filter(x => x.tipo !== 'empresa' || porFornecedor.has(x.id)).map(x => {
        const login = porFornecedor.get(x.id) ?? null;
        return { chave: x.id, nome: x.nome, email: login?.email ?? x.email ?? '', fornecedor: x, login };
      }),
      // Login cujo cadastro de fornecedor foi apagado: continua visível para poder ser desativado.
      ...logins.filter(l => !l.fornecedor_id || !ids.has(l.fornecedor_id))
        .map(l => ({ chave: l.id, nome: l.full_name, email: l.email, fornecedor: null, login: l })),
    ];
    todas.sort((a, b) => Number(!a.login) - Number(!b.login) || a.nome.localeCompare(b.nome, 'pt-BR'));
    setLinhas(todas);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, [carregar]);

  const filtradas = useMemo(() => {
    const q = norm(busca.trim());
    return (linhas ?? []).filter(l => !q || norm(`${l.nome} ${l.email} ${l.fornecedor?.email ?? ''}`).includes(q));
  }, [linhas, busca]);

  const aberta = linhas?.find(l => l.login?.id === abertoId);
  const abrir = (id: string | null) => setParams(p => {
    const n = new URLSearchParams(p);
    if (id) n.set('freela', id); else n.delete('freela');
    return n;
  }, { replace: true });

  const convidar = async (f: Fornecedor) => {
    if (!(await confirm({ title: 'Convidar para a Lulu', message: `${formatName(f.nome)} vai receber um e-mail em ${f.email} para criar a senha.`, confirmLabel: 'Enviar convite' }))) return;
    setConvidando(f.id);
    const erro = await convidarFreela(f);
    setConvidando(null);
    if (erro) { toast.error(erro); return; }
    toast.success(`Convite enviado para ${f.email}.`);
    carregar();
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-lumos-text-secondary">
        Freelancers entram num portal separado e só enxergam os projetos que você liberar.
      </p>
      <div className="relative">
        <Search className="w-4 h-4 text-lumos-text-secondary absolute left-3 top-1/2 -translate-y-1/2" />
        <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nome ou e-mail…" className="input-lumos w-full h-10 text-sm pl-9" />
      </div>

      {linhas === null ? (
        <EsqueletoItens n={4} />
      ) : filtradas.length === 0 ? (
        <p className="text-sm text-lumos-text-secondary italic py-12 text-center">Ninguém encontrado.</p>
      ) : (
        <ul className="card divide-y divide-lumos-border/50 overflow-hidden">
          {filtradas.map(l => {
            const resumo = [l.email || 'sem e-mail', l.fornecedor?.cidade].filter(Boolean).join(' · ');
            if (l.login) {
              return (
                <li key={l.chave}>
                  <button type="button" onClick={() => abrir(l.login!.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-lumos-text-secondary/[0.04] transition-colors">
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-sm text-lumos-text-primary truncate">{l.nome}</span>
                      <span className="block text-xs text-lumos-text-secondary truncate">{resumo}</span>
                      {l.login.status === 'ativo' && <span className="block text-xs text-lumos-text-secondary">{ultimoAcesso(l.login)}</span>}
                    </span>
                    <StatusChip tone={l.login.status === 'ativo' ? 'ok' : 'danger'}>{l.login.status === 'ativo' ? 'Ativo' : 'Login inativo'}</StatusChip>
                    <ChevronRight className="w-4 h-4 text-lumos-text-secondary flex-shrink-0" />
                  </button>
                </li>
              );
            }
            const semEmail = !l.fornecedor?.email;
            return (
              <li key={l.chave} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-sm text-lumos-text-primary truncate">{l.nome}</span>
                  <span className="block text-xs text-lumos-text-secondary truncate">{resumo}</span>
                </span>
                <span className="flex items-center justify-between gap-3 sm:justify-end">
                  <StatusChip>Sem acesso</StatusChip>
                  {podeConvidar && (
                    <Button
                      variant="secondary" size="sm" icon={<UserPlus className="w-3.5 h-3.5" />}
                      disabled={semEmail} loading={convidando === l.fornecedor!.id}
                      title={semEmail ? 'Cadastre o e-mail do fornecedor primeiro' : undefined}
                      onClick={() => convidar(l.fornecedor!)}
                    >
                      Convidar para a Lulu
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {aberta?.login && (
        <PainelAcessoFreela key={aberta.login.id} login={aberta.login} fornecedor={aberta.fornecedor} onFechar={() => abrir(null)} onMudou={carregar} />
      )}
      {dialog}
    </div>
  );
}
