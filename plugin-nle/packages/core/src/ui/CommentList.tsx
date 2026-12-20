import type { Comment, CommentPermissions } from "../api/types";
import { applyCommentFilter, filtersForPermissions, type CommentFilter } from "../permissions";
import { CommentCard } from "./CommentCard";

const FILTER_LABEL: Record<CommentFilter, string> = {
  todos: "Todos",
  pendentes: "Pendentes",
  cliente: "Cliente",
  equipe: "Equipe",
};

interface CommentListProps {
  comments: Comment[];
  permissions: CommentPermissions;
  filter: CommentFilter;
  onFilter: (filter: CommentFilter) => void;
  timecodeFor: (comment: Comment) => string;
  thumbnailBaseUrl: string | null;
  pendingIds: ReadonlySet<string>;
  expandedId: string | null;
  onSeek: (comment: Comment) => void;
  onToggleResolved: (comment: Comment) => void;
  onToggleDrawing: (commentId: string) => void;
  canReply?: boolean;
  onReply?: (comment: Comment, body: string) => Promise<void>;
  onExportPng?: (comment: Comment) => void;
  exportingId?: string | null;
}

export function CommentList(props: CommentListProps) {
  const filters = filtersForPermissions(props.permissions);
  const active = filters.includes(props.filter) ? props.filter : "todos";
  const shown = applyCommentFilter(props.comments, active, props.permissions);
  return (
    <section aria-label="Comentários">
      {props.permissions.can_see_client_comments ? null : (
        <p className="lulu-note">Acesso freela: comentários de cliente ficam ocultos nesta versão.</p>
      )}
      <div className="lulu-filters" role="group" aria-label="Filtros">
        {filters.map((filter) => {
          const count = applyCommentFilter(props.comments, filter, props.permissions).length;
          return (
            <button key={filter} type="button" className="lulu-chip" aria-pressed={active === filter} onClick={() => props.onFilter(filter)}>
              {FILTER_LABEL[filter]} {count}
            </button>
          );
        })}
      </div>
      {shown.length === 0 ? <p className="lulu-empty">Nenhum comentário neste filtro.</p> : null}
      {shown.map((comment) => (
        <CommentCard
          key={comment.id}
          comment={comment}
          timecodeLabel={props.timecodeFor(comment)}
          canResolve={props.permissions.can_resolve}
          pending={props.pendingIds.has(comment.id)}
          open={props.expandedId === comment.id}
          thumbnailBaseUrl={props.thumbnailBaseUrl}
          onSeek={props.onSeek}
          onToggleResolved={props.onToggleResolved}
          onToggleDrawing={props.onToggleDrawing}
          canReply={props.canReply}
          onReply={props.onReply}
          onExportPng={props.onExportPng}
          exporting={props.exportingId === comment.id}
        />
      ))}
    </section>
  );
}
