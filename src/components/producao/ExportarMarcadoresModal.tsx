import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { clsx } from 'clsx';
import Modal from '@/components/common/Modal';
import Button from '@/components/ui/Button';
import Select from '@/components/ui/Select';
import { useToast } from '@/context/ToastContext';
import {
  FPS_SUPORTADOS, INICIO_PADRAO, fpsCanonico, filtrarParaExportar, gerarArquivoDeMarcadores, validarTimecodeInicial,
  type ComentarioParaExportar, type FiltroDeExportacao, type FormatoDeMarcadores,
} from '@/lib/exportarMarcadoresRevisao';

interface Props {
  aberto: boolean;
  onClose: () => void;
  /** Os comentários que a tela JÁ carregou (só da versão exibida). O diálogo não consulta nada. */
  comentarios: ComentarioParaExportar[];
  fileName: string;
  versao: number;
  /** FPS já resolvido pela tela: gravado no banco > medido pelo player > 25. */
  fpsPadrao: number;
  fpsVeioDoBanco: boolean;
  durationMs?: number | null;
  /** false = nenhum comentário de cliente sai (freela sem permissão), em nenhum filtro. */
  permitirCliente: boolean;
}

const FORMATOS: { id: FormatoDeMarcadores; titulo: string; dica: string }[] = [
  { id: 'edl', titulo: 'EDL (DaVinci Resolve)', dica: 'No Resolve: botão direito na timeline no Media Pool > Timelines > Import > Timeline Markers from EDL.' },
  { id: 'csv', titulo: 'CSV (Premiere / Planilha)', dica: 'Planilha com os marcadores; útil para conferir ou para scripts de importação.' },
  { id: 'fcpxml', titulo: 'FCPXML (Resolve / Premiere / FCP)', dica: 'Importa como uma timeline nova com os marcadores (Resolve, Premiere, Final Cut).' },
];

const FILTROS: { id: FiltroDeExportacao; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'pendentes', label: 'Apenas pendentes' },
  { id: 'cliente', label: 'Apenas cliente' },
  { id: 'equipe', label: 'Apenas equipe' },
];

const LEGENDA = [
  { prefixo: '[Cliente]', cor: 'bg-yellow-400', texto: 'amarelo' },
  { prefixo: '[Equipe] / [Freela]', cor: 'bg-cyan-400', texto: 'ciano' },
  { prefixo: '[Desenho]', cor: 'bg-red-500', texto: 'vermelho' },
  { prefixo: '[OK]', cor: 'bg-green-500', texto: 'verde (resolvido)' },
];

const ROTULO = 'mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-lumos-text-secondary';

