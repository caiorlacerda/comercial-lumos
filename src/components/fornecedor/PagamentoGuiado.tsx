import { useId, useState } from 'react';
import { clsx } from 'clsx';
import { acharBanco, BANCOS, filtrarBancos, type Banco } from '@/lib/bancos';
import {
  avaliarDocumento, limparAgenciaOuConta, mascararChavePix, mascararDocumento, normalizarEmail, ROTULO_CHAVE_PIX,
  soDigitos, sugerirDominio, tipoDoDocumento, validarChavePix,
  type DadosPagamento, type TipoChavePix,
} from '@/lib/fornecedorDados';
import AvisoCampo from './AvisoCampo';
import { estilosDa, type Variante } from './estilos';
import { useDispensados } from './useDispensados';

const TIPOS: { id: TipoChavePix; rotulo: string }[] = [
  { id: 'cpf', rotulo: 'CPF' },
  { id: 'cnpj', rotulo: 'CNPJ' },
  { id: 'email', rotulo: 'E-mail' },
  { id: 'celular', rotulo: 'Celular' },
  { id: 'aleatoria', rotulo: 'Chave aleatória' },
  { id: 'nenhuma', rotulo: 'Não tenho PIX' },
];

const EXEMPLO_CHAVE: Record<Exclude<TipoChavePix, 'nenhuma'>, string> = {
  cpf: '000.000.000-00',
  cnpj: '00.000.000/0000-00',
  email: 'seu@email.com',
  celular: '(11) 99999-9999',
  aleatoria: '123e4567-e89b-12d3-a456-426614174000',
};

interface Props {
  variante: Variante;
  valor: DadosPagamento;
  onChange: (patch: Partial<DadosPagamento>) => void;
  /** CPF/CNPJ de quem recebe, para avisar quando a chave PIX for de outro documento. */
  documentoCadastro: string;
  titulo?: string;
  /** Texto do botão "o titular é o próprio" (pessoa, PJ ou empresa). */
  titularProprio?: { titulo: string; descricao: string };
}

/**
 * "Como você quer receber?": PIX, banco, agência, conta e titular. Tudo opcional e nada bloqueia;
 * o resultado vira um texto padronizado em `payment_info` (ver `montarPaymentInfo`).
 */
