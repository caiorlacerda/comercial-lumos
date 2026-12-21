import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Edit2, MessageCircle, Trash2 } from 'lucide-react';
import { inicial } from '@/lib/iniciais';
import { formatName, formatPhone } from '@/lib/format';
import { linkDoWhatsApp, tipoDoFornecedor } from '@/lib/fornecedorDados';
import {
  dataDoCadastro, documentosDaLinha, possiveisDuplicados, situacaoDoOutro, textoDoQueFalta, textoDosMotivos,
  type PossivelDuplicado,
} from '@/lib/fornecedorAprovacao';
import { MobileCardList, MobileCard } from '@/components/ui/MobileCards';

/**
 * Aba "Para aprovar" de Fornecedores: todo cadastro com status 'pendente' (profissionais e empresas) numa lista só,
 * com data do cadastro, o que falta preencher e o alerta de possível duplicado. Só mostra e dispara as ações;
 * quem aprova, exclui e recarrega é a página.
 */

interface Props {
  /** Pendentes já filtrados pela busca e ordenados. */
  lista: any[];
  /** Todos os fornecedores (a checagem de duplicado olha também os aprovados). */
  todos: any[];
  aprovando: ReadonlySet<string>;
  onAprovar: (id: string) => void;
  onExcluir: (id: string) => void;
}

const iniciais = (nome: string) =>
  nome.trim().split(/\s+/).slice(0, 2).map(p => inicial(p).toUpperCase()).join('');

const Chip = ({ children }: { children: React.ReactNode }) => (
  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-lumos-text-secondary/10 text-lumos-text-primary border border-lumos-border whitespace-nowrap">{children}</span>
);

const SeloTipo = ({ empresa }: { empresa: boolean }) => (
  <span className="bg-lumos-text-secondary/10 text-lumos-text-secondary text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border border-lumos-border flex-shrink-0 whitespace-nowrap">
    {empresa ? 'Empresa' : 'Profissional'}
  </span>
);

const SeloFalta = ({ texto }: { texto: string }) => (
  <span className="inline-block text-[10px] font-semibold text-lumos-text-secondary bg-lumos-text-secondary/10 border border-lumos-border rounded px-1.5 py-0.5">{texto}</span>
);

function AlertaDuplicado({ duplicados }: { duplicados: PossivelDuplicado[] }) {
  const navigate = useNavigate();
  if (!duplicados.length) return null;
  const [primeiro, ...resto] = duplicados;
  const outro = primeiro.fornecedor;
  return (
    <div role="status" className="mt-1 flex items-start gap-1.5 text-[11px] leading-snug text-yellow-500">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      <span className="min-w-0">
        <span className="font-bold">Possível duplicado de </span>
        <button
          type="button"
          onClick={e => { e.stopPropagation(); navigate(`/producao/fornecedores/${outro.id}`); }}
          className="font-bold underline underline-offset-2 hover:text-yellow-400"
        >
          {formatName(outro.nome) || 'outro cadastro'}
        </button>
        <span> ({textoDosMotivos(primeiro.motivos)}) · {situacaoDoOutro(outro)}</span>
        {resto.length > 0 && <span className="font-bold"> +{resto.length}</span>}
      </span>
    </div>
  );
}

