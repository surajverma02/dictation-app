import type {
  AppSettings,
  ByokPublicConfig,
  DiagramData,
  DictateClientResult,
  DictateRequestOptions,
  HealthResponse,
  HistoryItem,
  HotkeyStatus,
  PaperBlock,
  PaperDocument,
  PaperPage,
  PasteResult,
  SaveByokInput,
  SaveRecordingPayload,
  SaveRecordingResult,
  SavedRecording,
  TableData,
  WidgetState,
} from '@dictation/shared';

export interface DictationWindowAPI {
  getHotkeyStatus: () => Promise<HotkeyStatus>;
  onHotkeyStatus: (callback: (status: HotkeyStatus) => void) => () => void;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  onSettingsChanged: (callback: (settings: AppSettings) => void) => () => void;
  getByokConfig: () => Promise<ByokPublicConfig>;
  saveByokConfig: (input: SaveByokInput) => Promise<ByokPublicConfig>;
  clearByokKeys: () => Promise<ByokPublicConfig>;
  listHistory: () => Promise<HistoryItem[]>;
  deleteHistoryItem: (id: string) => Promise<boolean>;
  clearHistory: () => Promise<number>;
  onHistoryChanged: (callback: (items: HistoryItem[]) => void) => () => void;
  getPaperDocument: () => Promise<PaperDocument>;
  savePaperBlocks: (blocks: PaperBlock[]) => Promise<PaperDocument>;
  savePaperNotebook: (payload: {
    pages: PaperPage[];
    activePageId: string;
  }) => Promise<PaperDocument>;
  clearPaperDocument: () => Promise<PaperDocument>;
  exportMarkdown: (
    title: string,
    markdown: string
  ) => Promise<{ saved: boolean; filePath?: string }>;
  exportPdf: (
    title: string,
    html: string
  ) => Promise<{ saved: boolean; filePath?: string }>;
  pasteTextToTarget: (text: string) => Promise<PasteResult>;
  getWidgetState: () => Promise<WidgetState>;
  setWidgetState: (patch: Partial<WidgetState>) => Promise<void>;
  onWidgetState: (callback: (state: WidgetState) => void) => () => void;
  retryFromWidget: () => Promise<void>;
  dismissWidget: () => Promise<void>;
  openMainWindow: () => Promise<void>;
  onWidgetRetryRecording: (callback: (recordingId: string) => void) => () => void;
  copyText: (text: string) => Promise<void>;
  copyTable: (table: TableData) => Promise<void>;
  pasteTable: (table: TableData, recordingId?: string | null) => Promise<PasteResult>;
  exportTableCsv: (table: TableData) => Promise<{ saved: boolean; filePath?: string }>;
  copyDiagram: (diagram: DiagramData, pngBytes?: Uint8Array) => Promise<void>;
  pasteDiagram: (payload: {
    diagram: DiagramData;
    pngBytes?: Uint8Array;
    mode: 'image' | 'mermaid';
    recordingId?: string | null;
  }) => Promise<PasteResult>;
  exportDiagramPng: (
    title: string,
    pngBytes: Uint8Array
  ) => Promise<{ saved: boolean; filePath?: string }>;
  exportDiagramMermaid: (diagram: DiagramData) => Promise<{ saved: boolean; filePath?: string }>;
  saveRecording: (payload: SaveRecordingPayload) => Promise<SaveRecordingResult>;
  listRecordings: () => Promise<SavedRecording[]>;
  readRecording: (id: string) => Promise<{ bytes: Uint8Array; mimeType: string }>;
  deleteRecording: (id: string) => Promise<boolean>;
  clearRecordings: () => Promise<number>;
  checkBackendHealth: () => Promise<{
    ok: boolean;
    health?: HealthResponse;
    error?: string;
    url: string;
  }>;
  dictateRecording: (options: DictateRequestOptions) => Promise<DictateClientResult>;
  pasteText: (text: string) => Promise<PasteResult>;
}

declare global {
  interface Window {
    dictationAPI?: DictationWindowAPI;
  }
}
