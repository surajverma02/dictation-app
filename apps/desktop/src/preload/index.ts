import { contextBridge, ipcRenderer } from 'electron';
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

export interface DictationAPI {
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

const api: DictationAPI = {
  getHotkeyStatus: () => ipcRenderer.invoke('hotkey:get-status') as Promise<HotkeyStatus>,
  onHotkeyStatus: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, status: HotkeyStatus): void => {
      callback(status);
    };
    ipcRenderer.on('hotkey:status', listener);
    return () => ipcRenderer.removeListener('hotkey:status', listener);
  },
  getSettings: () => ipcRenderer.invoke('settings:get') as Promise<AppSettings>,
  updateSettings: (patch) =>
    ipcRenderer.invoke('settings:update', patch) as Promise<AppSettings>,
  getByokConfig: () => ipcRenderer.invoke('byok:get') as Promise<ByokPublicConfig>,
  saveByokConfig: (input) =>
    ipcRenderer.invoke('byok:save', input) as Promise<ByokPublicConfig>,
  clearByokKeys: () => ipcRenderer.invoke('byok:clear') as Promise<ByokPublicConfig>,
  onSettingsChanged: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, settings: AppSettings): void => {
      callback(settings);
    };
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
  listHistory: () => ipcRenderer.invoke('history:list') as Promise<HistoryItem[]>,
  deleteHistoryItem: (id) => ipcRenderer.invoke('history:delete', id) as Promise<boolean>,
  clearHistory: () => ipcRenderer.invoke('history:clear') as Promise<number>,
  onHistoryChanged: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, items: HistoryItem[]): void => {
      callback(items);
    };
    ipcRenderer.on('history:changed', listener);
    return () => ipcRenderer.removeListener('history:changed', listener);
  },
  getPaperDocument: () => ipcRenderer.invoke('paper:get') as Promise<PaperDocument>,
  savePaperBlocks: (blocks) =>
    ipcRenderer.invoke('paper:save', blocks) as Promise<PaperDocument>,
  savePaperNotebook: (payload) =>
    ipcRenderer.invoke('paper:save-notebook', payload) as Promise<PaperDocument>,
  clearPaperDocument: () => ipcRenderer.invoke('paper:clear') as Promise<PaperDocument>,
  exportMarkdown: (title, markdown) =>
    ipcRenderer.invoke('export:markdown', { title, markdown }) as Promise<{
      saved: boolean;
      filePath?: string;
    }>,
  exportPdf: (title, html) =>
    ipcRenderer.invoke('export:pdf', { title, html }) as Promise<{
      saved: boolean;
      filePath?: string;
    }>,
  pasteTextToTarget: (text) =>
    ipcRenderer.invoke('paste:to-target', text) as Promise<PasteResult>,
  getWidgetState: () => ipcRenderer.invoke('widget:get-state') as Promise<WidgetState>,
  setWidgetState: (patch) => ipcRenderer.invoke('widget:set-state', patch) as Promise<void>,
  onWidgetState: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, state: WidgetState): void => {
      callback(state);
    };
    ipcRenderer.on('widget:state', listener);
    return () => ipcRenderer.removeListener('widget:state', listener);
  },
  retryFromWidget: () => ipcRenderer.invoke('widget:retry') as Promise<void>,
  dismissWidget: () => ipcRenderer.invoke('widget:dismiss') as Promise<void>,
  openMainWindow: () => ipcRenderer.invoke('widget:open-main') as Promise<void>,
  onWidgetRetryRecording: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, recordingId: string): void => {
      callback(recordingId);
    };
    ipcRenderer.on('widget:retry-recording', listener);
    return () => ipcRenderer.removeListener('widget:retry-recording', listener);
  },
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text) as Promise<void>,
  copyTable: (table) => ipcRenderer.invoke('clipboard:write-table', table) as Promise<void>,
  pasteTable: (table, recordingId) =>
    ipcRenderer.invoke('paste:table', { table, recordingId }) as Promise<PasteResult>,
  exportTableCsv: (table) =>
    ipcRenderer.invoke('export:table-csv', table) as Promise<{
      saved: boolean;
      filePath?: string;
    }>,
  copyDiagram: (diagram, pngBytes) =>
    ipcRenderer.invoke('clipboard:write-diagram', { diagram, pngBytes }) as Promise<void>,
  pasteDiagram: (payload) =>
    ipcRenderer.invoke('paste:diagram', payload) as Promise<PasteResult>,
  exportDiagramPng: (title, pngBytes) =>
    ipcRenderer.invoke('export:diagram-png', { title, pngBytes }) as Promise<{
      saved: boolean;
      filePath?: string;
    }>,
  exportDiagramMermaid: (diagram) =>
    ipcRenderer.invoke('export:diagram-mmd', diagram) as Promise<{
      saved: boolean;
      filePath?: string;
    }>,
  saveRecording: (payload) =>
    ipcRenderer.invoke('recording:save', payload) as Promise<SaveRecordingResult>,
  listRecordings: () => ipcRenderer.invoke('recording:list') as Promise<SavedRecording[]>,
  readRecording: (id) =>
    ipcRenderer.invoke('recording:read', id) as Promise<{ bytes: Uint8Array; mimeType: string }>,
  deleteRecording: (id) => ipcRenderer.invoke('recording:delete', id) as Promise<boolean>,
  clearRecordings: () => ipcRenderer.invoke('recording:clear') as Promise<number>,
  checkBackendHealth: () =>
    ipcRenderer.invoke('backend:health') as Promise<{
      ok: boolean;
      health?: HealthResponse;
      error?: string;
      url: string;
    }>,
  dictateRecording: (options) =>
    ipcRenderer.invoke('dictate:send', options) as Promise<DictateClientResult>,
  pasteText: (text) => ipcRenderer.invoke('paste:text', text) as Promise<PasteResult>,
};

contextBridge.exposeInMainWorld('dictationAPI', api);
