import React, { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Trash2, CheckCircle2, Send } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import PaginaPublica, { MONO, SERIF, ROTULO_PUBLICO, CAMPO_PUBLICO, BOTAO_AMARELO, BOTAO_CONTORNO, CARTAO_VIDRO_FORTE } from '@/components/publico/PaginaPublica';
import { useToast } from '@/context/ToastContext';
import ServicosDatalist from '@/components/common/ServicosDatalist';
import CamposDadosCadastrais from '@/components/fornecedor/CamposDadosCadastrais';
import CnpjERazaoSocial from '@/components/fornecedor/CnpjERazaoSocial';
import PagamentoGuiado from '@/components/fornecedor/PagamentoGuiado';
import SeletorTipo from '@/components/fornecedor/SeletorTipo';
import { hojeLocalISO } from '@/lib/dataSemHora';
import {
  CADASTRO_VAZIO, colunasDoCadastro, errosDoCadastro, faltaColunaNova, montarPaymentInfo, PAGAMENTO_VAZIO,
  primeiroCampoComErro, semColunasNovas, tipoDaUrl,
  type DadosCadastro, type DadosPagamento, type ErrosDoCadastro,
} from '@/lib/fornecedorDados';


const CurrencyInput = ({ value, onChange, className }: any) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value.replace(/\D/g, "");
    const numberValue = rawValue ? parseInt(rawValue) / 100 : 0;
    onChange(numberValue);
  };
  const formattedValue = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  return <input type="text" className={className} value={formattedValue} onChange={handleChange} />;
};

interface ServiceItem {
  tipo_servico: string;
  valor: number;
  notes?: string;
}