function Opcao({ ativo, onClick, children, className }: { ativo: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button" role="radio" aria-checked={ativo} onClick={onClick}
      className={clsx(
        'rounded-lumos border px-3 py-2 text-left text-sm font-medium transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lumos-yellow',
        ativo
          ? 'border-lumos-yellow bg-lumos-yellow/10 text-lumos-text-primary'
          : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary hover:border-lumos-text-secondary/40',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Baixa os comentários de UMA versão como marcadores (EDL, CSV ou FCPXML). Tudo é gerado aqui, no navegador. */
export default function ExportarMarcadoresModal({
  aberto, onClose, comentarios, fileName, versao, fpsPadrao, fpsVeioDoBanco, durationMs, permitirCliente,
}: Props) {
  const toast = useToast();
  const [formato, setFormato] = useState<FormatoDeMarcadores>('edl');
  const [filtro, setFiltro] = useState<FiltroDeExportacao>('todos');
  const [inicio, setInicio] = useState(INICIO_PADRAO);
  const [fps, setFps] = useState(() => fpsCanonico(fpsPadrao));
  const [fpsDoBanco, setFpsDoBanco] = useState(fpsVeioDoBanco);
  const [fpsManual, setFpsManual] = useState(false);

  // Cada abertura recomeça dos padrões, e o FPS acompanha a versão que está na tela.
  useEffect(() => {
    if (!aberto) return;
    setFormato('edl'); setFiltro('todos'); setInicio(INICIO_PADRAO);
    setFps(fpsCanonico(fpsPadrao)); setFpsDoBanco(fpsVeioDoBanco); setFpsManual(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const filtrosVisiveis = permitirCliente ? FILTROS : FILTROS.filter(f => f.id !== 'cliente');
  const filtroAtivo: FiltroDeExportacao = !permitirCliente && filtro === 'cliente' ? 'todos' : filtro;

  const permitidos = useMemo(() => filtrarParaExportar(comentarios, 'todos', permitirCliente), [comentarios, permitirCliente]);
  const quantidade = useMemo(() => filtrarParaExportar(comentarios, filtroAtivo, permitirCliente).length, [comentarios, filtroAtivo, permitirCliente]);

  const erroDoInicio = validarTimecodeInicial(inicio, fps);
  const aviso = permitidos.length === 0
    ? 'Nenhum comentário nesta versão para exportar.'
    : quantidade === 0 ? 'Nenhum comentário corresponde ao filtro escolhido.' : null;
  const podeBaixar = !erroDoInicio && quantidade > 0;

  const opcoesDeFps = useMemo(() => {
    const base = [...FPS_SUPORTADOS];
    if (!base.includes(fps)) base.push(fps);
    return base.sort((a, b) => a - b).map(f => ({ value: String(f), label: String(f) }));
  }, [fps]);

  const baixar = () => {
    if (!podeBaixar) return;
    try {
      const r = gerarArquivoDeMarcadores(comentarios, { formato, filtro: filtroAtivo, permitirCliente, fps, inicio, fileName, versao, durationMs });
      if (!r.quantidade) return;
      const blob = new Blob([r.conteudo], { type: r.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = r.nomeArquivo; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('Marcadores exportados ✓');
      onClose();
    } catch (e) {
      toast.error((e as Error)?.message || 'Não foi possível gerar o arquivo.');
    }
  };

  const dicaDoFormato = FORMATOS.find(f => f.id === formato)?.dica;

  return (
    <Modal
      isOpen={aberto} onClose={onClose} title="Exportar marcadores" portal camada="z-[300]" maxWidth="max-w-lg" padding="p-5"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button icon={<Download className="h-4 w-4" />} disabled={!podeBaixar} onClick={baixar}>Baixar arquivo</Button>
        </>
      )}
    >
      <div className="space-y-5 text-lumos-text-primary">
        <p className="text-sm text-lumos-text-secondary">
          Baixa os comentários da <strong className="text-lumos-text-primary">v{String(versao).padStart(2, '0')}</strong> como
          marcadores para importar na timeline do editor.
        </p>

        <div>
          <span className={ROTULO} id="rotulo-formato">Formato</span>
          <div role="radiogroup" aria-labelledby="rotulo-formato" className="grid gap-2">
            {FORMATOS.map(f => (
              <Opcao key={f.id} ativo={formato === f.id} onClick={() => setFormato(f.id)}>{f.titulo}</Opcao>
            ))}
          </div>
          {dicaDoFormato && <p className="mt-2 text-xs text-lumos-text-secondary">{dicaDoFormato}</p>}
        </div>

        <div>
          <span className={ROTULO} id="rotulo-filtro">Comentários</span>
          <div role="radiogroup" aria-labelledby="rotulo-filtro" className="flex flex-wrap gap-2">
            {filtrosVisiveis.map(f => (
              <Opcao key={f.id} ativo={filtroAtivo === f.id} onClick={() => setFiltro(f.id)} className="!py-1.5 text-xs">{f.label}</Opcao>
            ))}
          </div>
          <p className="mt-2 text-xs font-semibold text-lumos-text-primary" data-testid="contagem-marcadores">
            {quantidade === 1 ? '1 marcador será exportado' : `${quantidade} marcadores serão exportados`}
          </p>
        </div>

        <div>
          <label className={ROTULO} htmlFor="exportar-inicio">Timecode inicial da timeline</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="exportar-inicio" value={inicio} onChange={e => setInicio(e.target.value.trim())}
              inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={11} placeholder="01:00:00:00"
              aria-invalid={!!erroDoInicio} aria-describedby={erroDoInicio ? 'erro-inicio-exportar' : undefined}
              className={clsx(
                'h-10 w-36 rounded-lumos border bg-lumos-bg px-3 font-mono text-sm text-lumos-text-primary outline-none focus:border-lumos-yellow',
                erroDoInicio ? 'border-red-500' : 'border-lumos-border',
              )}
            />
            {['01:00:00:00', '00:00:00:00'].map(p => (
              <button
                key={p} type="button" onClick={() => setInicio(p)}
                className={clsx(
                  'h-8 rounded-full border px-3 font-mono text-[11px] font-bold transition-colors',
                  inicio === p ? 'border-lumos-yellow text-lumos-yellow' : 'border-lumos-border text-lumos-text-secondary hover:text-lumos-text-primary',
                )}
              >
                {p}
              </button>
            ))}
          </div>
          {erroDoInicio
            ? <p id="erro-inicio-exportar" role="alert" className="mt-2 text-xs text-red-500">{erroDoInicio}</p>
            : <p className="mt-2 text-xs text-lumos-text-secondary">Use o timecode em que a timeline começa. No Resolve, timelines novas começam em 01:00:00:00.</p>}
        </div>

        <div>
          <span className={ROTULO}>FPS</span>
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={String(fps)} onChange={v => { setFps(Number(v)); setFpsManual(true); }}
              options={opcoesDeFps} ariaLabel="FPS" className="w-32"
            />
            <span className="text-xs text-lumos-text-secondary">
              {fpsManual ? 'FPS ajustado por você' : fpsDoBanco ? 'FPS detectado do vídeo' : 'FPS estimado pelo player (ajuste se souber o do projeto)'}
            </span>
          </div>
        </div>

        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-lumos-text-secondary" aria-label="Legenda das cores">
          {LEGENDA.map(l => (
            <li key={l.prefixo} className="inline-flex items-center gap-1.5">
              <span className={clsx('h-2 w-2 rounded-full', l.cor)} aria-hidden />
              <span><span className="font-semibold text-lumos-text-primary">{l.prefixo}</span> {l.texto}</span>
            </li>
          ))}
          <li className="text-lumos-text-secondary/80">Cores no CSV e no EDL; no FCPXML vale o prefixo.</li>
        </ul>

        {aviso && <p role="status" className="rounded-lumos border border-lumos-border bg-lumos-bg px-3 py-2 text-sm text-lumos-text-secondary">{aviso}</p>}
      </div>
    </Modal>
  );
}
