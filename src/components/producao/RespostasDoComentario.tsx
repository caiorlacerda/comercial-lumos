import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import { CornerDownRight, Trash2 } from 'lucide-react';
import {
  LIMITE_RESPOSTA, mensagemDeErroDaResposta, rotuloDoAutorDaResposta, tempoRelativo, validarResposta,
  type RespostaDoComentario,
} from '@/lib/respostasDeComentario';

interface Props {
  respostas: RespostaDoComentario[];
  /** false: só mostra a thread (sem o "Responder"), por exemplo versão antiga ou migration ainda não aplicada. */
  podeResponder: boolean;
  /** Envia a resposta. Se lançar, o texto digitado fica e o erro aparece no campo. */
  onResponder: (texto: string) => Promise<void>;
  /** Só a própria resposta pode ser apagada; sem isto o botão não aparece. */
  podeApagar?: (r: RespostaDoComentario) => boolean;
  onApagar?: (r: RespostaDoComentario) => Promise<void> | void;
  /** compacto = painel da equipe (letra pequena); normal = tela do freela. */
  tamanho?: 'compacto' | 'normal';
  className?: string;
}

const TOM_DA_TAG: Record<string, string> = {
  equipe: 'text-lumos-gold',
  freela: 'text-review-fg',
  cliente: 'text-amber-500',
};

/**
 * Thread de respostas de UM comentário + campo "Responder". O texto é sempre texto puro (o React escapa) e as
 * quebras de linha são mantidas. Tudo aqui dentro para o clique no cartão do comentário (que leva o vídeo ao
 * tempo dele) não disparar.
 */
export default function RespostasDoComentario({
  respostas, podeResponder, onResponder, podeApagar, onApagar, tamanho = 'normal', className,
}: Props) {
  const compacto = tamanho === 'compacto';
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  if (!respostas.length && !podeResponder) return null;

  const enviar = async () => {
    if (enviando) return;
    const v = validarResposta(texto);
    if (!v.ok) { setErro(v.mensagem); return; }
    setEnviando(true); setErro(null);
    try {
      await onResponder(v.texto);
      setTexto(''); setAberto(false);
    } catch (e) {
      setErro(mensagemDeErroDaResposta(e));
      campoRef.current?.focus();
    } finally {
      setEnviando(false);
    }
  };

  // Enter envia; Shift+Enter quebra linha. No celular o Enter só quebra linha (o envio é pelo botão).
  const aoTeclar = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    e.preventDefault();
    enviar();
  };

  const cancelar = () => { setAberto(false); setTexto(''); setErro(null); };
  const miudo = compacto ? 'text-[10px]' : 'text-xs';
  const corpo = compacto ? 'text-[11px]' : 'text-sm';

  return (
    <div
      className={clsx('min-w-0', className)}
      onClick={e => e.stopPropagation()}
      data-respostas-do-comentario
    >
      {respostas.length > 0 && (
        <ul className="mt-2 space-y-2 border-l-2 border-lumos-border pl-2.5" aria-label="Respostas">
          {respostas.map(r => (
            <li key={r.id} className="min-w-0">
              <div className={clsx('flex flex-wrap items-center gap-x-1.5 gap-y-0.5', miudo)}>
                <span className="min-w-0 truncate font-bold text-lumos-text-primary">{r.author_name}</span>
                <span className={clsx('font-black uppercase tracking-wide', compacto ? 'text-[8px]' : 'text-[10px]', TOM_DA_TAG[r.author_tipo])}>
                  {rotuloDoAutorDaResposta(r.author_tipo)}
                </span>
                <span className="text-lumos-text-secondary" title={new Date(r.created_at).toLocaleString('pt-BR')}>
                  {tempoRelativo(r.created_at)}
                </span>
                {onApagar && podeApagar?.(r) && (
                  <button
                    type="button"
                    onClick={() => onApagar(r)}
                    title="Apagar minha resposta"
                    aria-label="Apagar minha resposta"
                    className="ml-auto flex h-11 w-11 items-center justify-center rounded text-lumos-text-secondary hover:bg-lumos-text-secondary/10 hover:text-lumos-text-primary lg:h-6 lg:w-6"
                  >
                    <Trash2 className="h-4 w-4 lg:h-3 lg:w-3" />
                  </button>
                )}
              </div>
              <p className={clsx('mt-0.5 whitespace-pre-wrap break-words leading-snug text-lumos-text-secondary', corpo)}>{r.body}</p>
            </li>
          ))}
        </ul>
      )}

      {podeResponder && !aberto && (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className={clsx(
            'mt-1 inline-flex h-11 items-center gap-1 rounded px-1 font-bold text-lumos-text-secondary hover:text-lumos-text-primary lg:h-7',
            miudo,
          )}
        >
          <CornerDownRight className="h-3.5 w-3.5" /> Responder
        </button>
      )}

      {podeResponder && aberto && (
        <div className="mt-2 space-y-1.5">
          <textarea
            ref={campoRef}
            value={texto}
            onChange={e => { setTexto(e.target.value); if (erro) setErro(null); }}
            onKeyDown={aoTeclar}
            rows={2}
            autoFocus
            aria-label="Escreva sua resposta"
            placeholder="Escreva uma resposta…"
            maxLength={LIMITE_RESPOSTA}
            readOnly={enviando}
            className={clsx('input-lumos max-h-40 min-h-[44px] w-full resize-y py-1.5 text-base leading-snug', compacto ? 'lg:text-[11px]' : 'lg:text-sm')}
          />
          {erro && <p role="alert" className={clsx('text-red-500', miudo)}>{erro}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={enviar}
              disabled={enviando || !texto.trim()}
              className="btn-primary h-11 rounded-lumos px-4 text-[10px] font-black uppercase tracking-widest disabled:opacity-40 lg:h-7 lg:px-3"
            >
              {enviando ? 'Enviando…' : 'Enviar'}
            </button>
            <button
              type="button"
              onClick={cancelar}
              disabled={enviando}
              className="h-11 rounded-lumos border border-lumos-border px-4 text-[10px] font-bold text-lumos-text-secondary hover:text-lumos-text-primary disabled:opacity-40 lg:h-7 lg:px-3"
            >
              Cancelar
            </button>
            <span className={clsx('ml-auto text-lumos-text-secondary/60 max-lg:hidden', compacto ? 'text-[9px]' : 'text-[10px]')}>
              <span className="[@media(pointer:coarse)]:hidden">Enter envia · Shift+Enter quebra linha</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
