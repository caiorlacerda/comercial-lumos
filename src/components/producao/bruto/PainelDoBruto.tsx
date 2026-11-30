import { useEffect, useState } from 'react';
import { ExternalLink, FolderOpen, Loader2, Plus } from 'lucide-react';
import Modal from '@/components/common/Modal';
import { hojeLocalISO } from '@/lib/dataSemHora';
import { ordenarDiariasDoBruto, situacaoDoBruto, type DiariaDoBruto } from '@/lib/bruto';
import LinhaDoBruto, { BOTAO_ABRIR, CopiarLink } from './LinhaDoBruto';
import type { BrutosDoProjeto } from './useBrutos';
import { nomeDaPastaDoBruto } from '../../../../supabase/functions/drive-bruto/nome';

export const dataCurta = (d?: string | null) => d ? new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Sem data';

/** A linha de uma diária, ligada às ações. Usada no painel do projeto e dentro da diária. */
export function BrutoDeUmaDiaria({ dados, diaria, canManage, titulo, semDetalhe, onRascunho }: {
  dados: BrutosDoProjeto; diaria: DiariaDoBruto; canManage: boolean; titulo?: string;
  /** Onde a data e o local já aparecem (card e painel da diária). */
  semDetalhe?: boolean; onRascunho?: (temLinkDigitado: boolean) => void;
}) {
  const bruto = dados.porDiaria.get(diaria.id) ?? null;
  const podeEditar = canManage && dados.comTabela;
  // Criar a pasta sozinho só onde o app conhece a 01_Bruto (layout novo).
  const podeCriar = podeEditar && !!dados.geralAutomatica;
  return (
    <LinhaDoBruto
      titulo={titulo ?? diaria.nome}
      detalhe={semDetalhe ? undefined : [dataCurta(diaria.data), diaria.local].filter(Boolean).join(' · ')}
      onRascunho={onRascunho}
      bruto={bruto}
      situacao={situacaoDoBruto(diaria.data, !!bruto, hojeLocalISO())}
      podeEditar={podeEditar}
      onSalvar={link => dados.salvarLink({ diaria, atual: bruto }, link)}
      onRemover={bruto ? () => { void dados.remover(bruto); } : undefined}
      nomeDaPasta={podeCriar ? nomeDaPastaDoBruto(diaria) : undefined}
      onCriar={podeCriar ? () => dados.criarPasta(diaria) : undefined}
    />
  );
}