export default function PagamentoGuiado({
  variante, valor, onChange, documentoCadastro,
  titulo = 'Como você quer receber?',
  titularProprio = { titulo: 'Sou eu', descricao: 'É o CPF ou CNPJ que informei' },
}: Props) {
  const e = estilosDa(variante);
  const idChave = useId();
  const idBanco = useId();
  const idListaBancos = useId();
  const idAgencia = useId();
  const idConta = useId();
  const idTitularNome = useId();
  const idTitularDoc = useId();
  const [chaveTocada, setChaveTocada] = useState(false);
  const [titularDocTocado, setTitularDocTocado] = useState(false);
  const [bancoAberto, setBancoAberto] = useState(false);
  const [bancoAtivo, setBancoAtivo] = useState(0);
  const { dispensado, dispensar } = useDispensados();

  const tipo = valor.tipoChave;
  // Com um banco da lista já escolhido, a lista mostra todos (para trocar); senão filtra pelo que foi digitado.
  const sugestoesBanco: Banco[] = acharBanco(valor.banco) ? [...BANCOS] : filtrarBancos(valor.banco);
  const escolherBanco = (b: Banco) => { onChange({ banco: b.nome, bancoCodigo: b.codigo }); setBancoAberto(false); };
  const temChave = tipo !== '' && tipo !== 'nenhuma';

  const escolherTipo = (novo: TipoChavePix) => {
    const t = novo === tipo ? '' : novo;
    setChaveTocada(false);
    // "Não tenho PIX" (ou desmarcar) esconde o campo e esquece a chave digitada, para ela não voltar sozinha.
    onChange({ tipoChave: t, chave: t && t !== 'nenhuma' ? mascararChavePix(t, valor.chave) : '' });
  };

  // ── avisos da chave ──
  const avisoDaChave = chaveTocada && temChave ? validarChavePix(tipo, valor.chave) : null;
  const chaveLimpa = tipo === 'email' ? normalizarEmail(valor.chave) : '';
  const sugestaoEmail = chaveTocada && tipo === 'email' && chaveLimpa ? sugerirDominio(chaveLimpa) : null;

  const chaveDigitos = soDigitos(valor.chave);
  const docDigitos = soDigitos(documentoCadastro);
  const chaveCompleta = (tipo === 'cpf' && chaveDigitos.length === 11) || (tipo === 'cnpj' && chaveDigitos.length === 14);
  const docCompleto = !!tipoDoDocumento(docDigitos);
  const chaveDiferente = valor.titular === 'eu' && chaveCompleta && docCompleto && chaveDigitos !== docDigitos;
  const chaveMismatch = `chave|${chaveDigitos}|${docDigitos}`;

  // ── titular ──
  const avisosTitular = titularDocTocado
    ? avaliarDocumento({ documento: valor.titularDocumento, atuacao: null }).filter(a => a.id === 'dv' && !dispensado(`tit|${soDigitos(valor.titularDocumento)}`))
    : [];

  const chip = (ativo: boolean) => clsx(
    'min-h-10 rounded-full border px-4 text-xs font-bold transition-colors',
    ativo ? e.opcaoAtiva : e.opcao,
  );

  return (
    <div className="space-y-6">
      <div>
        <h3 className={e.bloco} style={e.blocoStyle}>{titulo}</h3>
        <p className={`${e.ajuda} mt-2`}>Tudo opcional — preencha o que tiver. Você pode completar depois com a equipe.</p>
      </div>

      <div className="space-y-2">
        <span className={e.rotulo} style={e.rotuloStyle}>Tipo da chave PIX</span>
        <div role="radiogroup" aria-label="Tipo da chave PIX" className="flex flex-wrap gap-2">
          {TIPOS.map(t => (
            <button key={t.id} type="button" role="radio" aria-checked={tipo === t.id} onClick={() => escolherTipo(t.id)} className={chip(tipo === t.id)}>
              {t.rotulo}
            </button>
          ))}
        </div>
      </div>

      {tipo === 'nenhuma' && (
        <p className={e.ajuda}>Sem PIX: preencha banco, agência e conta abaixo, se tiver.</p>
      )}

      {temChave && (
        <div className="space-y-2">
          <label htmlFor={idChave} className={e.rotulo} style={e.rotuloStyle}>Chave PIX ({ROTULO_CHAVE_PIX[tipo as Exclude<TipoChavePix, 'nenhuma'>]})</label>
          <input
            id={idChave}
            type="text"
            inputMode={tipo === 'email' ? 'email' : tipo === 'cpf' || tipo === 'cnpj' ? 'numeric' : tipo === 'celular' ? 'tel' : 'text'}
            autoComplete="off"
            autoCapitalize="none"
            className={e.campo}
            placeholder={`Ex: ${EXEMPLO_CHAVE[tipo as Exclude<TipoChavePix, 'nenhuma'>]}`}
            value={valor.chave}
            onChange={ev => onChange({ chave: tipo === 'email' ? ev.target.value : mascararChavePix(tipo, ev.target.value) })}
            onBlur={() => { setChaveTocada(true); if (tipo === 'email') onChange({ chave: normalizarEmail(valor.chave) }); }}
          />
          {avisoDaChave && !sugestaoEmail && !dispensado(`pix|${valor.chave}`) && (
            <AvisoCampo variante={variante} texto={avisoDaChave} onManter={() => dispensar(`pix|${valor.chave}`)} />
          )}
          {sugestaoEmail && !dispensado(`pixsug|${chaveLimpa}`) && (
            <AvisoCampo
              variante={variante}
              texto={<>Você quis dizer <b>{sugestaoEmail}</b>?</>}
              acoes={[{ rotulo: 'Usar', onClick: () => onChange({ chave: sugestaoEmail }) }]}
              onManter={() => dispensar(`pixsug|${chaveLimpa}`)}
            />
          )}
          {chaveDiferente && !dispensado(chaveMismatch) && (
            <AvisoCampo
              variante={variante}
              texto="Essa chave não bate com o CPF/CNPJ do cadastro. A conta é de outra pessoa/empresa?"
              acoes={[{ rotulo: 'Sim, mudar o titular', onClick: () => onChange({ titular: 'outro', titularDocumento: valor.chave }) }]}
              onManter={() => dispensar(chaveMismatch)}
            />
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div
          className="relative space-y-2 sm:col-span-1"
          onBlur={ev => {
            if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
            setBancoAberto(false);
            const b = acharBanco(valor.banco);
            if (b) onChange({ banco: b.nome, bancoCodigo: b.codigo });
          }}
        >
          <label htmlFor={idBanco} className={e.rotulo} style={e.rotuloStyle}>Banco</label>
          <input
            id={idBanco}
            type="text"
            role="combobox"
            aria-expanded={bancoAberto && sugestoesBanco.length > 0}
            aria-controls={idListaBancos}
            aria-autocomplete="list"
            autoComplete="off"
            className={e.campo}
            placeholder="Busque ou digite o nome"
            value={valor.banco}
            onFocus={() => { setBancoAberto(true); setBancoAtivo(0); }}
            onChange={ev => {
              const texto = ev.target.value;
              onChange({ banco: texto, bancoCodigo: acharBanco(texto)?.codigo ?? '' });
              setBancoAberto(true);
              setBancoAtivo(0);
            }}
            onKeyDown={ev => {
              if (!bancoAberto || sugestoesBanco.length === 0) return;
              if (ev.key === 'ArrowDown') { ev.preventDefault(); setBancoAtivo(i => Math.min(i + 1, sugestoesBanco.length - 1)); }
              else if (ev.key === 'ArrowUp') { ev.preventDefault(); setBancoAtivo(i => Math.max(i - 1, 0)); }
              else if (ev.key === 'Enter') { ev.preventDefault(); escolherBanco(sugestoesBanco[Math.min(bancoAtivo, sugestoesBanco.length - 1)]); }
              else if (ev.key === 'Escape') { setBancoAberto(false); }
            }}
          />
          {bancoAberto && sugestoesBanco.length > 0 && (
            <ul
              id={idListaBancos}
              role="listbox"
              aria-label="Bancos"
              className={clsx(
                'max-h-52 overflow-y-auto rounded-xl border p-1 text-sm shadow-lg',
                variante === 'publico' ? 'border-white/[0.22] bg-[#161616] text-white' : 'border-lumos-border bg-lumos-surface text-lumos-text-primary',
              )}
            >
              {sugestoesBanco.map((b, i) => (
                <li key={b.codigo} role="option" aria-selected={i === bancoAtivo}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={ev => ev.preventDefault()}
                    onClick={() => escolherBanco(b)}
                    onMouseEnter={() => setBancoAtivo(i)}
                    className={clsx(
                      'flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-3 text-left',
                      i === bancoAtivo && (variante === 'publico' ? 'bg-[#efc700]/15' : 'bg-lumos-yellow/15'),
                    )}
                  >
                    <span className="font-semibold">{b.nome}</span>
                    <span className="text-xs opacity-60">{b.codigo}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className={e.ajuda}>Escolha da lista ou digite outro banco.</p>
        </div>
        <div className="space-y-2">
          <label htmlFor={idAgencia} className={e.rotulo} style={e.rotuloStyle}>Agência</label>
          <input
            id={idAgencia}
            type="text"
            autoComplete="off"
            className={e.campo}
            placeholder="Ex: 0001"
            value={valor.agencia}
            onChange={ev => onChange({ agencia: limparAgenciaOuConta(ev.target.value) })}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor={idConta} className={e.rotulo} style={e.rotuloStyle}>Conta</label>
          <input
            id={idConta}
            type="text"
            autoComplete="off"
            className={e.campo}
            placeholder="Ex: 12345-6"
            value={valor.conta}
            onChange={ev => onChange({ conta: limparAgenciaOuConta(ev.target.value) })}
          />
        </div>
      </div>

      <div className="space-y-2">
        <span className={e.rotulo} style={e.rotuloStyle}>Titular da conta</span>
        <div role="radiogroup" aria-label="Titular da conta" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {([
            { id: 'eu' as const, ...titularProprio },
            { id: 'outro' as const, titulo: 'Outra pessoa ou empresa', descricao: 'Vou informar o titular' },
          ]).map(o => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={valor.titular === o.id}
              onClick={() => onChange({ titular: o.id })}
              className={clsx('flex min-h-[56px] flex-col items-start justify-center rounded-xl border px-4 py-2 text-left transition-colors', valor.titular === o.id ? e.opcaoAtiva : e.opcao)}
            >
              <span className="text-sm font-bold">{o.titulo}</span>
              <span className="text-xs opacity-70">{o.descricao}</span>
            </button>
          ))}
        </div>
      </div>

      {valor.titular === 'outro' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor={idTitularNome} className={e.rotulo} style={e.rotuloStyle}>Nome do titular</label>
            <input
              id={idTitularNome}
              type="text"
              autoComplete="off"
              className={e.campo}
              placeholder="Ex: Beta Filmes Ltda"
              value={valor.titularNome}
              onChange={ev => onChange({ titularNome: ev.target.value })}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor={idTitularDoc} className={e.rotulo} style={e.rotuloStyle}>CPF/CNPJ do titular</label>
            <input
              id={idTitularDoc}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className={e.campo}
              placeholder="000.000.000-00 ou 00.000.000/0000-00"
              value={valor.titularDocumento}
              onChange={ev => onChange({ titularDocumento: mascararDocumento(ev.target.value, 'auto') })}
              onBlur={() => setTitularDocTocado(true)}
            />
            {avisosTitular.map(a => (
              <AvisoCampo key={a.id} variante={variante} texto={a.texto} onManter={() => dispensar(`tit|${soDigitos(valor.titularDocumento)}`)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
