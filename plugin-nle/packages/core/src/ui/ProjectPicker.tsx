import type { ProjectSummary } from "../api/types";
import type { VersionSuggestion } from "../match";
import { hostText, type HostName } from "./hostText";

interface ProjectPickerProps {
  projects: ProjectSummary[];
  query: string;
  onQueryChange: (value: string) => void;
  loading: boolean;
  error: string | null;
  selectedVersionId: string | null;
  selectedLabel: string | null;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  suggestion: VersionSuggestion | null;
  onSelectVersion: (projectId: string, videoId: string, versionId: string) => void;
  host?: HostName;
}

export function ProjectPicker(props: ProjectPickerProps) {
  const suggestion = props.suggestion;
  return (
    <section aria-label="Projetos">
      {suggestion ? (
        <div className="lulu-suggestion">
          <p>
            {hostText(props.host).suggestionLead} <strong>{suggestion.version.file_name}</strong>.
          </p>
          <button
            type="button"
            className="lulu-button"
            onClick={() => props.onSelectVersion(suggestion.project.id, suggestion.video.id, suggestion.version.id)}
          >
            Usar esta versão
          </button>
        </div>
      ) : null}

      {props.selectedLabel && !props.pickerOpen ? (
        <div className="lulu-breadcrumb">
          <div>
            <span className="lulu-label">Versão</span>
            <strong>{props.selectedLabel}</strong>
          </div>
          <button type="button" className="lulu-ghost" onClick={props.onTogglePicker}>
            Trocar
          </button>
        </div>
      ) : (
        <>
          <label className="lulu-field">
            <span>Buscar projeto, cliente ou arquivo</span>
            <input
              value={props.query}
              placeholder="Ex.: Maré, 24112, Comercial"
              onChange={(event) => props.onQueryChange(event.target.value)}
            />
          </label>
          {props.loading ? <p className="lulu-empty">Buscando projetos…</p> : null}
          {props.error ? (
            <p className="lulu-banner" role="alert">
              {props.error}
            </p>
          ) : null}
          {!props.loading && props.projects.length === 0 ? <p className="lulu-empty">Nenhum projeto encontrado.</p> : null}
          {props.projects.map((project) => (
            <article key={project.id} className="lulu-project">
              <header className="lulu-tree-item">
                <strong>
                  {project.numero} · {project.nome}
                </strong>
                <small>{project.cliente_nome}</small>
              </header>
              {project.videos.map((video) => (
                <div key={video.id} className="lulu-video">
                  <p className="lulu-tree-item">
                    <strong>{video.titulo}</strong>
                  </p>
                  {video.versoes.map((version) => {
                    const selected = version.id === props.selectedVersionId;
                    return (
                      <button
                        key={version.id}
                        type="button"
                        className={selected ? "lulu-tree-item is-selected" : "lulu-tree-item"}
                        aria-pressed={selected}
                        onClick={() => props.onSelectVersion(project.id, video.id, version.id)}
                      >
                        <strong>
                          v{version.numero} · {version.file_name}
                        </strong>
                        <small>
                          {version.fps} fps · {version.comment_count} comentários · {version.unresolved_count} pendentes
                        </small>
                      </button>
                    );
                  })}
                </div>
              ))}
            </article>
          ))}
          {props.selectedLabel ? (
            <button type="button" className="lulu-ghost" onClick={props.onTogglePicker}>
              Fechar lista
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
