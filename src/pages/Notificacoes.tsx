import { useNavigate } from 'react-router-dom';
import { useNotifications } from '@/hooks/useNotifications';
import NotificationPanel from '@/components/notifications/NotificationPanel';
import { linkDaNotificacao } from '@/lib/notifications/linkDaNotificacao';

// Página "Ver todas" — histórico completo com as mesmas abas e agrupamento do
// popover do sino, num layout de página.
export default function Notificacoes() {
  const { items, unreadCount, markAsRead, markAllAsRead, removeOne, clearAll } = useNotifications();
  const navigate = useNavigate();

  return (
    <div className="max-w-2xl mx-auto">
      <div className="card p-4 lg:p-6 min-h-[75vh] flex flex-col">
        <NotificationPanel
          items={items}
          unreadCount={unreadCount}
          onMarkAllRead={markAllAsRead}
          onMarkRead={markAsRead}
          onRemove={removeOne}
          onClearAll={clearAll}
          onItemClick={async (item) => {
            if (!item.read_at) await markAsRead(item.id);
            const destino = linkDaNotificacao(item);
            if (destino) navigate(destino);
          }}
          onOpenSettings={() => navigate('/configuracoes/notificacoes')}
          variant="page"
        />
      </div>
    </div>
  );
}
