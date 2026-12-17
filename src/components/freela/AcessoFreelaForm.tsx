import { useCallback, useEffect, useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import { logAudit } from '@/hooks/useAuditLog';
import Modal from '@/components/common/Modal';
import { formatName } from '@/lib/format';
import Select, { type SelectOption } from '@/components/ui/Select';
import Button from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import {
  FLAGS, DICA_SO_PROJETO_INTEIRO, convidarFreela, mensagemDoAcesso, podeConvidarFreela, prazoParaBanco, type FlagChave,
} from '@/lib/gestaoFreela';

interface Props {
  onFechar: () => void;
  onSalvo: () => void;
  /** Já se sabe quem é o freela (painel dele, em Equipe). Sem isto, o formulário pergunta. */
  freela?: { id: string; nome: string };
  /** Já se sabe o projeto (aba Equipe do projeto). Sem isto, o formulário pergunta. */
  projetoId?: string;
}

interface Pessoa { id: string; full_name: string }
interface SemLogin { id: string; nome: string; email: string | null }

const FLAGS_INICIAIS = Object.fromEntries(FLAGS.map(f => [f.chave, f.padrao])) as Record<FlagChave, boolean>;
const SELETOR = 'input-lumos h-10 text-sm';

/** Formulário "dar acesso a um projeto". Usado no painel do freela e na aba Equipe do projeto. */
export default function AcessoFreelaForm({ onFechar, onSalvo, freela, projetoId }: Props) {
  const { profile } = useAuth();
  const toast = useToast();
  const podeConvidar = podeConvidarFreela(profile?.role);

  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [semLogin, setSemLogin] = useState<SemLogin[]>([]);
  const [projetos, setProjetos] = useState<SelectOption[]>([]);
  const [tarefas, setTarefas] = useState<{ id: string; titulo: string }[]>([]);

  const [quem, setQuem] = useState(freela?.id ?? '');
  const [projeto, setProjeto] = useState(projetoId ?? '');
  const [tarefa, setTarefa] = useState('');
  const [flags, setFlags] = useState(FLAGS_INICIAIS);
  const [validade, setValidade] = useState('');
  const [ativo, setAtivo] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [convidando, setConvidando] = useState(false);

  const carregarPessoas = useCallback(async () => {
    const [logins, fornecedores] = await Promise.all([
      supabase.from('app_users').select('id, full_name, status, fornecedor_id').eq('role', 'freela').order('full_name'),
      supabase.from('fornecedores').select('id, nome, email, tipo').order('nome'),
    ]);
    const todos = logins.data ?? [];
    const comLogin = new Set(todos.map(u => u.fornecedor_id).filter(Boolean));
    setPessoas(todos.filter(u => u.status === 'ativo'));
    // Acesso é de pessoa: empresa não aparece no seletor (quem já tem login continua em "Com login").
    setSemLogin(((fornecedores.data ?? []) as (SemLogin & { tipo: string | null })[])
      .filter(f => f.tipo !== 'empresa' && !comLogin.has(f.id)));
  }, []);

  useEffect(() => { if (!freela) carregarPessoas(); }, [freela, carregarPessoas]);

  useEffect(() => {
    if (projetoId) return;
    supabase.from('projects').select('id, name, code, status, client:clients(name)').in('status', ['ativo', 'concluido']).order('name')
      .then(({ data }) => setProjetos(((data ?? []) as any[]).map(p => ({
        value: p.id,
        label: [p.name, p.client?.name, p.status === 'concluido' ? 'encerrado' : null].filter(Boolean).join(' · '),
      }))));
  }, [projetoId]);

  useEffect(() => {
    setTarefa('');
    setTarefas([]);
    if (!projeto) return;
    let vivo = true;
    supabase.from('project_tasks').select('id, titulo').eq('project_id', projeto).is('deleted_at', null).order('ordem')
      .then(({ data }) => { if (vivo) setTarefas(data ?? []); });
    return () => { vivo = false; };
  }, [projeto]);

  const opcoesDePessoa = useMemo<SelectOption[]>(() => [
    ...pessoas.map(p => ({ value: p.id, label: p.full_name, groupLabel: 'Com login' })),
    ...semLogin.map(f => ({ value: `fornecedor:${f.id}`, label: formatName(f.nome), groupLabel: 'Sem login ainda' })),
  ], [pessoas, semLogin]);

  // Fornecedor sem login escolhido: antes de dar acesso, precisa do convite.
  const aConvidar = quem.startsWith('fornecedor:') ? semLogin.find(f => `fornecedor:${f.id}` === quem) : undefined;

  const convidar = async () => {
    if (!aConvidar) return;
    setConvidando(true);
    const erro = await convidarFreela(aConvidar);
    if (erro) { setConvidando(false); toast.error(erro); return; }
    toast.success(`Convite enviado para ${aConvidar.email}.`);
    const { data } = await supabase.from('app_users').select('id').eq('fornecedor_id', aConvidar.id).maybeSingle();
    await carregarPessoas();
    setQuem(data?.id ?? '');
    setConvidando(false);
  };

  const salvar = async () => {
    if (!quem || aConvidar) { toast.error('Escolha o freela.'); return; }
    if (!projeto) { toast.error('Escolha o projeto.'); return; }
    setSalvando(true);
    const marcadas = Object.fromEntries(
      FLAGS.map(f => [f.chave, tarefa && f.soProjetoInteiro ? false : flags[f.chave]]),
    );
    const { error } = await supabase.from('freela_acessos').insert({
      app_user_id: quem, project_id: projeto, task_id: tarefa || null,
      ...marcadas, valido_ate: prazoParaBanco(validade), ativo, criado_por: profile?.id ?? null,
    });
    setSalvando(false);
    if (error) { toast.error(mensagemDoAcesso(error)); return; }
    const nome = freela?.nome ?? pessoas.find(p => p.id === quem)?.full_name ?? 'freela';
    logAudit('freela_acesso_concedido', `Acesso a projeto dado a "${nome}"`, {
      app_user_id: quem, project_id: projeto, task_id: tarefa || null,
    });
    toast.success('Acesso liberado.');
    onSalvo();
  };

  return (
    <Modal
      isOpen
      onClose={onFechar}
      title={freela ? `Dar acesso a ${freela.nome.split(' ')[0]}` : 'Dar acesso a um freela'}
      size="md"
      padding="p-5"
      fecharAoClicarFora={false}
      footer={(
        <>
          <Button variant="secondary" onClick={onFechar}>Cancelar</Button>
          <Button onClick={salvar} loading={salvando} disabled={!quem || !projeto || !!aConvidar}>Dar acesso</Button>
        </>
      )}
    >
      <div className="space-y-4">
        {!freela && (
          <Field label="Freela">
            <Select value={quem} onChange={setQuem} options={opcoesDePessoa} searchable placeholder="Escolher pessoa…" className={SELETOR} ariaLabel="Freela" />
          </Field>
        )}

        {aConvidar && (
          <div className="rounded-lumos border border-lumos-yellow/40 bg-lumos-yellow/10 p-3 space-y-2">
            {!podeConvidar ? (
              <p className="text-xs text-lumos-text-primary">{formatName(aConvidar.nome)} ainda não tem login. Peça para um admin ou a gestão de produção enviar o convite.</p>
            ) : !aConvidar.email ? (
              <p className="text-xs text-lumos-text-primary">
                {formatName(aConvidar.nome)} não tem e-mail no cadastro.{' '}
                <Link to={`/producao/fornecedores/${aConvidar.id}`} className="font-bold underline">Completar cadastro</Link>
              </p>
            ) : (
              <>
                <p className="text-xs text-lumos-text-primary">{formatName(aConvidar.nome)} ainda não tem login. O convite vai para {aConvidar.email}.</p>
                <Button size="sm" onClick={convidar} loading={convidando}>Convidar para a Lulu</Button>
              </>
            )}
          </div>
        )}

        {!projetoId && (
          <Field label="Projeto">
            <Select value={projeto} onChange={setProjeto} options={projetos} searchable placeholder="Escolher projeto…" className={SELETOR} ariaLabel="Projeto" />
          </Field>
        )}

        <Field label="O que a pessoa acessa">
          <Select
            value={tarefa}
            onChange={setTarefa}
            disabled={!projeto}
            searchable={tarefas.length > 8}
            options={[{ value: '', label: 'Projeto inteiro' }, ...tarefas.map(t => ({ value: t.id, label: `Tarefa: ${t.titulo}` }))]}
            className={SELETOR}
            ariaLabel="Escopo do acesso"
          />
        </Field>

        <fieldset className="space-y-1">
          <legend className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary mb-1">Permissões</legend>
          {FLAGS.map(f => {
            const travada = !!tarefa && f.soProjetoInteiro;
            return (
              <label key={f.chave} className={clsx('flex items-center gap-2.5 min-h-10 px-2.5 py-1.5 rounded-lumos border border-lumos-border/60', travada ? 'opacity-50' : 'cursor-pointer')}>
                <input
                  type="checkbox"
                  checked={!travada && flags[f.chave]}
                  disabled={travada}
                  onChange={e => setFlags(v => ({ ...v, [f.chave]: e.target.checked }))}
                  className="h-4 w-4 flex-shrink-0 accent-[#efc700]"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-lumos-text-primary">{f.rotulo}</span>
                  {travada && <span className="block text-[11px] text-lumos-text-secondary">{DICA_SO_PROJETO_INTEIRO}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>

        <Field label="Válido até" hint="Opcional. Sem data, o acesso não vence.">
          <Input type="date" value={validade} onChange={e => setValidade(e.target.value)} />
        </Field>

        <label className="flex items-center gap-2.5 cursor-pointer">
          <input type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)} className="h-4 w-4 accent-[#efc700]" />
          <span className="text-sm text-lumos-text-primary">Acesso ativo</span>
        </label>
      </div>
    </Modal>
  );
}
