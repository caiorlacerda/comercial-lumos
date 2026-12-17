import { clsx } from 'clsx';
import type { DadosCnpj } from '@/lib/consultaExterna';
import { nomeLimpoEFormatado } from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { type Variante } from './estilos';

interface Props {
  variante: Variante;
  dados: DadosCnpj;
  /** Há algo que "Usar estes dados" mudaria no formulário. */
  temAlgoParaUsar: boolean;
  onUsar: () => void;
  onIgnorar: () => void;
  /** Empresa cadastrando um CNPJ de MEI: talvez seja uma pessoa. */
  onSouPessoa?: () => void;
}

/** "Encontramos na Receita…": dados do CNPJ. Nunca troca o que foi digitado sem clicar em "Usar". */
export default function CartaoReceita({ variante, dados, temAlgoParaUsar, onUsar, onIgnorar, onSouPessoa }: Props) {
  const publico = variante === 'publico';
  const linha = (rotulo: string, valor: string) => valor ? (
    <div className="flex gap-2"><dt className="w-28 flex-shrink-0 opacity-60">{rotulo}</dt><dd className="min-w-0 break-words font-semibold">{valor}</dd></div>
  ) : null;
  return (
    <div className="space-y-2">
      <div className={clsx('rounded-xl border p-4 text-xs', publico ? 'border-[#efc700]/50 bg-[#efc700]/10 text-white' : 'border-lumos-yellow/50 bg-lumos-yellow/10 text-lumos-text-primary')}>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-widest opacity-80">Encontramos na Receita</p>
        <dl className="space-y-1">
          {linha('Razão social', dados.razaoSocial)}
          {linha('Nome fantasia', nomeLimpoEFormatado(dados.nomeFantasia))}
          {linha('Cidade', dados.cidade ?? '')}
          {linha('Situação', dados.situacao)}
          {linha('Endereço', dados.endereco && `${dados.endereco} (só para conferência)`)}
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {temAlgoParaUsar && (
            <button
              type="button"
              onClick={onUsar}
              className={clsx('min-h-9 rounded-full px-4 text-xs font-bold transition hover:brightness-110', publico ? 'bg-[#efc700] text-[#161616]' : 'bg-lumos-yellow text-black')}
            >
              Usar estes dados
            </button>
          )}
          <button type="button" onClick={onIgnorar} className={clsx('min-h-9 px-3 text-xs font-semibold underline-offset-2 hover:underline', publico ? 'text-white/80' : 'text-lumos-text-secondary')}>
            Ignorar
          </button>
        </div>
      </div>
      {!dados.situacaoAtiva && (
        <AvisoCampo variante={variante} tom="info" texto={`A Receita mostra o CNPJ como ${dados.situacao}.`} />
      )}
      {onSouPessoa && dados.mei && (
        <AvisoCampo
          variante={variante}
          tom="info"
          texto="Pela Receita este CNPJ é de MEI. Se você é uma pessoa que presta serviço, o cadastro é o de profissional."
          acoes={[{ rotulo: 'Sou profissional / freela', onClick: onSouPessoa }]}
        />
      )}
    </div>
  );
}
