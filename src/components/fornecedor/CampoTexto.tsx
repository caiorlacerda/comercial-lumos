import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { estilosDa, type Variante } from './estilos';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  variante: Variante;
  rotulo: ReactNode;
  /** Nome do campo, usado para levar o foco ao primeiro erro. */
  campo?: string;
  erro?: string | null;
  ajuda?: ReactNode;
  onChange: (v: string) => void;
  /** Avisos abaixo do campo. */
  children?: ReactNode;
}

/** Rótulo, input, erro e ajuda no estilo do formulário de fornecedor. */
export default function CampoTexto({ variante, rotulo, campo, erro, ajuda, onChange, children, className, ...input }: Props) {
  const id = useId();
  const e = estilosDa(variante);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className={e.rotulo} style={e.rotuloStyle}>{rotulo}</label>
      <input
        id={id}
        type="text"
        data-campo={campo}
        aria-invalid={erro ? true : undefined}
        className={`${e.campo} ${erro ? '!border-red-400' : ''} ${className ?? ''}`}
        onChange={ev => onChange(ev.target.value)}
        {...input}
      />
      {erro && <p role="alert" className="text-xs font-semibold text-red-400">{erro}</p>}
      {ajuda && <p className={e.ajuda}>{ajuda}</p>}
      {children}
    </div>
  );
}
