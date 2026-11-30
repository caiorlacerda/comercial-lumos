import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Copy, ExternalLink, FolderCheck, Folder, FolderPlus, Link2, Loader2, Pencil, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { useToast } from '@/context/ToastContext';
import { analisarLinkDeDrive, type SituacaoDoBruto } from '@/lib/bruto';
import type { Bruto } from './useBrutos';

const quando = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export const BOTAO_ABRIR = 'inline-flex items-center gap-1.5 h-8 px-3 rounded-lumos border border-lumos-yellow/60 bg-lumos-yellow/10 text-[11px] font-black text-lumos-text-primary hover:bg-lumos-yellow/20 transition-colors whitespace-nowrap';
const BOTAO = 'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lumos border border-lumos-border text-[11px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-yellow/60 transition-colors whitespace-nowrap disabled:opacity-50';
const ICONE = 'h-8 w-8 inline-flex items-center justify-center rounded-lumos text-lumos-text-secondary hover:text-lumos-text-primary hover:bg-lumos-text-primary/5';

export function CopiarLink({ url, rotulo }: { url: string; rotulo: string }) {
  const toast = useToast();
  return (
    <button type="button" className={ICONE} title="Copiar o link" aria-label={`Copiar o link: ${rotulo}`}
      onClick={async () => { try { await navigator.clipboard.writeText(url); toast.success('Link do bruto copiado ✓'); } catch { toast.error(`Não consegui copiar. O link é: ${url}`); } }}>
      <Copy className="w-3.5 h-3.5" />
    </button>
  );
}

interface Props {
  titulo: string;
  detalhe?: string;
  bruto?: Bruto | null;
  situacao: SituacaoDoBruto;
  /** Pode adicionar, trocar e tirar links (e a tabela já existe). */
  podeEditar: boolean;
  onSalvar: (link: string) => Promise<boolean>;
  onRemover?: () => void;
  /** Nome da pasta que o botão "Criar pasta no Drive" criaria; ausente = sem criação automática. */
  nomeDaPasta?: string;
  onCriar?: () => Promise<void>;
  /** Avisa que há um link digitado e ainda não salvo (para a janela não fechar sem perguntar). */
  onRascunho?: (temLinkDigitado: boolean) => void;
}

