import { useEffect, useMemo, useState } from "react";
import { LuluApiError, LuluClient } from "../api/client";
import type { Comment, CommentsResponse, ProjectSummary, Reply, UploadedVersion, UserKind, VersionSummary, VideoSummary } from "../api/types";
import type { ExportFolder } from "../bridge/types";
import { commentsWithDrawing, exportCommentsAsPng, formatExportSummary } from "../export/run";
import type { NleBridge } from "../bridge/types";
import { demoProjects, getDemoComments } from "../demo";
import { filterProjects, suggestVersion } from "../match";
import { formatSyncFeedback } from "../markers";
import { commentsForMarkerSync, filtersForPermissions, type CommentFilter } from "../permissions";
import {
  clearSession,
  createBrowserStore,
  defaultCalibration,
  formatOffsetDraft,
  loadCalibration,
  loadSession,
  loadSettings,
  parseOffsetDraft,
  saveCalibration,
  saveSession,
  saveSettings,
  type AppSettings,
  type CalibrationRecord,
  type Session,
} from "../storage";
import { ticksPerFrameFor, type FpsId } from "../timecode/ticks";
import { fpsIdFromNumber, labelForFps, type SequenceInfo } from "../timecode/sequence";
import { placeComment, type TimecodeMode } from "../timecode/place";
import { CalibrationBar } from "./CalibrationBar";
import { CommentList } from "./CommentList";
import { useActiveSequence, useDebounced, useHostError } from "./hooks";
import { LoginScreen, type PairingView } from "./LoginScreen";
import { Logo } from "./Logo";
import { ProjectPicker } from "./ProjectPicker";
import { hostText, type HostName } from "./hostText";
import { ReconcilePanel } from "./ReconcilePanel";
import { UploadPanel } from "./UploadPanel";
import { useTheme } from "./theme";
import { UpdateNotice } from "./UpdateNotice";
import { VersionFooter } from "./VersionFooter";
import { readLoaderInfo } from "../loaderInfo";

export interface LuluAppProps {
  bridge: NleBridge;
  openExternal: (url: string) => void;
  simulated?: boolean;
  /** Editor em que o painel roda; muda só os textos (padrão: premiere). */
  hostName?: HostName;
}

interface Selection {
  projectId: string;
  videoId: string;
  versionId: string;
}

interface Pairing extends PairingView {
  secret: string;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Algo deu errado. Tente de novo.";
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof LuluApiError && error.status === 401;
}

function findSelection(
  projects: readonly ProjectSummary[],
  selection: Selection | null,
): { project: ProjectSummary; video: VideoSummary; version: VersionSummary } | null {
  if (!selection) return null;
  for (const project of projects) {
    if (project.id !== selection.projectId) continue;
    for (const video of project.videos) {
      if (video.id !== selection.videoId) continue;
      const version = video.versoes.find((item) => item.id === selection.versionId);
      if (version) return { project, video, version };
    }
  }
  return null;
}

function roleLabel(kind: UserKind): string {
  return kind === "freela" ? "Freela" : "Equipe";
}

function timebaseForVersion(fps: number): { ticksPerFrame: bigint; nominal: number; dropFrame: boolean; fpsId: FpsId | "custom" } {
  const fpsId = fpsIdFromNumber(fps);
  if (fpsId === "custom") {
    return { ticksPerFrame: ticksPerFrameFor("24"), nominal: 24, dropFrame: false, fpsId };
  }
  return {
    ticksPerFrame: ticksPerFrameFor(fpsId),
    nominal: Math.round(fps),
    dropFrame: fpsId === "29.97" || fpsId === "59.94",
    fpsId,
  };
}

