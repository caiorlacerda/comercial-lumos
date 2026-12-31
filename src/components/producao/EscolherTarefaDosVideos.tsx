import { useState } from 'react';
import Modal from '@/components/common/Modal';
import Select from '@/components/ui/Select';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { sincronizarTarefa } from '@/lib/reviewTransition';
import type { VideoSemTarefa } from '@/lib/tarefaDoUpload';

interface Props {
  videos: VideoSemTarefa[];
  tasks: { id: string; titulo: string }[];
  /** Fechar sem vincular: os vídeos continuam como estão. */
  onFechar: () => void;
  onSalvo: () => void;
}

/** Depois do envio pela tela do projeto: pergunta a tarefa dos vídeos que entraram sem vínculo. */
export default function EscolherTarefaDosVideos({ videos, tasks, onFechar, onSalvo }: Props) {
  const toast = useToast();
  const [escolhas, setEscolhas] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const opcoes = [{ value: '', label: 'Sem tarefa' }, ...tasks.map(t => ({ value: t.id, label: t.titulo }))];

  const salvar = async () => {
    const escolhidos = videos.filter(v => escolhas[v.id]);
    if (!escolhidos.length) { onFechar(); return; }
    setSalvando(true);
    try {
      for (const v of escolhidos) {
        const { error } = await supabase.from('video_versions')
          .update({ task_id: escolhas[v.id] })
          .eq(v.group_id ? 'group_id' : 'id', v.group_id || v.id);
        if (error) throw error;
      }
      // A tarefa passa a refletir o vídeo que entrou, como no envio feito de dentro dela. A etapa do vídeo
      // recém-enviado não muda (ele não pula a revisão interna por causa da etapa da tarefa).
      for (const tarefa of new Set(escolhidos.map(v => escolhas[v.id]))) await sincronizarTarefa(tarefa);
      toast.success(`Tarefa vinculada em ${escolhidos.length} vídeo(s) ✓`);
      onSalvo();
    } catch {
      toast.error('Não foi possível vincular a tarefa. O vídeo está salvo: dá para vincular pelo card.');
      setSalvando(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onFechar}
      title="De qual tarefa?"
      size="md"
      camada="z-[300]"
      portal
      fecharAoClicarFora={false}
      footer={(
        <>
          <button type="button" onClick={onFechar} disabled={salvando} className="btn-secondary h-10 px-4 text-xs font-bold">
            Agora não
          </button>
          <button type="button" onClick={salvar} disabled={salvando} className="btn-primary h-10 px-4 text-xs font-bold">
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      )}
    >
      <p className="text-sm text-lumos-text-secondary leading-relaxed mb-4">
        {videos.length === 1
          ? 'O vídeo subiu, mas o nome não bateu com nenhuma tarefa.'
          : 'Estes vídeos subiram, mas os nomes não bateram com nenhuma tarefa.'}
      </p>
      <div className="space-y-3">
        {videos.map(v => (
          <div key={v.id}>
            <p className="text-xs font-bold text-lumos-text-primary break-all mb-1.5">{v.file_name}</p>
            <Select
              value={escolhas[v.id] || ''}
              onChange={tarefa => setEscolhas(e => ({ ...e, [v.id]: tarefa }))}
              searchable searchPlaceholder="Buscar tarefa…"
              placeholder="Sem tarefa"
              ariaLabel={`Tarefa de ${v.file_name}`}
              className="input-lumos h-10 text-xs font-bold"
              options={opcoes}
            />
          </div>
        ))}
      </div>
    </Modal>
  );
}
