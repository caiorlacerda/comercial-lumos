import { lazy, Suspense } from 'react';
import PendenciasSocios from '@/components/home/PendenciasSocios';
import { useVisualNovo } from '@/lib/visualNovo';

const HomeNova = lazy(() => import('@/pages/HomeNova'));
const HomeClassica = lazy(() => import('@/pages/HomeClassica'));

/** Escolhe a Home conforme o interruptor do visual novo (ver `lib/visualNovo.ts`). */
export default function Home() {
  const novo = useVisualNovo();
  return (
    <>
      {/* Só aparece para os sócios; para os outros não desenha nada. */}
      <PendenciasSocios />
      <Suspense fallback={null}>
        {novo ? <HomeNova /> : <HomeClassica />}
      </Suspense>
    </>
  );
}
