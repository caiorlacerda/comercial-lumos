import React, { useEffect, useState } from 'react';
import { EsqueletoPagina } from '@/components/ui/Esqueleto';
import { useParams, useNavigate } from 'react-router-dom';
import { useGoBack } from '@/hooks/useGoBack';
import { AlertTriangle, ArrowLeft, CheckCircle2, Truck, Plus, Trash2, Save } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/context/ToastContext';
import ServicosDatalist from '@/components/common/ServicosDatalist';
import { useConfirm } from '@/components/ui/useConfirm';
import CamposDadosCadastrais from '@/components/fornecedor/CamposDadosCadastrais';
import CnpjERazaoSocial from '@/components/fornecedor/CnpjERazaoSocial';
import PagamentoGuiado from '@/components/fornecedor/PagamentoGuiado';
import SeletorTipo from '@/components/fornecedor/SeletorTipo';
import { formatDoc, formatPhone } from '@/lib/format';
import { hojeLocalISO } from '@/lib/dataSemHora';
import {
  CADASTRO_VAZIO, colunasDoCadastro, documentosParaEdicao, erroDaDataDeNascimento, erroDoCpf, faltaColunaNova,
  lerPaymentInfo, montarPaymentInfo, mudancasDosDocumentos, normalizarParaGravar, PAGAMENTO_VAZIO,
  pendenciasDoProfissional, semColunasNovas, soDigitos, tipoDoFornecedor,
  type DadosCadastro, type DadosPagamento, type ErrosDoCadastro,
} from '@/lib/fornecedorDados';
import { aguardaAprovacao, listarEmPortugues, textoDoQueFalta } from '@/lib/fornecedorAprovacao';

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
  id?: string;
  tipo_servico: string;
  valor: number;
  notes?: string;
}