/** Uma linha de bruto (uma diária, ou um link avulso do projeto): situação, abrir, copiar e editar. */
export default function LinhaDoBruto({ titulo, detalhe, bruto, situacao, podeEditar, onSalvar, onRemover, nomeDaPasta, onCriar, onRascunho }: Props) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState<'salvar' | 'criar' | null>(null);
  const analise = texto.trim() ? analisarLinkDeDrive(texto) : null;
  const rascunho = editando && !!texto.trim() && texto !== bruto?.url;
  const avisar = useRef(onRascunho);
  avisar.current = onRascunho;
  useEffect(() => { avisar.current?.(rascunho); }, [rascunho]);

  const autoria = bruto && (() => {
    // Link novo nasce com as duas datas iguais (as duas vêm do banco); só uma troca as separa.
    const mudou = !!bruto.editor && bruto.updated_at !== bruto.created_at;
    const quem = (mudou ? bruto.editor : bruto.autor)?.full_name;
    const oQue = bruto.origem === 'pasta_criada' ? 'Pasta criada pelo app' : mudou ? 'Link alterado' : 'Link adicionado';
    return `${oQue}${quem ? ` por ${quem.split(' ')[0]}` : ''} em ${quando(mudou ? bruto.updated_at : bruto.created_at)}`;
  })();

  const salvar = async () => {
    setOcupado('salvar');
    const ok = await onSalvar(texto);
    setOcupado(null);
    if (ok) { setEditando(false); setTexto(''); }
  };

  const Icone = bruto ? FolderCheck : situacao === 'pendente' ? AlertTriangle : Folder;

  return (
    <div className="py-2.5">
      <div className="flex items-start gap-2.5 flex-wrap">
        <Icone className={clsx('w-4 h-4 mt-0.5 flex-shrink-0', bruto ? 'text-green-600 dark:text-green-400' : situacao === 'pendente' ? 'text-amber-500' : 'text-lumos-text-secondary/60')} />
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-[12.5px] font-bold text-lumos-text-primary break-words">{titulo}</p>
          {detalhe && <p className="text-[10.5px] text-lumos-text-secondary break-words">{detalhe}</p>}
          {autoria
            ? <p className="text-[10.5px] text-lumos-text-secondary">{autoria}</p>
            : situacao === 'pendente'
              ? <p className="text-[10.5px] font-bold text-amber-600 dark:text-amber-400">Já gravou e está sem o link do bruto</p>
              : <p className="text-[10.5px] text-lumos-text-secondary">{situacao === 'por_vir' ? 'Sem link ainda' : 'Sem link do bruto'}</p>}
        </div>
        <div className="flex items-center gap-1 flex-wrap justify-end ml-auto">
          {bruto && (
            <>
              <a href={bruto.url} target="_blank" rel="noopener noreferrer" className={BOTAO_ABRIR} aria-label={`Abrir o bruto de ${titulo}`}>
                Abrir bruto <ExternalLink className="w-3 h-3" />
              </a>
              <CopiarLink url={bruto.url} rotulo={titulo} />
              {podeEditar && !editando && (
                <button type="button" className={ICONE} title="Trocar o link" aria-label={`Trocar o link do bruto de ${titulo}`} onClick={() => { setTexto(bruto.url); setEditando(true); }}><Pencil className="w-3.5 h-3.5" /></button>
              )}
              {podeEditar && onRemover && (
                <button type="button" className={clsx(ICONE, 'hover:!text-red-500')} title="Tirar o link do app (a pasta continua no Drive)" aria-label={`Tirar o link do bruto de ${titulo}`} onClick={onRemover}><Trash2 className="w-3.5 h-3.5" /></button>
              )}
            </>
          )}
          {!bruto && podeEditar && !editando && (
            <>
              {onCriar && nomeDaPasta && (
                <button type="button" className={BOTAO} disabled={!!ocupado} title={`Cria a pasta “${nomeDaPasta}” dentro da 01_Bruto`}
                  onClick={async () => { setOcupado('criar'); await onCriar(); setOcupado(null); }}>
                  {ocupado === 'criar' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5" />} Criar pasta no Drive
                </button>
              )}
              <button type="button" className={BOTAO} onClick={() => { setTexto(''); setEditando(true); }}><Link2 className="w-3.5 h-3.5" /> Adicionar link</button>
            </>
          )}
        </div>
      </div>

      {editando && (
        <div className="mt-2 pl-[26px] space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <input autoFocus value={texto} onChange={e => setTexto(e.target.value)} placeholder="Cole o link da pasta no Drive"
              aria-label={`Link da pasta do bruto de ${titulo}`}
              onKeyDown={e => { if (e.key === 'Enter' && analise?.ok) void salvar(); if (e.key === 'Escape') { e.preventDefault(); setEditando(false); } }}
              className="input-lumos h-9 text-xs flex-1 min-w-0 basis-52" />
            <button type="button" onClick={salvar} disabled={!analise?.ok || !!ocupado} className="btn-primary h-9 px-4 text-xs font-black disabled:opacity-50 flex items-center gap-1.5">
              {ocupado === 'salvar' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Salvar
            </button>
            <button type="button" onClick={() => setEditando(false)} className="text-[11px] font-bold text-lumos-text-secondary px-1">Cancelar</button>
          </div>
          {analise && !analise.ok && <p className="text-[10.5px] font-bold text-red-500">{analise.motivo}</p>}
          {analise?.ok && <p className="text-[10.5px] text-green-600 dark:text-green-400">Link de pasta do Drive reconhecido.</p>}
        </div>
      )}
    </div>
  );
}
