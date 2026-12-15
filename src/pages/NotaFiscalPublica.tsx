import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, FileUp, Loader2, Receipt, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { ehFreelaNoLinkDeCliente, MENSAGEM_LINK_SO_PARA_CLIENTE } from '@/lib/freela/regras';
import PaginaPublica, { MONO, SERIF, ROTULO_PUBLICO, CAMPO_PUBLICO, BOTAO_AMARELO, CARTAO_VIDRO } from '@/components/publico/PaginaPublica';

/**
 * PÁGINA PÚBLICA DA NOTA FISCAL — o fornecedor recebe este link por e-mail
 * 28 dias depois do serviço e sobe a nota por aqui, sem login. O arquivo cai
 * no bucket notas-fiscais e o financeiro é avisado dentro do app.
 */

interface NotaInfo {
  ok: boolean;
  error?: string;
  fornecedor?: string;
  projeto?: string | null;
  descricao?: string;
  valor?: number | null;
  pagar_em?: string;
  status?: string;
  arquivo?: string | null;
  pix_atual?: string | null;
}

const brl = (v?: number | null) =>
  v == null ? null : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const brData = (iso?: string) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

export default function NotaFiscalPublica() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<NotaInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [erro, setErro] = useState('');
  // Freela logado abriu um link de cliente/fornecedor: o servidor recusa; o texto manda para o portal dele.
  const [soParaCliente, setSoParaCliente] = useState(false);
  const [dadosPagamento, setDadosPagamento] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token) return;
    supabase.rpc('get_nota_request', { p_token: token }).then(({ data, error }) => {
      if (error && ehFreelaNoLinkDeCliente(error)) setSoParaCliente(true);
      const i = error ? { ok: false, error: error.message } : (data as NotaInfo);
      setInfo(i);
      if (i?.ok && i.pix_atual) setDadosPagamento(i.pix_atual);
      setLoading(false);
    });
  }, [token]);

  const pedirArquivo = () => {
    if (!dadosPagamento.trim()) {
      setErro('Antes de enviar a nota, confirme seus dados bancários e sua chave PIX no campo acima.');
      return;
    }
    setErro('');
    fileRef.current?.click();
  };

  const enviarArquivo = async (file: File) => {
    if (!token) return;
    if (file.size > 15 * 1024 * 1024) { setErro('O arquivo pode ter no máximo 15MB.'); return; }
    setErro('');
    setEnviando(true);
    try {
      const nomeLimpo = file.name.replace(/[^\w.\-()\s]/g, '_');
      const path = `${token}/${Date.now()}_${nomeLimpo}`;
      const { error: upErr } = await supabase.storage.from('notas-fiscais').upload(path, file, { upsert: false });
      if (upErr) throw upErr;
      let { data, error } = await supabase.rpc('submit_nota', {
        p_token: token, p_path: path, p_file_name: file.name, p_dados_pagamento: dadosPagamento.trim() || null,
      });
      // Banco ainda na versão sem o campo de dados de pagamento: envia sem ele.
      if (error && /p_dados_pagamento|function|schema/i.test(error.message)) {
        ({ data, error } = await supabase.rpc('submit_nota', { p_token: token, p_path: path, p_file_name: file.name }));
      }
      if (error) throw error;
      if (!(data as any)?.ok) throw new Error('Link inválido ou cobrança encerrada.');
      setEnviado(true);
    } catch (err: any) {
      console.error(err);
      setErro(`Não conseguimos receber o arquivo: ${err.message || 'erro desconhecido'}. Tente de novo.`);
    } finally {
      setEnviando(false);
    }
  };

  const valorTxt = brl(info?.valor);

  return (
    <PaginaPublica rodape="Envio de nota fiscal">
        {loading ? (
          <Loader2 className="mx-auto block h-8 w-8 animate-spin text-[#efc700]" />
        ) : !info?.ok ? (
          <div className={`${CARTAO_VIDRO} p-8 text-center space-y-3`}>
            <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
            <h1 className="text-[34px] font-normal leading-tight" style={{ fontFamily: SERIF }}>{soParaCliente ? 'Link para clientes' : 'Link inválido'}</h1>
            {soParaCliente ? (
              <>
                <p className="text-sm text-white/60">{MENSAGEM_LINK_SO_PARA_CLIENTE}</p>
                <a href="/freela" className={`${BOTAO_AMARELO} mt-2 inline-flex h-12 w-full items-center justify-center text-[15px] uppercase tracking-[2px]`}>Ir para o meu portal</a>
              </>
            ) : (
              <p className="text-sm text-white/60">
                Este link de envio de nota não existe ou foi cancelado. Se você recebeu por e-mail, fale com a produção da Lumos.
              </p>
            )}
          </div>
        ) : (
          <div className={`${CARTAO_VIDRO} p-7 sm:p-9 space-y-6`}>
            <div className="space-y-1.5">
              <div className="w-11 h-11 rounded-full bg-[#efc700]/15 flex items-center justify-center">
                <Receipt className="w-5 h-5 text-[#efc700]" />
              </div>
              <h1 className="pt-1 text-[34px] font-normal leading-tight" style={{ fontFamily: SERIF }}>Olá, {info.fornecedor}!</h1>
              <p className="text-sm text-white/75 leading-relaxed">
                {info.status === 'paga'
                  ? 'O pagamento deste job já foi realizado. Obrigado!'
                  : <>Pra gente pagar o seu job em dia, precisamos da sua nota fiscal. Envie o arquivo aqui embaixo.</>}
              </p>
            </div>

            <div className="bg-[#161616]/55 border border-white/[0.22] rounded-xl p-4 space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-white/65">Job</span>
                <span className="font-semibold text-right">{info.descricao}</span>
              </div>
              {info.projeto && (
                <div className="flex justify-between gap-3">
                  <span className="text-white/65">Projeto</span>
                  <span className="font-semibold text-right">{info.projeto}</span>
                </div>
              )}
              {valorTxt && (
                <div className="flex justify-between gap-3">
                  <span className="text-white/65">Valor</span>
                  <span className="font-bold text-[#efc700]">{valorTxt}</span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="text-white/65">Pagamento previsto</span>
                <span className="font-semibold">{brData(info.pagar_em)}</span>
              </div>
            </div>

            {info.status === 'paga' ? (
              <div className="flex items-center gap-2 text-green-400 text-sm font-bold justify-center py-2">
                <CheckCircle2 className="w-5 h-5" /> Pagamento realizado
              </div>
            ) : enviado || info.status === 'nota_recebida' ? (
              <div className="space-y-3 text-center">
                <div className="flex items-center gap-2 text-green-400 text-sm font-bold justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                  {enviado ? 'Nota recebida, obrigado!' : `Nota já recebida${info.arquivo ? ` (${info.arquivo})` : ''}`}
                </div>
                <p className="text-xs text-white/65">
                  O pagamento segue previsto pra {brData(info.pagar_em)}. Se precisar corrigir o arquivo, é só enviar de novo.
                </p>
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={enviando}
                  className="text-xs font-bold text-white/70 hover:text-white underline underline-offset-4 disabled:opacity-50"
                >
                  {enviando ? 'Enviando…' : 'Enviar outro arquivo'}
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label className={ROTULO_PUBLICO} style={{ fontFamily: MONO }}>
                    Seus dados bancários e chave PIX *
                  </label>
                  <textarea
                    value={dadosPagamento}
                    onChange={e => setDadosPagamento(e.target.value)}
                    rows={3}
                    placeholder="Ex: PIX (CPF): 000.000.000-00 · Banco Nubank, ag 0001, conta 1234567-8"
                    className={`${CAMPO_PUBLICO} py-3 text-sm resize-none`}
                  />
                  <p className="text-[11px] text-white/60">Confira se está tudo certo, o pagamento vai cair aí.</p>
                </div>
                <button
                  onClick={pedirArquivo}
                  disabled={enviando}
                  className={`${BOTAO_AMARELO} h-12 w-full text-[15px] uppercase tracking-[2px]`}
                >
                  {enviando ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileUp className="w-5 h-5" />}
                  {enviando ? 'Enviando…' : 'Enviar nota fiscal'}
                </button>
              </>
            )}

            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.xml,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) enviarArquivo(f); e.target.value = ''; }}
            />

            {erro && <p className="text-xs text-red-400 text-center">{erro}</p>}
            {info.status !== 'paga' && (
              <p className="text-[11px] text-white/60 text-center">
                Aceitamos PDF, XML ou foto da nota (até 15MB). Qualquer dúvida, fale com a produção da Lumos.
              </p>
            )}
          </div>
        )}
    </PaginaPublica>
  );
}
