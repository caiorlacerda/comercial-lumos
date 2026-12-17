import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { AVISO_SEM_ACESSO_NO_PROJETO } from '@/lib/freela/regras';
import {
  AVISO_SAIR_ENVIANDO, AVISO_SCAN_SEM_RESULTADO, AVISO_SEM_ACESSO_NA_TAREFA,
  avisoDeArquivoGrande, avisoDeIgnorados, motivoDeFalha, nomeSeguro, resumoDoEnvio, separarArquivos,
  type ResultadoDeEnvio,
} from '@/lib/uploadVideoDaTarefa';

/**
 * Envio de vídeo pela tarefa, usado pela tela interna (TaskVideoReview) e pelo portal do freela.
 *
 * O vínculo com a tarefa viaja como propriedade DO ARQUIVO no Drive: o registro no banco só nasce depois,
 * no scan, então amarrar por nome de arquivo seria frágil. O servidor decide quem pode enviar em qual
 * tarefa (drive-upload / review-scan); aqui só se conduz o envio.
 *
 * Passos por arquivo: init (abre a sessão no Drive) → o navegador manda os bytes direto ao Drive →
 * se o navegador "cegar" (status 0, o Google não devolve CORS) pergunta ao servidor se chegou inteiro (probe).
 * No fim, um review-scan registra os vídeos. O endereço de upload (upload_url) é secreto: nunca vai para log nem tela.
 */
export interface ProgressoDoEnvio {
  nome: string;
  /** 0 a 1 do arquivo atual. */
  pct: number;
  indice: number;
  total: number;
  fase: 'enviando' | 'vinculando';
}

interface Opcoes {
  projectId: string;
  /** Tarefa de destino. `null` = envio SEM tarefa, para o projeto (só o portal do freela; o servidor decide se pode). */
  taskId: string | null;
  /** Tamanho máximo por arquivo (portal do freela). Acima disso o arquivo nem começa a subir. Sem valor: sem limite. */
  limiteDeBytes?: number;
  /** Roda quando o lote termina (com ou sem falhas): recarregue a lista de vídeos aqui. */
  onConcluido?: () => void | Promise<void>;
}

class FalhaDeEnvio extends Error {
  status?: number;
  code?: string;
  constructor(mensagem: string, status?: number, code?: string) { super(mensagem); this.status = status; this.code = code; }
}

const MENSAGEM_DO_SCAN_FALHOU = AVISO_SCAN_SEM_RESULTADO;

