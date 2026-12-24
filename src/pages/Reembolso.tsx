import React, { useEffect, useState } from 'react';
import {
  Receipt,
  Plus,
  CheckCircle2,
  XCircle,
  Clock,
  DollarSign,
  Upload,
  ChevronRight,
  Trash2,
  Search,
  Check,
  AlertTriangle,
  FolderPlus,
  Paperclip,
  FileX,
  ExternalLink
} from 'lucide-react';
import { clsx } from 'clsx';
import { supabase } from '@/lib/supabase';
import Select from '@/components/ui/Select';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { useAuth } from '@/hooks/useAuth';
import { useGoogleDrive } from '@/hooks/useGoogleDrive';
import Modal from '@/components/common/Modal';
import { useToast } from '@/context/ToastContext';
import { notify, getAdminUserIds } from '@/lib/notifications/notify';
import { NOTIFICATION_EVENTS } from '@/lib/notifications/events';
import { referenciaDoAnexo, urlParaAbrir } from '@/lib/storagePrivado';
import { MobileCardList, MobileCard, MobileCardSkeleton, MobileCardEmpty } from '@/components/ui/MobileCards';


const CurrencyInput = ({ value, onChange, className }: any) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value.replace(/\D/g, "");
    const numberValue = rawValue ? parseInt(rawValue) / 100 : 0;
    onChange(numberValue);
  };
  const formattedValue = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  return <input type="text" className={className} value={formattedValue} onChange={handleChange} />;
};

