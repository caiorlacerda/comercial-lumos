import { clsx } from 'clsx';
import type { DadosCnpj } from '@/lib/consultaExterna';
import { nomeLimpoEFormatado, type Atuacao } from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { type Variante } from './estilos';

interface Props {
  variante: Variante;
  dados: DadosCnpj;
  /** Nome que seria aplicado ao clicar em "Usar" (já sem o prefixo numérico do MEI e em "Título"). */
  nomeSugerido: string;
  nomeAtual: string;
  cidadeAtual: string;
  atuacao: Atuacao | null;
  /** O nome atual veio desta consulta (mostra "confira"). */
  nomePreenchidoPelaReceita: boolean;
  onUsar: () => void;
  onIgnorar: () => void;
  onTrocarAtuacao: (a: Atuacao) => void;
}

/** "Encontramos na Receita…": sugestão a partir do CNPJ. Nunca troca o nome digitado sem clicar em "Usar". */
export default function CartaoReceita({
  variante, dados, nomeSugerido, nomeAtual, cidadeAtual, atuacao, nomePreenchidoPelaReceita, onUsar, onIgnorar, onTrocarAtuacao,
}: Props) {
  const publico = variante === 'publico';
  const nomeJaIgual = nomeAtual.trim() === nomeSugerido;
  const cidadeAPreencher = !cidadeAtual.trim() && !!dados.cidade;
  const temAlgoParaUsar = (!nomeJaIgual && !!nomeSugerido) || cidadeAPreencher;
  const linha = (rotulo: string, valor: string) => valor ? (
    <div className="flex gap-2"><dt className="w-24 flex-shrink-0 opacity-60">{rotulo}</dt><dd className="min-w-0 break-words font-semibold">{valor}</dd></div>
  ) : null;
  return (
    <div className="space-y-2">
      <div className={clsx('rounded-xl border p-4 text-xs', publico ? 'border-[#efc700]/50 bg-[#efc700]/10 text-white' : 'border-lumos-yellow/50 bg-lumos-yellow/10 text-lumos-text-primary')}>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-widest opacity-80">Encontramos na Receita</p>
        <dl className="space-y-1">
          {linha('Nome sugerido', nomeSugerido)}
          {nomeLimpoEFormatado(dados.razaoSocial) !== nomeSugerido && linha('Razão social', nomeLimpoEFormatado(dados.razaoSocial))}
          {nomeLimpoEFormatado(dados.nomeFantasia) !== nomeSugerido && linha('Nome fantasia', nomeLimpoEFormatado(dados.nomeFantasia))}
          {linha('Cidade', dados.cidade ?? '')}
          {linha('Situação', dados.situacao)}
          {linha('Endereço', dados.endereco && `${dados.endereco} (só para conferência)`)}
        </dl>
        {nomePreenchidoPelaReceita && (
          <p className="mt-2 font-semibold">Nome preenchido pela Receita — confira.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {temAlgoParaUsar && (
            <button
              type="button"
              onClick={onUsar}
              className={clsx('min-h-9 rounded-full px-4 text-xs font-bold transition hover:brightness-110', publico ? 'bg-[#efc700] text-[#161616]' : 'bg-lumos-yellow text-black')}
            >
              {nomeJaIgual ? 'Usar a cidade' : cidadeAPreencher ? 'Usar nome e cidade' : 'Usar o nome'}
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
      {atuacao === 'empresa' && dados.mei && (
        <AvisoCampo variante={variante} tom="info" texto="Pela Receita este CNPJ é de MEI. Você atua como MEI?" acoes={[{ rotulo: 'Trocar para MEI', onClick: () => onTrocarAtuacao('mei') }]} />
      )}
      {atuacao === 'mei' && !dados.mei && (
        <AvisoCampo variante={variante} tom="info" texto="A Receita não mostra este CNPJ como MEI. Você atua como Empresa?" acoes={[{ rotulo: 'Trocar para Empresa', onClick: () => onTrocarAtuacao('empresa') }]} />
      )}
    </div>
  );
}
