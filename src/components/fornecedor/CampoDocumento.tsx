import { useId, useState } from 'react';
import {
  avaliarDocumento, mascararDocumento, modoDaAtuacao, soDigitos, type Atuacao,
} from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

/** Reaplica a máscara quando a opção "Como você atua?" muda (sem perder dígitos). */
export function remascararDocumento(doc: string, atuacao: Atuacao | null): string {
  return mascararDocumento(doc, modoDaAtuacao(atuacao));
}

interface Props {
  variante: Variante;
  rotulo: string;
  placeholder: string;
  valor: string;
  onChange: (v: string) => void;
  atuacao: Atuacao | null;
  nome: string;
  onTrocarAtuacao: (a: Atuacao) => void;
}

/** CPF/CNPJ com máscara progressiva. Dígito verificador errado ou número que não combina com a opção só AVISAM. */
export default function CampoDocumento({ variante, rotulo, placeholder, valor, onChange, atuacao, nome, onTrocarAtuacao }: Props) {
  const id = useId();
  const e = estilosDa(variante);
  const [tocado, setTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();
  const avisos = tocado
    ? avaliarDocumento({ documento: valor, atuacao, nome }).filter(a => !dispensado(`${a.id}|${soDigitos(valor)}|${atuacao}`))
    : [];
  return (
    <div className="space-y-2">
      <label htmlFor={id} className={e.rotulo} style={e.rotuloStyle}>{rotulo}</label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className={e.campo}
        placeholder={placeholder}
        value={valor}
        onChange={ev => onChange(mascararDocumento(ev.target.value, modoDaAtuacao(atuacao)))}
        onBlur={() => setTocado(true)}
      />
      {avisos.map(a => (
        <AvisoCampo
          key={a.id}
          variante={variante}
          texto={a.texto}
          acoes={a.id === 'combina' ? [{ rotulo: 'Trocar a opção', onClick: () => onTrocarAtuacao(a.trocarAtuacao) }] : []}
          onManter={() => dispensar(`${a.id}|${soDigitos(valor)}|${atuacao}`)}
        />
      ))}
    </div>
  );
}
