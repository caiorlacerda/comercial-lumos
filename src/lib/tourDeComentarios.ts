/**
 * TOUR DE COMENTÁRIOS NA REVISÃO PÚBLICA (/revisao/:token).
 *
 * Muita gente abre o vídeo, não percebe que dá para comentar direto no player e
 * acaba mandando o retorno por WhatsApp. O tour é curto (4 passos), opcional
 * ("Pular" desde o primeiro) e só aparece na primeira visita ou quando a pessoa
 * volta depois de 15 dias ou mais. As regras moram aqui, puras e testáveis; o
 * desenho está em components/producao/TourComentarioRevisao.tsx.
 *
 * Memória do navegador (uma chave, por navegador e NÃO por link):
 *   rev_tour_estado = { "tourVistoEm": ISO | null, "ultimaVisitaEm": ISO | null }
 */

export const CHAVE_ESTADO_DO_TOUR = 'rev_tour_estado';
export const DIAS_PARA_REVER_O_TOUR = 15;
const MS_POR_DIA = 24 * 60 * 60 * 1000;

export interface ArmazenamentoDoTour {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem?(chave: string): void;
}

/** O navegador deixa gravar? Sem isso o tour apareceria em TODA visita (aba privada antiga do Safari), então melhor não mostrar. */
export function armazenamentoFunciona(armazenamento: ArmazenamentoDoTour | null | undefined): boolean {
  if (!armazenamento) return false;
  try {
    const chave = 'rev_tour_teste';
    armazenamento.setItem(chave, '1');
    const leu = armazenamento.getItem(chave) === '1';
    armazenamento.removeItem?.(chave);
    return leu;
  } catch { return false; }
}

export interface EstadoDoTour {
  tourVistoEm: string | null;
  ultimaVisitaEm: string | null;
}

const SEM_HISTORICO: EstadoDoTour = { tourVistoEm: null, ultimaVisitaEm: null };

/** Só guarda datas que existem de verdade: lixo vira "nunca aconteceu". */
const dataValida = (v: unknown): string | null =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;

/** Lê o estado salvo. Nunca lança: sem armazenamento ou com JSON quebrado, é primeira visita. */
export function lerEstadoDoTour(armazenamento: ArmazenamentoDoTour): EstadoDoTour {
  try {
    const cru = armazenamento.getItem(CHAVE_ESTADO_DO_TOUR);
    if (!cru) return { ...SEM_HISTORICO };
    const o = JSON.parse(cru);
    if (!o || typeof o !== 'object') return { ...SEM_HISTORICO };
    return { tourVistoEm: dataValida(o.tourVistoEm), ultimaVisitaEm: dataValida(o.ultimaVisitaEm) };
  } catch {
    return { ...SEM_HISTORICO };
  }
}

function gravar(armazenamento: ArmazenamentoDoTour, estado: EstadoDoTour): void {
  try { armazenamento.setItem(CHAVE_ESTADO_DO_TOUR, JSON.stringify(estado)); } catch { /* sem memória: só não lembra */ }
}

/**
 * O tour precisa aparecer nesta visita? Sim se nunca viu, ou se a última visita foi há 15 dias ou mais.
 * Isto SÓ decide; quem registra a visita é registrarVisita, DEPOIS de decidir.
 */
export function tourPrecisaAparecer(estado: EstadoDoTour, agora: Date | number): boolean {
  if (!estado.tourVistoEm) return true;
  const ultima = Date.parse(estado.ultimaVisitaEm ?? estado.tourVistoEm);   // sem visita registrada, vale o dia em que viu o tour
  if (!Number.isFinite(ultima)) return true;
  const agoraMs = typeof agora === 'number' ? agora : agora.getTime();
  return agoraMs - ultima >= DIAS_PARA_REVER_O_TOUR * MS_POR_DIA;
}

/** Abriu a página: atualiza a última visita (sem mexer no "tour visto"). Chamar depois de tourPrecisaAparecer. */
export function registrarVisita(armazenamento: ArmazenamentoDoTour, agora: Date | number): EstadoDoTour {
  const estado = { ...lerEstadoDoTour(armazenamento), ultimaVisitaEm: new Date(agora).toISOString() };
  gravar(armazenamento, estado);
  return estado;
}

/** Concluiu ou clicou em "Pular": nesta visita e nas próximas (até passar 15 dias) não aparece de novo. */
export function marcarTourVisto(armazenamento: ArmazenamentoDoTour, agora: Date | number): EstadoDoTour {
  const iso = new Date(agora).toISOString();
  const estado = { tourVistoEm: iso, ultimaVisitaEm: iso };
  gravar(armazenamento, estado);
  return estado;
}

/** O que a tela sabe no momento. */
export interface ContextoDoTour {
  /** Já passou da tela de nome e a tela principal carregou. */
  identificado: boolean;
  /** Vendo uma versão antiga: só leitura, sem caixa de comentário. */
  versaoAntiga: boolean;
  telaCheia: boolean;
  /** Alguém da Lumos abriu o link do cliente (banner "visão do cliente"). */
  visaoDaEquipe: boolean;
  /** A checagem "é da equipe?" já terminou (senão o tour piscaria e sumiria). */
  equipeChecada: boolean;
}

/** Pode mostrar o tour AGORA (já sabendo que ele é devido nesta visita)? */
export const tourPodeAparecerAgora = (c: ContextoDoTour): boolean =>
  c.identificado && c.equipeChecada && !c.versaoAntiga && !c.telaCheia && !c.visaoDaEquipe;

// ---------------------------------------------------------------------------
// Os 4 passos. `alvos` são valores de data-tour, em ordem de preferência: vale o primeiro que estiver visível
// (no celular as ferramentas de desenho ficam atrás do botão "Desenhar no vídeo").
export type IdDoPasso = 'player' | 'comentario' | 'desenho' | 'enviar';

export interface PassoDoTour {
  id: IdDoPasso;
  alvos: string[];
  titulo: string;
  texto: string;
}

export const PASSOS_DO_TOUR: readonly PassoDoTour[] = [
  {
    id: 'player', alvos: ['player'],
    titulo: 'Comente direto no vídeo',
    texto: 'Pause ou arraste até o ponto exato que quer ajustar. Assim tudo fica reunido aqui, em vez de se perder no WhatsApp.',
  },
  {
    id: 'comentario', alvos: ['comentario'],
    titulo: 'O minuto entra sozinho',
    texto: 'É só escrever na caixa abaixo: o comentário já fica marcado no segundo exato em que o vídeo está parado.',
  },
  {
    id: 'desenho', alvos: ['ferramentas', 'ferramentas-botao'],
    titulo: 'Se quiser, marque na tela',
    texto: 'Use seta, lápis ou retângulo para apontar o detalhe direto no quadro. No celular, toque em “Desenhar no vídeo”.',
  },
  {
    id: 'enviar', alvos: ['enviar'],
    titulo: 'Envie tudo por aqui',
    texto: 'Use o botão de enviar para registrar o comentário. Quando terminar, aprove o vídeo ou peça ajustes pelos botões “Aprovar vídeo” e “Pedir ajustes”.',
  },
];

/** "1 de 4". */
export const contadorDoPasso = (indice: number, total: number = PASSOS_DO_TOUR.length): string =>
  `${indice + 1} de ${total}`;

/** O rótulo do botão principal: o último passo convida a começar. */
export const rotuloDoBotaoPrincipal = (indice: number, total: number = PASSOS_DO_TOUR.length): string =>
  indice >= total - 1 ? 'Começar a revisar' : 'Próximo';