export function useEnvioDeVideoDaTarefa({ projectId, taskId, limiteDeBytes, onConcluido }: Opcoes) {
  const toast = useToast();
  const [progresso, setProgresso] = useState<ProgressoDoEnvio | null>(null);
  const [resultados, setResultados] = useState<ResultadoDeEnvio[]>([]);
  // Trava síncrona: dois cliques/drops seguidos antes do React renderizar não podem abrir dois envios.
  const ocupado = useRef(false);
  const [enviando, setEnviando] = useState(false);

  // Fechar a aba no meio perde o envio: avisa, mas só enquanto há envio.
  useEffect(() => {
    if (!enviando) return;
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = AVISO_SAIR_ENVIANDO;
      return AVISO_SAIR_ENVIANDO;
    };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [enviando]);

  const enviar = useCallback(async (arquivos: FileList | File[] | null | undefined) => {
    if (ocupado.current) return; // soltar arquivo no meio de um envio é ignorado
    const separados = separarArquivos<File>(arquivos as ArrayLike<File> | null | undefined);
    const { ignorados } = separados;
    const aviso = avisoDeIgnorados(ignorados);
    if (aviso) toast.warning(aviso);
    // Acima do limite o arquivo nem começa: diz qual e quanto, e segue com os demais.
    const grandes = limiteDeBytes ? separados.videos.filter(f => f.size > limiteDeBytes) : [];
    for (const f of grandes) toast.error(avisoDeArquivoGrande(nomeSeguro(f.name), f.size));
    const videos = separados.videos.filter(f => !grandes.includes(f));
    if (!videos.length) return;
    const inicioDoEnvio = new Date().toISOString();

    ocupado.current = true;
    setEnviando(true);
    setResultados([]);
    const feitos: ResultadoDeEnvio[] = [];
    let semAcesso = false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
      const token = session?.access_token || anon;
      const funcoes = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

      for (let i = 0; i < videos.length; i++) {
        const file = videos[i];
        const nome = nomeSeguro(file.name);
        const mime = file.type || 'video/mp4';
        setProgresso({ nome, pct: 0, indice: i + 1, total: videos.length, fase: 'enviando' });
        const base = `${funcoes}/drive-upload`
          + `?project_id=${encodeURIComponent(projectId)}&file_name=${encodeURIComponent(nome)}`
          + `&mime_type=${encodeURIComponent(mime)}${taskId ? `&task_id=${encodeURIComponent(taskId)}` : ''}`;
        try {
          const r = await fetch(`${base}&mode=init&size=${file.size}`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: anon },
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok || !j?.upload_url) throw new FalhaDeEnvio(String(j?.error || 'init'), r.status, j?.code);

          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', j.upload_url);
            xhr.setRequestHeader('Content-Type', mime);
            xhr.upload.onprogress = e => {
              if (e.lengthComputable) setProgresso(p => (p ? { ...p, pct: e.loaded / e.total } : p));
            };
            xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new FalhaDeEnvio(`drive ${xhr.status}`, xhr.status)));
            xhr.onerror = () => reject(new FalhaDeEnvio('rede', 0));
            xhr.send(file);
          }).catch(async (e: FalhaDeEnvio) => {
            if (e.status !== 0) throw e;
            // O navegador não viu a resposta do Google; o servidor confere se o arquivo chegou inteiro.
            const p = await fetch(`${base}&mode=probe`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, apikey: anon, 'Content-Type': 'application/json' },
              body: JSON.stringify({ upload_url: j.upload_url, size: file.size }),
            });
            const pj = await p.json().catch(() => ({}));
            if (p.status === 403) throw new FalhaDeEnvio('sem_permissao', 403);
            if (!p.ok || !pj?.complete) throw e;
          });
          setProgresso(p => (p ? { ...p, pct: 1, fase: 'vinculando' } : p));
          feitos.push({ nome, ok: true });
        } catch (e) {
          const falha = e as FalhaDeEnvio;
          feitos.push({ nome, ok: false, motivo: motivoDeFalha(falha) });
          // Sem permissão vale para o lote todo: não adianta tentar os próximos.
          if (falha.status === 403) { semAcesso = true; break; }
          // Uma falha não derruba o lote: segue para o próximo arquivo.
        }
      }

      const certos = feitos.filter(f => f.ok).length;
      setResultados(feitos);

      if (semAcesso) {
        toast.error(taskId ? AVISO_SEM_ACESSO_NA_TAREFA : AVISO_SEM_ACESSO_NO_PROJETO);
      } else if (!feitos.some(f => !f.ok)) {
        toast.success(taskId
          ? `${certos} vídeo(s) enviado(s) ✓ Vinculando à tarefa…`
          : `${certos} vídeo(s) enviado(s) ✓ A equipe vai vincular à tarefa.`);
      } else if (certos) {
        toast.warning(resumoDoEnvio(feitos));
      } else {
        toast.error(resumoDoEnvio(feitos));
      }

      if (certos) {
        // O scan cria o registro já com a tarefa.
        try {
          const r = await fetch(`${funcoes}/review-scan`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, apikey: anon, 'Content-Type': 'application/json' },
            // arquivos + desde: o servidor diz se o drive-watch já registrou estes vídeos (found = 0 não é "ainda vai aparecer").
            body: JSON.stringify({
              project_id: projectId, task_id: taskId,
              arquivos: feitos.filter(f => f.ok).map(f => f.nome), desde: inicioDoEnvio,
            }),
          });
          const scan = await r.json().catch(() => null);
          const problema = scan?.problemas?.[0]?.mensagem;
          if (!r.ok || !scan) toast.info(MENSAGEM_DO_SCAN_FALHOU);
          else if (problema) toast.error(problema);
          else if (!Number(scan.found) && !(Number(scan.ja_registrados) >= certos)) toast.info(MENSAGEM_DO_SCAN_FALHOU);
        } catch {
          toast.info(MENSAGEM_DO_SCAN_FALHOU);
        }
      }
    } finally {
      ocupado.current = false;
      setEnviando(false);
      setProgresso(null);
      try { await onConcluido?.(); } catch { /* recarregar é conforto, não pode quebrar o fim do envio */ }
    }
  }, [projectId, taskId, limiteDeBytes, onConcluido, toast]);

  return { enviando, progresso, enviar, resultados };
}