export default function FornecedorEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useGoBack('/producao/fornecedores');
  const toast = useToast();
  const { profile } = useAuth();
  
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aprovando, setAprovando] = useState(false);
  // Algo foi mexido no formulário desde que abriu (ou desde o último "Aprovar"): aprovar sem salvar perderia a edição.
  const [alterado, setAlterado] = useState(false);
  
  const { confirm, dialog } = useConfirm();

  const [cadastro, setCadastro] = useState<DadosCadastro>(CADASTRO_VAZIO);
  const [notes, setNotes] = useState('');
  // Só grava `tipo` se a pessoa mexeu na escolha (o de um registro antigo pode ter sido deduzido).
  const [tipoAlterado, setTipoAlterado] = useState(false);
  const [erros, setErros] = useState<ErrosDoCadastro>({});
  // Linha como veio do banco: tudo o que não for alterado fica como está.
  const [original, setOriginal] = useState<any | null>(null);

  // Pagamento: texto padronizado (formulário guiado) ou texto livre de cadastro antigo, que nunca é convertido sozinho.
  const [pagamento, setPagamento] = useState<DadosPagamento>(PAGAMENTO_VAZIO);
  const [pagamentoInicial, setPagamentoInicial] = useState('');
  const [pagamentoLegado, setPagamentoLegado] = useState(false);
  const [legadoTexto, setLegadoTexto] = useState('');
  const [reorganizando, setReorganizando] = useState(false);

  const mudarCadastro = (patch: Partial<DadosCadastro>) => {
    if (patch.tipo !== undefined) setTipoAlterado(true);
    setAlterado(true);
    setErros(prev => {
      const resto: Record<string, string | undefined> = { ...prev };
      for (const k of Object.keys(patch)) delete resto[k];
      return patch.tipo !== undefined ? {} : (resto as ErrosDoCadastro);
    });
    setCadastro(prev => ({ ...prev, ...patch }));
  };

  const [services, setServices] = useState<ServiceItem[]>([
    { tipo_servico: '', valor: 0, notes: '' }
  ]);
  const [dbServiceIds, setDbServiceIds] = useState<string[]>([]);

  useEffect(() => {
    if (id) {
      fetchFornecedorData();
    }
  }, [id]);

  async function fetchFornecedorData() {
    try {
      setLoading(true);
      const { data: supplier, error } = await supabase
        .from('fornecedores')
        .select('*')
        .eq('id', id)
        .single();
      
      if (error) throw error;
      
      setOriginal(supplier);
      // Cadastro antigo com o CPF guardado em `cnpj`: aparece no campo de CPF.
      const docs = documentosParaEdicao(supplier);
      const cnpj = docs.cpfNoCnpj ? '' : formatDoc(supplier.cnpj);
      const razaoSocial = supplier.razao_social || '';
      setCadastro({
        ...CADASTRO_VAZIO,
        tipo: tipoDoFornecedor(supplier),
        nome: supplier.nome,
        cpf: formatDoc(docs.cpf),
        rg: supplier.rg || '',
        dataNascimento: supplier.data_nascimento || '',
        recebePorEmpresa: !!(cnpj || razaoSocial),
        cnpj,
        razaoSocial,
        contatoNome: supplier.contato_nome || '',
        telefone: formatPhone(supplier.telefone),
        email: supplier.email || '',
        cidade: supplier.cidade || '',
      });
      setNotes(supplier.notes || '');
      const textoPagamento: string = supplier.payment_info || '';
      const lido = lerPaymentInfo(textoPagamento);
      if (lido) {
        setPagamento(lido);
        setPagamentoInicial(montarPaymentInfo(lido));
      } else if (textoPagamento.trim()) {
        setPagamentoLegado(true);
        setLegadoTexto(textoPagamento);
      }

      const { data: sData, error: sError } = await supabase
        .from('fornecedor_servicos')
        .select('*')
        .eq('fornecedor_id', id)
        .order('created_at', { ascending: true });
        
      if (sError) throw sError;
      
      if (sData && sData.length > 0) {
        setServices(sData.map(s => ({
          id: s.id,
          tipo_servico: s.tipo_servico,
          valor: Number(s.valor || 0),
          notes: s.notes || ''
        })));
        setDbServiceIds(sData.map(s => s.id));
      } else {
        setServices([{ tipo_servico: '', valor: 0, notes: '' }]);
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Erro ao buscar dados do fornecedor.');
      navigate('/producao/fornecedores');
    } finally {
      setLoading(false);
    }
  }

  const handleAddService = () => {
    setAlterado(true);
    setServices([...services, { tipo_servico: '', valor: 0, notes: '' }]);
  };

  const handleRemoveService = (index: number) => {
    setAlterado(true);
    setServices(services.filter((_, i) => i !== index));
  };

  const handleUpdateService = (index: number, field: keyof ServiceItem, value: any) => {
    setAlterado(true);
    const updated = [...services];
    updated[index] = { ...updated[index], [field]: value };
    setServices(updated);
  };

  /** `aprovarDepois`: "Salvar e aprovar". A aprovação só acontece se TUDO foi salvo; validação que barra ou erro de gravação deixam pendente. */
  const handleSave = async (e: React.FormEvent | null, aprovarDepois = false) => {
    e?.preventDefault();
    const { tipo } = cadastro;
    if (!tipo) {
      toast.error('Escolha se é um profissional ou uma empresa.');
      return;
    }
    if (!cadastro.nome.trim()) {
      toast.error('O nome do fornecedor é obrigatório.');
      return;
    }
    // Documento e data só são conferidos quando preenchidos e, na edição, quando mudaram:
    // pendência de cadastro antigo não trava as outras edições.
    const pessoa = tipo === 'profissional';
    const docsAntes = documentosParaEdicao(original);
    const cpf = soDigitos(cadastro.cpf);
    const novosErros: ErrosDoCadastro = {};
    if (pessoa && cpf && (!id || cpf !== docsAntes.cpf)) {
      const erro = erroDoCpf(cpf);
      if (erro) novosErros.cpf = erro;
    }
    if (pessoa && cadastro.dataNascimento && (!id || cadastro.dataNascimento !== original?.data_nascimento)) {
      const erro = erroDaDataDeNascimento(cadastro.dataNascimento, hojeLocalISO());
      if (erro) novosErros.dataNascimento = erro;
    }
    setErros(novosErros);
    if (novosErros.cpf || novosErros.dataNascimento) {
      toast.error(novosErros.cpf ?? novosErros.dataNascimento!);
      return;
    }

    try {
      setSaving(true);
      let supplierId = id;

      // No editor não há o botão "recebo por empresa": a PJ vale quando há CNPJ ou razão social.
      const dados = colunasDoCadastro({
        ...cadastro, tipo,
        recebePorEmpresa: !!(soDigitos(cadastro.cnpj) || cadastro.razaoSocial.trim()),
      });
      const pagamentoGuiado = montarPaymentInfo(pagamento);

      // Pagamento de cadastro antigo (texto livre): só muda se a pessoa editar o texto ou reorganizar no formulário guiado.
      let paymentInfo: string | null | undefined; // undefined = não mexe
      if (pagamentoLegado && !reorganizando) {
        const novo = legadoTexto.trim() || null;
        if (novo !== ((original?.payment_info || '').trim() || null)) paymentInfo = novo;
      } else if (pagamentoLegado && reorganizando) {
        if (pagamentoGuiado) {
          const ok = await confirm({
            title: 'Substituir o texto do pagamento?',
            message: 'O texto atual do pagamento será substituído pelo que está no formulário guiado. Isso não pode ser desfeito.',
            confirmLabel: 'Substituir',
          });
          if (!ok) return;
          paymentInfo = pagamentoGuiado;
        }
      } else if (pagamentoGuiado !== pagamentoInicial) {
        paymentInfo = pagamentoGuiado || null;
      }

      let payload: Record<string, any>;
      if (id) {
        // Edição: só vai para o banco o que a pessoa alterou (editar o telefone não reclassifica o tipo
        // nem reescreve documento, e-mail ou pagamento antigos). Campo que o tipo esconde não é tocado.
        const ref = normalizarParaGravar({
          nome: original?.nome || '', documento: '', telefone: original?.telefone || '',
          email: original?.email || '', cidade: original?.cidade || '',
        });
        payload = { updated_at: new Date().toISOString() };
        for (const k of ['nome', 'telefone', 'email', 'cidade'] as const) {
          if (dados[k] !== ref[k]) payload[k] = dados[k];
        }
        Object.assign(payload, mudancasDosDocumentos(original, { cpf: pessoa ? cpf : docsAntes.cpf, cnpj: cadastro.cnpj }));
        const texto = (v?: string | null) => (v || '').trim() || null;
        const campos = pessoa ? ['rg', 'data_nascimento', 'razao_social'] as const : ['razao_social', 'contato_nome'] as const;
        for (const k of campos) {
          if (texto(dados[k]) !== texto(original?.[k])) payload[k] = dados[k];
        }
        if (notes.trim() !== (original?.notes || '').trim()) payload.notes = notes.trim() || null;
        if (tipoAlterado && tipo !== original?.tipo) payload.tipo = tipo;
        if (paymentInfo !== undefined) payload.payment_info = paymentInfo;
      } else {
        payload = {
          ...dados,
          notes: notes.trim() || null,
          payment_info: paymentInfo === undefined ? (pagamentoGuiado || null) : paymentInfo,
          updated_at: new Date().toISOString(),
        };
      }

      const gravar = async (p: Record<string, any>): Promise<{ data: { id: string } | null; error: any }> => id
        ? { data: { id }, error: (await supabase.from('fornecedores').update(p).eq('id', id)).error }
        : supabase.from('fornecedores').insert([{ ...p, created_by: profile?.id }]).select('id').single();

      let { data, error } = await gravar(payload);
      // Banco ainda sem as colunas novas: grava no formato antigo, sem perder o que foi informado.
      if (faltaColunaNova(error)) {
        const antigo = semColunasNovas(payload, { cnpj: original?.cnpj, notes: original?.notes });
        ({ data, error } = await gravar(antigo.payload));
        if (!error && antigo.foiParaAsNotas) toast.info('O banco ainda não tem os campos novos: parte dos dados foi guardada nas observações.');
      }
      if (error) throw error;
      if (!id) supplierId = data!.id;

      // Save/Upsert Services
      if (supplierId) {
        const formServices = services.filter(s => s.tipo_servico.trim());
        const formServiceIds = formServices.map(s => s.id).filter(Boolean) as string[];
        
        // Deletions
        const idsToDelete = dbServiceIds.filter(sid => !formServiceIds.includes(sid));
        if (idsToDelete.length > 0) {
          const { error: delError } = await supabase
            .from('fornecedor_servicos')
            .delete()
            .in('id', idsToDelete);
          if (delError) throw delError;
        }

        // Insert new services (no id)
        const servicesToInsert = formServices
          .filter(s => !s.id)
          .map(s => ({
            fornecedor_id: supplierId,
            tipo_servico: s.tipo_servico.trim(),
            valor: s.valor,
            notes: s.notes?.trim() || null
          }));

        if (servicesToInsert.length > 0) {
          const { error: insError } = await supabase
            .from('fornecedor_servicos')
            .insert(servicesToInsert);
          if (insError) throw insError;
        }

        // Update existing services (has id)
        const servicesToUpdate = formServices.filter(s => s.id);
        for (const s of servicesToUpdate) {
          const { error: updError } = await supabase
            .from('fornecedor_servicos')
            .update({
              tipo_servico: s.tipo_servico.trim(),
              valor: s.valor,
              notes: s.notes?.trim() || null
            })
            .eq('id', s.id);
          if (updError) throw updError;
        }
      }

      if (id && aprovarDepois) {
        const { error: erroAprovacao } = await supabase.from('fornecedores').update({ status_cadastro: 'aprovado' }).eq('id', id);
        if (erroAprovacao) {
          toast.error(`Alterações salvas, mas não consegui aprovar o cadastro: ${erroAprovacao.message}`);
          navigate('/producao/fornecedores?tab=aprovar');
          return;
        }
        toast.success('Alterações salvas e fornecedor aprovado ✓');
        navigate('/producao/fornecedores');
        return;
      }
      toast.success(id ? 'Fornecedor atualizado com sucesso.' : 'Fornecedor cadastrado com sucesso.');
      navigate('/producao/fornecedores');
    } catch (err: any) {
      console.error(err);
      toast.error(`Erro ao salvar: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const aprovarCadastro = async () => {
    if (!id || aprovando || saving) return;
    if (alterado) {
      const ok = await confirm({
        title: 'Salvar e aprovar?',
        message: 'Há alterações que ainda não foram salvas. Vou salvá-las e, se der certo, aprovar o cadastro.',
        confirmLabel: 'Salvar e aprovar',
      });
      if (!ok) return;
      await handleSave(null, true);
      return;
    }
    try {
      setAprovando(true);
      const { error } = await supabase.from('fornecedores').update({ status_cadastro: 'aprovado' }).eq('id', id);
      if (error) throw error;
      setOriginal((o: any) => (o ? { ...o, status_cadastro: 'aprovado' } : o));
      toast.success('Fornecedor aprovado ✓');
    } catch (err: any) {
      toast.error(`Erro ao aprovar: ${err.message}`);
    } finally {
      setAprovando(false);
    }
  };

  const empresa = cadastro.tipo === 'empresa';
  const aguardando = !!(id && original && aguardaAprovacao(original));
  // O aviso olha o que está salvo (só em cadastro que já existe). Com o banner de aprovação ele já está no banner.
  const pendencias = id && original && cadastro.tipo === 'profissional' && !aguardando ? pendenciasDoProfissional(original) : [];
  const listar = listarEmPortugues;

  if (loading) {
    return (
      <EsqueletoPagina />
    );
  }

  return (
    <div className="space-y-6 font-work-sans">
      {dialog}
      <button
        onClick={goBack}
        className="flex items-center gap-2 text-xs font-black uppercase text-lumos-text-secondary hover:text-lumos-yellow transition-all"
      >
        <ArrowLeft className="w-4 h-4" /> Voltar
      </button>

      <div className="card border-t-4 border-t-lumos-yellow p-6">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-12 h-12 rounded bg-lumos-yellow/10 flex items-center justify-center text-lumos-yellow">
            <Truck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-lumos-text-primary tracking-tight">
              {id ? 'Editar Fornecedor' : 'Novo Fornecedor'}
            </h1>
            <p className="text-lumos-text-secondary text-xs">Insira os dados gerais e os serviços do fornecedor.</p>
          </div>
        </div>

        <form onSubmit={e => handleSave(e)} onChange={() => setAlterado(true)} className="space-y-8">
          <SeletorTipo variante="interno" valor={cadastro.tipo} onChange={tipo => mudarCadastro({ tipo })} />

          {aguardando && (
            <div role="status" className="flex flex-wrap items-start gap-3 rounded-lumos border border-lumos-yellow/50 bg-lumos-yellow/10 p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-lumos-yellow" />
              <div className="min-w-0 flex-1 basis-[16rem] space-y-0.5 text-xs text-lumos-text-primary">
                <p><b>Cadastro pendente de aprovação.</b>{textoDoQueFalta(original) ? ` ${textoDoQueFalta(original)}.` : ''}</p>
                <p className="text-lumos-text-secondary">Salvar guarda as alterações e mantém o cadastro aguardando aprovação.</p>
              </div>
              <button
                type="button"
                onClick={aprovarCadastro}
                disabled={aprovando || saving}
                className="btn-primary h-9 px-4 flex items-center gap-2 text-xs disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" /> {aprovando ? 'Aprovando…' : 'Aprovar cadastro'}
              </button>
            </div>
          )}

          {pendencias.length > 0 && (
            <div role="status" className="flex items-start gap-3 rounded-lumos border border-lumos-yellow/50 bg-lumos-yellow/10 p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-lumos-yellow" />
              <p className="text-xs text-lumos-text-primary">
                <b>Cadastro com pendência:</b> falta {listar(pendencias)}. Dá para salvar outras alterações e completar depois.
              </p>
            </div>
          )}

          {cadastro.tipo && (
            <>
              <CamposDadosCadastrais
                key={cadastro.tipo}
                variante="interno"
                valor={cadastro}
                onChange={mudarCadastro}
                erros={erros}
                avisarSemEmail
              />

              <div className="space-y-4 pt-6 border-t border-lumos-border/40">
                {!empresa && (
                  <>
                    <h3 className="text-base font-bold text-lumos-text-primary uppercase tracking-wider">
                      Dados da empresa para pagamento (PJ / MEI)
                    </h3>
                    <p className="text-[11px] text-lumos-text-secondary">Preencha só se a pessoa recebe por PJ ou MEI.</p>
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                      <CnpjERazaoSocial variante="interno" valor={cadastro} onChange={mudarCadastro} />
                    </div>
                  </>
                )}
            {pagamentoLegado && !reorganizando ? (
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-widest text-lumos-text-secondary">Dados de pagamento</h3>
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Texto atual do pagamento</label>
                  <textarea
                    className="input-lumos w-full p-4 h-24 resize-none"
                    value={legadoTexto}
                    onChange={e => { setAlterado(true); setLegadoTexto(e.target.value); }}
                  />
                  <p className="text-[11px] text-lumos-text-secondary">
                    Cadastro antigo, em texto livre: fica exatamente como está até você editar ou reorganizar.
                  </p>
                </div>
                <button type="button" onClick={() => setReorganizando(true)} className="btn-secondary h-10 px-4 text-xs font-bold">
                  Reorganizar no formulário guiado
                </button>
              </div>
            ) : (
              <>
                {pagamentoLegado && reorganizando && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-lumos-text-primary">
                    <span className="flex-1 basis-[14rem]">Ao salvar, o texto atual do pagamento será substituído pelo que você preencher aqui. Se deixar em branco, o texto atual fica.</span>
                    <button type="button" onClick={() => { setReorganizando(false); setPagamento(PAGAMENTO_VAZIO); }} className="font-bold underline underline-offset-2">
                      Voltar ao texto atual
                    </button>
                  </div>
                )}
                <PagamentoGuiado
                  variante="interno"
                  valor={pagamento}
                  onChange={patch => { setAlterado(true); setPagamento(prev => ({ ...prev, ...patch })); }}
                  documentoCadastro={empresa || cadastro.cnpj ? cadastro.cnpj : cadastro.cpf}
                  titulo={empresa ? 'Dados de pagamento da empresa' : 'Conta ou PIX para pagamento'}
                  titularProprio={empresa || cadastro.cnpj
                    ? { titulo: empresa ? 'A própria empresa' : 'A PJ do profissional', descricao: 'É o CNPJ informado' }
                    : { titulo: 'A própria pessoa', descricao: 'É o CPF informado' }}
                />
              </>
            )}
              </div>
            </>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Observações Gerais</label>
            <textarea
              className="input-lumos w-full p-4 h-20 resize-none"
              placeholder="Notas ou termos gerais acordados com o fornecedor..."
              value={notes}
              onChange={e => { setAlterado(true); setNotes(e.target.value); }}
            />
          </div>

          <div className="space-y-4 pt-6 border-t border-lumos-border/40">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-lumos-text-primary uppercase tracking-wider">
                Serviços Oferecidos
              </h3>
              <button
                type="button"
                onClick={handleAddService}
                className="text-xs font-black uppercase text-lumos-yellow bg-lumos-yellow/10 px-4 py-2 rounded transition-all hover:bg-lumos-yellow/20"
              >
                + Adicionar Serviço
              </button>
            </div>

            <div className="space-y-4">
              <ServicosDatalist />
              {services.map((item, idx) => (
                <div key={idx} className="bg-lumos-bg/30 p-4 rounded border border-lumos-border grid grid-cols-1 md:grid-cols-12 gap-4 items-end relative">
                  <div className="md:col-span-6 space-y-1">
                    <label className="block text-[10px] font-bold text-lumos-text-secondary uppercase">Tipo de Serviço *</label>
                    <input
                      required
                      type="text"
                      list="servicos-catalogo"
                      className="input-lumos w-full h-10 px-3 text-sm"
                      placeholder="Busque o serviço (ex.: Filmmaker, Som direto…)"
                      value={item.tipo_servico}
                      onChange={e => handleUpdateService(idx, 'tipo_servico', e.target.value)}
                    />
                  </div>
                  <div className="md:col-span-3 space-y-1">
                    <label className="block text-[10px] font-bold text-lumos-text-secondary uppercase">Valor Padrão (R$)</label>
                    <CurrencyInput 
                      className="input-lumos w-full h-10 px-3 text-sm font-bold"
                      value={item.valor}
                      onChange={(val: number) => handleUpdateService(idx, 'valor', val)}
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[10px] font-bold text-lumos-text-secondary uppercase">Notas / Observação</label>
                    <input 
                      type="text" 
                      className="input-lumos w-full h-10 px-3 text-xs"
                      placeholder="Ex: Sem alimentação"
                      value={item.notes || ''}
                      onChange={e => handleUpdateService(idx, 'notes', e.target.value)}
                    />
                  </div>
                  <div className="md:col-span-1 flex justify-center pb-1">
                    {services.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveService(idx)}
                        className="p-2 text-lumos-text-secondary hover:text-red-500 hover:bg-red-500/10 rounded transition-all"
                        title="Remover"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-4 pt-6 border-t border-lumos-border/40 max-lg:fixed max-lg:bottom-0 max-lg:left-0 max-lg:right-0 max-lg:bg-lumos-surface max-lg:border-t max-lg:p-4 max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))] max-lg:z-30 lg:static lg:pt-6 lg:border-t lg:border-lumos-border/40">
            <button
              type="button"
              onClick={() => navigate('/producao/fornecedores')}
              className="btn-secondary h-11 px-6 min-w-[140px] max-lg:flex-1"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary h-11 px-8 min-w-[160px] max-lg:flex-1 flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" /> {saving ? 'Salvando...' : 'Salvar Fornecedor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
