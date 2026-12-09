import { useState } from 'react';
import { X } from 'lucide-react';
import { clsx } from 'clsx';
import { TAGS_SUGERIDAS, MAX_TAGS, adicionarTag, removerTag } from '@/lib/portfolio';

/** Campo de tags com chips e sugestões rápidas. Compartilhado entre promover um vídeo e promover em lote. */
export function TagsEditor({ tags, onChange, id = 'pf-tag' }: { tags: string[]; onChange: (t: string[]) => void; id?: string }) {
  const [texto, setTexto] = useState('');
  const confirmar = () => {
    if (!texto.trim()) return;
    onChange(adicionarTag(tags, texto));
    setTexto('');
  };
  const sugestoes = TAGS_SUGERIDAS.filter(s => !tags.some(t => t.toLowerCase() === s.toLowerCase()));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lumos border border-lumos-border bg-lumos-bg/40 p-2 focus-within:border-lumos-yellow/60">
        {tags.map(t => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-lumos-yellow/15 border border-lumos-yellow/40 text-lumos-yellow text-[11px] font-bold pl-2.5 pr-1 py-0.5">
            {t}
            <button type="button" onClick={() => onChange(removerTag(tags, t))} aria-label={`Remover ${t}`} className="rounded-full p-0.5 hover:bg-lumos-yellow/20"><X className="w-3 h-3" /></button>
          </span>
        ))}
        <input id={id} value={texto} onChange={e => setTexto(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); confirmar(); }
            else if (e.key === 'Backspace' && !texto && tags.length) onChange(tags.slice(0, -1));
          }}
          onBlur={confirmar}
          disabled={tags.length >= MAX_TAGS}
          placeholder={tags.length >= MAX_TAGS ? 'Limite de tags' : tags.length ? 'Nova tag…' : 'Digite e tecle Enter'}
          className="flex-1 min-w-[110px] bg-transparent outline-none text-sm text-lumos-text-primary placeholder:text-lumos-text-secondary/60 h-6" />
      </div>
      {sugestoes.length > 0 && tags.length < MAX_TAGS && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {sugestoes.map(s => (
            <button key={s} type="button" onClick={() => onChange(adicionarTag(tags, s))}
              className="rounded-full border border-lumos-border text-lumos-text-secondary text-[11px] font-semibold px-2.5 py-0.5 hover:border-lumos-yellow/50 hover:text-lumos-text-primary">
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Interruptor "Mostrar nome do cliente no link público". O texto é parte do <label>: clicar nele alterna uma vez só. */
export function ToggleMostrarCliente({ valor, onChange }: { valor: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer select-none rounded-lumos border border-lumos-border p-3">
      <button type="button" role="switch" aria-checked={valor} onClick={() => onChange(!valor)}
        className={clsx('relative mt-0.5 h-5 w-9 flex-shrink-0 rounded-full transition-colors', valor ? 'bg-lumos-yellow' : 'bg-lumos-text-secondary/30')}>
        <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', valor ? 'left-[18px]' : 'left-0.5')} />
      </button>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-lumos-text-primary">Mostrar nome do cliente no link público</span>
        <span className="block text-[11px] text-lumos-text-secondary mt-0.5">Desligado, o link não revela para quem o vídeo foi feito.</span>
      </span>
    </label>
  );
}
