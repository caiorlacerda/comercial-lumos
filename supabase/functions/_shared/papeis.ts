// Quem pode criar (e reenviar) o LOGIN de um freela. Dar acesso a um projeto é outra coisa:
// qualquer pessoa da equipe interna pode (RLS de freela_acessos).
// Manter em sincronia com src/lib/gestaoFreela.ts.
export const PAPEIS_QUE_CONVIDAM_FREELA = ['admin', 'producao']

/** Papéis que um convite pode criar. */
export const PAPEIS_DE_CONVITE = ['admin', 'producao', 'time', 'freela']