export default function PainelDoBruto({ dados, nomeDoProjeto, canManage, onClose }: { dados: BrutosDoProjeto; nomeDoProjeto: string; canManage: boolean; onClose: () => void }) {
  const [novoOutro, setNovoOutro] = useState(false);
  const [nomeDoOutro, setNomeDoOutro] = useState('');
  // Aberto por cima de uma tarefa, o Esc fecha só este painel: sem isto a tarefa (que escuta na janela) fechava junto.
  useEffect(() => {
    const segurar = (e: KeyboardEvent) => { if (e.key === 'Escape') e.stopPropagation(); };
    document.addEventListener('keydown', segurar);
    return () => document.removeEventListener('keydown', segurar);
  }, []);
  const hoje = hojeLocalISO();
  const diarias = ordenarDiariasDoBruto(dados.diarias, dados.brutos, hoje);
  const pastaDoProjeto = dados.projeto?.drive_folder_id ? `https://drive.google.com/drive/folders/${dados.projeto.drive_folder_id}` : null;
  const ROTULO = 'text-[10px] font-black uppercase tracking-widest text-lumos-text-secondary';

  return (
    <Modal isOpen portal onClose={onClose} title="Bruto das gravações" maxWidth="max-w-2xl" padding="p-4 sm:p-5">
      {dados.carregando ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-lumos-text-secondary" /></div>
      ) : (
        <div className="space-y-5">
          <p className="text-[11px] text-lumos-text-secondary -mt-1">{nomeDoProjeto}</p>

          {/* Acesso geral */}
          <div className="rounded-lumos border border-lumos-border p-3 space-y-1">
            <p className={ROTULO}>Acesso geral</p>
            {dados.geralAutomatica ? (
              <div className="flex items-center gap-2 flex-wrap py-1.5">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-[12.5px] font-bold text-lumos-text-primary">Pasta 01_Bruto do projeto</p>
                  <p className="text-[10.5px] text-lumos-text-secondary">Tudo o que foi gravado fica aqui. Cada diária pode ter o próprio link.</p>
                </div>
                <a href={dados.geralAutomatica} target="_blank" rel="noopener noreferrer" className={BOTAO_ABRIR}><FolderOpen className="w-3.5 h-3.5" /> Abrir 01_Bruto <ExternalLink className="w-3 h-3" /></a>
                <CopiarLink url={dados.geralAutomatica} rotulo="pasta 01_Bruto" />
              </div>
            ) : (
              <div className="py-1.5 space-y-1.5">
                <p className="text-[11px] text-lumos-text-secondary">Este projeto não tem a 01_Bruto registrada (estrutura antiga, ou a pasta ainda não foi criada).{canManage && dados.comTabela && ' Adicione o link da pasta onde está o bruto.'}</p>
                {pastaDoProjeto && <a href={pastaDoProjeto} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[11px] font-bold text-lumos-text-primary underline underline-offset-2">Abrir a pasta do projeto no Drive <ExternalLink className="w-3 h-3" /></a>}
              </div>
            )}

            {dados.outros.length > 0 && (
              <div className="divide-y divide-lumos-border/50 border-t border-lumos-border/50">
                {dados.outros.map(b => (
                  <LinhaDoBruto key={b.id} titulo={b.nome} bruto={b} situacao="registrado" podeEditar={canManage && dados.comTabela}
                    onSalvar={link => dados.salvarLink({ diaria: null, atual: b }, link)} onRemover={() => { void dados.remover(b); }} />
                ))}
              </div>
            )}

            {canManage && dados.comTabela && (novoOutro ? (
              <div className="border-t border-lumos-border/50 pt-2 space-y-1">
                <input autoFocus value={nomeDoOutro} onChange={e => setNomeDoOutro(e.target.value)} placeholder={dados.geralAutomatica ? 'Nome (ex.: Material enviado pelo cliente)' : 'Nome (ex.: Bruto do projeto)'}
                  aria-label="Nome do outro bruto" className="input-lumos h-9 text-xs w-full" />
                <LinhaDoBruto titulo={nomeDoOutro.trim() || 'Bruto do projeto'} situacao="por_vir" podeEditar
                  onSalvar={async link => { const ok = await dados.salvarLink({ diaria: null, nome: nomeDoOutro.trim() || 'Bruto do projeto' }, link); if (ok) { setNovoOutro(false); setNomeDoOutro(''); } return ok; }} />
                <button type="button" onClick={() => setNovoOutro(false)} className="text-[11px] font-bold text-lumos-text-secondary">Fechar</button>
              </div>
            ) : (
              <button type="button" onClick={() => setNovoOutro(true)} className="inline-flex items-center gap-1 text-[11px] font-black text-lumos-yellow hover:underline pt-1">
                <Plus className="w-3 h-3" /> {dados.geralAutomatica ? 'Adicionar outro link de bruto' : 'Adicionar o link do bruto do projeto'}
              </button>
            ))}
          </div>

          {/* Por diária */}
          <div>
            <p className={ROTULO}>Por diária</p>
            {!dados.comTabela ? (
              <p className="text-[11px] text-lumos-text-secondary mt-1.5">
                {dados.falhou ? 'Não foi possível carregar os links das diárias. Feche e abra de novo.' : 'O link por diária fica disponível depois que o banco for atualizado (SQL do bruto).'}
              </p>
            ) : diarias.length === 0 ? (
              <p className="text-[11px] text-lumos-text-secondary mt-1.5">Este projeto ainda não tem diária. Crie na aba Diárias para guardar o bruto de cada gravação.</p>
            ) : (
              <div className="divide-y divide-lumos-border/60">
                {diarias.map(d => <BrutoDeUmaDiaria key={d.id} dados={dados} diaria={d} canManage={canManage} />)}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