export default function ListaParaAprovar({ lista, todos, aprovando, onAprovar, onExcluir }: Props) {
  const navigate = useNavigate();
  const duplicadosPorId = useMemo(() => {
    const m = new Map<string, PossivelDuplicado[]>();
    for (const f of lista) m.set(f.id, possiveisDuplicados(f, todos));
    return m;
  }, [lista, todos]);

  const abrir = (id: string) => navigate(`/producao/fornecedores/${id}`);

  const botaoAprovar = (f: any, mobile?: boolean) => (
    <button
      type="button"
      disabled={aprovando.has(f.id)}
      onClick={e => { e.stopPropagation(); onAprovar(f.id); }}
      className={mobile
        ? 'p-1.5 text-green-500 hover:bg-green-500/10 rounded-full disabled:opacity-40'
        : 'p-1.5 text-green-500 hover:bg-green-500/10 rounded-full transition-all disabled:opacity-40'}
      title="Aprovar cadastro"
      aria-label={`Aprovar cadastro de ${formatName(f.nome)}`}
    >
      <CheckCircle2 className="w-4 h-4" />
    </button>
  );

  return (
    <>
      {/* Desktop: tabela */}
      <div className="card overflow-hidden hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-lumos-bg/40 border-b border-lumos-border">
              <tr className="text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary">
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">Funções</th>
                <th className="px-4 py-3">Contato</th>
                <th className="px-4 py-3">Cadastro</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lumos-border/50">
              {lista.map(f => {
                const wa = linkDoWhatsApp(f.telefone);
                const empresa = tipoDoFornecedor(f) === 'empresa';
                const falta = textoDoQueFalta(f);
                return (
                  <tr key={f.id} onClick={() => abrir(f.id)} className="hover:bg-lumos-text-secondary/[0.03] cursor-pointer transition-colors align-top">
                    <td className="px-4 py-2.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-lumos-yellow/15 text-lumos-yellow text-[11px] font-black flex items-center justify-center flex-shrink-0">
                          {iniciais(f.nome)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-lumos-text-primary truncate">{formatName(f.nome)}</span>
                            <SeloTipo empresa={empresa} />
                          </div>
                          {empresa && f.razao_social?.trim() && <div className="text-[10px] text-lumos-text-secondary">{f.razao_social.trim()}</div>}
                          {documentosDaLinha(f).map(d => <div key={d} className="text-[10px] text-lumos-text-secondary">{d}</div>)}
                          {falta && <div className="mt-1"><SeloFalta texto={falta} /></div>}
                          <AlertaDuplicado duplicados={duplicadosPorId.get(f.id) ?? []} />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      {f.servicos?.length ? (
                        <div className="flex flex-wrap gap-1 max-w-[260px]">
                          {f.servicos.slice(0, 3).map((s: any) => <Chip key={s.id}>{s.tipo_servico}</Chip>)}
                          {f.servicos.length > 3 && <span className="text-[10px] font-bold text-lumos-text-secondary">+{f.servicos.length - 3}</span>}
                        </div>
                      ) : <span className="text-lumos-text-secondary/60 text-xs italic">—</span>}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-lumos-text-secondary">
                      {formatPhone(f.telefone) && <div>{formatPhone(f.telefone)}</div>}
                      {f.email && <div className="truncate max-w-[200px]">{f.email}</div>}
                      {f.cidade && <div>{f.cidade}</div>}
                      {!f.telefone && !f.email && !f.cidade && '—'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-lumos-text-secondary whitespace-nowrap">{dataDoCadastro(f.created_at) || '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {botaoAprovar(f)}
                        {wa && (
                          <a href={wa} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                            className="p-1.5 text-green-500 hover:bg-green-500/10 rounded-full transition-all" title={`WhatsApp: ${formatPhone(f.telefone)}`}>
                            <MessageCircle className="w-4 h-4" />
                          </a>
                        )}
                        <button type="button" onClick={e => { e.stopPropagation(); abrir(f.id); }}
                          className="p-1.5 text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-secondary/10 rounded-full transition-all" title="Editar">
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={e => { e.stopPropagation(); onExcluir(f.id); }}
                          className="p-1.5 text-lumos-text-secondary hover:text-red-500 hover:bg-red-500/10 rounded-full transition-all" title="Excluir">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile: cartões */}
      <div className="lg:hidden">
        <MobileCardList>
          {lista.map(f => {
            const wa = linkDoWhatsApp(f.telefone);
            const empresa = tipoDoFornecedor(f) === 'empresa';
            const falta = textoDoQueFalta(f);
            const docs = documentosDaLinha(f);
            return (
              <MobileCard key={f.id} onClick={() => abrir(f.id)}>
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-lumos-yellow/15 text-lumos-yellow text-[11px] font-black flex items-center justify-center flex-shrink-0">
                      {iniciais(f.nome)}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-lumos-text-primary break-words">{formatName(f.nome)}</div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <SeloTipo empresa={empresa} />
                        <span className="text-[11px] text-lumos-text-secondary whitespace-nowrap">Cadastro em {dataDoCadastro(f.created_at) || '—'}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {botaoAprovar(f, true)}
                    {wa && (
                      <a href={wa} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                        className="p-1.5 text-green-500 hover:bg-green-500/10 rounded-full" title="WhatsApp">
                        <MessageCircle className="w-4 h-4" />
                      </a>
                    )}
                    <button type="button" onClick={e => { e.stopPropagation(); onExcluir(f.id); }}
                      className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded-full" title="Excluir">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {empresa && f.razao_social?.trim() && <div className="text-[11px] text-lumos-text-secondary break-words">{f.razao_social.trim()}</div>}
                <div className="text-[11px] text-lumos-text-secondary break-words">
                  {[f.cidade, formatPhone(f.telefone), f.email].filter(Boolean).join(' · ') || '—'}
                </div>
                {docs.length > 0 && <div className="text-[11px] text-lumos-text-secondary">{docs.join(' · ')}</div>}
                {falta && <div className="mt-1"><SeloFalta texto={falta} /></div>}
                <AlertaDuplicado duplicados={duplicadosPorId.get(f.id) ?? []} />
                {f.servicos?.length ? (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {f.servicos.map((s: any) => <Chip key={s.id}>{s.tipo_servico}</Chip>)}
                  </div>
                ) : null}
              </MobileCard>
            );
          })}
        </MobileCardList>
      </div>
    </>
  );
}
