export interface OrdemResumo { id: string; codigo: string; titulo: string }

/** Os textos da pergunta ao excluir uma diária que tem ordem do dia. */
export function textosDaPergunta(quantas: number) {
  const uma = quantas === 1;
  return {
    pergunta: uma ? 'Essa diária tem uma Ordem do Dia. Excluir a ordem também?' : `Essa diária tem ${quantas} Ordens do Dia. Excluir as ordens também?`,
    ambas: uma ? 'Excluir as duas' : 'Excluir tudo',
    soDiaria: 'Só a diária',
    nota: uma ? 'Se escolher só a diária, a ordem continua no projeto, sem diária.' : 'Se escolher só a diária, as ordens continuam no projeto, sem diária.',
  };
}
