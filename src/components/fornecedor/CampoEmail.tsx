import { useId, useState } from 'react';
import { emailValido, normalizarEmail, sugerirDominio } from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

interface Props {
  variante: Variante;
  valor: string;
  onChange: (v: string) => void;
  /** Cadastro público: obrigatório, com formato válido. */
  obrigatorio?: boolean;
  /** Mensagem de erro vinda do envio (campo vazio ou formato inválido). */
  erro?: string | null;
  /** Nome do campo, usado para levar o foco ao primeiro erro. */
  campo?: string;
  /** Editor interno: avisa que sem e-mail não dá para convidar para o Acesso Freela nem cobrar a NF. */
  avisarSemEmail?: boolean;
  rotulo?: string;
}

const MENSAGEM_OBRIGATORIO = 'Informe seu e-mail para enviar o cadastro.';

/** E-mail com sugestão de domínio ("Você quis dizer ana@gmail.com?") e aviso de formato. */
export default function CampoEmail({ variante, valor, onChange, obrigatorio, erro, campo, avisarSemEmail, rotulo = 'E-mail' }: Props) {
  const id = useId();
  const e = estilosDa(variante);
  const [tocado, setTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();

  const limpo = normalizarEmail(valor);
  const sugestao = tocado && limpo ? sugerirDominio(limpo) : null;
  const chaveSugestao = `sug|${limpo}`;
  const formatoRuim = tocado && !!limpo && !emailValido(limpo);
  const chaveFormato = `fmt|${limpo}`;
  const semEmail = tocado && !limpo && !!avisarSemEmail;
  const chaveSem = 'sem';

  return (
    <div className="space-y-2">
      <label htmlFor={id} className={e.rotulo} style={e.rotuloStyle}>
        {rotulo}{obrigatorio ? ' *' : ''}
      </label>
      <input
        id={id}
        data-campo={campo}
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        required={obrigatorio}
        aria-invalid={erro ? true : undefined}
        className={`${e.campo} ${erro ? '!border-red-400' : ''}`}
        placeholder="Ex: contato@parceiro.com"
        value={valor}
        onChange={ev => { ev.currentTarget.setCustomValidity(''); onChange(ev.target.value); }}
        onInvalid={ev => { if (!ev.currentTarget.value) ev.currentTarget.setCustomValidity(MENSAGEM_OBRIGATORIO); }}
        onBlur={() => setTocado(true)}
      />
      {erro && <p role="alert" className="text-xs font-semibold text-red-400">{erro}</p>}
      {sugestao && !dispensado(chaveSugestao) && (
        <AvisoCampo
          variante={variante}
          texto={<>Você quis dizer <b>{sugestao}</b>?</>}
          acoes={[{ rotulo: 'Usar', onClick: () => onChange(sugestao) }]}
          onManter={() => dispensar(chaveSugestao)}
        />
      )}
      {!sugestao && formatoRuim && !erro && !dispensado(chaveFormato) && (
        <AvisoCampo
          variante={variante}
          texto="Esse e-mail parece incompleto. Confira o que foi digitado."
          onManter={obrigatorio ? undefined : () => dispensar(chaveFormato)}
        />
      )}
      {semEmail && !dispensado(chaveSem) && (
        <AvisoCampo
          variante={variante}
          tom="info"
          texto="Sem e-mail não dá para convidar para o Acesso Freela nem cobrar a NF."
          onManter={() => dispensar(chaveSem)}
        />
      )}
    </div>
  );
}
