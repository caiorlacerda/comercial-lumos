import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { criarFetchComSessao } from '@/lib/sessaoVencida';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

/**
 * O navegador NÃO pode cachear resposta de API.
 *
 * Um erro momentâneo do servidor (ex.: o 300 de relação ambígua que apareceu
 * quando uma FK ficou duplicada) é uma resposta cacheável pelo padrão HTTP:
 * ela gruda no cache de disco daquela URL exata e a tela continua exibindo o
 * erro mesmo depois do banco corrigido — sobrevivendo a recarregar, limpar
 * dados do site e até reiniciar a máquina, e afetando só quem tinha aquela
 * URL específica em cache (foi o caso de um único projeto ficar vazio).
 * Com no-store, toda leitura vai ao servidor e o dado na tela é o dado real.
 */
export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    // Também trata a sessão vencida (ver lib/sessaoVencida.ts): renova e refaz a leitura, ou manda para o login.
    fetch: criarFetchComSessao({
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
      chaveAnonima: supabaseAnonKey,
      renovar: renovarSessao,
    }),
  },
});

/** Renova o login. Se a sessão não tem mais volta, sai dela (o app então leva para /login). Sem internet, não derruba. */
async function renovarSessao(): Promise<string | null> {
  const { data, error } = await supabase.auth.refreshSession();
  if (data.session) return data.session.access_token;
  if (error && isAuthRetryableFetchError(error)) return null;
  await supabase.auth.signOut({ scope: 'local' });
  return null;
}