export function LuluApp({ bridge, openExternal, simulated = false, hostName = "premiere" }: LuluAppProps) {
  const store = useMemo(() => createBrowserStore(), []);
  const { theme, toggle: toggleTheme } = useTheme();
  const loaderInfo = useMemo(() => readLoaderInfo(), []);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings(store));
  const [session, setSession] = useState<Session | null>(() => loadSession(store));
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [demoRole, setDemoRole] = useState<UserKind>("equipe");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounced(query, 250);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [bundle, setBundle] = useState<CommentsResponse | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CommentFilter>("todos");
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<CalibrationRecord>(() => defaultCalibration());
  const [offsetDraft, setOffsetDraft] = useState("0");
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [exportFolder, setExportFolder] = useState<ExportFolder | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [reconcileToken, setReconcileToken] = useState(0);
  const [reconcileHint, setReconcileHint] = useState<string | null>(null);
  const [projectsRefresh, setProjectsRefresh] = useState(0);
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  const sequence = useActiveSequence(bridge);
  const hostError = useHostError(bridge);

  const client = useMemo(
    () =>
      new LuluClient({
        baseUrl: settings.baseUrl,
        anonKey: settings.anonKey || null,
        token: session?.mode === "live" ? session.token : null,
      }),
    [settings.baseUrl, settings.anonKey, session],
  );

  useEffect(() => {
    if (!pairing) return;
    let stopped = false;
    const tick = async () => {
      if (pairing.expiresAt && Date.parse(pairing.expiresAt) <= Date.now()) {
        if (!stopped) {
          setAuthError("O código expirou. Gere outro.");
          setPairing(null);
        }
        return;
      }
      try {
        const result = await client.authPoll(pairing.code, pairing.secret);
        if (stopped) return;
        if (result.status === "authorized" && result.token && result.user) {
          const next: Session = {
            mode: "live",
            token: result.token,
            expiresAt: result.expires_at ?? null,
            user: result.user,
          };
          saveSession(store, next);
          setSession(next);
          setPairing(null);
          return;
        }
        if (result.status === "expired") {
          setAuthError("O código expirou. Gere outro.");
          setPairing(null);
        }
      } catch (error) {
        if (!stopped) setAuthError(errorText(error));
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [pairing, client, store]);

  useEffect(() => {
    if (!session) return;
    if (session.mode === "demo") {
      setProjects(filterProjects(demoProjects(), debouncedQuery));
      setProjectsLoading(false);
      setProjectsError(null);
      return;
    }
    let cancelled = false;
    setProjectsLoading(true);
    client
      .listProjects(debouncedQuery)
      .then((response) => {
        if (cancelled) return;
        setProjects(response.projects);
        setProjectsError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (isUnauthorized(error)) {
          clearSession(store);
          setSession(null);
        }
        setProjectsError(errorText(error));
      })
      .finally(() => {
        if (!cancelled) setProjectsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session, debouncedQuery, client, store, projectsRefresh]);

  useEffect(() => {
    if (!pendingSelectId || projectsLoading) return;
    for (const project of projects) {
      for (const video of project.videos) {
        if (video.versoes.some((version) => version.id === pendingSelectId)) {
          setSelection({ projectId: project.id, videoId: video.id, versionId: pendingSelectId });
          setPendingSelectId(null);
          setReconcileHint(`Nova versão selecionada.`);
          setReconcileToken((value) => value + 1);
          return;
        }
      }
    }
  }, [pendingSelectId, projects, projectsLoading]);

  useEffect(() => {
    if (!selection || projectsLoading || pendingSelectId) return;
    if (!findSelection(projects, selection)) setSelection(null);
  }, [projects, selection, projectsLoading]);

  useEffect(() => {
    if (!session || !selection) {
      setBundle(null);
      return;
    }
    if (session.mode === "demo") {
      setBundle(getDemoComments(selection.versionId, session.role));
      setCommentsLoading(false);
      setCommentsError(null);
      return;
    }
    let cancelled = false;
    setCommentsLoading(true);
    client
      .getVideoComments(selection.versionId)
      .then((response) => {
        if (cancelled) return;
        setBundle(response);
        setCommentsError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (isUnauthorized(error)) {
          clearSession(store);
          setSession(null);
        }
        setCommentsError(errorText(error));
        setBundle(null);
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session, selection, client, store]);

  useEffect(() => {
    if (!bundle) return;
    const allowed = filtersForPermissions(bundle.permissions);
    if (!allowed.includes(filter)) setFilter("todos");
  }, [bundle, filter]);

  const sequenceId = sequence?.id;
  const sequenceTicks = sequence?.ticksPerFrame;
  useEffect(() => {
    if (!sequenceId || !sequenceTicks || !selection) return;
    const record = loadCalibration(store, sequenceId, selection.versionId);
    setCalibration(record);
    setOffsetDraft(formatOffsetDraft(record.offsetMs, record.unit, BigInt(sequenceTicks)));
    bridge.setTimecodeMode?.(record.mode);
  }, [sequenceId, sequenceTicks, selection, store, bridge]);

  const selected = findSelection(projects, selection);
  const suggestion = sequence ? suggestVersion(sequence.name, projects) : null;
  const visibleSuggestion = suggestion && suggestion.version.id !== selection?.versionId ? suggestion : null;

  function persistCalibration(next: CalibrationRecord, current: SequenceInfo | null = sequence) {
    setCalibration(next);
    if (current && selection) saveCalibration(store, current.id, selection.versionId, next);
    bridge.setTimecodeMode?.(next.mode);
  }

  function onOffsetDraft(value: string) {
    setOffsetDraft(value);
    if (!sequence) return;
    const parsed = parseOffsetDraft(value, calibration.unit, BigInt(sequence.ticksPerFrame));
    if (parsed == null) return;
    persistCalibration({ ...calibration, offsetMs: parsed });
  }

  function onUnit(unit: CalibrationRecord["unit"]) {
    if (!sequence) return;
    const next = { ...calibration, unit };
    setOffsetDraft(formatOffsetDraft(next.offsetMs, unit, BigInt(sequence.ticksPerFrame)));
    persistCalibration(next);
  }

  function onMode(mode: TimecodeMode) {
    persistCalibration({ ...calibration, mode });
  }

  function timecodeFor(comment: Comment): string {
    const versionFps = bundle?.version.fps ?? selected?.version.fps ?? 24;
    const fallback = timebaseForVersion(versionFps);
    const ticksPerFrame = sequence ? BigInt(sequence.ticksPerFrame) : fallback.ticksPerFrame;
    const zeroPointTicks = sequence ? BigInt(sequence.zeroPointTicks) : 0n;
    return placeComment({
      timecodeMs: comment.timecode_ms,
      offsetMs: calibration.offsetMs,
      zeroPointTicks,
      ticksPerFrame,
      nominalFps: sequence?.nominalFps ?? fallback.nominal,
      dropFrame: sequence?.dropFrame ?? fallback.dropFrame,
      mode: calibration.mode,
    }).displayTimecode;
  }

  async function onSeek(comment: Comment) {
    setActionError(null);
    bridge.setTimecodeMode?.(calibration.mode);
    try {
      await bridge.seekToMs(comment.timecode_ms, calibration.offsetMs);
    } catch (error) {
      setActionError(errorText(error));
    }
  }

  async function onSync() {
    if (!bundle) return;
    const comments = commentsForMarkerSync(bundle.comments, bundle.permissions);
    bridge.setTimecodeMode?.(calibration.mode);
    setSyncing(true);
    setActionError(null);
    try {
      const result = await bridge.syncMarkers(comments, calibration.offsetMs);
      const line = formatSyncFeedback(result);
      setSyncFeedback(
        result.clamped > 0
          ? `${line}. ${result.clamped === 1 ? "1 foi para o início da timeline." : `${result.clamped} foram para o início da timeline.`}`
          : line,
      );
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setSyncing(false);
    }
  }

  async function onToggleResolved(comment: Comment) {
    if (!bundle?.permissions.can_resolve || !session) return;
    const nextResolved = !comment.resolved;
    const previous = bundle.comments;
    const nextComments = bundle.comments.map((item) => (item.id === comment.id ? { ...item, resolved: nextResolved } : item));
    setBundle({ ...bundle, comments: nextComments });
    setPendingIds((current) => new Set(current).add(comment.id));
    setActionError(null);
    const updated = { ...comment, resolved: nextResolved };
    let remoteOk = session.mode === "demo";
    try {
      if (session.mode === "live") {
        await client.setCommentResolved(comment.id, nextResolved);
        remoteOk = true;
      }
      bridge.setTimecodeMode?.(calibration.mode);
      if (bridge.updateMarker) await bridge.updateMarker(updated, calibration.offsetMs);
      else await bridge.syncMarkers(commentsForMarkerSync(nextComments, bundle.permissions), calibration.offsetMs);
    } catch (error) {
      if (!remoteOk) setBundle({ ...bundle, comments: previous });
      else setActionError("Comentário atualizado, mas o marcador da timeline não mudou. Sincronize de novo.");
      if (!remoteOk) setActionError(errorText(error));
      if (isUnauthorized(error)) {
        clearSession(store);
        setSession(null);
      }
    } finally {
      setPendingIds((current) => {
        const copy = new Set(current);
        copy.delete(comment.id);
        return copy;
      });
    }
  }

  async function onReply(comment: Comment, body: string): Promise<void> {
    if (!bundle || !session) return;
    let reply: Reply;
    if (session.mode === "demo") {
      reply = {
        id: `demo-reply-${Date.now()}`,
        author_name: session.role === "freela" ? "Helena Dias" : "Ana Lumos",
        author_tipo: session.role,
        is_team: true,
        body,
        created_at: new Date().toISOString(),
      };
    } else {
      try {
        reply = (await client.replyToComment(comment.id, body)).reply;
      } catch (error) {
        if (isUnauthorized(error)) {
          clearSession(store);
          setSession(null);
        }
        throw error;
      }
    }
    setBundle((current) =>
      current
        ? {
            ...current,
            comments: current.comments.map((item) =>
              item.id === comment.id && !item.replies.some((existing) => existing.id === reply.id)
                ? { ...item, replies: [...item.replies, reply] }
                : item,
            ),
          }
        : current,
    );
  }

  async function ensureExportFolder(): Promise<ExportFolder | null> {
    const exporter = bridge.pngExporter;
    if (!exporter) return null;
    if (exportFolder) return exportFolder;
    const chosen = await exporter.chooseFolder();
    if (chosen) setExportFolder(chosen);
    return chosen;
  }

  async function runExport(list: Comment[], single: Comment | null) {
    const exporter = bridge.pngExporter;
    if (!exporter || !bundle) return;
    setActionError(null);
    setExportFeedback(null);
    setExportingId(single ? single.id : "__lote__");
    try {
      const folder = await ensureExportFolder();
      if (!folder) return;
      const result = await exportCommentsAsPng(exporter, folder, list, bundle.version.fps || selected?.version.fps || 25);
      const failure = result.failed[0];
      setExportFeedback(
        `${formatExportSummary(result)} em “${folder.name}”.${failure ? ` Erro: ${failure.message}` : ""}`,
      );
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setExportingId(null);
    }
  }

  async function startLogin() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const started = await client.authStart();
      setPairing({
        code: started.code,
        secret: started.secret,
        authorizeUrl: started.authorize_url,
        expiresAt: started.expires_at,
      });
      openExternal(started.authorize_url);
    } catch (error) {
      setAuthError(errorText(error));
    } finally {
      setAuthBusy(false);
    }
  }

  function enterDemo() {
    const next: Session = { mode: "demo", role: demoRole };
    saveSession(store, next);
    setSession(next);
    setPairing(null);
    setAuthError(null);
  }

  function enterDemoAs(role: UserKind) {
    const next: Session = { mode: "demo", role };
    saveSession(store, next);
    setSession(next);
    setDemoRole(role);
  }

  function logout() {
    clearSession(store);
    setSession(null);
    setBundle(null);
    setSelection(null);
    setSyncFeedback(null);
    setActionError(null);
    setPickerOpen(true);
  }

  if (!session) {
    return (
      <div id="lulu-root" className="lulu-app">
        <UpdateNotice info={loaderInfo} openExternal={openExternal} />
        <LoginScreen
          host={hostName}
          theme={theme}
          settings={settings}
          onSettings={(next) => {
            setSettings(next);
            saveSettings(store, next);
          }}
          demoEnabled={demoEnabled}
          onDemoEnabled={setDemoEnabled}
          demoRole={demoRole}
          onDemoRole={setDemoRole}
          pairing={pairing}
          busy={authBusy}
          error={authError}
          onStart={() => void startLogin()}
          onCancelPairing={() => {
            setPairing(null);
            setAuthError(null);
          }}
          onOpenAuthorize={() => {
            if (pairing) openExternal(pairing.authorizeUrl);
          }}
          onEnterDemo={enterDemo}
        />
        <VersionFooter hostLabel={hostText(hostName).footer} info={loaderInfo} />
      </div>
    );
  }

  const kind = session.mode === "demo" ? session.role : session.user.kind;
  const displayName = session.mode === "demo" ? (session.role === "freela" ? "Helena Dias" : "Ana Lumos") : session.user.name;
  const selectedLabel = selected ? `${selected.project.numero} · ${selected.video.titulo} · v${selected.version.numero}` : null;

  return (
    <div id="lulu-root" className="lulu-app">
      <UpdateNotice info={loaderInfo} openExternal={openExternal} />
      <header className="lulu-header">
        <div className="lulu-brand">
          <Logo theme={theme} />
          <div>
            <p className="lulu-kicker">Lulu Revisão</p>
            <h1 className="lulu-title">{displayName}</h1>
          </div>
        </div>
        <div className="lulu-user">
          <span className="lulu-stat">{roleLabel(kind)}</span>
          {session.mode === "demo" ? (
            <div className="lulu-segment" role="group" aria-label="Papel na demonstração">
              <button type="button" aria-pressed={session.role === "equipe"} onClick={() => enterDemoAs("equipe")}>
                Equipe
              </button>
              <button type="button" aria-pressed={session.role === "freela"} onClick={() => enterDemoAs("freela")}>
                Freela
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="lulu-theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"}
            title={theme === "dark" ? "Tema claro" : "Tema escuro"}
          >
            {theme === "dark" ? "Claro" : "Escuro"}
          </button>
          <button type="button" className="lulu-ghost" onClick={logout}>
            Sair
          </button>
        </div>
      </header>
      <CalibrationBar
        sequence={sequence}
        hostError={hostError}
        versionFpsLabel={selected ? labelForFps(selected.version.fps) : null}
        calibration={calibration}
        offsetDraft={offsetDraft}
        onOffsetDraft={onOffsetDraft}
        onUnit={onUnit}
        onMode={onMode}
        onSync={() => void onSync()}
        syncing={syncing}
        canSync={Boolean(sequence && bundle && !syncing)}
        feedback={syncFeedback}
        simulated={simulated}
        host={hostName}
      />
      {actionError ? (
        <p className="lulu-banner" role="alert">
          {actionError}
        </p>
      ) : null}
      <div className="lulu-scroll">
        <ProjectPicker
          projects={projects}
          query={query}
          onQueryChange={setQuery}
          loading={projectsLoading}
          error={projectsError}
          selectedVersionId={selection?.versionId ?? null}
          selectedLabel={selectedLabel}
          pickerOpen={pickerOpen}
          onTogglePicker={() => setPickerOpen((open) => !open)}
          host={hostName}
          suggestion={visibleSuggestion}
          onSelectVersion={(projectId, videoId, versionId) => {
            if (selection && selection.videoId === videoId && selection.versionId !== versionId && selected) {
              const label = projects
                .find((project) => project.id === projectId)
                ?.videos.find((video) => video.id === videoId)
                ?.versoes.find((version) => version.id === versionId);
              setReconcileHint(
                `Você trocou para a v${label?.numero ?? "?"} deste vídeo. Reconcilie os marcadores para tirar os da v${selected.version.numero} e trazer os novos.`,
              );
              setReconcileToken((value) => value + 1);
            } else {
              setReconcileHint(null);
            }
            setSelection({ projectId, videoId, versionId });
            setPickerOpen(false);
            setExpandedId(null);
            setSyncFeedback(null);
            setFilter("todos");
          }}
        />
        {commentsError ? (
          <p className="lulu-banner" role="alert">
            {commentsError}
          </p>
        ) : null}
        {reconcileHint ? <p className="lulu-hint" role="status">{reconcileHint}</p> : null}
        {exportFeedback ? <p className="lulu-note" role="status">{exportFeedback}</p> : null}
        {commentsLoading ? <p className="lulu-empty">Carregando comentários…</p> : null}
        {!commentsLoading && bundle ? (
          <CommentList
            comments={bundle.comments}
            permissions={bundle.permissions}
            filter={filter}
            onFilter={setFilter}
            timecodeFor={timecodeFor}
            thumbnailBaseUrl={bundle.version.thumbnail_base_url}
            pendingIds={pendingIds}
            expandedId={expandedId}
            onSeek={(comment) => void onSeek(comment)}
            onToggleResolved={(comment) => void onToggleResolved(comment)}
            onToggleDrawing={(commentId) => setExpandedId((current) => (current === commentId ? null : commentId))}
            canReply
            onReply={onReply}
            onExportPng={bridge.pngExporter ? (comment) => void runExport([comment], comment) : undefined}
            exportingId={exportingId}
          />
        ) : null}
        {!commentsLoading && bundle && selected ? (
          <details className="lulu-card lulu-tools" open={Boolean(reconcileHint)}>
            <summary>Ferramentas da versão</summary>
            <ReconcilePanel
              bridge={bridge}
              comments={commentsForMarkerSync(bundle.comments, bundle.permissions)}
              offsetMs={calibration.offsetMs}
              autoCheckToken={reconcileToken}
              versionLabel={`v${selected.version.numero}`}
              disabled={!sequence}
              onApplied={() => setReconcileHint(null)}
            />
            {bridge.pngExporter ? (
              <section className="lulu-tool" aria-label="Exportar desenhos">
                <h3>Exportar desenhos PNG</h3>
                <p>
                  Salva cada desenho da revisão como PNG transparente (1920×1080) para usar como camada de referência na timeline.
                  {exportFolder ? ` Pasta: ${exportFolder.name}.` : ""}
                </p>
                <div className="lulu-actions">
                  <button
                    type="button"
                    className="lulu-ghost"
                    disabled={exportingId !== null || commentsWithDrawing(bundle.comments).length === 0}
                    onClick={() => void runExport(commentsWithDrawing(bundle.comments), null)}
                  >
                    {exportingId === "__lote__" ? "Exportando…" : `Exportar desenhos PNG (${commentsWithDrawing(bundle.comments).length})`}
                  </button>
                  {exportFolder ? (
                    <button type="button" className="lulu-ghost" disabled={exportingId !== null} onClick={() => setExportFolder(null)}>
                      Trocar pasta
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
            <UploadPanel
              client={client}
              demo={session.mode === "demo"}
              versionId={selected.version.id}
              currentFileName={bundle.version.file_name || selected.version.file_name}
              currentVersionNumber={Math.max(...selected.video.versoes.map((version) => version.numero))}
              onRefreshProjects={() => setProjectsRefresh((value) => value + 1)}
              onRegistered={(version: UploadedVersion) => setPendingSelectId(version.id)}
            />
          </details>
        ) : null}
        {!commentsLoading && !bundle && !commentsError ? (
          <p className="lulu-empty">Escolha a versão do vídeo para carregar os comentários.</p>
        ) : null}
      </div>
      <VersionFooter hostLabel={hostText(hostName).footer} info={loaderInfo} />
    </div>
  );
}
