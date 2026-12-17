import { useState, type ReactNode } from 'react';
import { erroDoCnpj, erroDoCpf, mascararDocumento, soDigitos } from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import CampoTexto from './CampoTexto';
import { type Variante } from './estilos';
import { useDispensados } from './useDispensados';

interface Props {
  variante: Variante;
  modo: 'cpf' | 'cnpj';
  rotulo: ReactNode;
  valor: string;
  onChange: (v: string) => void;
  erro?: string | null;
}

/**
 * CPF ou CNPJ com máscara progressiva. O campo de CPF aceita colar um CNPJ por inteiro (sem cortar),
 * para o erro dizer o que houve. Ao sair do campo, número errado gera aviso; quem bloqueia é o envio.
 */
export default function CampoDocumento({ variante, modo, rotulo, valor, onChange, erro }: Props) {
  const [tocado, setTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();
  const digitos = soDigitos(valor);
  const aviso = tocado && !erro && digitos ? (modo === 'cpf' ? erroDoCpf(valor) : erroDoCnpj(valor)) : null;
  return (
    <CampoTexto
      variante={variante}
      rotulo={rotulo}
      campo={modo}
      erro={erro}
      inputMode="numeric"
      autoComplete="off"
      placeholder={modo === 'cpf' ? '000.000.000-00' : '00.000.000/0000-00'}
      value={valor}
      onChange={v => onChange(mascararDocumento(v, modo === 'cpf' ? 'auto' : 'cnpj'))}
      onBlur={() => setTocado(true)}
    >
      {aviso && !dispensado(digitos) && (
        <AvisoCampo variante={variante} texto={aviso} onManter={() => dispensar(digitos)} />
      )}
    </CampoTexto>
  );
}
