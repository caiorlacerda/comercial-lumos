/**
 * O que as funções freela_* do banco devolvem (supabase/migrations/2026121001 e 2026121002).
 * O portal do freela não lê tabela nenhuma: tudo o que ele mostra está descrito aqui.
 */
import type { Shape } from '@/lib/reviewCanvas';

export type AutorTipo = 'equipe' | 'cliente' | 'freela';

export interface ProjetoDoFreela {
  id: string;
  name: string;
  code: string | null;
  status: string | null;
  client_name: string | null;
  marca: string | null;
  ver_videos: boolean;
  ver_comentarios_cliente: boolean;
  ver_tarefas: boolean;
  ver_diarias: boolean;
  ver_brutos: boolean;
  ver_ordem_do_dia: boolean;
  pode_baixar: boolean;
  /** Vazio quando o acesso é só ao projeto inteiro. */
  task_ids: string[];
  /** Vêm da migration 2026121002; sem ela, o cartão só não mostra os números. */
  qtd_videos?: number;
  qtd_tarefas?: number;
}

export interface TarefaDoFreela {
  id: string;
  titulo: string;
  /** HTML do editor de texto. */
  descricao: string | null;
  status: string | null;
  prioridade: string | null;
  data_inicio: string | null;
  data_fim: string | null;
  data_entrega_cliente: string | null;
  hora_entrega: string | null;
}

export interface VideoDoFreela {
  id: string;
  group_id: string | null;
  versao: number;
  file_name: string;
  status: string | null;
  task_id: string | null;
  thumb_url: string | null;
  stream_status: string | null;
}

export interface DiariaDoFreela {
  id: string;
  nome: string | null;
  data: string | null;
  hora_inicio: string | null;
  hora_fim: string | null;
  local: string | null;
  descricao: string | null;
}

export interface BrutoDoFreela {
  id: string;
  nome: string | null;
  url: string | null;
  diaria_id: string | null;
  created_at: string;
}

export interface OrdemDoFreela {
  id: string;
  codigo: string | null;
  titulo: string | null;
  data_producao: string | null;
  hora_inicio: string | null;
  hora_fim: string | null;
  ponto_encontro: { nome?: string; endereco?: string } | null;
  locacao: { nome?: string; endereco?: string; observacoes?: string } | null;
  locacoes: { nome?: string; endereco?: string; obs?: string; incluida?: boolean }[] | null;
  call_times: { grupo?: string; hora?: string }[] | null;
  plano_acao: { inicio?: string; fim?: string; descricao?: string; responsavel?: string; destaque?: boolean }[] | null;
  equipe: { funcao?: string; nome?: string }[] | null;
  contatos: { funcao?: string; nome?: string; telefone?: string }[] | null;
  regras: { vestimenta?: string; redes?: string; setup_camera?: string; outras?: string } | null;
  objetos: { nome?: string; desc?: string; personagem?: string }[] | null;
  figurino: { nome?: string; desc?: string; personagem?: string }[] | null;
  equipamentos: { nome?: string; desc?: string; personagem?: string }[] | null;
  roteiros: { id?: string; name?: string; url?: string }[] | null;
  diaria_id: string | null;
}

/** Por que uma tarefa do freela não aceita envio agora (NULL no banco = pode enviar). */
export type MotivoDeBloqueio = 'fechada' | 'projeto_inativo' | 'sem_acesso';

/** Uma linha de freela_tarefas_para_envio: só as tarefas atribuídas a este freela. */
export interface TarefaParaEnvio {
  task_id: string;
  motivo_bloqueio: MotivoDeBloqueio | null;
}

/** As flags do acesso do freela ao PROJETO INTEIRO (linha sem tarefa em freela_acessos). */
export interface FlagsDoAcesso {
  ver_videos: boolean;
  ver_tarefas: boolean;
}

/** Cada chave só vem quando a permissão correspondente está ligada. */
export interface DetalheDoProjeto {
  tarefas?: TarefaDoFreela[];
  videos?: VideoDoFreela[];
  diarias?: DiariaDoFreela[];
  brutos?: BrutoDoFreela[];
  ordens_do_dia?: OrdemDoFreela[];
}

export interface VideoDaRevisao {
  id: string;
  versao: number;
  file_name: string;
  status: string | null;
  stream_hls: string | null;
  stream_status: string | null;
  thumb_url: string | null;
  duration_ms: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  /** Os três vêm da migration 2026121002. */
  project_id?: string;
  task_id?: string | null;
  task_titulo?: string | null;
}

export interface VersaoDaRevisao {
  id: string;
  versao: number;
  status: string | null;
  created_at: string;
}

export interface ComentarioDaRevisao {
  id: string;
  author_name: string | null;
  author_tipo: AutorTipo | null;
  timecode_ms: number;
  body: string | null;
  resolved: boolean | null;
  created_at: string;
  edited_at: string | null;
  review_annotations: { type: Shape['type']; data: { color?: string; points?: Shape['points'] } | null }[];
}

export interface Revisao {
  video: VideoDaRevisao;
  pode_baixar: boolean;
  versoes: VersaoDaRevisao[];
  comentarios: ComentarioDaRevisao[];
}

export interface AnotacaoNova {
  type: Shape['type'];
  data: { color: string; points: Shape['points'] };
}
