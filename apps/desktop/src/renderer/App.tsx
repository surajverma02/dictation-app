import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BYOK_LLM_DEFAULTS,
  BYOK_LLM_LABELS,
  BYOK_STT_DEFAULTS,
  BYOK_STT_LABELS,
  DEFAULT_HOTKEY,
  DEFAULT_SETTINGS,
  HINGLISH_SCRIPT_LABELS,
  HOTKEY_LABELS,
  LANGUAGE_LABELS,
  type AppSettings,
  type ByokLlmProvider,
  type ByokPublicConfig,
  type ByokSttProvider,
  type DiagramData,
  type DictateResponse,
  type DictationLanguage,
  type HinglishScript,
  type HistoryItem,
  type HotkeyId,
  type HotkeyStatus,
  type PaperBlock,
  type PaperPage,
  type PasteResult,
  type SavedRecording,
  type TableData,
  type ThemeMode,
} from '@dictation/shared';
import { DiagramPaperPage } from './DiagramPaperPage';
import {
  createUndoRedoState,
  pushSnapshot,
  redoSnapshot,
  undoSnapshot,
  type UndoRedoState,
} from './history-stack';
import { buildPaperPdfHtml, paperBlocksToMarkdown } from './paper-export';
import { AudioRecorder, type RecordedClipResult } from './recorder';
import { TablePaperPage } from './TablePaperPage';
import './types';

type SidebarId = 'none' | 'history' | 'settings';
type SettingsTab = 'general' | 'dictionary' | 'advanced';
type LiveState = 'idle' | 'listening' | 'processing' | 'error';

const INITIAL_PAGES: PaperPage[] = [
  { id: 'page-default', title: 'Page 1', blocks: [], updatedAtMs: 0 },
];

