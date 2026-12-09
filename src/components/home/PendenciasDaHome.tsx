import PendenciasPessoais from '@/components/home/PendenciasPessoais';
import PendenciasSocios from '@/components/home/PendenciasSocios';
import { useAuth } from '@/hooks/useAuth';
import { useSociosTodos } from '@/hooks/useSociosTodos';
import { pendenciasDaHome } from '@/lib/sociosTodos';

/**
 * Fixa no topo da Home: sócios (Caio e Vini, quem está em socios_todo_acesso) veem SÓ o quadro dos sócios;
 * os demais membros internos ativos veem "Minhas pendências". Enquanto a checagem de acesso não termina
 * (ou se ela falhar) não aparece nenhum dos dois, para não piscar a lista errada.
 */
export default function PendenciasDaHome() {
  const { profile } = useAuth();
  const { acesso } = useSociosTodos();
  const qual = pendenciasDaHome(acesso, profile?.status);
  if (qual === 'socios') return <PendenciasSocios />;
  return qual === 'pessoais' ? <PendenciasPessoais /> : null;
}
