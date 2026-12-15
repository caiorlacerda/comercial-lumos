import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { guardarMarca, limparMarca, marcaGuardada, redirecionamentoDeSenha, tipoPedido } from '@/lib/definirSenha';

/**
 * Quem chega por um link de convite/recuperação do Supabase tem de criar a senha ANTES de qualquer outro
 * redirecionamento (freela → /freela, equipe → painel). Fica em volta das rotas: com a marca guardada
 * (ver lib/capturaDeConvite.ts) e a sessão já estabelecida, troca as rotas por um <Navigate> para a tela de senha,
 * o que acontece antes de os redirecionamentos por papel (que vivem nas rotas) rodarem.
 */
export default function RedirecionaParaDefinirSenha({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();

  // PASSWORD_RECOVERY também pede a tela de senha (vale mesmo se o hash não vier como esperado). SIGNED_OUT encerra o pedido.
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((evento) => {
      const tipo = tipoPedido({ evento });
      if (tipo) guardarMarca(tipo);
      if (evento === 'SIGNED_OUT') limparMarca();
    });
    return () => subscription.unsubscribe();
  }, []);

  // Link que não gerou sessão (vencido/inválido): a marca não pode ficar esperando um login normal mais tarde.
  const semSessao = !loading && !user;
  useEffect(() => { if (semSessao) limparMarca(); }, [semSessao]);

  const destino = redirecionamentoDeSenha({ marca: marcaGuardada(), agora: Date.now(), temSessao: !!user, caminho: pathname });
  if (destino) return <Navigate to={destino} replace />;
  return <>{children}</>;
}