export default function CadastroFornecedorPublico() {
  const toast = useToast();

  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);

  // A equipe pode mandar o link já no modo certo: ?tipo=pessoa ou ?tipo=empresa.
  const [params] = useSearchParams();
  const inicial: DadosCadastro = { ...CADASTRO_VAZIO, tipo: tipoDaUrl(params.get('tipo')) };

  const [cadastro, setCadastro] = useState<DadosCadastro>(inicial);
  const [pagamento, setPagamento] = useState<DadosPagamento>(PAGAMENTO_VAZIO);
  const [notes, setNotes] = useState('');
  const [erros, setErros] = useState<ErrosDoCadastro>({});
  const [servicoSemTipo, setServicoSemTipo] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const empresa = cadastro.tipo === 'empresa';
  const temPj = !empresa && cadastro.recebePorEmpresa;

  const mudarCadastro = (patch: Partial<DadosCadastro>) => {
    // Trocar de modo zera os erros; mexer num campo apaga o erro dele.
    setErros(prev => {
      if (patch.tipo !== undefined || patch.recebePorEmpresa !== undefined) return {};
      const resto: Record<string, string | undefined> = { ...prev };
      for (const k of Object.keys(patch)) delete resto[k];
      return resto as ErrosDoCadastro;
    });
    setCadastro(prev => ({ ...prev, ...patch }));
  };

  const [services, setServices] = useState<ServiceItem[]>([
    { tipo_servico: '', valor: 0, notes: '' }
  ]);

  const handleAddService = () => {
    setServices([...services, { tipo_servico: '', valor: 0, notes: '' }]);
  };

  const handleRemoveService = (index: number) => {
    setServices(services.filter((_, i) => i !== index));
  };

  const handleUpdateService = (index: number, field: keyof ServiceItem, value: any) => {
    if (field === 'tipo_servico') setServicoSemTipo(null);
    const updated = [...services];
    updated[index] = { ...updated[index], [field]: value };
    setServices(updated);
  };

  const handleResetForm = () => {
    setCadastro(inicial);
    setPagamento(PAGAMENTO_VAZIO);
    setNotes('');
    setErros({});
    setServicoSemTipo(null);
    setServices([{ tipo_servico: '', valor: 0, notes: '' }]);
    setSuccess(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { tipo } = cadastro;
    if (!tipo) return;

    const novosErros = errosDoCadastro({ ...cadastro, tipo }, hojeLocalISO());
    const semTipo = services.findIndex(s => !s.tipo_servico.trim());
    setErros(novosErros);
    setServicoSemTipo(semTipo >= 0 ? semTipo : null);
    const alvo = primeiroCampoComErro(novosErros, tipo) ?? (semTipo >= 0 ? `servico-${semTipo}` : null);
    if (alvo) {
      toast.error('Confira os campos marcados antes de enviar.');
      const el = formRef.current?.querySelector<HTMLElement>(`[data-campo="${alvo}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    try {
      setSaving(true);

      const supplierId = (typeof crypto !== 'undefined' && crypto.randomUUID) 
        ? crypto.randomUUID() 
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
          });

      const payload = {
        id: supplierId,
        ...colunasDoCadastro({ ...cadastro, tipo }),
        payment_info: montarPaymentInfo(pagamento) || null,
        notes: notes.trim() || null,
        origem: 'autocadastro',
        status_cadastro: 'pendente',
        // created_at/updated_at ficam por conta do banco (now()): o relógio do aparelho não pode
        // decidir a janela de 2 h que a policy de serviços usa (fornecedor_aceita_servico_anon).
      };

      // Inserir fornecedor sem retornar via SELECT para contornar RLS de leitura
      let { error } = await supabase
        .from('fornecedores')
        .insert([payload]);
      // Banco ainda sem as colunas novas: grava no formato antigo, sem perder o que foi informado.
      if (faltaColunaNova(error)) {
        ({ error } = await supabase.from('fornecedores').insert([semColunasNovas(payload).payload]));
      }

      if (error) throw error;

      // Inserir serviços se houver
      const formServices = services.filter(s => s.tipo_servico.trim());
      if (formServices.length > 0) {
        const servicesToInsert = formServices.map(s => ({
          fornecedor_id: supplierId,
          tipo_servico: s.tipo_servico.trim(),
          valor: s.valor,
          notes: s.notes?.trim() || null
        }));

        const { error: sError } = await supabase
          .from('fornecedor_servicos')
          .insert(servicesToInsert);

        if (sError) throw sError;
      }

      setSuccess(true);
      toast.success('Cadastro enviado com sucesso!');

    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao salvar cadastro: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <PaginaPublica largura="max-w-4xl" rodape="Cadastro de fornecedores">
      <div className="space-y-8">
        {/* Título */}
        <div>
          <div className="mb-4 flex items-center gap-3">
            <span className="block h-[9px] w-[9px] bg-[#efc700]" />
            <span className="text-[10px] uppercase tracking-[3px]" style={{ fontFamily: MONO }}>Rede de parceiros</span>
          </div>
          <h1 className="text-[44px] font-normal leading-[1.05] tracking-[-0.01em] sm:text-[56px]" style={{ fontFamily: SERIF }}>
            Cadastro de fornecedores
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#d5d3d0]">
            Preencha seus dados cadastrais e os serviços prestados para fazer parte da nossa rede de parceiros.
          </p>
        </div>

        {success ? (
          <div className={`${CARTAO_VIDRO_FORTE} p-8 text-center space-y-6 max-w-lg mx-auto animate-in zoom-in duration-300`}>
            <div className="w-16 h-16 bg-green-500/10 text-green-500 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <div className="space-y-2">
              <h2 className="text-[34px] font-normal leading-tight" style={{ fontFamily: SERIF }}>Cadastro enviado!</h2>
              <p className="text-sm text-[#d5d3d0]">
                A equipe Lumos vai revisar os seus dados. Em breve entraremos em contato se necessário.
              </p>
            </div>
            <div className="pt-4">
              <button
                onClick={handleResetForm}
                className={`${BOTAO_CONTORNO} h-10 px-6 text-xs uppercase tracking-[2px]`} style={{ fontFamily: MONO }}
              >
                Enviar Novo Cadastro
              </button>
            </div>
          </div>
        ) : (
          <form ref={formRef} onSubmit={handleSubmit} noValidate className={`${CARTAO_VIDRO_FORTE} p-6 sm:p-9 space-y-8`}>
            <SeletorTipo variante="publico" valor={cadastro.tipo} onChange={tipo => mudarCadastro({ tipo })} />

            {!cadastro.tipo ? (
              <p className="text-center text-sm text-white/70">Escolha uma das opções acima para continuar.</p>
            ) : (
              <>
            {/* Dados Cadastrais */}
            <div className="space-y-6">
              <h2 className="border-b border-white/[0.22] pb-2 text-[11px] uppercase tracking-[3px] text-[#efc700]" style={{ fontFamily: MONO }}>
                {empresa ? 'Dados da empresa' : 'Seus dados'}
              </h2>
              <CamposDadosCadastrais
                key={cadastro.tipo}
                variante="publico"
                publico
                valor={cadastro}
                onChange={mudarCadastro}
                erros={erros}
              />
            </div>

            {!empresa && (
              <div className="space-y-6">
                <h2 className="border-b border-white/[0.22] pb-2 text-[11px] uppercase tracking-[3px] text-[#efc700]" style={{ fontFamily: MONO }}>
                  Dados da empresa para pagamento (PJ / MEI)
                </h2>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={cadastro.recebePorEmpresa}
                    onChange={e => mudarCadastro({ recebePorEmpresa: e.target.checked })}
                    className="h-5 w-5 flex-shrink-0 accent-[#efc700]"
                  />
                  Recebo por empresa (PJ ou MEI)
                </label>
                {temPj && (
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <CnpjERazaoSocial variante="publico" valor={cadastro} onChange={mudarCadastro} erros={erros} exigeCnpj />
                  </div>
                )}
              </div>
            )}

            <div className="space-y-6">
              <PagamentoGuiado
                variante="publico"
                valor={pagamento}
                onChange={patch => setPagamento(prev => ({ ...prev, ...patch }))}
                documentoCadastro={empresa || temPj ? cadastro.cnpj : cadastro.cpf}
                titulo={empresa ? 'Dados de pagamento da empresa' : temPj ? 'Conta ou PIX da sua PJ' : 'Como você quer receber?'}
                titularProprio={empresa || temPj
                  ? { titulo: empresa ? 'A própria empresa' : 'A minha PJ', descricao: 'É o CNPJ que informei' }
                  : { titulo: 'Sou eu', descricao: 'É o CPF que informei' }}
              />
              <div className="space-y-2">
                <label className={ROTULO_PUBLICO} style={{ fontFamily: MONO }}>
                  Observações Gerais
                </label>
                <textarea
                  className={`${CAMPO_PUBLICO} h-24 resize-none py-3`}
                  placeholder="Alguma observação, restrição ou observação contratual..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                />
              </div>
            </div>

            {/* Serviços e Valores */}
            <div className="space-y-6 pt-6 border-t border-white/[0.15]">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] uppercase tracking-[3px] text-[#efc700]" style={{ fontFamily: MONO }}>
                  Serviços Oferecidos
                </h2>
                <button
                  type="button"
                  onClick={handleAddService}
                  className="rounded-full border border-[#efc700]/50 px-4 py-2 text-[11px] uppercase tracking-[2px] text-[#efc700] transition-colors hover:bg-[#efc700]/10" style={{ fontFamily: MONO }}
                >
                  + Adicionar Serviço
                </button>
              </div>

              <div className="space-y-4">
                <ServicosDatalist />
                {services.map((item, idx) => (
                  <div key={idx} className="bg-[#161616]/40 p-4 rounded-xl border border-white/[0.22] grid grid-cols-1 md:grid-cols-12 gap-4 items-end relative">
                    <div className="md:col-span-5 space-y-1">
                      <label className={`${ROTULO_PUBLICO} !tracking-[2px] !text-[10px]`} style={{ fontFamily: MONO }}>
                        Tipo de Serviço *
                      </label>
                      <input
                        data-campo={`servico-${idx}`}
                        aria-invalid={servicoSemTipo === idx ? true : undefined}
                        type="text"
                        list="servicos-catalogo"
                        className={`${CAMPO_PUBLICO} h-10 ${servicoSemTipo === idx ? '!border-red-400' : ''}`}
                        placeholder="Busque o serviço (ex.: Filmmaker, Som direto…)"
                        value={item.tipo_servico}
                        onChange={e => handleUpdateService(idx, 'tipo_servico', e.target.value)}
                      />
                      {servicoSemTipo === idx && <p role="alert" className="text-xs font-semibold text-red-400">Informe o tipo de serviço.</p>}
                    </div>
                    <div className="md:col-span-3 space-y-1">
                      <label className={`${ROTULO_PUBLICO} !tracking-[2px] !text-[10px]`} style={{ fontFamily: MONO }}>
                        Valor da Diária (R$)
                      </label>
                      <CurrencyInput
                        className={`${CAMPO_PUBLICO} h-10 font-bold`}
                        value={item.valor}
                        onChange={(val: number) => handleUpdateService(idx, 'valor', val)}
                      />
                    </div>
                    <div className="md:col-span-3 space-y-1">
                      <label className={`${ROTULO_PUBLICO} !tracking-[2px] !text-[10px]`} style={{ fontFamily: MONO }}>
                        Detalhes do Serviço
                      </label>
                      <input
                        type="text"
                        className={`${CAMPO_PUBLICO} h-10`}
                        placeholder="Ex: Incluso kit de lentes"
                        value={item.notes || ''}
                        onChange={e => handleUpdateService(idx, 'notes', e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-1 flex justify-center pb-1">
                      {services.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveService(idx)}
                          className="p-2 text-white/60 hover:text-red-300 hover:bg-red-500/15 rounded-lg transition-all"
                          title="Remover Serviço"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Enviar Form */}
            <div className="pt-6 border-t border-white/[0.15] flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className={`${BOTAO_AMARELO} h-12 px-8 min-w-[200px] text-sm uppercase tracking-[2px]`}
              >
                <Send className="w-4 h-4" /> {saving ? 'Enviando...' : 'Enviar Cadastro'}
              </button>
            </div>
              </>
            )}
          </form>
        )}
      </div>
    </PaginaPublica>
  );
}