const StatusBadge = ({ status }: { status: string }) => {
  const configs: any = {
    pendente: { color: 'bg-blue-500/20 text-blue-400 border-blue-500/30', label: 'Pendente', icon: Clock },
    aprovado: { color: 'bg-yellow-500/20 text-lumos-yellow border-lumos-yellow/30', label: 'Aprovado', icon: CheckCircle2 },
    pago: { color: 'bg-green-500/20 text-green-400 border-green-500/30', label: 'Pago', icon: DollarSign },
    rejeitado: { color: 'bg-red-500/20 text-red-400 border-red-500/30', label: 'Rejeitado', icon: XCircle },
  };
  const config = configs[status] || configs.pendente;
  const Icon = config.icon;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${config.color}`}>
      <Icon className="w-2.5 h-2.5 mr-1" /> {config.label.toUpperCase()}
    </span>
  );
};

const EXPENSE_CATEGORY_OPTIONS = [
  { value: 'alimentacao', label: 'Alimentação' },
  { value: 'transporte', label: 'Transporte' },
  { value: 'hospedagem', label: 'Hospedagem' },
  { value: 'equipamento', label: 'Equipamento' },
  { value: 'equipe', label: 'Equipe' },
  { value: 'locacao', label: 'Locação' },
  { value: 'software', label: 'Software' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'servicos_terceiros', label: 'Serviços de terceiros' },
  { value: 'manutencao', label: 'Manutenção' },
  { value: 'impostos', label: 'Impostos' },
  { value: 'outro', label: 'Outro' },
];
const categoryLabel = (value: string) => EXPENSE_CATEGORY_OPTIONS.find(o => o.value === value)?.label || value;

// `expense_date` é uma data SEM hora (YYYY-MM-DD). `new Date('2026-10-21')` vira meia-noite UTC,
// que no Brasil é o dia anterior (20/10). Aqui a data é lida ao meio-dia, sem virar o dia.
const dataBR = (iso: string) => new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR');
// Hoje no fuso do navegador. `toISOString()` usa UTC e, depois das 21h no Brasil, já devolve o dia seguinte.
const hojeLocalISO = () => new Date().toLocaleDateString('en-CA');

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

// Notas anexadas ao reembolso (jsonb `attachments`). Os novos gravam { name, path, uploaded_at };
// os antigos, { name, url, uploaded_at } com a URL pública (ou um link do Drive).
type Anexo = { name?: string; referencia: string };
const anexosDe = (r: any): Anexo[] => (Array.isArray(r?.attachments) ? r.attachments : []).flatMap((a: any) => {
  const referencia = referenciaDoAnexo(a);
  return referencia ? [{ name: a.name, referencia }] : [];
});
const tipoAnexo = (a: Anexo): 'pdf' | 'imagem' | 'outro' => {
  for (const texto of [a.name, a.referencia]) {
    const ext = String(texto || '').split('?')[0].split('.').pop()?.toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (ext && ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp'].includes(ext)) return 'imagem';
  }
  return 'outro';
};

// Chips de filtro por situação. "Em aberto" = ainda falta alguém decidir ou pagar.
type FiltroStatus = 'todos' | 'abertos' | 'pendente' | 'aprovado' | 'pago' | 'rejeitado';
const FILTROS_STATUS: { id: FiltroStatus; label: string; casa: (status: string) => boolean }[] = [
  { id: 'todos', label: 'Todos', casa: () => true },
  { id: 'abertos', label: 'Em aberto', casa: st => st === 'pendente' || st === 'aprovado' },
  { id: 'pendente', label: 'Pendentes', casa: st => st === 'pendente' },
  { id: 'aprovado', label: 'Aprovados (a pagar)', casa: st => st === 'aprovado' },
  { id: 'pago', label: 'Pagos', casa: st => st === 'pago' },
  { id: 'rejeitado', label: 'Rejeitados', casa: st => st === 'rejeitado' },
];
const CHAVE_FILTRO = 'reembolso-filtro-status';
const filtroSalvo = (): FiltroStatus => {
  try {
    const v = localStorage.getItem(CHAVE_FILTRO) as FiltroStatus | null;
    return v && FILTROS_STATUS.some(f => f.id === v) ? v : 'todos';
  } catch { return 'todos'; }
};

// Clipe verde = tem nota; vermelho = o funcionário não anexou nenhuma.
const NotaIndicador = ({ r }: { r: any }) => anexosDe(r).length > 0
  ? <span title="Nota anexada" className="inline-flex text-ok-fg"><Paperclip className="w-3.5 h-3.5" /></span>
  : <span title="Sem nota anexada" className="inline-flex text-danger-fg"><FileX className="w-3.5 h-3.5" /></span>;

// A pasta é privada: a URL é gerada na hora, vale 1 hora e não é gravada.
// undefined = gerando; null = não deu para abrir.
function useUrlDoAnexo(referencia: string): string | null | undefined {
  const [gerada, setGerada] = useState<{ de: string; url: string | null }>();
  useEffect(() => {
    let ativo = true;
    urlParaAbrir(supabase, 'reembolsos', referencia).then(url => { if (ativo) setGerada({ de: referencia, url }); });
    return () => { ativo = false; };
  }, [referencia]);
  return gerada?.de === referencia ? gerada.url : undefined;
}

const NotaVisualizador = ({ anexo }: { anexo: Anexo }) => {
  const [falhou, setFalhou] = useState(false);
  const url = useUrlDoAnexo(anexo.referencia);
  const tipo = tipoAnexo(anexo);

  if (url === undefined) {
    return <div className="h-24 rounded-lumos border border-lumos-border bg-lumos-text-primary/5 animate-pulse" aria-label="Abrindo a nota" />;
  }
  if (url === null) {
    return (
      <div className="flex items-center gap-3 p-4 rounded-lumos border border-danger/30 bg-danger/10 text-danger-fg">
        <FileX className="w-5 h-5 shrink-0" />
        <span className="text-sm font-bold break-words min-w-0">Não foi possível abrir {anexo.name || 'a nota'}. Feche e abra de novo.</span>
      </div>
    );
  }

  let previa: React.ReactNode;
  if (tipo === 'imagem' && !falhou) {
    previa = (
      <a href={url} target="_blank" rel="noreferrer" title="Abrir em tamanho real">
        <img src={url} alt={anexo.name || 'Nota'} onError={() => setFalhou(true)} className="w-full max-h-[70vh] object-contain rounded-lumos border border-lumos-border bg-lumos-text-primary/5" />
      </a>
    );
  } else if (tipo === 'pdf') {
    previa = <iframe src={url} title={anexo.name || 'Nota'} className="w-full h-[70vh] rounded-lumos border border-lumos-border bg-white" />;
  } else {
    previa = (
      <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-3 p-4 rounded-lumos border border-lumos-border hover:border-lumos-yellow/50 transition-colors">
        <Paperclip className="w-5 h-5 text-lumos-text-secondary shrink-0" />
        <span className="text-sm font-bold text-lumos-text-primary truncate">{anexo.name || 'Abrir nota'}</span>
        <ExternalLink className="w-4 h-4 text-lumos-text-secondary ml-auto shrink-0" />
      </a>
    );
  }
  return (
    <>
      {previa}
      <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-bold text-lumos-yellow hover:underline">
        <ExternalLink className="w-3.5 h-3.5" /> Abrir em nova aba
      </a>
    </>
  );
};

const CampoDetalhe = ({ rotulo, children }: { rotulo: string; children: React.ReactNode }) => (
  <div>
    <div className="text-[10px] font-bold text-lumos-text-secondary uppercase tracking-widest">{rotulo}</div>
    <div className="text-sm text-lumos-text-primary mt-0.5 break-words">{children}</div>
  </div>
);

export default function Reembolso() {
  const { profile, isAdmin } = useAuth();
  const toast = useToast();
  const { login, isAuthenticated, uploadToDrive, listFiles, createFolder } = useGoogleDrive();
  const [reimbursements, setReimbursements] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    description: '',
    amount: 0,
    expense_date: hojeLocalISO(),
    project_id: '',
    payment_method: 'pix',
    notes: '',
    attachment: null as File | null,
    supplier: '',
    category: ''
  });
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [showProjectDropdown, setShowProjectDropdown] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBatchDeleteModalOpen, setIsBatchDeleteModalOpen] = useState(false);
  const [filtroStatus, setFiltroStatus] = useState<FiltroStatus>(filtroSalvo);
  const [filtroFuncionario, setFiltroFuncionario] = useState('todos');
  const [viewingId, setViewingId] = useState<string | null>(null);

  useEffect(() => {
    fetchReimbursements();
    fetchProjects();
    fetchClients();
  }, [profile, isAdmin]);

  // Tempo real: reembolsos alterados por outros usuários aparecem sem spinner
  useRealtimeRefetch(['reimbursements'], () => fetchReimbursements(true));

  async function fetchProjects() {
    const { data } = await supabase
      .from('projects')
      .select('id, name, code, client:clients(id, name)')
      .order('created_at', { ascending: false });
    setProjects(data || []);
  }

  async function fetchClients() {
    const { data } = await supabase.from('clients').select('id, name').order('name');
    setClients(data || []);
  }

  async function fetchReimbursements(silent = false) {
    try {
      if (!silent) setLoading(true);
      let query = supabase.from('reimbursements').select('*, requester:app_users!requester_id(full_name), project:projects(name)');
      if (!isAdmin) query = query.eq('requester_id', profile?.id);
      const { data, error } = await query.order('created_at', { ascending: false });
      setReimbursements(data || []);
    } catch (error) { console.error(error); } finally { setLoading(false); }
  }

  const getOrCreatePath = async (employeeName: string) => {
    const rootId = import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID || '1-Q38vOIfw-CoDxYtBa82-tvhKa1-Xiks';
    const month = hojeLocalISO().slice(0, 7);

    const findFolder = async (name: string, parentId: string) => {
      const res = await listFiles(`name = '${name}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
      return res.files[0]?.id;
    };

    try {
      let reembolsosId = await findFolder('Reembolsos', rootId);
      if (!reembolsosId) reembolsosId = (await createFolder('Reembolsos', rootId)).id;

      let employeeId = await findFolder(employeeName, reembolsosId);
      if (!employeeId) employeeId = (await createFolder(employeeName, reembolsosId)).id;

      let monthId = await findFolder(month, employeeId);
      if (!monthId) monthId = (await createFolder(month, employeeId)).id;

      return monthId;
    } catch (error: any) {
      if (error.message?.includes('File not found')) {
        throw new Error(`A pasta raiz do Google Drive (ID: ${rootId}) não foi encontrada ou sua conta Google não tem permissão para acessá-la. Certifique-se de que fez login com o e-mail corporativo correto da Lumos.`);
      }
      throw error;
    }
  };

  const fileToBase64 = (file: File): Promise<{ base64: string; mime: string }> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1] || '';
        resolve({ base64, mime: file.type || 'application/octet-stream' });
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  const downscaleForExtraction = (file: File): Promise<File> => {
    if (!file.type.startsWith('image/')) return Promise.resolve(file);
    return new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const MAX = 1568;
        const scale = Math.min(1, MAX / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(file); return; }
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(blob => {
          resolve(blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file);
        }, 'image/jpeg', 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  };

  const extractReceiptData = async (file: File) => {
    setExtracting(true);
    try {
      const forExtraction = await downscaleForExtraction(file);
      const { base64, mime } = await fileToBase64(forExtraction);
      const { data, error } = await supabase.functions.invoke('extract-receipt', {
        body: { file_base64: base64, mime_type: mime },
      });
      if (error) throw error;
      setFormData(prev => ({
        ...prev,
        supplier: data?.supplier || prev.supplier,
        amount: typeof data?.amount === 'number' ? data.amount : prev.amount,
        expense_date: data?.expense_date || prev.expense_date,
        category: data?.category || prev.category,
      }));
      if (!data?.supplier && data?.amount == null && !data?.expense_date && !data?.category) {
        toast.error('Não consegui ler os dados automaticamente, preenche os campos.');
      }
    } catch (err) {
      console.error('extract-receipt falhou:', err);
      toast.error('Não consegui ler os dados automaticamente, preenche os campos.');
    } finally {
      setExtracting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!formData.project_id) {
      toast.error("Selecione um projeto. Se não for de um projeto específico, escolha 'Produtora Lumos'.");
      return;
    }
    if (!formData.attachment) {
      toast.error('Anexe a nota fiscal ou o comprovante do gasto. Todo reembolso precisa de uma nota.');
      return;
    }

    try {
      setUploading(true);
      let attachmentData = null;

      if (formData.attachment) {
        // Comprovante vai pro Supabase Storage (bucket 'reembolsos'), não mais pro
        // Google Drive do usuário — antes dependia do login Google com escopo de
        // Drive, e quem não tinha esse escopo travava com "insufficient
        // authentication scopes" e não conseguia lançar o gasto.
        const file = formData.attachment;
        const ext = file.name.split('.').pop() || 'bin';
        const path = `${profile.id}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage.from('reembolsos').upload(path, file, { contentType: file.type, upsert: false });
        if (upErr) throw new Error('Não foi possível enviar o comprovante. Tente novamente.');

        // Grava o caminho: a pasta é privada e a URL para abrir é gerada na hora.
        attachmentData = [{
          name: file.name,
          path,
          uploaded_at: new Date().toISOString()
        }];
      }

      const { error } = await supabase.from('reimbursements').insert([{
        requester_id: profile.id,
        description: formData.description,
        amount: formData.amount,
        expense_date: formData.expense_date,
        project_id: formData.project_id === 'interno' ? null : (formData.project_id || null),
        payment_method: formData.payment_method,
        notes: formData.project_id === 'interno' ? `${formData.notes}\n[Gasto Interno]`.trim() : formData.notes,
        attachments: formData.project_id === 'interno' && attachmentData
          ? attachmentData.map((a: any) => ({ ...a, interno: true }))
          : attachmentData,
        supplier: formData.supplier || null,
        category: formData.category || null,
        status: 'pendente'
      }]);
      if (error) throw error;

      // Trigger notification REEMBOLSO_PENDENTE_APROVACAO
      const adminIds = await getAdminUserIds();
      await notify({
        userIds: adminIds,
        event: NOTIFICATION_EVENTS.REEMBOLSO_PENDENTE_APROVACAO,
        title: 'Reembolso pendente de aprovação',
        body: `Novo reembolso no valor de ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(formData.amount)} solicitado por ${profile?.full_name || 'Funcionário'}.`,
        link: '/financeiro/reembolso'
      });

      setIsModalOpen(false);
      fetchReimbursements();
      resetForm();

    } catch (error: any) {
      console.error(error);
      toast.error(error.message);
    } finally {
      setUploading(false);
    }
  };

  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [showCreateProjectForm, setShowCreateProjectForm] = useState(false);
  const [newProjectData, setNewProjectData] = useState({ code: '', name: '', client_id: '' });

  // Inicia o formulário de criação tentando inferir código e nome do que foi digitado
  // Aceita formatos como "#192 - Nome", "192 — Nome", "192 Nome" ou apenas "Nome"
  const openCreateProjectForm = (rawInput: string) => {
    const trimmed = rawInput.trim();
    const match = trimmed.match(/^#?\s*(\d+)\s*[-—–:]\s*(.+)$/) || trimmed.match(/^#?\s*(\d+)\s+(.+)$/);
    if (match) {
      setNewProjectData({ code: match[1].trim(), name: match[2].trim(), client_id: '' });
    } else {
      setNewProjectData({ code: '', name: trimmed, client_id: '' });
    }
    setShowCreateProjectForm(true);
  };

  const createNewProject = async () => {
    const { code, name, client_id } = newProjectData;
    if (!name.trim()) {
      toast.error('Informe o nome do projeto');
      return;
    }
    try {
      setIsCreatingProject(true);

      const insertPayload: any = {
        name: name.trim(),
        created_by: profile?.id,
      };
      if (code.trim()) insertPayload.code = code.trim();
      if (client_id) insertPayload.client_id = client_id;

      const { data, error } = await supabase
        .from('projects')
        .insert([insertPayload])
        .select('id, name, code, client:clients(id, name)')
        .single();
      if (error) throw error;

      setProjects(prev => [data, ...prev]);
      setFormData({ ...formData, project_id: data.id });
      setProjectSearch(data.code ? `#${data.code} — ${data.name}` : data.name);
      setShowProjectDropdown(false);
      setShowCreateProjectForm(false);
      setNewProjectData({ code: '', name: '', client_id: '' });
      toast.success(`Projeto "${data.name}" criado!`);
    } catch (err: any) {
      toast.error(`Erro ao criar projeto: ${err.message}`);
    } finally {
      setIsCreatingProject(false);
    }
  };

  // Desde a Fase 1 da verdade única, aprovar/pagar/rejeitar só muda o status
  // aqui: os gatilhos do banco criam a conta a pagar vinculada, espelham o
  // custo no projeto e propagam pagamento — transacional e sem sobrescrever
  // edições feitas no custo (migration 2026093309).

  const updateStatus = async (id: string, status: string) => {
    try {
      const { error } = await supabase.from('reimbursements').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) throw error;
      
      const item = reimbursements.find(r => r.id === id);

      // Trigger notifications for approved or rejected
      if (item && (status === 'aprovado' || status === 'rejeitado') && item.requester_id) {
        const event = status === 'aprovado' 
          ? NOTIFICATION_EVENTS.REEMBOLSO_APROVADO 
          : NOTIFICATION_EVENTS.REEMBOLSO_REJEITADO;
        const title = status === 'aprovado' ? 'Reembolso aprovado' : 'Reembolso rejeitado';
        const body = `Seu reembolso de ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(item.amount)} foi ${status}.`;
        await notify({
          userIds: [item.requester_id],
          event,
          title,
          body,
          link: '/financeiro/reembolso'
        });
      }

      fetchReimbursements();
    } catch (error: any) { toast.error(error.message); }
  };


  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      const { error } = await supabase.from('reimbursements').delete().eq('id', deletingId);
      if (error) throw error;
      setIsDeleteModalOpen(false);
      setDeletingId(null);
      fetchReimbursements();
    } catch (error: any) { toast.error(error.message); }
  };

  const handleBatchStatus = async (status: string) => {
    const toUpdate = reimbursements.filter(r => selectedIds.has(r.id));
    if (toUpdate.length === 0) return;

    try {
      const ids = toUpdate.map(r => r.id);
      const { error } = await supabase.from('reimbursements').update({ 
        status, 
        updated_at: new Date().toISOString() 
      }).in('id', ids);
      if (error) throw error;

      // Trigger notifications for approved or rejected
      if (status === 'aprovado' || status === 'rejeitado') {
        const event = status === 'aprovado' 
          ? NOTIFICATION_EVENTS.REEMBOLSO_APROVADO 
          : NOTIFICATION_EVENTS.REEMBOLSO_REJEITADO;
        const title = status === 'aprovado' ? 'Reembolso aprovado' : 'Reembolso rejeitado';
        for (const item of toUpdate) {
          if (item.requester_id) {
            const body = `Seu reembolso de ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(item.amount)} foi ${status}.`;
            await notify({
              userIds: [item.requester_id],
              event,
              title,
              body,
              link: '/financeiro/reembolso'
            });
          }
        }
      }

      setSelectedIds(new Set());
      fetchReimbursements();
    } catch (error: any) { toast.error(error.message); }
  };


  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    try {
      const { error } = await supabase.from('reimbursements').delete().in('id', ids);
      if (error) throw error;
      setIsBatchDeleteModalOpen(false);
      setSelectedIds(new Set());
      fetchReimbursements();
    } catch (error: any) { toast.error(error.message); }
  };

  // Funcionário (só admin vê todos) → depois a situação. As contagens dos chips respeitam o funcionário.
  const porFuncionario = reimbursements.filter(r => filtroFuncionario === 'todos' || r.requester_id === filtroFuncionario);
  const visiveis = porFuncionario.filter(r => (FILTROS_STATUS.find(f => f.id === filtroStatus) || FILTROS_STATUS[0]).casa(r.status));
  const totalVisivel = visiveis.reduce((acc, r) => acc + Number(r.amount || 0), 0);
  const funcionarios = Array.from(new Map(reimbursements.filter(r => r.requester_id).map(r => [r.requester_id, r.requester?.full_name || '—'])).entries());
  const detalhe = viewingId ? reimbursements.find(r => r.id === viewingId) || null : null;

  const trocarFiltroStatus = (id: FiltroStatus) => {
    setFiltroStatus(id);
    setSelectedIds(new Set());
    try { localStorage.setItem(CHAVE_FILTRO, id); } catch { /* sem armazenamento: só não lembra */ }
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === visiveis.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visiveis.map(r => r.id)));
    }
  };

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const resetForm = () => {
    setFormData({ description: '', amount: 0, expense_date: hojeLocalISO(), project_id: '', payment_method: 'pix', notes: '', attachment: null, supplier: '', category: '' });
    setProjectSearch('');
  };

  return (
    <div className="space-y-6 font-work-sans">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-lumos-text-primary tracking-tight">{isAdmin ? 'Gestão de Reembolsos' : 'Meus Reembolsos'}</h1>
          <p className="text-lumos-text-secondary text-sm">{isAdmin ? 'Autorize as solicitações da equipe ou crie seus próprios pedidos.' : 'Solicite e acompanhe seus pedidos.'}</p>
        </div>
        <button onClick={() => { resetForm(); setIsModalOpen(true); }} className="btn-primary h-10 px-6 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Nova Solicitação
        </button>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {FILTROS_STATUS.map(f => {
            const ativo = filtroStatus === f.id;
            const qtd = porFuncionario.filter(r => f.casa(r.status)).length;
            return (
              <button key={f.id} onClick={() => trocarFiltroStatus(f.id)} aria-pressed={ativo}
                className={clsx('chip-lumos px-3 h-8 rounded-full text-xs font-bold border transition-colors',
                  ativo
                    ? 'bg-lumos-yellow/15 text-lumos-yellow border-lumos-yellow/40'
                    : 'text-lumos-text-secondary border-lumos-border hover:text-lumos-text-primary')}>
                {f.label} <span className="opacity-70">({qtd})</span>
              </button>
            );
          })}
          {isAdmin && funcionarios.length > 1 && (
            <Select className="input-lumos h-8 px-3 text-xs min-w-[170px] ml-auto" value={filtroFuncionario}
              onChange={v => { setFiltroFuncionario(v); setSelectedIds(new Set()); }}
              options={[{ value: 'todos', label: 'Todos os funcionários' }, ...funcionarios.map(([id, nome]) => ({ value: id as string, label: nome as string }))]} />
          )}
        </div>
        {!loading && (
          <div className="text-xs text-lumos-text-secondary">
            <strong className="text-lumos-text-primary">{visiveis.length}</strong> {visiveis.length === 1 ? 'reembolso' : 'reembolsos'} · total <strong className="text-lumos-text-primary">{brl(totalVisivel)}</strong>
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto hidden lg:block">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-lumos-text-primary/5 border-b border-lumos-border text-[10px] font-bold text-lumos-text-secondary uppercase">
                {isAdmin && (
                  <th className="px-6 py-4 w-10">
                    <div 
                      onClick={toggleSelectAll}
                      className={clsx(
                        "w-5 h-5 rounded border flex items-center justify-center cursor-pointer transition-all",
                        selectedIds.size === visiveis.length && visiveis.length > 0
                          ? "bg-lumos-yellow border-lumos-yellow text-lumos-bg"
                          : "border-lumos-border hover:border-lumos-yellow/50"
                      )}
                    >
                      {selectedIds.size === visiveis.length && visiveis.length > 0 && <Check className="w-3.5 h-3.5" />}
                    </div>
                  </th>
                )}
                {isAdmin && <th className="px-6 py-4">Funcionário</th>}
                <th className="px-6 py-4">Data</th>
                <th className="px-6 py-4">Descrição</th>
                <th className="px-6 py-4">Fornecedor</th>
                <th className="px-6 py-4">Categoria</th>
                <th className="px-6 py-4">Valor</th>
                <th className="px-6 py-4 text-center">Status</th>
                <th className="px-6 py-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lumos-border">
              {loading ? (
                <tr><td colSpan={isAdmin ? 9 : 7} className="py-12 text-center"><div className="animate-spin rounded-full h-8 w-8 border-t-2 border-lumos-yellow mx-auto"></div></td></tr>
              ) : visiveis.length === 0 ? (
                <tr><td colSpan={isAdmin ? 9 : 7} className="py-12 text-center text-lumos-text-secondary text-sm italic">{reimbursements.length === 0 ? 'Nenhum reembolso.' : 'Nenhum reembolso neste filtro.'}</td></tr>
              ) : (
                visiveis.map((r) => (
                  <tr 
                    key={r.id} 
                    className={clsx(
                      "hover:bg-lumos-text-primary/5 transition-colors cursor-pointer group",
                      selectedIds.has(r.id) && "bg-lumos-yellow/[0.03]"
                    )}
                    onClick={() => { if (isAdmin) setViewingId(r.id); }}
                  >
                    {isAdmin && (
                      <td className="px-6 py-4">
                        <div 
                          onClick={(e) => toggleSelect(r.id, e)}
                          className={clsx(
                            "w-5 h-5 rounded border flex items-center justify-center cursor-pointer transition-all",
                            selectedIds.has(r.id)
                              ? "bg-lumos-yellow border-lumos-yellow text-lumos-bg"
                              : "border-lumos-border group-hover:border-lumos-yellow/50 opacity-0 group-hover:opacity-100",
                            selectedIds.size > 0 && "opacity-100"
                          )}
                        >
                          {selectedIds.has(r.id) && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </td>
                    )}
                    {isAdmin && <td className="px-6 py-4 text-sm font-bold text-lumos-text-primary">{r.requester?.full_name}</td>}
                    <td className="px-6 py-4 text-sm text-lumos-text-secondary">{dataBR(r.expense_date)}</td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="text-sm font-bold text-lumos-text-primary inline-flex items-center gap-1.5">{r.description}{isAdmin && <NotaIndicador r={r} />}</span>
                        {r.project && (
                          <span className="text-[10px] text-lumos-yellow font-bold uppercase tracking-widest">Projeto: {r.project.name}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm text-lumos-text-secondary">{r.supplier || '—'}</td>
                    <td className="px-6 py-4">
                      {r.category ? (
                        <span className="text-[10px] font-bold uppercase tracking-widest text-lumos-text-secondary bg-lumos-text-primary/5 border border-lumos-border rounded-full px-2 py-0.5">
                          {categoryLabel(r.category)}
                        </span>
                      ) : '—'}
                    </td>
                    <td className="px-6 py-4 text-sm font-bold text-lumos-text-primary">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(r.amount)}</td>
                    <td className="px-6 py-4 text-center"><StatusBadge status={r.status} /></td>
                    <td className="px-6 py-4 text-right" onClick={e => e.stopPropagation()}>
                      <div className="flex justify-end gap-2">
                        {isAdmin ? (
                          <>
                            {r.status === 'pendente' && (
                              <>
                                <button onClick={() => updateStatus(r.id, 'aprovado')} title="Aprovar" className="p-1.5 text-green-500 hover:bg-green-500/10 rounded transition-colors"><CheckCircle2 className="w-4 h-4" /></button>
                                <button onClick={() => updateStatus(r.id, 'rejeitado')} title="Rejeitar" className="p-1.5 text-red-500 hover:bg-red-500/10 rounded transition-colors"><XCircle className="w-4 h-4" /></button>
                              </>
                            )}
                            {r.status === 'aprovado' && <button onClick={() => updateStatus(r.id, 'pago')} className="btn-primary text-[10px] px-2 py-1 h-auto">Pagar</button>}
                            <button onClick={() => { setDeletingId(r.id); setIsDeleteModalOpen(true); }} title="Excluir" className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded transition-colors"><Trash2 className="w-4 h-4" /></button>
                          </>
                        ) : (
                          <>
                            {r.status === 'pendente' && (
                              <button onClick={() => { setDeletingId(r.id); setIsDeleteModalOpen(true); }} title="Excluir" className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded transition-colors"><Trash2 className="w-4 h-4" /></button>
                            )}
                            <button className="p-1.5 text-lumos-text-secondary"><ChevronRight className="w-4 h-4" /></button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile: cartões (a tabela acima fica só no desktop) */}
        <MobileCardList>
          {loading ? (
            <MobileCardSkeleton rows={5} />
          ) : visiveis.length === 0 ? (
            <MobileCardEmpty>{reimbursements.length === 0 ? 'Nenhum reembolso.' : 'Nenhum reembolso neste filtro.'}</MobileCardEmpty>
          ) : (
            visiveis.map((r) => (
              <MobileCard key={r.id} onClick={isAdmin ? () => setViewingId(r.id) : undefined}>
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <span className="text-[11px] font-bold text-lumos-text-primary truncate">
                    {isAdmin ? (r.requester?.full_name || '—') : dataBR(r.expense_date)}
                  </span>
                  <StatusBadge status={r.status} />
                </div>
                <div className="font-bold text-lumos-text-primary text-[15px] leading-snug truncate flex items-center gap-1.5"><span className="truncate">{r.description}</span>{isAdmin && <NotaIndicador r={r} />}</div>
                {r.project && (
                  <div className="text-[10px] text-lumos-yellow font-bold uppercase tracking-widest truncate mt-0.5">Projeto: {r.project.name}</div>
                )}
                {(r.supplier || r.category) && (
                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                    {r.supplier && <span className="text-[10px] text-lumos-text-secondary truncate">{r.supplier}</span>}
                    {r.category && (
                      <span className="text-[9px] font-bold uppercase tracking-widest text-lumos-text-secondary bg-lumos-text-primary/5 border border-lumos-border rounded-full px-1.5 py-0.5">
                        {categoryLabel(r.category)}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 mt-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-black font-mono text-sm text-lumos-text-primary whitespace-nowrap">
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(r.amount)}
                    </span>
                    {isAdmin && (
                      <span className="text-[10px] text-lumos-text-secondary">{dataBR(r.expense_date)}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    {isAdmin ? (
                      <>
                        {r.status === 'pendente' && (
                          <>
                            <button onClick={() => updateStatus(r.id, 'aprovado')} title="Aprovar" className="p-1.5 text-green-500 hover:bg-green-500/10 rounded transition-colors"><CheckCircle2 className="w-4 h-4" /></button>
                            <button onClick={() => updateStatus(r.id, 'rejeitado')} title="Rejeitar" className="p-1.5 text-red-500 hover:bg-red-500/10 rounded transition-colors"><XCircle className="w-4 h-4" /></button>
                          </>
                        )}
                        {r.status === 'aprovado' && <button onClick={() => updateStatus(r.id, 'pago')} className="btn-primary text-[10px] px-2 py-1 h-auto">Pagar</button>}
                        <button onClick={() => { setDeletingId(r.id); setIsDeleteModalOpen(true); }} title="Excluir" className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded transition-colors"><Trash2 className="w-4 h-4" /></button>
                      </>
                    ) : (
                      r.status === 'pendente' && (
                        <button onClick={() => { setDeletingId(r.id); setIsDeleteModalOpen(true); }} title="Excluir" className="p-1.5 text-lumos-text-secondary hover:text-red-500 rounded transition-colors"><Trash2 className="w-4 h-4" /></button>
                      )
                    )}
                  </div>
                </div>
              </MobileCard>
            ))
          )}
        </MobileCardList>
      </div>

      {/* Batch Action Bar */}
      {isAdmin && selectedIds.size > 0 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 animate-in fade-in slide-in-from-bottom-8 duration-500">
          <div className="bg-lumos-surface border border-lumos-yellow/20 shadow-[0_20px_50px_rgba(0,0,0,0.5)] rounded-full px-6 py-4 flex items-center gap-6 backdrop-blur-xl">
            <div className="flex items-center gap-3 pr-6 border-r border-lumos-border">
              <div className="w-8 h-8 rounded-full bg-lumos-yellow/20 flex items-center justify-center font-black text-lumos-yellow text-sm">
                {selectedIds.size}
              </div>
              <span className="text-sm font-bold text-lumos-text-primary uppercase tracking-tight">
                {selectedIds.size === 1 ? 'Item selecionado' : 'Itens selecionados'}
              </span>
            </div>
            
            <div className="flex items-center gap-2">
              <button 
                onClick={() => handleBatchStatus('aprovado')}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-green-500/10 text-green-500 font-black text-[10px] uppercase hover:bg-green-500 hover:text-white transition-all active:scale-95"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Aprovar
              </button>

              <button 
                onClick={() => handleBatchStatus('rejeitado')}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-red-500/10 text-red-500 font-black text-[10px] uppercase hover:bg-red-500 hover:text-white transition-all active:scale-95"
              >
                <XCircle className="w-3.5 h-3.5" />
                Rejeitar
              </button>

              <button 
                onClick={() => handleBatchStatus('pago')}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-lumos-yellow text-lumos-bg font-black text-[10px] uppercase hover:scale-105 active:scale-95 transition-all"
              >
                <DollarSign className="w-3.5 h-3.5" />
                Marcar Pago
              </button>
              
              <button 
                onClick={() => setIsBatchDeleteModalOpen(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-full bg-red-500/10 text-red-500 font-black text-[10px] uppercase hover:bg-red-500 hover:text-white transition-all active:scale-95"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Excluir
              </button>

              <button 
                onClick={() => setSelectedIds(new Set())}
                className="p-2 text-lumos-text-secondary hover:text-lumos-text-primary transition-colors text-xs font-bold uppercase"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detalhe do reembolso + nota (admin): clicar na linha abre aqui */}
      <Modal
        isOpen={isAdmin && !!detalhe}
        onClose={() => setViewingId(null)}
        title="Reembolso"
        size="xl"
        footer={detalhe && (detalhe.status === 'pendente' || detalhe.status === 'aprovado') ? (
          <div className="flex justify-end gap-2">
            {detalhe.status === 'pendente' && (
              <>
                <button onClick={() => updateStatus(detalhe.id, 'rejeitado')} className="px-4 py-2 rounded-lumos text-sm font-bold text-red-500 hover:bg-red-500/10 transition-colors">Rejeitar</button>
                <button onClick={() => updateStatus(detalhe.id, 'aprovado')} className="btn-primary">Aprovar</button>
              </>
            )}
            {detalhe.status === 'aprovado' && <button onClick={() => updateStatus(detalhe.id, 'pago')} className="btn-primary">Marcar como pago</button>}
          </div>
        ) : undefined}
      >
        {detalhe && (
          <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xl font-black font-mono text-lumos-text-primary">{brl(detalhe.amount)}</span>
                <StatusBadge status={detalhe.status} />
              </div>
              <CampoDetalhe rotulo="Funcionário">{detalhe.requester?.full_name || '—'}</CampoDetalhe>
              <CampoDetalhe rotulo="Descrição">{detalhe.description}</CampoDetalhe>
              <CampoDetalhe rotulo="Data do gasto">{detalhe.expense_date ? dataBR(detalhe.expense_date) : '—'}</CampoDetalhe>
              <CampoDetalhe rotulo="Fornecedor">{detalhe.supplier || '—'}</CampoDetalhe>
              <CampoDetalhe rotulo="Tipo de despesa">{detalhe.category ? categoryLabel(detalhe.category) : '—'}</CampoDetalhe>
              <CampoDetalhe rotulo="Projeto">{detalhe.project?.name || 'Produtora Lumos (interno)'}</CampoDetalhe>
              {detalhe.notes && <CampoDetalhe rotulo="Observações"><span className="whitespace-pre-line">{detalhe.notes}</span></CampoDetalhe>}
            </div>
            <div className="space-y-3 min-w-0">
              <div className="text-[10px] font-bold text-lumos-text-secondary uppercase tracking-widest">Nota fiscal / comprovante</div>
              {anexosDe(detalhe).length === 0 ? (
                <div className="flex items-center gap-3 p-4 rounded-lumos border border-danger/30 bg-danger/10 text-danger-fg">
                  <FileX className="w-5 h-5 shrink-0" />
                  <span className="text-sm font-bold">O funcionário não anexou nenhuma nota neste reembolso.</span>
                </div>
              ) : (
                anexosDe(detalhe).map((a, i) => (
                  <div key={`${detalhe.id}-${i}`} className="space-y-2">
                    <NotaVisualizador anexo={a} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Batch Delete Confirmation Modal */}
      <Modal
        isOpen={isBatchDeleteModalOpen}
        onClose={() => setIsBatchDeleteModalOpen(false)}
        title="Excluir Solicitações"
      >
        <div className="space-y-4">
          <div className="flex gap-4 items-start">
            <div className="p-3 bg-red-500/10 rounded-full flex-shrink-0">
              <AlertTriangle className="w-6 h-6 text-red-500" />
            </div>
            <div className="space-y-1">
              <p className="text-lumos-text-primary font-bold">Confirma a exclusão em lote?</p>
              <p className="text-xs text-lumos-text-secondary">Você selecionou {selectedIds.size} solicitações de reembolso para exclusão permanente. Esta ação não pode ser desfeita.</p>
            </div>
          </div>
          <div className="flex gap-3 pt-2">
            <button onClick={() => setIsBatchDeleteModalOpen(false)} className="btn-secondary flex-1">Cancelar</button>
            <button onClick={handleBatchDelete} className="bg-red-500 hover:bg-red-600 text-white font-bold py-2 px-4 rounded-lumos flex-1 transition-all">Sim, Excluir</button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Solicitar Reembolso">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-bold text-lumos-text-secondary uppercase">Motivo do gasto</label>
            <input required type="text" className="input-lumos w-full" value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})} />
          </div>
          <div className="space-y-2 relative">
            <label className="text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Projeto</label>
            <div className="relative">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-lumos-text-secondary" />
                <input 
                  type="text" 
                  className="input-lumos w-full pl-9 h-10 text-sm" 
                  placeholder="Pesquisar por código ou nome..."
                  value={projectSearch}
                  onFocus={() => setShowProjectDropdown(true)}
                  onChange={(e) => {
                    setProjectSearch(e.target.value);
                    setShowProjectDropdown(true);
                  }}
                />
              </div>

              {showProjectDropdown && !showCreateProjectForm && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowProjectDropdown(false)}></div>
                  <div className="absolute top-full left-0 right-0 mt-1 bg-lumos-surface border border-lumos-border rounded-lumos shadow-2xl z-20 max-h-60 overflow-y-auto animate-in fade-in slide-in-from-top-2 duration-200">
                    <button
                      type="button"
                      onClick={() => {
                        setFormData({ ...formData, project_id: 'interno' });
                        setProjectSearch('#000 — Produtora Lumos');
                        setShowProjectDropdown(false);
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-lumos-yellow/10 border-b border-lumos-border transition-colors group"
                    >
                      <p className="text-xs font-black text-lumos-yellow uppercase tracking-tighter">#000 — Produtora Lumos</p>
                      <p className="text-[10px] text-lumos-text-secondary italic group-hover:text-lumos-yellow/70 transition-colors">Gasto interno administrativo</p>
                    </button>
                    {projects
                      .filter(b =>
                        b.name.toLowerCase().includes(projectSearch.toLowerCase()) ||
                        (b.code && b.code.toLowerCase().includes(projectSearch.toLowerCase()))
                      )
                      .map(b => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setFormData({ ...formData, project_id: b.id });
                            setProjectSearch(b.code ? `#${b.code} — ${b.name}` : b.name);
                            setShowProjectDropdown(false);
                          }}
                          className="w-full text-left px-4 py-2.5 hover:bg-lumos-text-primary/5 transition-colors border-b border-lumos-border/50 last:border-0"
                        >
                          <p className="text-xs font-bold text-lumos-text-primary">{b.code ? `#${b.code} — ${b.name}` : b.name}</p>
                          {b.client?.name && <p className="text-[10px] text-lumos-text-secondary">{b.client.name}</p>}
                        </button>
                      ))}
                    {/* Opção de criar novo projeto quando há texto digitado */}
                    {projectSearch.trim() &&
                      !projects.some(b => b.name.toLowerCase() === projectSearch.toLowerCase()) &&
                      projectSearch !== '#000 — Produtora Lumos' && (
                      <button
                        type="button"
                        onClick={() => openCreateProjectForm(projectSearch)}
                        className="w-full text-left px-4 py-3 hover:bg-lumos-yellow/10 border-t border-lumos-border transition-colors group flex items-center gap-3"
                      >
                        <div className="p-1.5 bg-lumos-yellow/10 rounded text-lumos-yellow flex-shrink-0">
                          <FolderPlus className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <p className="text-xs font-black text-lumos-yellow">
                            Criar projeto "{projectSearch}"
                          </p>
                          <p className="text-[10px] text-lumos-text-secondary">Preencher dados do novo projeto</p>
                        </div>
                      </button>
                    )}
                  </div>
                </>
              )}

              {/* Mini-formulário de criação de novo projeto */}
              {showCreateProjectForm && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowCreateProjectForm(false)}></div>
                  <div className="absolute top-full left-0 right-0 mt-1 bg-lumos-surface border border-lumos-yellow/40 rounded-lumos shadow-2xl z-20 p-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="flex items-center gap-2 pb-2 border-b border-lumos-border">
                      <div className="p-1.5 bg-lumos-yellow/10 rounded text-lumos-yellow">
                        <FolderPlus className="w-3.5 h-3.5" />
                      </div>
                      <p className="text-xs font-black text-lumos-yellow uppercase tracking-widest">Novo Projeto</p>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-lumos-text-secondary uppercase tracking-widest">Código</label>
                        <input
                          type="text"
                          className="input-lumos w-full h-9 text-sm"
                          placeholder="192"
                          value={newProjectData.code}
                          onChange={e => setNewProjectData({ ...newProjectData, code: e.target.value })}
                        />
                      </div>
                      <div className="col-span-2 space-y-1">
                        <label className="text-[10px] font-bold text-lumos-text-secondary uppercase tracking-widest">Nome do projeto *</label>
                        <input
                          type="text"
                          required
                          className="input-lumos w-full h-9 text-sm"
                          placeholder="Sicredi | Social Show"
                          value={newProjectData.name}
                          onChange={e => setNewProjectData({ ...newProjectData, name: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-lumos-text-secondary uppercase tracking-widest">Cliente</label>
                      <Select value={newProjectData.client_id} onChange={v => setNewProjectData({ ...newProjectData, client_id: v })} className="input-lumos w-full h-9 text-sm" placeholder="Selecione (opcional)"
                        options={[{ value: '', label: 'Selecione (opcional)' }, ...clients.map(c => ({ value: c.id, label: c.name }))]} />
                    </div>
                    <div className="flex gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowCreateProjectForm(false)}
                        className="btn-secondary flex-1 h-9 text-xs"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isCreatingProject || !newProjectData.name.trim()}
                        onClick={createNewProject}
                        className="btn-primary flex-1 h-9 text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {isCreatingProject ? 'Criando...' : 'Criar Projeto'}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Fornecedor</label>
              <input type="text" className="input-lumos w-full" placeholder="Ex.: Cabana Burger"
                value={formData.supplier} onChange={e => setFormData({ ...formData, supplier: e.target.value })} />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Tipo de despesa</label>
              <Select value={formData.category} onChange={v => setFormData({ ...formData, category: v })}
                className="input-lumos w-full" placeholder="Selecione"
                options={EXPENSE_CATEGORY_OPTIONS} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-lumos-text-secondary uppercase">Valor (R$)</label>
              <CurrencyInput className="input-lumos w-full font-bold" value={formData.amount} onChange={(val: number) => setFormData({...formData, amount: val})} />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Data</label>
              <input required type="date" className="input-lumos w-full" value={formData.expense_date} onChange={e => setFormData({...formData, expense_date: e.target.value})} />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-bold text-lumos-text-secondary uppercase tracking-widest">Comprovante (nota fiscal) <span className="text-danger-fg">*</span></label>
            <div className="relative group">
              <input
                type="file"
                className="hidden"
                id="receipt-upload"
                onChange={e => {
                  const file = e.target.files?.[0] || null;
                  setFormData(prev => ({ ...prev, attachment: file }));
                  if (file) void extractReceiptData(file);
                }}
                accept="image/*,application/pdf"
              />
              <label 
                htmlFor="receipt-upload" 
                className={`flex items-center justify-center gap-2 p-4 border-2 border-dashed rounded-lumos cursor-pointer transition-all ${formData.attachment ? 'border-green-500/50 bg-green-500/5' : 'border-lumos-border hover:border-lumos-yellow/50 hover:bg-lumos-yellow/5'}`}
              >
                {formData.attachment ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-green-500" />
                    <span className="text-xs font-bold text-lumos-text-primary truncate max-w-[200px]">{formData.attachment.name}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-5 h-5 text-lumos-text-secondary" />
                    <span className="text-xs font-bold text-lumos-text-secondary">Selecione o comprovante (PDF ou Imagem)</span>
                  </>
                )}
              </label>
            </div>
            {extracting && (
              <p className="text-[10px] text-lumos-yellow flex items-center gap-1.5">
                <span className="inline-block w-3 h-3 border-2 border-lumos-yellow/30 border-t-lumos-yellow rounded-full animate-spin" />
                Lendo a nota com IA…
              </p>
            )}
            {isAuthenticated() ? (
              <p className="text-[10px] text-green-500 flex items-center gap-1"><CheckCircle2 className="w-2 h-2" /> Google Drive Conectado</p>
            ) : (
              <p className="text-[10px] text-lumos-text-secondary italic">Você precisará autorizar o Google Drive ao enviar.</p>
            )}
          </div>
          <div className="pt-4 flex gap-3">
            <button type="button" onClick={() => setIsModalOpen(false)} className="btn-secondary flex-1">Cancelar</button>
            <button type="submit" disabled={uploading} className="btn-primary flex-1 h-10 flex items-center justify-center gap-2">
              {uploading ? <><div className="animate-spin rounded-full h-4 w-4 border-2 border-white/20 border-t-white"></div> Enviando...</> : 'Enviar'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={isDeleteModalOpen} onClose={() => setIsDeleteModalOpen(false)} title="Excluir Solicitação">
        <div className="space-y-4">
          <p className="text-sm text-lumos-text-secondary">Tem certeza que deseja excluir esta solicitação de reembolso? Esta ação não pode ser desfeita.</p>
          <div className="flex gap-3 pt-2">
            <button onClick={() => setIsDeleteModalOpen(false)} className="btn-secondary flex-1">Cancelar</button>
            <button onClick={handleDelete} className="bg-red-500 hover:bg-red-600 text-white font-bold py-2 px-4 rounded-lumos flex-1 transition-all">Confirmar Exclusão</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
