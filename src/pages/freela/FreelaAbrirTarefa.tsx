import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { resolverTarefa } from '@/lib/freela/api';
import { destinoDaTarefaDoFreela, MENSAGEM_TAREFA_ERRO_GENERICO, MENSAGEM_TAREFA_SEM_ACESSO_FREELA } from '@/lib/freela/regras';

/**
 * /tarefa/:taskId aberto por um freela (a equipe copia esse link). O servidor diz em que projeto do
 * portal a tarefa aparece; sem acesso, volta para a home do portal com um aviso.
 */
export default function FreelaAbrirTarefa() {
  const { taskId = '' } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      let dados: unknown; let erro: unknown;
      try { dados = await resolverTarefa(taskId); } catch (e) { erro = e; }
      if (!vivo) return;
      const destino = destinoDaTarefaDoFreela({ dados, erro });
      if (destino.tipo === 'ir') navigate(destino.caminho, { replace: true });
      // O aviso de "sem acesso" é só para quando o servidor disse isso; rede ou função ausente não é falta de acesso.
      else if (destino.tipo === 'sem_acesso') navigate('/freela', { replace: true, state: { aviso: MENSAGEM_TAREFA_SEM_ACESSO_FREELA } });
      else setFalhou(true);
    })();
    return () => { vivo = false; };
  }, [taskId, navigate]);

  if (falhou) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6 text-lumos-text-primary">
        <div role="alert" className="card w-full max-w-sm p-8 text-center">
          <p className="text-sm font-bold">{MENSAGEM_TAREFA_ERRO_GENERICO}</p>
          <button type="button" onClick={() => navigate('/freela', { replace: true })} className="btn-primary mt-4 h-9 px-4 text-xs font-black">
            Ir para o meu portal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6 text-lumos-text-primary">
      <p className="flex items-center gap-2 text-sm text-lumos-text-secondary"><Loader2 className="h-5 w-5 animate-spin" /> Abrindo a tarefa…</p>
    </div>
  );
}
