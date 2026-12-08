/**
 * Quais projetos aparecem no seletor da diária nova aberta pela Agenda: os ativos; os encerrados
 * (status 'concluido') só quando a pessoa pede. O projeto já escolhido nunca some da lista, mesmo que
 * a pessoa desmarque "Mostrar encerrados" depois. Arquivo puro, sem banco, para poder ser testado.
 */

export interface ProjetoDaLista { id: string; name: string; code: string | null; status: string; cliente: string | null }
export interface OpcaoDeProjeto { value: string; label: string }

export function opcoesDeProjeto(
  projetos: ProjetoDaLista[],
  mostrarEncerrados: boolean,
  escolhido: string | null,
  formatarCodigo: (c: string) => string = c => c,
): OpcaoDeProjeto[] {
  return projetos
    .filter(p => p.status !== 'concluido' || mostrarEncerrados || p.id === escolhido)
    .map(p => {
      const codigo = p.code ? `${formatarCodigo(p.code)} · ` : '';
      const cliente = p.cliente ? ` — ${p.cliente}` : '';
      const encerrado = p.status === 'concluido' ? ' (encerrado)' : '';
      return { value: p.id, label: `${codigo}${p.name}${cliente}${encerrado}` };
    });
}
