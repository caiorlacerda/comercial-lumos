import { useId, useRef, useState } from 'react';
import { consultarCep, type DadosCep } from '@/lib/consultaExterna';
import {
  avaliarNome, mascararDocumento, soDigitos, type DadosCadastro, type ErrosDoCadastro,
} from '@/lib/fornecedorDados';
import { hojeLocalISO } from '@/lib/dataSemHora';
import AvisoCampo from './AvisoCampo';
import CampoDocumento from './CampoDocumento';
import CampoEmail from './CampoEmail';
import CampoTelefone from './CampoTelefone';
import CampoTexto from './CampoTexto';
import CnpjERazaoSocial from './CnpjERazaoSocial';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

interface Props {
  variante: Variante;
  valor: DadosCadastro;
  onChange: (patch: Partial<DadosCadastro>) => void;
  /** Erros do envio (cadastro público) ou de documento e data (editor). */
  erros?: ErrosDoCadastro;
  /** Cadastro público: marca com * o que o envio exige e oferece o CEP para achar a cidade. */
  publico?: boolean;
  /** Editor interno: avisa que sem e-mail não dá para convidar o freela nem cobrar a NF. */
  avisarSemEmail?: boolean;
}

function mascararCep(s: string): string {
  const d = soDigitos(s).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/**
 * Dados cadastrais da pessoa ou da empresa, conforme `valor.tipo` (o mesmo código no cadastro público
 * e no editor interno). Os dados da PJ que paga um profissional ficam em `CnpjERazaoSocial`, à parte.
 */
export default function CamposDadosCadastrais({ variante, valor, onChange, erros, publico, avisarSemEmail }: Props) {
  const e = estilosDa(variante);
  const idCep = useId();
  const empresa = valor.tipo === 'empresa';
  const obrigatorio = publico ? ' *' : '';

  const ref = useRef(valor);
  ref.current = valor;

  const [nomeTocado, setNomeTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();
  // CEP (ViaCEP)
  const [cepSugestao, setCepSugestao] = useState<DadosCep | null>(null);
  const [cidadeDoCep, setCidadeDoCep] = useState(false);

  const mudarCep = (bruto: string) => {
    const cep = mascararCep(bruto);
    onChange({ cep });
    setCepSugestao(null);
    if (soDigitos(cep).length !== 8) return;
    consultarCep(cep).then(r => {
      if (!r || mascararCep(ref.current.cep) !== cep) return;
      if (!ref.current.cidade.trim()) {
        onChange({ cidade: r.cidade });
        setCidadeDoCep(true);
      } else if (ref.current.cidade.trim() !== r.cidade) {
        setCepSugestao(r);
      }
    });
  };

  const avisosNome = nomeTocado
    ? avaliarNome({ nome: valor.nome, atuacao: empresa ? 'empresa' : 'pf', documento: valor.cpf })
        .filter(a => !dispensado(`nome|${a.id}|${valor.nome}`))
    : [];

  const campoNome = (
    <CampoTexto
      variante={variante}
      rotulo={empresa ? 'Nome fantasia / nome de exibição *' : 'Nome completo *'}
      campo="nome"
      erro={erros?.nome}
      required={!publico}
      autoComplete={empresa ? 'organization' : 'name'}
      placeholder={empresa ? 'Ex.: Estúdio Alfa' : 'Ex.: Ana Souza Lima'}
      ajuda={empresa ? 'Como a equipe conhece a empresa.' : 'Como está no seu documento. Não é o nome do CNPJ.'}
      value={valor.nome}
      onChange={nome => onChange({ nome })}
      onBlur={() => setNomeTocado(true)}
    >
      {avisosNome.map(a => {
        const acoes = [];
        if (a.id === 'numero') {
          if (a.corrigir) acoes.push({ rotulo: a.corrigir.rotulo, onClick: () => onChange({ nome: a.corrigir!.nome }) });
          if (a.usarComoCpf && !empresa) {
            acoes.push({
              rotulo: a.usarComoCpf.rotulo,
              onClick: () => onChange({ nome: a.corrigir?.nome ?? valor.nome, cpf: mascararDocumento(a.usarComoCpf!.documento, 'cpf') }),
            });
          }
        } else if (a.id === 'caixa') {
          acoes.push({ rotulo: a.corrigir.rotulo, onClick: () => onChange({ nome: a.corrigir.nome }) });
        } else if (a.id === 'sufixo_empresa') {
          acoes.push({ rotulo: 'Trocar para Empresa', onClick: () => onChange({ tipo: 'empresa' }) });
        }
        return (
          <AvisoCampo
            key={a.id}
            variante={variante}
            texto={a.texto}
            acoes={acoes}
            onManter={() => dispensar(`nome|${a.id}|${valor.nome}`)}
          />
        );
      })}
    </CampoTexto>
  );

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      {empresa ? (
        <>
          <CnpjERazaoSocial variante={variante} valor={valor} onChange={onChange} erros={erros} exigeCnpj={publico} exigeRazaoSocial={publico} />
          {campoNome}
          <CampoTexto
            variante={variante}
            rotulo={`Nome do contato / responsável${obrigatorio}`}
            campo="contatoNome"
            erro={erros?.contatoNome}
            autoComplete="name"
            placeholder="Ex.: Ana Souza"
            value={valor.contatoNome}
            onChange={contatoNome => onChange({ contatoNome })}
          />
        </>
      ) : (
        <>
          {campoNome}
          <CampoDocumento
            variante={variante}
            modo="cpf"
            rotulo={`CPF${obrigatorio}`}
            valor={valor.cpf}
            onChange={cpf => onChange({ cpf })}
            erro={erros?.cpf}
          />
          <CampoTexto
            variante={variante}
            rotulo={`RG${obrigatorio}`}
            campo="rg"
            erro={erros?.rg}
            autoComplete="off"
            placeholder="Ex.: 12.345.678-9"
            value={valor.rg}
            onChange={rg => onChange({ rg })}
          />
          <CampoTexto
            variante={variante}
            rotulo={`Data de nascimento${obrigatorio}`}
            campo="dataNascimento"
            erro={erros?.dataNascimento}
            type="date"
            autoComplete="bday"
            min="1900-01-01"
            max={hojeLocalISO()}
            value={valor.dataNascimento}
            onChange={dataNascimento => onChange({ dataNascimento })}
          />
        </>
      )}

      <CampoEmail
        variante={variante}
        valor={valor.email}
        onChange={v => onChange({ email: v })}
        obrigatorio={publico}
        erro={erros?.email}
        campo="email"
        avisarSemEmail={avisarSemEmail}
      />

      <CampoTelefone variante={variante} valor={valor.telefone} onChange={v => onChange({ telefone: v })} />

      {publico && (
        <div className="space-y-2">
          <label htmlFor={idCep} className={e.rotulo} style={e.rotuloStyle}>CEP <span className="normal-case tracking-normal opacity-60">(opcional)</span></label>
          <input
            id={idCep}
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            className={e.campo}
            placeholder="00000-000"
            value={valor.cep}
            onChange={ev => mudarCep(ev.target.value)}
          />
          <p className={e.ajuda}>Só usamos para achar a sua cidade; o CEP não fica salvo.</p>
        </div>
      )}

      <CampoTexto
        variante={variante}
        rotulo={<>Cidade {publico && <span className="normal-case tracking-normal opacity-60">(opcional)</span>}</>}
        autoComplete="address-level2"
        placeholder="Ex: São Paulo, SP"
        value={valor.cidade}
        onChange={cidade => { setCidadeDoCep(false); setCepSugestao(null); onChange({ cidade }); }}
        ajuda={cidadeDoCep ? 'Cidade preenchida pelo CEP — confira.' : undefined}
      >
        {cepSugestao && (
          <AvisoCampo
            variante={variante}
            tom="info"
            texto={<>O CEP indica <b>{cepSugestao.cidade}</b>.</>}
            acoes={[{ rotulo: 'Usar', onClick: () => { onChange({ cidade: cepSugestao.cidade }); setCepSugestao(null); } }]}
            onManter={() => setCepSugestao(null)}
          />
        )}
      </CampoTexto>
    </div>
  );
}
