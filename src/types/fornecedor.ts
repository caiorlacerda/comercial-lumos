export interface Fornecedor {
  id: string;
  nome: string;
  tipo?: 'profissional' | 'empresa';
  cpf?: string | null;
  rg?: string | null;
  data_nascimento?: string | null;
  razao_social?: string | null;
  contato_nome?: string | null;
  cidade?: string | null;
  origem?: string | null;
  status_cadastro?: string | null;
  /** CNPJ da empresa (a própria, ou a PJ que paga o profissional). Registro antigo pode ter um CPF aqui. */
  cnpj?: string | null;
  telefone?: string | null;
  email?: string | null;
  payment_info?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
}

export interface FornecedorServico {
  id: string;
  fornecedor_id: string;
  tipo_servico: string;
  valor?: number | null;
  notes?: string | null;
  created_at?: string;
}
