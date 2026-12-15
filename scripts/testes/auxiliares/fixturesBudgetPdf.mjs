// Dados FICTÍCIOS para os testes de layout do PDF da proposta (nada de cliente real).
// "referencia" imita o formato e o tamanho de uma proposta real que quebrava: escopo de 7 itens
// + "Condições" que transborda poucas linhas para a página 2 e 22 itens em 4 categorias (5, 7, 5, 5).

const paragrafo = (n, base) =>
  `<p>${Array.from({ length: n }, (_, i) => `${base} frase ${i + 1} do texto de exemplo para ocupar espaço na página.`).join(' ')}</p>`;

const secao = (titulo, n, base = 'Detalhamento fictício') => `<h2>${titulo}</h2>${paragrafo(n, base)}`;

export const escopoReferencia = (linhasPorSecao = 5) => [
  secao('1. Objetivo', linhasPorSecao),
  secao('2. Público-alvo', linhasPorSecao),
  secao('3. Formato e duração', linhasPorSecao),
  secao('4. Locações e diárias', linhasPorSecao),
  secao('5. Entregáveis', linhasPorSecao),
  secao('6. Cronograma', linhasPorSecao),
  secao('7. Veiculação', linhasPorSecao),
  secao('Condições', linhasPorSecao),
].join('');

let seq = 0;
const DESCRICAO = 'Descrição fictícia do item, com texto de exemplo para ocupar mais de uma linha na coluna de descrição da tabela';
const item = (item_group, name, extra = {}) => ({
  id: `it-${++seq}`, item_group, name, description: DESCRICAO,
  unit_cost: 800 + (seq % 7) * 150, quantity: 1 + (seq % 3), unit_label: 'diária', sort_order: seq, ...extra,
});

export const itensReferencia = () => [
  ...['Diretor de fotografia', 'Assistente de câmera', 'Técnico de som', 'Produtor de set', 'Maquinista']
    .map(n => item('equipe', n)),
  ...['Câmera cinema', 'Kit de lentes', 'Tripé', 'Kit de iluminação', 'Gravador de áudio', 'Monitor de vídeo', 'Estabilizador']
    .map(n => item('equipamentos', n)),
  ...['Produção executiva', 'Locação', 'Alimentação', 'Transporte', 'Figurino']
    .map(n => item('producao', n)),
  ...['Edição', 'Color grading', 'Motion graphics', 'Mixagem de áudio', 'Finalização']
    .map(n => item('edicao', n)),
];

// n itens por categoria (para proposta longa).
export const itensLongos = (porGrupo = { equipe: 10, equipamentos: 25, producao: 15, edicao: 12 }) =>
  Object.entries(porGrupo).flatMap(([g, n]) => Array.from({ length: n }, (_, i) => item(g, `Item ${g} ${i + 1}`)));

export const orcamento = (extra = {}) => ({
  id: 'b-1', code: '2026-310', project_name: 'Campanha Exemplo | Vídeo Institucional', category: 'digital',
  clients: { name: 'Cliente Exemplo S.A.', agency_name: 'Agência Exemplo' }, ...extra,
});
export const contato = { name: 'Maria Exemplo', email: 'maria@exemplo.test' };
export const financeiro = (valorFinal = 48200) => ({ totalCusto: valorFinal * 0.62, valorFinal });

const versao = (extra = {}) => ({
  id: 'v-1', margin_pct: 30, nf_pct: 8, discount_value: 0, version_number: 1, pdf_language: 'pt', ...extra,
});

export const fixtures = () => ({
  curta: {
    budget: orcamento(), version: versao({ notes_client: '<p>Vídeo institucional curto.</p>' }),
    contact: contato, items: itensReferencia().slice(0, 8), financials: financeiro(),
  },
  referencia: {
    budget: orcamento(), version: versao({ notes_client: escopoReferencia() }),
    contact: contato, items: itensReferencia(), financials: financeiro(),
  },
  detalhada: {
    budget: orcamento(), version: versao({ notes_client: escopoReferencia() }),
    contact: contato, items: itensReferencia(), financials: financeiro(), detalhado: true,
  },
  longa: {
    budget: orcamento(), version: versao({ notes_client: escopoReferencia(5) }),
    contact: contato, items: itensLongos(), financials: financeiro(212000),
  },
  longaDetalhada: {
    budget: orcamento(), version: versao({ notes_client: escopoReferencia(2) }),
    contact: contato, items: itensLongos(), financials: financeiro(212000), detalhado: true,
  },
  ingles: {
    budget: orcamento(), version: versao({ pdf_language: 'en', notes_client: escopoReferencia() }),
    contact: contato, items: itensReferencia(), financials: financeiro(),
  },
  feeMensal: {
    budget: orcamento(), contact: contato, items: itensReferencia(), financials: financeiro(),
    version: versao({
      notes_client: escopoReferencia(), payment_plan: 'fee_mensal', fee_mensal_mostrar_na_proposta: true,
      fee_mensal_inicio: '2027-01-01', fee_mensal_fim: '2027-12-31', fee_mensal_valor: 4000,
      fee_mensal_adendos: [{ mes: '2027-03', valor: 1500 }],
    }),
  },
});
