import { clsx } from 'clsx';
import type { Atuacao } from '@/lib/fornecedorDados';
import { estilosDa, type Variante } from './estilos';

const OPCOES: { id: Atuacao; titulo: string; descricao: string }[] = [
  { id: 'pf', titulo: 'Pessoa física', descricao: 'Recebo como pessoa (CPF)' },
  { id: 'mei', titulo: 'MEI', descricao: 'Tenho CNPJ de MEI' },
  { id: 'empresa', titulo: 'Empresa', descricao: 'Tenho uma empresa (Ltda, ME, EPP…)' },
];

interface Props {
  variante: Variante;
  valor: Atuacao | null;
  onChange: (a: Atuacao | null) => void;
}

/**
 * Primeira pergunta do cadastro: "Como você atua?". NÃO é obrigatória e não vem marcada;
 * tocar de novo na opção marcada desmarca. A resposta muda rótulos, máscara e o `tipo` gravado.
 */
export default function SeletorAtuacao({ variante, valor, onChange }: Props) {
  const e = estilosDa(variante);
  return (
    <div role="radiogroup" aria-labelledby="atuacao-rotulo" className="space-y-2">
      <span id="atuacao-rotulo" className={e.rotulo} style={e.rotuloStyle}>
        Como você atua? <span className="opacity-60 normal-case tracking-normal">(opcional)</span>
      </span>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {OPCOES.map(o => {
          const ativa = valor === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={ativa}
              onClick={() => onChange(ativa ? null : o.id)}
              className={clsx(
                'flex min-h-[64px] flex-col items-start justify-center rounded-xl border px-4 py-3 text-left transition-colors',
                ativa ? e.opcaoAtiva : e.opcao,
              )}
            >
              <span className="text-sm font-bold">{o.titulo}</span>
              <span className="mt-0.5 text-xs opacity-70">{o.descricao}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
