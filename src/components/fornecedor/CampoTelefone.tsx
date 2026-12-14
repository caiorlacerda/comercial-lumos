import { useId, useState } from 'react';
import { avisoDoTelefone, mascararTelefone, soDigitos } from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

interface Props {
  variante: Variante;
  rotulo?: string;
  valor: string;
  onChange: (v: string) => void;
}

/** Telefone com máscara ((11) 99999-9999), aceita colar "+55 …". Número fora do padrão só AVISA. */
export default function CampoTelefone({ variante, rotulo = 'Telefone de contato', valor, onChange }: Props) {
  const id = useId();
  const e = estilosDa(variante);
  const [tocado, setTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();
  const chave = `tel|${soDigitos(valor)}`;
  const aviso = tocado && !dispensado(chave) ? avisoDoTelefone(valor) : null;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className={e.rotulo} style={e.rotuloStyle}>{rotulo}</label>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        className={e.campo}
        placeholder="Ex: (11) 99999-9999"
        value={valor}
        onChange={ev => onChange(mascararTelefone(ev.target.value))}
        onBlur={() => setTocado(true)}
      />
      {aviso && <AvisoCampo variante={variante} texto={aviso} onManter={() => dispensar(chave)} />}
    </div>
  );
}
