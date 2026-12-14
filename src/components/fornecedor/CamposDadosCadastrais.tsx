import { useEffect, useId, useRef, useState, type Ref } from 'react';
import {
  avaliarNome, mascararDocumento, soDigitos, validarCnpj, type Atuacao,
} from '@/lib/fornecedorDados';
import {
  consultarCep, consultarCnpj, limparCacheDeConsultas, nomeSugeridoDaReceita, type DadosCep, type DadosCnpj,
} from '@/lib/consultaExterna';
import AvisoCampo from './AvisoCampo';
import CampoDocumento, { remascararDocumento } from './CampoDocumento';
import CampoEmail from './CampoEmail';
import CampoTelefone from './CampoTelefone';
import CartaoReceita from './CartaoReceita';
import SeletorAtuacao from './SeletorAtuacao';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

/** Valores do formulário como aparecem na tela (documento e telefone já com máscara). */
export interface DadosCadastro {
  atuacao: Atuacao | null;
  nome: string;
  documento: string;
  telefone: string;
  email: string;
  cidade: string;
  /** Só ajuda a achar a cidade; não é gravado. */
  cep: string;
}

export const CADASTRO_VAZIO: DadosCadastro = {
  atuacao: null, nome: '', documento: '', telefone: '', email: '', cidade: '', cep: '',
};

const TEXTOS: Record<Atuacao | 'indefinida', { nome: string; ajudaNome?: string; exemplo: string; documento: string; exemploDocumento: string }> = {
  pf: {
    nome: 'Nome completo',
    ajudaNome: 'Como está no seu documento. Não precisa colocar CPF aqui.',
    exemplo: 'Ex.: Ana Souza Lima',
    documento: 'CPF',
    exemploDocumento: '000.000.000-00',
  },
  mei: {
    nome: 'Seu nome completo',
    ajudaNome: 'O nome da pessoa, não a razão social do CNPJ (sem números).',
    exemplo: 'Ex.: Ana Souza Lima',
    documento: 'CNPJ do MEI',
    exemploDocumento: '00.000.000/0000-00',
  },
  empresa: {
    nome: 'Nome da empresa',
    ajudaNome: 'Pode ser a razão social ou o nome fantasia.',
    exemplo: 'Ex.: Estúdio Alfa Produções Ltda',
    documento: 'CNPJ da empresa',
    exemploDocumento: '00.000.000/0000-00',
  },
  indefinida: {
    nome: 'Nome / Razão social',
    exemplo: 'Ex.: Ana Souza Lima',
    documento: 'CPF ou CNPJ',
    exemploDocumento: '000.000.000-00 ou 00.000.000/0000-00',
  },
};

interface Props {
  variante: Variante;
  valor: DadosCadastro;
  onChange: (patch: Partial<DadosCadastro>) => void;
  /** Cadastro público: CEP opcional (só para achar a cidade). */
  comCep?: boolean;
  /** Cadastro público: e-mail obrigatório. */
  emailObrigatorio?: boolean;
  erroEmail?: string | null;
  emailRef?: Ref<HTMLInputElement>;
  /** Editor interno: avisa que sem e-mail não dá para convidar o freela nem cobrar a NF. */
  avisarSemEmail?: boolean;
}

