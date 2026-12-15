import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { resolverTarefa } from '@/lib/freela/api';
import { destinoDaTarefaDoFreela, MENSAGEM_TAREFA_SEM_ACESSO_FREELA } from '@/lib/freela/regras';

/**
 * /tarefa/:taskId aberto por um freela (a equipe copia esse link). O servidor diz em que projeto do
 * portal a tarefa aparece; sem acesso, volta para a home do portal com um aviso.
 */
export default function FreelaAbrirTarefa() {
  const { taskId = '' } = useParams<{ taskId: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    let vivo = true;
    (async () => {
      let dados: unknown; let erro: unknown;
      try { dados = await resolverTarefa(taskId); } catch (e) { erro = e; }
      if (!vivo) return;
      const destino = destinoDaTarefaDoFreela({ dados, erro });
      if (destino.tipo === 'ir') navigate(destino.caminho, { replace: true });
      else navigate('/freela', { replace: true, state: { aviso: MENSAGEM_TAREFA_SEM_ACESSO_FREELA } });
    })();
    return () => { vivo = false; };
  }, [taskId, navigate]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6 text-lumos-text-primary">
      <p className="flex items-center gap-2 text-sm text-lumos-text-secondary"><Loader2 className="h-5 w-5 animate-spin" /> Abrindo a tarefa…</p>
    </div>
  );
}
