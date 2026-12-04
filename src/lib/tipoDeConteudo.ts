/**
 * O campo "tipo" da tarefa virou o TIPO DE CONTEÚDO para o cliente: só Social e Performance podem
 * ser escolhidos. O catálogo `task_tipos` continua inteiro: tarefa antiga mostra o tipo que já tem,
 * e os filtros continuam listando todos.
 */
const TIPOS_DE_CONTEUDO = ['social', 'performance'];

const chave = (nome: string) => nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const ehTipoDeConteudo = (tipo: { nome: string }) => TIPOS_DE_CONTEUDO.includes(chave(tipo.nome));

/** O que o seletor oferece, na ordem do catálogo. */
export const tiposDeConteudo = <T extends { nome: string }>(tipos: T[]): T[] => tipos.filter(ehTipoDeConteudo);