function mascararCep(s: string): string {
  const d = soDigitos(s).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/**
 * Bloco "Dados cadastrais": Como você atua?, nome, documento, telefone, e-mail, cidade (+CEP).
 * Mesmo código no cadastro público e no editor interno (`variante` só troca as classes).
 * Nenhum aviso bloqueia o envio; as correções são de 1 clique.
 */
export default function CamposDadosCadastrais({
  variante, valor, onChange, comCep, emailObrigatorio, erroEmail, emailRef, avisarSemEmail,
}: Props) {
  const e = estilosDa(variante);
  const idNome = useId();
  const idCidade = useId();
  const idCep = useId();
  const textos = TEXTOS[valor.atuacao ?? 'indefinida'];

  const ref = useRef(valor);
  ref.current = valor;

  const [nomeTocado, setNomeTocado] = useState(false);
  const { dispensado, dispensar } = useDispensados();

  // Receita (CNPJ): só consulta depois que a pessoa mexe no documento ou na opção.
  const [interagiu, setInteragiu] = useState(false);
  const [receita, setReceita] = useState<DadosCnpj | null>(null);
  const [ignorados, setIgnorados] = useState<ReadonlySet<string>>(new Set());
  const [nomeDaReceita, setNomeDaReceita] = useState(false);
  // CEP (ViaCEP)
  const [cepSugestao, setCepSugestao] = useState<DadosCep | null>(null);
  const [cidadeDoCep, setCidadeDoCep] = useState(false);

  useEffect(() => { limparCacheDeConsultas(); }, []);

  const digitosDoc = soDigitos(valor.documento);
  useEffect(() => {
    if (!interagiu || digitosDoc.length !== 14 || !validarCnpj(digitosDoc) || valor.atuacao === 'pf') {
      setReceita(null);
      return;
    }
    let cancelado = false;
    consultarCnpj(digitosDoc).then(r => {
      if (cancelado || !r) return;
      setReceita(r);
      // Nome vazio: pré-preenche, mas visível ("preenchido pela Receita — confira") e editável.
      if (!ref.current.nome.trim()) {
        const sugestao = nomeSugeridoDaReceita(r, ref.current.atuacao);
        if (sugestao) { onChange({ nome: sugestao }); setNomeDaReceita(true); }
      }
    });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interagiu, digitosDoc, valor.atuacao]);

  const mudarAtuacao = (a: Atuacao | null) => {
    setInteragiu(true);
    onChange({ atuacao: a, documento: remascararDocumento(ref.current.documento, a) });
  };

  const mostrarReceita = receita && receita.cnpj === digitosDoc && !ignorados.has(receita.cnpj);
  const nomeSugerido = receita ? nomeSugeridoDaReceita(receita, valor.atuacao) : '';

  const usarReceita = () => {
    if (!receita) return;
    const patch: Partial<DadosCadastro> = {};
    if (nomeSugerido) patch.nome = nomeSugerido;
    if (!ref.current.cidade.trim() && receita.cidade) patch.cidade = receita.cidade;
    onChange(patch);
    setNomeDaReceita(false);
    setIgnorados(prev => new Set(prev).add(receita.cnpj)); // fecha o cartão depois de aplicar
  };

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
    ? avaliarNome({ nome: valor.nome, atuacao: valor.atuacao, documento: valor.documento })
        .filter(a => !dispensado(`nome|${a.id}|${valor.nome}`))
    : [];

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <div className="md:col-span-2">
        <SeletorAtuacao variante={variante} valor={valor.atuacao} onChange={mudarAtuacao} />
      </div>

      <div className="space-y-2">
        <label htmlFor={idNome} className={e.rotulo} style={e.rotuloStyle}>{textos.nome} *</label>
        <input
          id={idNome}
          required
          type="text"
          autoComplete="name"
          className={e.campo}
          placeholder={textos.exemplo}
          value={valor.nome}
          onChange={ev => { setNomeDaReceita(false); onChange({ nome: ev.target.value }); }}
          onBlur={() => setNomeTocado(true)}
        />
        {textos.ajudaNome && <p className={e.ajuda}>{textos.ajudaNome}</p>}
        {nomeDaReceita && !mostrarReceita && <p className={`${e.ajuda} font-semibold`}>Nome preenchido pela Receita — confira.</p>}
        {avisosNome.map(a => {
          const acoes = [];
          if (a.id === 'numero') {
            if (a.corrigir) acoes.push({ rotulo: a.corrigir.rotulo, onClick: () => onChange({ nome: a.corrigir!.nome }) });
            if (a.usarComoCpf) {
              acoes.push({
                rotulo: a.usarComoCpf.rotulo,
                onClick: () => onChange({
                  nome: a.corrigir?.nome ?? valor.nome,
                  documento: mascararDocumento(a.usarComoCpf!.documento, 'auto'),
                }),
              });
            }
          } else if (a.id === 'caixa') {
            acoes.push({ rotulo: a.corrigir.rotulo, onClick: () => onChange({ nome: a.corrigir.nome }) });
          } else if (a.id === 'sufixo_empresa') {
            acoes.push({ rotulo: 'Trocar para Empresa', onClick: () => mudarAtuacao(a.trocarAtuacao) });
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
      </div>

      <CampoDocumento
        variante={variante}
        rotulo={textos.documento}
        placeholder={`Ex: ${textos.exemploDocumento}`}
        valor={valor.documento}
        onChange={v => { setInteragiu(true); onChange({ documento: v }); }}
        atuacao={valor.atuacao}
        nome={valor.nome}
        onTrocarAtuacao={mudarAtuacao}
      />

      {mostrarReceita && receita && (
        <div className="md:col-span-2">
          <CartaoReceita
            variante={variante}
            dados={receita}
            nomeSugerido={nomeSugerido}
            nomeAtual={valor.nome}
            cidadeAtual={valor.cidade}
            atuacao={valor.atuacao}
            nomePreenchidoPelaReceita={nomeDaReceita}
            onUsar={usarReceita}
            onIgnorar={() => setIgnorados(prev => new Set(prev).add(receita.cnpj))}
            onTrocarAtuacao={mudarAtuacao}
          />
        </div>
      )}

      <CampoTelefone variante={variante} valor={valor.telefone} onChange={v => onChange({ telefone: v })} />

      <CampoEmail
        variante={variante}
        valor={valor.email}
        onChange={v => onChange({ email: v })}
        obrigatorio={emailObrigatorio}
        erro={erroEmail}
        inputRef={emailRef}
        avisarSemEmail={avisarSemEmail}
      />

      {comCep && (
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

      <div className="space-y-2">
        <label htmlFor={idCidade} className={e.rotulo} style={e.rotuloStyle}>
          Cidade {comCep && <span className="normal-case tracking-normal opacity-60">(opcional)</span>}
        </label>
        <input
          id={idCidade}
          type="text"
          autoComplete="address-level2"
          className={e.campo}
          placeholder="Ex: São Paulo, SP"
          value={valor.cidade}
          onChange={ev => { setCidadeDoCep(false); setCepSugestao(null); onChange({ cidade: ev.target.value }); }}
        />
        {cidadeDoCep && <p className={e.ajuda}>Cidade preenchida pelo CEP — confira.</p>}
        {cepSugestao && (
          <AvisoCampo
            variante={variante}
            tom="info"
            texto={<>O CEP indica <b>{cepSugestao.cidade}</b>.</>}
            acoes={[{ rotulo: 'Usar', onClick: () => { onChange({ cidade: cepSugestao.cidade }); setCepSugestao(null); } }]}
            onManter={() => setCepSugestao(null)}
          />
        )}
      </div>
    </div>
  );
}
