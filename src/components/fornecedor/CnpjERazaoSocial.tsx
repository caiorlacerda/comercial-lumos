import { useEffect, useRef, useState } from 'react';
import { consultarCnpj, limparCacheDeConsultas, patchDaReceita, type DadosCnpj } from '@/lib/consultaExterna';
import { soDigitos, validarCnpj, type DadosCadastro, type ErrosDoCadastro } from '@/lib/fornecedorDados';
import CampoDocumento from './CampoDocumento';
import CampoTexto from './CampoTexto';
import CartaoReceita from './CartaoReceita';
import { type Variante } from './estilos';

interface Props {
  variante: Variante;
  valor: DadosCadastro;
  onChange: (patch: Partial<DadosCadastro>) => void;
  erros?: ErrosDoCadastro;
  /** Marca com * os campos que o envio exige. */
  exigeCnpj?: boolean;
  exigeRazaoSocial?: boolean;
}

/**
 * CNPJ (com busca na Receita) e razão social, dentro de uma grade de 2 colunas. Serve à empresa e à
 * PJ que paga um profissional; no segundo caso a Receita nunca mexe no nome da pessoa.
 */
export default function CnpjERazaoSocial({ variante, valor, onChange, erros, exigeCnpj, exigeRazaoSocial }: Props) {
  const ref = useRef(valor);
  ref.current = valor;
  // Só consulta depois que a pessoa mexe no CNPJ (abrir um cadastro salvo não dispara nada).
  const [interagiu, setInteragiu] = useState(false);
  const [receita, setReceita] = useState<DadosCnpj | null>(null);
  const [ignorados, setIgnorados] = useState<ReadonlySet<string>>(new Set());
  const razaoDaReceita = useRef<string | undefined>(undefined);

  useEffect(() => { limparCacheDeConsultas(); }, []);

  const digitos = soDigitos(valor.cnpj);
  useEffect(() => {
    if (!interagiu || digitos.length !== 14 || !validarCnpj(digitos)) { setReceita(null); return; }
    let cancelado = false;
    consultarCnpj(digitos).then(r => {
      if (cancelado || !r) return;
      setReceita(r);
      const patch = patchDaReceita(ref.current, r, { razaoAnterior: razaoDaReceita.current });
      if (patch.razaoSocial) razaoDaReceita.current = patch.razaoSocial;
      if (Object.keys(patch).length) onChange(patch);
    });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interagiu, digitos, valor.tipo]);

  const mostrar = receita && receita.cnpj === digitos && !ignorados.has(receita.cnpj);
  const ignorar = (cnpj: string) => setIgnorados(prev => new Set(prev).add(cnpj));

  return (
    <>
      <CampoDocumento
        variante={variante}
        modo="cnpj"
        rotulo={`CNPJ${exigeCnpj ? ' *' : ''}`}
        valor={valor.cnpj}
        onChange={cnpj => { setInteragiu(true); onChange({ cnpj }); }}
        erro={erros?.cnpj}
      />
      <CampoTexto
        variante={variante}
        rotulo={`Razão social${exigeRazaoSocial ? ' *' : ''}`}
        campo="razaoSocial"
        erro={erros?.razaoSocial}
        autoComplete="organization"
        placeholder="Como está no CNPJ"
        value={valor.razaoSocial}
        onChange={razaoSocial => onChange({ razaoSocial })}
      />
      {mostrar && (
        <div className="md:col-span-2">
          <CartaoReceita
            variante={variante}
            dados={receita}
            temAlgoParaUsar={Object.keys(patchDaReceita(valor, receita, { trocar: true })).length > 0}
            onUsar={() => { onChange(patchDaReceita(valor, receita, { trocar: true })); ignorar(receita.cnpj); }}
            onIgnorar={() => ignorar(receita.cnpj)}
            onSouPessoa={valor.tipo === 'empresa' ? () => onChange({ tipo: 'profissional', recebePorEmpresa: true }) : undefined}
          />
        </div>
      )}
    </>
  );
}
