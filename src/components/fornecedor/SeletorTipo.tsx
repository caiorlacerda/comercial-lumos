import { clsx } from 'clsx';
import { Building2, User } from 'lucide-react';
import type { TipoFornecedor } from '@/lib/fornecedorDados';
import { estilosDa, type Variante } from './estilos';

const OPCOES: Record<Variante, { id: TipoFornecedor; titulo: string; descricao: string }[]> = {
  publico: [
    { id: 'profissional', titulo: 'Sou profissional / freela', descricao: 'Cadastro individual, com os seus dados pessoais para a produção (mesmo que você receba por PJ ou MEI).' },
    { id: 'empresa', titulo: 'Somos uma empresa', descricao: 'Locadoras, estúdios, produtoras parceiras e fornecedores corporativos.' },
  ],
  interno: [
    { id: 'profissional', titulo: 'Profissional / Pessoa', descricao: 'Freela individual, mesmo que receba por PJ ou MEI.' },
    { id: 'empresa', titulo: 'Empresa', descricao: 'Locadora, estúdio, produtora parceira ou fornecedor corporativo.' },
  ],
};

/** Primeira escolha do cadastro: pessoa ou empresa. */
export default function SeletorTipo({ variante, valor, onChange }: {
  variante: Variante;
  valor: TipoFornecedor | null;
  onChange: (t: TipoFornecedor) => void;
}) {
  const e = estilosDa(variante);
  return (
    <div role="radiogroup" aria-label="Tipo de cadastro" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {OPCOES[variante].map(o => {
        const Icone = o.id === 'empresa' ? Building2 : User;
        const ativo = valor === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={ativo}
            onClick={() => onChange(o.id)}
            className={clsx('flex min-h-[88px] items-start gap-3 rounded-xl border p-4 text-left transition-colors', ativo ? e.opcaoAtiva : e.opcao)}
          >
            <Icone className="mt-0.5 h-5 w-5 flex-shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm font-bold">{o.titulo}</span>
              <span className="mt-1 block text-xs leading-relaxed opacity-70">{o.descricao}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