function makeBlockId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function makePageId(): string {
  return `page-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function safeFileName(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'paper-page'
  );
}

function formatTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'NotAllowedError') {
    return 'Microphone permission denied. Allow mic access in Windows Settings.';
  }
  if (err instanceof DOMException && err.name === 'NotFoundError') {
    return 'No microphone found. Connect a mic and retry.';
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function AutoGrowTextBlock({
  text,
  muted,
  onChange,
  onRemove,
}: {
  text: string;
  muted: boolean;
  onChange: (next: string) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  return (
    <div className={`paper-block ink-text-block ${muted ? 'ink-text-earlier' : ''}`}>
      <textarea
        ref={ref}
        rows={1}
        className="ink-textarea"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Type or hold hotkey to dictate…"
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && text === '') {
            e.preventDefault();
            onRemove();
          }
        }}
      />
      <div className="block-hover-bar block-hover-bar-tight">
        <button
          type="button"
          className="ink-action ink-action-muted"
          onClick={() => void window.dictationAPI?.copyText(text)}
        >
          Copy
        </button>
        <button type="button" className="ink-action ink-action-muted" onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>
  );
}

export function App() {
  const [notebook, setNotebook] = useState<UndoRedoState<PaperPage[]>>(() =>
    createUndoRedoState(INITIAL_PAGES)
  );
  const pages = notebook.present;
  const [activePageId, setActivePageId] = useState<string>('page-default');
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [settingsDownloadOpen, setSettingsDownloadOpen] = useState(false);

  const [freshBlockIds, setFreshBlockIds] = useState<Set<string>>(() => new Set());
  const [recordingByBlockId, setRecordingByBlockId] = useState<Record<string, string>>({});
  const [draftLine, setDraftLine] = useState('');

  const [undoItem, setUndoItem] = useState<{
    pageId: string;
    index: number;
    block: PaperBlock;
    recordingId?: string;
  } | null>(null);

  const [sidebar, setSidebar] = useState<SidebarId>('none');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [dictionaryDraft, setDictionaryDraft] = useState('');
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);

  const [byok, setByok] = useState<ByokPublicConfig>({
    backendUrl: '',
    sttProvider: 'server',
    sttModel: '',
    hasSttKey: false,
    llmProvider: 'server',
    llmModel: '',
    hasLlmKey: false,
    encryptionAvailable: true,
  });
  const [byokSttProvider, setByokSttProvider] = useState<ByokSttProvider>('server');
  const [byokSttModel, setByokSttModel] = useState('');
  const [byokSttKeyDraft, setByokSttKeyDraft] = useState('');
  const [byokLlmProvider, setByokLlmProvider] = useState<ByokLlmProvider>('server');
  const [byokLlmModel, setByokLlmModel] = useState('');
  const [byokLlmKeyDraft, setByokLlmKeyDraft] = useState('');
  const [byokMessage, setByokMessage] = useState<string | null>(null);
  const [byokError, setByokError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyLimit, setHistoryLimit] = useState(6);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [recordings, setRecordings] = useState<SavedRecording[]>([]);
  const [liveState, setLiveState] = useState<LiveState>('idle');
  const [toast, setToast] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedRecordingId, setFailedRecordingId] = useState<string | null>(null);
  const [micReady, setMicReady] = useState(false);
  const [micLabel, setMicLabel] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  const [backendStatus, setBackendStatus] = useState<{
    ok: boolean;
    label: string;
    detail?: string;
  }>({ ok: false, label: 'checking…' });
  const [lastResult, setLastResult] = useState<DictateResponse | null>(null);
  const [lastPaste, setLastPaste] = useState<PasteResult | null>(null);

  const recorderRef = useRef<AudioRecorder | null>(null);
  const prevHotkeyStateRef = useRef<HotkeyStatus['state']>('idle');
  const recordStartedAtRef = useRef<number | null>(null);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const notebookRef = useRef<UndoRedoState<PaperPage[]>>(notebook);
  const activePageIdRef = useRef<string>(activePageId);
  const saveTimerRef = useRef<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const downloadSplitRef = useRef<HTMLDivElement | null>(null);
  const settingsDownloadRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) ?? pages[0],
    [pages, activePageId]
  );
  const blocks = activePage?.blocks ?? [];
  const canUndo = notebook.past.length > 0;
  const canRedo = notebook.future.length > 0;

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) => {
      if (item.content.toLowerCase().includes(q)) return true;
      if (item.rawTranscript.toLowerCase().includes(q)) return true;
      if (item.table?.title.toLowerCase().includes(q)) return true;
      if (item.diagram?.title.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [history, historyQuery]);

  const visibleHistory = useMemo(
    () => filteredHistory.slice(0, historyLimit),
    [filteredHistory, historyLimit]
  );

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    notebookRef.current = notebook;
  }, [notebook]);

  useEffect(() => {
    activePageIdRef.current = activePageId;
  }, [activePageId]);

  const saveNotebookToDisk = useCallback((nextPages: PaperPage[], nextActiveId: string) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void window.dictationAPI?.savePaperNotebook({
        pages: nextPages,
        activePageId: nextActiveId,
      });
    }, 180);
  }, []);

  const commitPages = useCallback(
    (nextPages: PaperPage[], nextActiveId?: string) => {
      const targetId = nextActiveId ?? activePageIdRef.current;
      const nextState = pushSnapshot(notebookRef.current, nextPages);
      setNotebook(nextState);
      notebookRef.current = nextState;
      if (nextActiveId !== undefined) {
        setActivePageId(targetId);
        activePageIdRef.current = targetId;
      }
      saveNotebookToDisk(nextPages, targetId);
    },
    [saveNotebookToDisk]
  );

  const handleUndo = useCallback(() => {
    if (notebookRef.current.past.length === 0) return;
    const nextState = undoSnapshot(notebookRef.current);
    setNotebook(nextState);
    notebookRef.current = nextState;
    const validActive = nextState.present.some((p) => p.id === activePageIdRef.current)
      ? activePageIdRef.current
      : nextState.present[0]?.id ?? 'page-default';
    setActivePageId(validActive);
    activePageIdRef.current = validActive;
    saveNotebookToDisk(nextState.present, validActive);
  }, [saveNotebookToDisk]);

  const handleRedo = useCallback(() => {
    if (notebookRef.current.future.length === 0) return;
    const nextState = redoSnapshot(notebookRef.current);
    setNotebook(nextState);
    notebookRef.current = nextState;
    const validActive = nextState.present.some((p) => p.id === activePageIdRef.current)
      ? activePageIdRef.current
      : nextState.present[0]?.id ?? 'page-default';
    setActivePageId(validActive);
    activePageIdRef.current = validActive;
    saveNotebookToDisk(nextState.present, validActive);
  }, [saveNotebookToDisk]);

  // Outside clicks & keyboard shortcuts (Escape, Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z)
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (pageMenuOpen && pageMenuRef.current && !pageMenuRef.current.contains(target)) {
        setPageMenuOpen(false);
      }
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
      if (
        downloadMenuOpen &&
        downloadSplitRef.current &&
        !downloadSplitRef.current.contains(target)
      ) {
        setDownloadMenuOpen(false);
      }
      if (
        settingsDownloadOpen &&
        settingsDownloadRef.current &&
        !settingsDownloadRef.current.contains(target)
      ) {
        setSettingsDownloadOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inEditable =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (event.key === 'Escape') {
        if (settingsDownloadOpen) setSettingsDownloadOpen(false);
        else if (downloadMenuOpen) setDownloadMenuOpen(false);
        else if (exportMenuOpen) setExportMenuOpen(false);
        else if (pageMenuOpen) setPageMenuOpen(false);
        else if (editingPageId) setEditingPageId(null);
        else if (sidebar !== 'none') setSidebar('none');
        return;
      }

      if (!inEditable && (event.ctrlKey || event.metaKey)) {
        if (event.key.toLowerCase() === 'z' && event.shiftKey) {
          event.preventDefault();
          handleRedo();
        } else if (event.key.toLowerCase() === 'z') {
          event.preventDefault();
          handleUndo();
        } else if (event.key.toLowerCase() === 'y') {
          event.preventDefault();
          handleRedo();
        }
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [
    settingsDownloadOpen,
    downloadMenuOpen,
    exportMenuOpen,
    pageMenuOpen,
    editingPageId,
    sidebar,
    handleUndo,
    handleRedo,
  ]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2200);
  }, []);

  const updateActiveBlocks = useCallback(
    (updater: (current: PaperBlock[]) => PaperBlock[]) => {
      const targetId = activePageIdRef.current;
      const now = Date.now();
      const nextPages = notebookRef.current.present.map((p) =>
        p.id === targetId ? { ...p, blocks: updater(p.blocks), updatedAtMs: now } : p
      );
      commitPages(nextPages, targetId);
    },
    [commitPages]
  );

  const appendBlock = useCallback(
    (block: PaperBlock, recordingId?: string) => {
      setFreshBlockIds((prev) => new Set(prev).add(block.id));
      if (recordingId) {
        setRecordingByBlockId((prev) => ({ ...prev, [block.id]: recordingId }));
      }
      updateActiveBlocks((curr) => [...curr, block]);
      window.setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 60);
    },
    [updateActiveBlocks]
  );

  const createNewPage = useCallback(() => {
    const nextNum = notebookRef.current.present.length + 1;
    const newPage: PaperPage = {
      id: makePageId(),
      title: `Page ${nextNum}`,
      blocks: [],
      updatedAtMs: Date.now(),
    };
    setPageMenuOpen(false);
    setDownloadMenuOpen(false);
    setExportMenuOpen(false);
    commitPages([...notebookRef.current.present, newPage], newPage.id);
    setEditingPageId(newPage.id);
    showToast(`Created ${newPage.title}`);
  }, [commitPages, showToast]);

  const deletePage = useCallback(
    (pageId: string) => {
      const current = notebookRef.current.present;
      if (current.length <= 1) return;
      const remaining = current.filter((p) => p.id !== pageId);
      const nextActive =
        activePageIdRef.current === pageId ? remaining[remaining.length - 1].id : activePageIdRef.current;
      commitPages(remaining, nextActive);
      showToast('Page removed');
    },
    [commitPages, showToast]
  );

  const renamePage = useCallback(
    (pageId: string, title: string) => {
      const nextPages = notebookRef.current.present.map((p) =>
        p.id === pageId ? { ...p, title: title.slice(0, 48), updatedAtMs: Date.now() } : p
      );
      commitPages(nextPages, activePageIdRef.current);
    },
    [commitPages]
  );

  const setWidget = useCallback(
    (patch: Parameters<NonNullable<typeof window.dictationAPI>['setWidgetState']>[0]) => {
      void window.dictationAPI?.setWidgetState(patch);
    },
    []
  );

  const refreshMics = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMics(devices.filter((d) => d.kind === 'audioinput'));
    } catch {
      // Ignore before permission grant.
    }
  }, []);

  const refreshRecordings = useCallback(async () => {
    if (!window.dictationAPI) return;
    setRecordings(await window.dictationAPI.listRecordings());
  }, []);

  const refreshHistory = useCallback(async () => {
    if (!window.dictationAPI) return;
    setHistory(await window.dictationAPI.listHistory());
  }, []);

  const checkBackend = useCallback(async () => {
    if (!window.dictationAPI) return;
    const res = await window.dictationAPI.checkBackendHealth();
    if (!res.ok || !res.health) {
      setBackendStatus({
        ok: false,
        label: 'backend offline',
        detail: res.error ?? `Unreachable: ${res.url}`,
      });
      return;
    }
    if (!res.health.sttConfigured) {
      const keyName = res.health.sttProvider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY';
      setBackendStatus({
        ok: false,
        label: `${res.health.sttProvider} · key missing`,
        detail: `Add ${keyName} to .env and restart the backend.`,
      });
      return;
    }
    setBackendStatus({
      ok: true,
      label: `${res.health.sttProvider} · ready`,
      detail: res.url,
    });
  }, []);

  const initMic = useCallback(
    async (deviceId: string) => {
      if (!recorderRef.current) {
        recorderRef.current = new AudioRecorder();
      }
      try {
        setErrorMessage(null);
        const label = await recorderRef.current.ensureMic(deviceId);
        setMicReady(true);
        setMicLabel(label);
        await refreshMics();
      } catch (err) {
        setMicReady(false);
        setMicLabel(null);
        setErrorMessage(formatError(err));
        setLiveState('error');
      }
    },
    [refreshMics]
  );

  const saveSettingsPatch = useCallback(
    async (patch: Partial<AppSettings>) => {
      if (!window.dictationAPI) return;
      const updated = await window.dictationAPI.updateSettings(patch);
      setSettings(updated);
      settingsRef.current = updated;
      if (patch.microphoneDeviceId !== undefined) {
        await initMic(updated.microphoneDeviceId);
      }
    },
    [initMic]
  );

  const transcribeRecording = useCallback(
    async (recordingId: string, replaceBlockId?: string) => {
      if (!window.dictationAPI) return;
      const s = settingsRef.current;
      setLiveState('processing');
      setErrorMessage(null);
      setWidget({
        mode: 'processing',
        message: 'Transcribing & cleaning up…',
        startedAtMs: null,
        failedRecordingId: null,
      });

      const result = await window.dictationAPI.dictateRecording({
        recordingId,
        language: s.language,
        hinglishScript: s.hinglishScript,
        personalDictionary: s.personalDictionary,
        autoPaste: s.autoPaste,
      });

      if (result.ok && result.response) {
        setLastResult(result.response);
        setLastPaste(result.paste ?? null);
        setFailedRecordingId(null);

        if (result.response.type === 'diagram' && result.response.diagram) {
          const newBlock: PaperBlock = {
            id: replaceBlockId ?? makeBlockId('diag'),
            kind: 'diagram',
            diagram: result.response.diagram,
            rawTranscript: result.response.rawTranscript,
            createdAtMs: Date.now(),
          };
          if (replaceBlockId) {
            setFreshBlockIds((prev) => new Set(prev).add(replaceBlockId));
            updateActiveBlocks((curr) =>
              curr.map((b) => (b.id === replaceBlockId ? newBlock : b))
            );
          } else {
            appendBlock(newBlock, recordingId);
          }
          setLiveState('idle');
          setWidget({
            mode: 'done',
            message: 'Flow diagram sketched',
            startedAtMs: null,
            failedRecordingId: null,
          });
          await refreshRecordings();
          await checkBackend();
          return;
        }

        if (result.response.type === 'table' && result.response.table) {
          const newBlock: PaperBlock = {
            id: replaceBlockId ?? makeBlockId('tbl'),
            kind: 'table',
            table: result.response.table,
            rawTranscript: result.response.rawTranscript,
            createdAtMs: Date.now(),
          };
          if (replaceBlockId) {
            setFreshBlockIds((prev) => new Set(prev).add(replaceBlockId));
            updateActiveBlocks((curr) =>
              curr.map((b) => (b.id === replaceBlockId ? newBlock : b))
            );
          } else {
            appendBlock(newBlock, recordingId);
          }
          setLiveState('idle');
          setWidget({
            mode: 'done',
            message: 'Table ready on page',
            startedAtMs: null,
            failedRecordingId: null,
          });
          await refreshRecordings();
          await checkBackend();
          return;
        }

        if (result.response.content.trim().length > 0) {
          appendBlock({
            id: makeBlockId('txt'),
            kind: 'text',
            text: result.response.content,
            rawTranscript: result.response.rawTranscript,
            createdAtMs: Date.now(),
          });
        }
        if (result.paste && !result.paste.ok) {
          setErrorMessage(result.paste.error ?? 'Paste failed.');
          setFailedRecordingId(recordingId);
          setLiveState('error');
          setWidget({
            mode: 'error',
            message: result.paste.error ?? 'Paste failed.',
            startedAtMs: null,
            failedRecordingId: recordingId,
          });
          await refreshRecordings();
          return;
        }

        setLiveState('idle');
        setWidget({
          mode: 'done',
          message: result.paste?.ok
            ? `Pasted in ${result.roundTripMs + result.paste.timings.pasteTotalMs} ms`
            : 'Added to page',
          startedAtMs: null,
          failedRecordingId: null,
        });
        await refreshRecordings();
        await checkBackend();
        return;
      }

      const errMsg = result.error?.message ?? 'Dictation failed. Recording kept.';
      setFailedRecordingId(recordingId);
      setErrorMessage(errMsg);
      setLiveState('error');
      setWidget({
        mode: 'error',
        message: errMsg,
        startedAtMs: null,
        failedRecordingId: recordingId,
      });
      await checkBackend();
    },
    [appendBlock, checkBackend, refreshRecordings, setWidget, updateActiveBlocks]
  );

  const persistAndTranscribe = useCallback(
    async (result: RecordedClipResult) => {
      if (!window.dictationAPI) return;
      if (result.skippedReason || !result.payload) {
        if (result.skippedReason) showToast(result.skippedReason);
        setLiveState('idle');
        setWidget({ mode: 'idle', message: 'Ready', startedAtMs: null, failedRecordingId: null });
        return;
      }

      setLiveState('processing');
      setWidget({
        mode: 'processing',
        message: 'Saving audio…',
        startedAtMs: null,
        failedRecordingId: null,
      });
      try {
        const saved = await window.dictationAPI.saveRecording(result.payload);
        await refreshRecordings();
        await transcribeRecording(saved.recording.id);
      } catch (err) {
        const msg = formatError(err);
        setErrorMessage(msg);
        setLiveState('error');
        setWidget({ mode: 'error', message: msg, startedAtMs: null, failedRecordingId: null });
      }
    },
    [refreshRecordings, setWidget, showToast, transcribeRecording]
  );

  const handleHotkeyTransition = useCallback(
    async (next: HotkeyStatus) => {
      const prev = prevHotkeyStateRef.current;
      prevHotkeyStateRef.current = next.state;

      if (next.state === 'error') {
        const msg = next.errorMessage ?? 'Hotkey listener error.';
        setErrorMessage(msg);
        setLiveState('error');
        setWidget({ mode: 'error', message: msg, startedAtMs: null, failedRecordingId: null });
        return;
      }

      const recorder = recorderRef.current;
      if (!recorder) return;

      if (prev !== 'holding' && next.state === 'holding') {
        setErrorMessage(null);
        const now = Date.now();
        try {
          await recorder.start(settingsRef.current.microphoneDeviceId, (autoResult) => {
            recordStartedAtRef.current = null;
            void persistAndTranscribe(autoResult);
          });
          recordStartedAtRef.current = now;
          setMicReady(true);
          setMicLabel(recorder.getMicLabel() ?? 'Default microphone');
          setLiveState('listening');
          setWidget({
            mode: 'listening',
            message: `Release ${HOTKEY_LABELS[next.hotkey]}`,
            startedAtMs: now,
            failedRecordingId: null,
          });
        } catch (err) {
          const msg = formatError(err);
          setMicReady(false);
          setErrorMessage(msg);
          setLiveState('error');
          setWidget({ mode: 'error', message: msg, startedAtMs: null, failedRecordingId: null });
        }
      } else if (prev === 'holding' && next.state === 'idle') {
        recordStartedAtRef.current = null;
        try {
          const result = await recorder.stop();
          await persistAndTranscribe(result);
        } catch (err) {
          const msg = formatError(err);
          setErrorMessage(msg);
          setLiveState('error');
          setWidget({ mode: 'error', message: msg, startedAtMs: null, failedRecordingId: null });
        }
      }
    },
    [persistAndTranscribe, setWidget]
  );

  useEffect(() => {
    recorderRef.current = new AudioRecorder();
    const api = window.dictationAPI;
    if (!api) return;

    let active = true;
    void api.getPaperDocument().then((doc) => {
      if (active && doc.pages.length > 0) {
        const initState = createUndoRedoState(doc.pages);
        setNotebook(initState);
        notebookRef.current = initState;
        setActivePageId(doc.activePageId);
        activePageIdRef.current = doc.activePageId;
      }
    });
    void api.getSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      settingsRef.current = loaded;
      document.documentElement.dataset.theme = loaded.theme;
      setDictionaryDraft(loaded.personalDictionary.join('\n'));
      void initMic(loaded.microphoneDeviceId);
    });
    void api.getByokConfig().then((cfg) => {
      if (!active) return;
      setByok(cfg);
      setByokSttProvider(cfg.sttProvider);
      setByokSttModel(cfg.sttModel);
      setByokLlmProvider(cfg.llmProvider);
      setByokLlmModel(cfg.llmModel);
    });
    void refreshRecordings();
    void refreshHistory();
    void checkBackend();
    void api.getHotkeyStatus().then((initial) => {
      if (active) prevHotkeyStateRef.current = initial.state;
    });

    const unsubHotkey = api.onHotkeyStatus((next) => {
      if (active) void handleHotkeyTransition(next);
    });
    const unsubSettings = api.onSettingsChanged((next) => {
      if (active) {
        setSettings(next);
        settingsRef.current = next;
        setDictionaryDraft(next.personalDictionary.join('\n'));
      }
    });
    const unsubHistory = api.onHistoryChanged((items) => {
      if (active) setHistory(items);
    });
    const unsubRetry = api.onWidgetRetryRecording((recordingId) => {
      if (active) void transcribeRecording(recordingId);
    });

    return () => {
      active = false;
      unsubHotkey();
      unsubSettings();
      unsubHistory();
      unsubRetry();
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      recorderRef.current?.releaseMic();
    };
  }, [
    checkBackend,
    handleHotkeyTransition,
    initMic,
    refreshHistory,
    refreshRecordings,
    transcribeRecording,
  ]);

  useEffect(() => {
    if (liveState !== 'listening' || recordStartedAtRef.current === null) {
      setElapsedMs(0);
      return;
    }
    const started = recordStartedAtRef.current;
    const tick = () => setElapsedMs(Math.max(0, Date.now() - started));
    tick();
    const timer = window.setInterval(tick, 60);
    return () => window.clearInterval(timer);
  }, [liveState]);

  const removeBlockWithUndo = (id: string) => {
    const pageId = activePageIdRef.current;
    const currentPage = notebookRef.current.present.find((p) => p.id === pageId);
    if (!currentPage) return;
    const idx = currentPage.blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    const removed = currentPage.blocks[idx];
    const recId = recordingByBlockId[id];

    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (undoItem?.recordingId) {
      void window.dictationAPI?.deleteRecording(undoItem.recordingId).then(refreshRecordings);
    }

    updateActiveBlocks((curr) => curr.filter((b) => b.id !== id));
    setUndoItem({ pageId, index: idx, block: removed, recordingId: recId });

    undoTimerRef.current = window.setTimeout(() => {
      if (recId) {
        void window.dictationAPI?.deleteRecording(recId).then(refreshRecordings);
      }
      setUndoItem((curr) => (curr?.block.id === removed.id ? null : curr));
      undoTimerRef.current = null;
    }, 5000);
  };

  const handleUndoRemove = () => {
    if (!undoItem) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { pageId, index, block, recordingId } = undoItem;
    const nextPages = notebookRef.current.present.map((p) => {
      if (p.id !== pageId) return p;
      const copy = [...p.blocks];
      copy.splice(Math.min(index, copy.length), 0, block);
      return { ...p, blocks: copy, updatedAtMs: Date.now() };
    });
    if (recordingId) {
      setRecordingByBlockId((prev) => ({ ...prev, [block.id]: recordingId }));
    }
    commitPages(nextPages, pageId);
    setUndoItem(null);
    showToast('Restored');
  };

  const commitDraftLine = () => {
    const trimmed = draftLine.trim();
    if (!trimmed) return;
    appendBlock({
      id: makeBlockId('txt'),
      kind: 'text',
      text: trimmed,
      createdAtMs: Date.now(),
    });
    setDraftLine('');
  };

  const handleCopy = async (key: string, text: string) => {
    await window.dictationAPI?.copyText(text);
    setCopiedKey(key);
    showToast('Copied');
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1400);
  };

  const handleExportMarkdown = async () => {
    setDownloadMenuOpen(false);
    setExportMenuOpen(false);
    setSettingsDownloadOpen(false);
    const md = paperBlocksToMarkdown(blocks);
    if (!md) {
      showToast('Page is empty');
      return;
    }
    const title = safeFileName(activePage?.title ?? 'paper-page');
    const res = await window.dictationAPI?.exportMarkdown(title, md);
    if (res?.saved) showToast('Exported .md');
  };

  const handleExportPdf = async () => {
    setDownloadMenuOpen(false);
    setExportMenuOpen(false);
    setSettingsDownloadOpen(false);
    if (blocks.length === 0) {
      showToast('Page is empty');
      return;
    }
    try {
      const title = safeFileName(activePage?.title ?? 'paper-page');
      const html = buildPaperPdfHtml(blocks);
      const res = await window.dictationAPI?.exportPdf(title, html);
      if (res?.saved) showToast('Exported .pdf');
    } catch (err) {
      showToast(formatError(err));
    }
  };

  const handleSaveDictionary = async () => {
    const terms = dictionaryDraft
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    await saveSettingsPatch({ personalDictionary: terms });
    showToast(`Saved ${terms.length} term${terms.length === 1 ? '' : 's'}`);
  };

  const handleResetSettings = async () => {
    await saveSettingsPatch({ ...DEFAULT_SETTINGS, personalDictionary: [] });
    setDictionaryDraft('');
    showToast('Settings reset');
  };

  const applyByokConfig = (cfg: ByokPublicConfig) => {
    setByok(cfg);
    setByokSttProvider(cfg.sttProvider);
    setByokSttModel(cfg.sttModel);
    setByokLlmProvider(cfg.llmProvider);
    setByokLlmModel(cfg.llmModel);
    setByokSttKeyDraft('');
    setByokLlmKeyDraft('');
  };

  const handleSaveByok = async () => {
    setByokError(null);
    setByokMessage(null);
    try {
      const updated = await window.dictationAPI?.saveByokConfig({
        sttProvider: byokSttProvider,
        sttModel: byokSttModel,
        sttApiKey: byokSttKeyDraft.trim().length > 0 ? byokSttKeyDraft.trim() : undefined,
        llmProvider: byokLlmProvider,
        llmModel: byokLlmModel,
        llmApiKey: byokLlmKeyDraft.trim().length > 0 ? byokLlmKeyDraft.trim() : undefined,
      });
      if (updated) {
        applyByokConfig(updated);
        setByokMessage('Saved locally (encrypted).');
        showToast('API settings saved');
        await checkBackend();
      }
    } catch (err) {
      setByokError(formatError(err));
    }
  };

  const handleClearByok = async () => {
    setByokError(null);
    setByokMessage(null);
    try {
      const updated = await window.dictationAPI?.clearByokKeys();
      if (updated) {
        applyByokConfig(updated);
        setByokMessage('API keys cleared.');
        showToast('API keys cleared');
      }
    } catch (err) {
      setByokError(formatError(err));
    }
  };

  const openHistoryOnPage = (item: HistoryItem) => {
    if (item.type === 'diagram' && item.diagram) {
      appendBlock({
        id: makeBlockId('diag'),
        kind: 'diagram',
        diagram: item.diagram,
        rawTranscript: item.rawTranscript,
        createdAtMs: Date.now(),
      });
    } else if (item.type === 'table' && item.table) {
      appendBlock({
        id: makeBlockId('tbl'),
        kind: 'table',
        table: item.table,
        rawTranscript: item.rawTranscript,
        createdAtMs: Date.now(),
      });
    } else {
      appendBlock({
        id: makeBlockId('txt'),
        kind: 'text',
        text: item.content,
        rawTranscript: item.rawTranscript,
        createdAtMs: Date.now(),
      });
    }
  };

  const hotkeyLabel = HOTKEY_LABELS[settings.hotkey] ?? HOTKEY_LABELS[DEFAULT_HOTKEY];
  const timings = lastResult?.timings;

  return (
    <div className="app-shell">
      {/* Main writing pane */}
      <div className="main-pane">
        {/* Top bar matching reference mockup */}
        <header className="topbar">
          <div className="topbar-left">
            <div className="page-dropdown-wrap" ref={pageMenuRef}>
              {editingPageId === activePage?.id ? (
                <input
                  type="text"
                  className="topbar-rename-input"
                  value={activePage.title}
                  autoFocus
                  onChange={(e) => renamePage(activePage.id, e.target.value)}
                  onBlur={() => setEditingPageId(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') setEditingPageId(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="topbar-page-btn"
                  onClick={() => setPageMenuOpen((o) => !o)}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
                    <path d="M14 3v6h6" />
                  </svg>
                  <span>{activePage?.title ?? 'Page 1'}</span>
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>
              )}

              {pageMenuOpen && (
                <div className="topbar-menu" role="menu">
                  {pages.map((p) => (
                    <div
                      key={p.id}
                      className={`topbar-menu-row ${p.id === activePageId ? 'topbar-menu-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="topbar-menu-item"
                        onClick={() => {
                          setActivePageId(p.id);
                          activePageIdRef.current = p.id;
                          saveNotebookToDisk(pages, p.id);
                          setPageMenuOpen(false);
                        }}
                      >
                        {p.title}
                      </button>
                      <button
                        type="button"
                        className="topbar-menu-mini"
                        title="Rename page"
                        onClick={() => {
                          setActivePageId(p.id);
                          activePageIdRef.current = p.id;
                          setEditingPageId(p.id);
                          setPageMenuOpen(false);
                        }}
                      >
                        ✎
                      </button>
                      {pages.length > 1 && (
                        <button
                          type="button"
                          className="topbar-menu-mini topbar-menu-del"
                          title="Delete page"
                          onClick={() => deletePage(p.id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="topbar-menu-sep" />
                  <button
                    type="button"
                    className="topbar-menu-item topbar-menu-add"
                    onClick={createNewPage}
                  >
                    + New page
                  </button>
                </div>
              )}
            </div>

            <div className="undo-redo-group">
              <button
                type="button"
                className="topbar-icon-btn"
                title="Undo (Ctrl+Z)"
                disabled={!canUndo}
                onClick={handleUndo}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 14L4 9l5-5" />
                  <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                </svg>
              </button>
              <button
                type="button"
                className="topbar-icon-btn"
                title="Redo (Ctrl+Y)"
                disabled={!canRedo}
                onClick={handleRedo}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 14l5-5-5-5" />
                  <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
                </svg>
              </button>
            </div>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="theme-switch-btn"
              title={`Switch to ${settings.theme === 'day' ? 'night' : 'day'} mode`}
              aria-label="Toggle day and night mode"
              onClick={() =>
                void saveSettingsPatch({
                  theme: settings.theme === 'day' ? 'night' : 'day',
                })
              }
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                {settings.theme === 'day' ? (
                  <>
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                  </>
                ) : (
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                )}
              </svg>
              <span className={`pill-switch ${settings.theme === 'night' ? 'pill-switch-on' : ''}`}>
                <span className="pill-switch-knob" />
              </span>
            </button>

            <div className="export-dropdown-wrap" ref={exportMenuRef}>
              <button
                type="button"
                className="topbar-export-btn"
                onClick={() => setExportMenuOpen((o) => !o)}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v12" />
                  <path d="M7 10l5 5 5-5" />
                  <path d="M5 20h14" />
                </svg>
                <span>Export</span>
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              {exportMenuOpen && (
                <div className="topbar-menu topbar-menu-right" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-menu-item"
                    onClick={() => void handleExportMarkdown()}
                  >
                    Markdown (.md)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="topbar-menu-item"
                    onClick={() => void handleExportPdf()}
                  >
                    PDF (.pdf)
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable paper canvas */}
        <div
          className="paper-scroll"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              draftInputRef.current?.focus();
            }
          }}
        >
          <div className="paper-margin-rule" aria-hidden="true" />
          <main className="paper-canvas">
            {blocks.length === 0 && (
              <div className="paper-empty-hint">
                Hold <kbd>{hotkeyLabel}</kbd> to dictate, or start typing your plan below.
                <br />
                <span>
                  Say &ldquo;Make a table of…&rdquo; or &ldquo;Draw a flow diagram of…&rdquo; to
                  sketch it on paper.
                </span>
              </div>
            )}

            {blocks.map((block, idx) => {
              const isEarlier = idx < blocks.length - 1;
              const animateIn = freshBlockIds.has(block.id);
              const showDivider =
                idx > 0 && (block.kind === 'table' || block.kind === 'diagram');

              return (
                <Fragment key={block.id}>
                  {showDivider && (
                    <div className="section-diamond-divider" aria-hidden="true">
                      <span className="diamond-line" />
                      <span className="diamond-mark" />
                      <span className="diamond-line" />
                    </div>
                  )}

                  {block.kind === 'text' && (
                    <AutoGrowTextBlock
                      text={block.text}
                      muted={isEarlier}
                      onChange={(nextText) =>
                        updateActiveBlocks((curr) =>
                          curr.map((b) =>
                            b.id === block.id && b.kind === 'text' ? { ...b, text: nextText } : b
                          )
                        )
                      }
                      onRemove={() => removeBlockWithUndo(block.id)}
                    />
                  )}

                  {block.kind === 'table' && (
                    <TablePaperPage
                      table={block.table}
                      rawTranscript={block.rawTranscript}
                      recordingId={recordingByBlockId[block.id] ?? null}
                      animateIn={animateIn}
                      onChange={(nextTable: TableData) =>
                        updateActiveBlocks((curr) =>
                          curr.map((b) =>
                            b.id === block.id && b.kind === 'table'
                              ? { ...b, table: nextTable }
                              : b
                          )
                        )
                      }
                      onPaste={async () => {
                        if (!window.dictationAPI) return;
                        const recId = recordingByBlockId[block.id] ?? null;
                        const res = await window.dictationAPI.pasteTable(block.table, recId);
                        setLastPaste(res);
                        if (res.ok) {
                          if (recId) {
                            setRecordingByBlockId((prev) => {
                              const n = { ...prev };
                              delete n[block.id];
                              return n;
                            });
                            await refreshRecordings();
                          }
                          showToast(`Table pasted (${res.timings.pasteTotalMs} ms)`);
                        } else {
                          setErrorMessage(res.error ?? 'Paste failed.');
                        }
                      }}
                      onRetry={
                        recordingByBlockId[block.id]
                          ? async () => {
                              await transcribeRecording(
                                recordingByBlockId[block.id],
                                block.id
                              );
                            }
                          : undefined
                      }
                      onRemove={async () => removeBlockWithUndo(block.id)}
                    />
                  )}

                  {block.kind === 'diagram' && (
                    <DiagramPaperPage
                      diagram={block.diagram}
                      rawTranscript={block.rawTranscript}
                      recordingId={recordingByBlockId[block.id] ?? null}
                      animateIn={animateIn}
                      onChange={(nextDiagram: DiagramData) =>
                        updateActiveBlocks((curr) =>
                          curr.map((b) =>
                            b.id === block.id && b.kind === 'diagram'
                              ? { ...b, diagram: nextDiagram }
                              : b
                          )
                        )
                      }
                      onPaste={async (mode, pngBytes) => {
                        if (!window.dictationAPI) return;
                        const recId = recordingByBlockId[block.id] ?? null;
                        const res = await window.dictationAPI.pasteDiagram({
                          diagram: block.diagram,
                          pngBytes,
                          mode,
                          recordingId: recId,
                        });
                        setLastPaste(res);
                        if (res.ok) {
                          if (recId) {
                            setRecordingByBlockId((prev) => {
                              const n = { ...prev };
                              delete n[block.id];
                              return n;
                            });
                            await refreshRecordings();
                          }
                          showToast(mode === 'image' ? 'Diagram pasted' : 'Mermaid pasted');
                        } else {
                          setErrorMessage(res.error ?? 'Paste failed.');
                        }
                      }}
                      onRetry={
                        recordingByBlockId[block.id]
                          ? async () => {
                              await transcribeRecording(
                                recordingByBlockId[block.id],
                                block.id
                              );
                            }
                          : undefined
                      }
                      onRemove={async () => removeBlockWithUndo(block.id)}
                    />
                  )}
                </Fragment>
              );
            })}

            <div className="paper-cursor-row">
              <span
                className={`typewriter-ibeam ${liveState === 'listening' ? 'ibeam-active' : ''}`}
                aria-hidden="true"
              />
              <input
                ref={draftInputRef}
                type="text"
                className="paper-draft-input"
                value={draftLine}
                onChange={(e) => setDraftLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitDraftLine();
                  }
                }}
                placeholder={
                  liveState === 'listening'
                    ? `listening… ${(elapsedMs / 1000).toFixed(1)}s`
                    : liveState === 'processing'
                      ? 'writing…'
                      : ''
                }
                aria-label="Write on paper page"
              />
            </div>

            <div ref={bottomRef} className="paper-bottom-pad" />
          </main>
        </div>

        {(liveState !== 'idle' || errorMessage) && (
          <div className={`canvas-status-pill espresso-${liveState}`}>
            <span className="espresso-dot" />
            <span className="espresso-label">
              {liveState === 'listening'
                ? `listening · ${(elapsedMs / 1000).toFixed(1)}s`
                : liveState === 'processing'
                  ? 'writing…'
                  : errorMessage ?? 'error'}
            </span>
            {liveState === 'error' && failedRecordingId && (
              <button
                type="button"
                className="espresso-btn"
                onClick={() => void transcribeRecording(failedRecordingId)}
              >
                retry
              </button>
            )}
            {liveState === 'error' && (
              <button
                type="button"
                className="espresso-btn"
                onClick={() => {
                  setErrorMessage(null);
                  setLiveState('idle');
                }}
              >
                ×
              </button>
            )}
          </div>
        )}

        {undoItem ? (
          <div className="paper-toast paper-toast-undo" role="status">
            <span>Removed {undoItem.block.kind}</span>
            <button type="button" className="toast-undo-btn" onClick={handleUndoRemove}>
              Undo
            </button>
          </div>
        ) : (
          toast && <div className="paper-toast">{toast}</div>
        )}

        {/* Bottom floating dock: New Page · Copy · Download▾ | History · Settings */}
        <nav className="floating-dock" aria-label="Paper page tools">
          <button
            type="button"
            className="dock-btn"
            title="New blank page"
            onClick={createNewPage}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
              <path d="M14 3v6h6" />
            </svg>
          </button>

          <button
            type="button"
            className="dock-btn"
            title="Copy page as Markdown"
            onClick={() => {
              setDownloadMenuOpen(false);
              void handleCopy('page', paperBlocksToMarkdown(blocks));
            }}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="10" height="10" rx="2" />
              <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
            </svg>
          </button>

          <div className="dock-split" ref={downloadSplitRef}>
            <button
              type="button"
              className="dock-btn dock-split-main"
              title="Download as Markdown (.md)"
              onClick={() => void handleExportMarkdown()}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v12" />
                <path d="M7 10l5 5 5-5" />
                <path d="M5 20h14" />
              </svg>
            </button>
            <button
              type="button"
              className={`dock-btn dock-split-arrow ${downloadMenuOpen ? 'dock-btn-active' : ''}`}
              title="Choose download format"
              aria-haspopup="menu"
              aria-expanded={downloadMenuOpen}
              onClick={() => setDownloadMenuOpen((open) => !open)}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>

            {downloadMenuOpen && (
              <div className="dock-dropdown" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="dock-dropdown-item"
                  onClick={() => void handleExportMarkdown()}
                >
                  Markdown (.md)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="dock-dropdown-item"
                  onClick={() => void handleExportPdf()}
                >
                  PDF (.pdf)
                </button>
              </div>
            )}
          </div>

          <span className="dock-divider" aria-hidden="true" />

          <button
            type="button"
            className={`dock-btn ${sidebar === 'history' ? 'dock-btn-active' : ''}`}
            title="Recent dictations (History)"
            onClick={() => {
              setDownloadMenuOpen(false);
              setSidebar((s) => (s === 'history' ? 'none' : 'history'));
            }}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7.5v4.5l3 2" />
            </svg>
          </button>

          <button
            type="button"
            className={`dock-btn ${sidebar === 'settings' ? 'dock-btn-active' : ''}`}
            title="Settings"
            onClick={() => {
              setDownloadMenuOpen(false);
              setSidebar((s) => (s === 'settings' ? 'none' : 'settings'));
            }}
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <line x1="4" y1="7" x2="20" y2="7" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17" x2="20" y2="17" />
              <circle cx="9" cy="7" r="2" fill="var(--dock-bg)" />
              <circle cx="15" cy="12" r="2" fill="var(--dock-bg)" />
              <circle cx="10" cy="17" r="2" fill="var(--dock-bg)" />
            </svg>
          </button>
        </nav>
      </div>

      {/* Clearly separated right-hand docked sidebar (no dimming backdrop) */}
      {sidebar === 'history' && (
        <aside className="sidebar-pane" aria-label="Dictation history">
          <div className="sidebar-header">
            <div className="sidebar-title-row">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="8.5" />
                <path d="M12 7.5v4.5l3 2" />
              </svg>
              <h2>History ({history.length})</h2>
            </div>
            <div className="sidebar-header-actions">
              {history.length > 0 &&
                (confirmClearHistory ? (
                  <button
                    type="button"
                    className="sidebar-pill-btn sidebar-pill-danger"
                    onClick={() => {
                      void window.dictationAPI?.clearHistory().then(() => {
                        setConfirmClearHistory(false);
                      });
                    }}
                    onBlur={() => setConfirmClearHistory(false)}
                  >
                    Confirm
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sidebar-pill-btn"
                    onClick={() => setConfirmClearHistory(true)}
                  >
                    Clear All
                  </button>
                ))}
              <button
                type="button"
                className="sidebar-close-btn"
                onClick={() => setSidebar('none')}
                aria-label="Close history"
              >
                ×
              </button>
            </div>
          </div>

          <div className="sidebar-body">
            <div className="sidebar-search-wrap">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                type="search"
                className="sidebar-search-input"
                value={historyQuery}
                onChange={(e) => {
                  setHistoryQuery(e.target.value);
                  setHistoryLimit(6);
                }}
                placeholder="Search history..."
                aria-label="Search dictation history"
              />
            </div>

            {history.length === 0 ? (
              <p className="sidebar-empty">No recent dictations yet. Everything stays on this PC.</p>
            ) : filteredHistory.length === 0 ? (
              <p className="sidebar-empty">No matches for &ldquo;{historyQuery}&rdquo;.</p>
            ) : (
              <>
                <ul className="history-card-list">
                  {visibleHistory.map((item) => (
                    <li key={item.id} className="history-card">
                      <div className="history-card-top">
                        <span className="history-card-meta">
                          {item.type.toUpperCase()} &bull; {formatTime(item.createdAtMs)}
                        </span>
                        <div className="history-card-actions">
                          <button type="button" onClick={() => openHistoryOnPage(item)}>
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedHistoryId((p) => (p === item.id ? null : item.id))
                            }
                          >
                            {expandedHistoryId === item.id ? 'Hide' : 'Raw'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.id, item.content)}
                          >
                            {copiedKey === item.id ? '✓' : 'Copy'}
                          </button>
                          <button
                            type="button"
                            className="history-card-del"
                            onClick={() => void window.dictationAPI?.deleteHistoryItem(item.id)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      <p className="history-card-text">{item.content}</p>
                      {expandedHistoryId === item.id && (
                        <p className="history-card-raw">{item.rawTranscript}</p>
                      )}
                    </li>
                  ))}
                </ul>

                {filteredHistory.length > visibleHistory.length && (
                  <button
                    type="button"
                    className="load-more-btn"
                    onClick={() => setHistoryLimit((n) => n + 10)}
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                    <span>Load More ({filteredHistory.length - visibleHistory.length})</span>
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {sidebar === 'settings' && (
        <aside className="sidebar-pane" aria-label="Settings">
          <div className="sidebar-header">
            <div className="sidebar-title-row">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <h2>Settings</h2>
            </div>
            <button
              type="button"
              className="sidebar-close-btn"
              onClick={() => setSidebar('none')}
              aria-label="Close settings"
            >
              ×
            </button>
          </div>

          <div className="sidebar-body">
            <div className="settings-tabs" role="tablist">
              {(['general', 'dictionary', 'advanced'] as SettingsTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={settingsTab === tab}
                  className={`settings-tab ${settingsTab === tab ? 'settings-tab-active' : ''}`}
                  onClick={() => setSettingsTab(tab)}
                >
                  {tab === 'general' ? 'General' : tab === 'dictionary' ? 'Dictionary' : 'Advanced'}
                </button>
              ))}
            </div>

            {settingsTab === 'general' && (
              <div className="settings-group">
                <div className="settings-field">
                  <span>Theme</span>
                  <div className="theme-swatches">
                    {(['day', 'night'] as ThemeMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={`theme-swatch swatch-${mode} ${settings.theme === mode ? 'swatch-active' : ''}`}
                        onClick={() => void saveSettingsPatch({ theme: mode })}
                      >
                        <div className="swatch-mini-lines">
                          <span />
                          <span />
                          <span />
                        </div>
                        <span className="swatch-label">{mode === 'day' ? 'Day' : 'Night'}</span>
                        {settings.theme === mode && <span className="swatch-check">✓</span>}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="settings-field">
                  <span>Hotkey</span>
                  <select
                    value={settings.hotkey}
                    onChange={(e) =>
                      void saveSettingsPatch({ hotkey: e.target.value as HotkeyId })
                    }
                  >
                    {(Object.keys(HOTKEY_LABELS) as HotkeyId[]).map((k) => (
                      <option key={k} value={k}>
                        {HOTKEY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="settings-field">
                  <span>Language</span>
                  <select
                    value={settings.language}
                    onChange={(e) =>
                      void saveSettingsPatch({ language: e.target.value as DictationLanguage })
                    }
                  >
                    {(Object.keys(LANGUAGE_LABELS) as DictationLanguage[]).map((k) => (
                      <option key={k} value={k}>
                        {LANGUAGE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="settings-field">
                  <span>Microphone</span>
                  <select
                    value={settings.microphoneDeviceId}
                    onChange={(e) =>
                      void saveSettingsPatch({ microphoneDeviceId: e.target.value })
                    }
                  >
                    <option value="">System default</option>
                    {mics.map((m, idx) => (
                      <option key={m.deviceId || idx} value={m.deviceId}>
                        {m.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="settings-field">
                  <span>Script</span>
                  <select
                    value={settings.hinglishScript}
                    onChange={(e) =>
                      void saveSettingsPatch({
                        hinglishScript: e.target.value as HinglishScript,
                      })
                    }
                  >
                    {(Object.keys(HINGLISH_SCRIPT_LABELS) as HinglishScript[]).map((k) => (
                      <option key={k} value={k}>
                        {HINGLISH_SCRIPT_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="settings-toggles">
                  <label className="settings-toggle-row">
                    <span>Auto-paste in other apps</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoPaste}
                      className={`pill-switch ${settings.autoPaste ? 'pill-switch-on' : ''}`}
                      onClick={() =>
                        void saveSettingsPatch({ autoPaste: !settings.autoPaste })
                      }
                    >
                      <span className="pill-switch-knob" />
                    </button>
                  </label>

                  <label className="settings-toggle-row">
                    <span>Keep widget visible</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.alwaysShowWidget}
                      className={`pill-switch ${settings.alwaysShowWidget ? 'pill-switch-on' : ''}`}
                      onClick={() =>
                        void saveSettingsPatch({
                          alwaysShowWidget: !settings.alwaysShowWidget,
                        })
                      }
                    >
                      <span className="pill-switch-knob" />
                    </button>
                  </label>
                </div>

                <div className="settings-quick-actions">
                  <span className="settings-section-label">Quick Actions</span>
                  <div className="quick-action-row">
                    <button
                      type="button"
                      className="quick-btn quick-btn-accent"
                      onClick={() => void handleCopy('page', paperBlocksToMarkdown(blocks))}
                    >
                      Copy All
                    </button>
                    <div className="quick-split-wrap" ref={settingsDownloadRef}>
                      <button
                        type="button"
                        className="quick-btn quick-split-main"
                        onClick={() => void handleExportMarkdown()}
                      >
                        Download
                      </button>
                      <button
                        type="button"
                        className="quick-btn quick-split-arrow"
                        aria-haspopup="menu"
                        aria-expanded={settingsDownloadOpen}
                        title="Choose download format"
                        onClick={() => setSettingsDownloadOpen((o) => !o)}
                      >
                        ▾
                      </button>
                      {settingsDownloadOpen && (
                        <div className="topbar-menu topbar-menu-right" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            className="topbar-menu-item"
                            onClick={() => void handleExportMarkdown()}
                          >
                            Markdown (.md)
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="topbar-menu-item"
                            onClick={() => void handleExportPdf()}
                          >
                            PDF (.pdf)
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="quick-btn quick-btn-full"
                    onClick={() => void handleResetSettings()}
                  >
                    ↻ Reset
                  </button>
                </div>
              </div>
            )}

            {settingsTab === 'dictionary' && (
              <div className="settings-group">
                <p className="sidebar-empty">
                  Add custom names, acronyms, or Hinglish spellings so speech-to-text spells them
                  your way.
                </p>
                <label className="settings-field">
                  <span>Terms ({settings.personalDictionary.length} / 50)</span>
                  <textarea
                    rows={8}
                    value={dictionaryDraft}
                    onChange={(e) => setDictionaryDraft(e.target.value)}
                    placeholder={'Nishant\nAarav\nGraphQL\nk8s'}
                  />
                </label>
                <button
                  type="button"
                  className="quick-btn quick-btn-accent quick-btn-full"
                  onClick={() => void handleSaveDictionary()}
                >
                  Save dictionary
                </button>
              </div>
            )}

            {settingsTab === 'advanced' && (
              <div className="settings-group">
                <div className="settings-status-box">
                  <span className="settings-section-label">Backend</span>
                  <button
                    type="button"
                    className={`status-chip ${backendStatus.ok ? 'chip-ok' : 'chip-bad'}`}
                    onClick={() => void checkBackend()}
                    title={backendStatus.detail}
                  >
                    {backendStatus.label}
                  </button>
                </div>

                <div className="settings-status-box">
                  <span className="settings-section-label">Your API Keys (BYOK)</span>
                  <p className="sidebar-empty byok-note">
                    Keys are encrypted locally with Windows DPAPI and sent only per request over
                    HTTPS. Claude &amp; Grok are LLM-only (not STT).
                  </p>
                  {!byok.encryptionAvailable && (
                    <p className="byok-error">
                      OS encryption is unavailable on this system; API keys cannot be stored.
                    </p>
                  )}

                  <div className="byok-subsection">
                    <span className="byok-subtitle">Speech-to-Text</span>
                    <label className="settings-field settings-field-compact">
                      <span>Provider</span>
                      <select
                        value={byokSttProvider}
                        onChange={(e) => {
                          const next = e.target.value as ByokSttProvider;
                          setByokSttProvider(next);
                          setByokSttModel(next === 'server' ? '' : BYOK_STT_DEFAULTS[next]);
                        }}
                      >
                        {(Object.keys(BYOK_STT_LABELS) as ByokSttProvider[]).map((p) => (
                          <option key={p} value={p}>
                            {BYOK_STT_LABELS[p]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {byokSttProvider !== 'server' && (
                      <>
                        <label className="settings-field settings-field-compact">
                          <span>
                            API Key {byok.hasSttKey ? '(saved)' : ''}
                          </span>
                          <input
                            type="password"
                            className="settings-input"
                            autoComplete="off"
                            value={byokSttKeyDraft}
                            onChange={(e) => setByokSttKeyDraft(e.target.value)}
                            placeholder={
                              byok.hasSttKey
                                ? '•••••••• (leave blank to keep)'
                                : 'Paste your STT API key'
                            }
                          />
                        </label>
                        <label className="settings-field settings-field-compact">
                          <span>Model</span>
                          <input
                            type="text"
                            className="settings-input"
                            value={byokSttModel}
                            onChange={(e) => setByokSttModel(e.target.value)}
                            placeholder={BYOK_STT_DEFAULTS[byokSttProvider]}
                          />
                        </label>
                      </>
                    )}
                  </div>

                  <div className="byok-subsection">
                    <span className="byok-subtitle">Cleanup &amp; Structure LLM</span>
                    <label className="settings-field settings-field-compact">
                      <span>Provider</span>
                      <select
                        value={byokLlmProvider}
                        onChange={(e) => {
                          const next = e.target.value as ByokLlmProvider;
                          setByokLlmProvider(next);
                          setByokLlmModel(next === 'server' ? '' : BYOK_LLM_DEFAULTS[next]);
                        }}
                      >
                        {(Object.keys(BYOK_LLM_LABELS) as ByokLlmProvider[]).map((p) => (
                          <option key={p} value={p}>
                            {BYOK_LLM_LABELS[p]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {byokLlmProvider !== 'server' && (
                      <>
                        <label className="settings-field settings-field-compact">
                          <span>
                            API Key {byok.hasLlmKey ? '(saved)' : ''}
                          </span>
                          <input
                            type="password"
                            className="settings-input"
                            autoComplete="off"
                            value={byokLlmKeyDraft}
                            onChange={(e) => setByokLlmKeyDraft(e.target.value)}
                            placeholder={
                              byok.hasLlmKey
                                ? '•••••••• (leave blank to keep)'
                                : 'Paste your LLM API key'
                            }
                          />
                        </label>
                        <label className="settings-field settings-field-compact">
                          <span>Model</span>
                          <input
                            type="text"
                            className="settings-input"
                            value={byokLlmModel}
                            onChange={(e) => setByokLlmModel(e.target.value)}
                            placeholder={BYOK_LLM_DEFAULTS[byokLlmProvider]}
                          />
                        </label>
                      </>
                    )}
                  </div>

                  <div className="quick-action-row">
                    <button
                      type="button"
                      className="quick-btn quick-btn-accent"
                      onClick={() => void handleSaveByok()}
                    >
                      Save Keys
                    </button>
                    <button
                      type="button"
                      className="quick-btn"
                      onClick={() => void handleClearByok()}
                    >
                      Clear Keys
                    </button>
                  </div>
                  {byokSttProvider !== 'server' && byokLlmProvider === 'server' && (
                    <p className="byok-error">
                      Cleanup LLM is still on Server default — pick a provider &amp; add your key
                      above to enable cleanup, tables, and flow diagrams.
                    </p>
                  )}
                  {byokMessage && <span className="byok-ok">{byokMessage}</span>}
                  {byokError && <span className="byok-error">{byokError}</span>}
                </div>

                <div className="settings-status-box">
                  <span className="settings-section-label">Microphone</span>
                  <span className="sidebar-empty">
                    {micReady ? micLabel ?? 'Ready' : 'Unavailable'}
                  </span>
                </div>

                {timings && (
                  <div className="settings-status-box">
                    <span className="settings-section-label">Last Timings</span>
                    <div className="timing-grid">
                      <span>STT: {timings.sttMs} ms</span>
                      <span>LLM: {timings.llmMs} ms</span>
                      <span>Paste: {lastPaste?.timings.pasteTotalMs ?? 0} ms</span>
                      <span>Total: {timings.roundTripMs ?? timings.backendTotalMs} ms</span>
                    </div>
                  </div>
                )}

                {recordings.length > 0 && (
                  <div className="settings-status-box">
                    <span className="settings-section-label">
                      Pending Clips ({recordings.length})
                    </span>
                    <ul className="pending-clip-list">
                      {recordings.map((rec) => (
                        <li key={rec.id} className="pending-clip-row">
                          <span>
                            {(rec.durationMs / 1000).toFixed(1)}s · {formatBytes(rec.sizeBytes)}
                          </span>
                          <div className="history-card-actions">
                            <button
                              type="button"
                              onClick={() => void transcribeRecording(rec.id)}
                            >
                              Retry
                            </button>
                            <button
                              type="button"
                              className="history-card-del"
                              onClick={() =>
                                void window.dictationAPI
                                  ?.deleteRecording(rec.id)
                                  .then(refreshRecordings)
                              }
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
