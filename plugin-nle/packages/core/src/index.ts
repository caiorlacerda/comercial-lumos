export type {
  Annotation,
  AnnotationPoint,
  AnnotationTool,
  AuthPollResponse,
  AuthStartResponse,
  AuthorTipo,
  Comment,
  CommentPermissions,
  CommentsResponse,
  LuluUser,
  ProjectSummary,
  ProjectsResponse,
  Reply,
  ReplyResponse,
  ResolveResponse,
  UploadCompleteResponse,
  UploadInitRequest,
  UploadInitResponse,
  UploadStatus,
  UploadedVersion,
  UserKind,
  VersionDetail,
  VersionSummary,
  VideoSummary,
} from "./api/types";
export { DEFAULT_API_BASE_URL, LuluApiError, LuluClient } from "./api/client";
export type { LuluClientOptions } from "./api/client";
export { assertHttpUrl, formatPairingCode } from "./api/pairing";
export { buildThumbnailUrl } from "./api/thumbnail";
export { hasDrawableAnnotations, layoutAnnotations, safeAnnotationColor } from "./annotations";
export type { SvgShape } from "./annotations";
export type { ExportFolder, MarkerSyncResult, NleBridge, PngExporter } from "./bridge/types";
export {
  EXPORT_DEFAULT_HEIGHT,
  EXPORT_DEFAULT_WIDTH,
  REVIEW_COLORS,
  base64ToBytes,
  clampExportSize,
  colorForExport,
  drawAnnotations,
  renderAnnotationsToPng,
} from "./export/pngRenderer";
export type { Canvas2DLike, RenderResult, RenderWarning, RenderedPng } from "./export/pngRenderer";
export { exportFileName, exportTimecode, slugify, uniqueFileNames } from "./export/filename";
export {
  applyReconcile,
  formatReconcileSummary,
  parseCustomDataIds,
  planReconcile,
  reconcileHasChanges,
} from "./reconcile/plan";
export type { ReconcileApplyResult, ReconcilePlan, ReconcileStatus, ReconcileSummary } from "./reconcile/plan";
export {
  UPLOAD_CHUNK_BYTES,
  UploadError,
  assertGoogleUploadUrl,
  contentRangeHeader,
  fetchPutChunk,
  receivedFromRange,
  uploadFile,
} from "./upload/engine";
export type { PutChunk, PutResult, UploadOptions, UploadOutcome, UploadPhase, UploadProgress } from "./upload/engine";
export {
  UPLOAD_EXTENSIONS,
  UPLOAD_MAX_BYTES,
  checkUploadFile,
  mimeForUpload,
  nextVersionFileName,
  splitFileName,
  versionBaseName,
} from "./upload/versionName";
export { demoProjects, getDemoComments } from "./demo";
export { filterProjects, normalizeMatchKey, similarity, suggestVersion } from "./match";
export type { VersionSuggestion } from "./match";
export {
  PREMIERE_MARKER_COLORS,
  buildMarkerComments,
  buildMarkerSpec,
  formatSyncFeedback,
  markerStyleForComment,
  parseLuluIds,
  planMarkerUpsert,
} from "./markers";
export type { DesiredMarker, ExistingMarkerRef, MarkerPlan, MarkerStyle, MarkerTone } from "./markers";
export { applyCommentFilter, commentsForMarkerSync, filtersForPermissions, visibleComments } from "./permissions";
export type { CommentFilter } from "./permissions";
export {
  calibrationKey,
  clearSession,
  createBrowserStore,
  createMemoryStore,
  defaultCalibration,
  defaultSettings,
  formatOffsetDraft,
  loadCalibration,
  loadSession,
  loadSettings,
  parseOffsetDraft,
  saveCalibration,
  saveSession,
  saveSettings,
} from "./storage";
export type { AppSettings, CalibrationRecord, DemoSession, KeyValueStore, LiveSession, Session } from "./storage";
export { formatTimecode } from "./timecode/format";
export {
  buildMarkerPayload,
  formatPlayhead,
  formatZeroPoint,
  framesToMsFromTimebase,
  framesToSecondsFromTimebase,
  msToFramesFromTimebase,
  placeComment,
} from "./timecode/place";
export type { Placement, TimecodeMode } from "./timecode/place";
export { describeSequence, dropFrameFromDisplayFormat, fpsIdFromNumber, labelForFps, makeSequence } from "./timecode/sequence";
export type { RawSequence, SequenceInfo } from "./timecode/sequence";
export {
  FPS,
  FPS_IDS,
  PPRO_TICKS_PER_SECOND,
  defaultDropFrame,
  divRound,
  framesToTicks,
  matchFps,
  nominalFromTimebase,
  parseTicks,
  ticksPerFrameFor,
} from "./timecode/ticks";
export type { FpsId, Rational } from "./timecode/ticks";

export { PLUGIN_PAGE_URL, installerVersionLabel, markUiMounted, readLoaderInfo, uiVersionLabel } from "./loaderInfo";
export type { LoaderInfo, UpdateState } from "./loaderInfo";
