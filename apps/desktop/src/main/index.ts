import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  safeStorage,
  screen,
  session,
  Tray,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_HOTKEY,
  INITIAL_WIDGET_STATE,
  diagramToMermaid,
  tableToCsv,
  tableToHtml,
  tableToMarkdown,
  type AppSettings,
  type ByokPublicConfig,
  type DiagramData,
  type DictateClientResult,
  type DictateRequestOptions,
  type HealthResponse,
  type HistoryItem,
  type HotkeyStatus,
  type PaperBlock,
  type PaperDocument,
  type PaperPage,
  type PasteResult,
  type SaveByokInput,
  type SaveRecordingPayload,
  type SaveRecordingResult,
  type SavedRecording,
  type TableData,
  type WidgetState,
} from '@dictation/shared';
import { DictationApiClient } from './api-client';
import { AudioStore } from './audio-store';
import { ByokStore } from './byok-store';
import { HistoryStore } from './history-store';
import { HotkeyListener } from './hotkey';
import { PaperStore } from './paper-store';
import { PasteEngine } from './paste';
import { SettingsStore } from './settings-store';
import { createTrayIcon } from './tray-icon';
import {
  createElectronClipboardAdapter,
  createWindowsKeySender,
  type WindowsAutomation,
} from './windows-keys';

const isSmokeTest = process.argv.includes('--smoke-test');
const DEFAULT_BACKEND_URL =
  process.env.DICTATION_BACKEND_URL?.trim() || 'https://dictation-app-d084.onrender.com';

let mainWindow: BrowserWindow | null = null;
let widgetWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let hotkeyListener: HotkeyListener | null = null;
let audioStore: AudioStore | null = null;
let apiClient: DictationApiClient | null = null;
let pasteEngine: PasteEngine | null = null;
let windowsAutomation: WindowsAutomation | null = null;
let lastTargetHwnd: unknown = null;
let lastTargetWasSelf = false;
let settingsStore: SettingsStore | null = null;
let byokStore: ByokStore | null = null;
let historyStore: HistoryStore | null = null;
let paperStore: PaperStore | null = null;
let keySenderReady = false;
let isQuitting = false;
let widgetState: WidgetState = { ...INITIAL_WIDGET_STATE };
let widgetHideTimer: ReturnType<typeof setTimeout> | null = null;

function getAudioStore(): AudioStore {
  if (!audioStore) throw new Error('AudioStore is not initialized.');
  return audioStore;
}

function getApiClient(): DictationApiClient {
  if (!apiClient) throw new Error('DictationApiClient is not initialized.');
  return apiClient;
}

function getPasteEngine(): PasteEngine {
  if (!pasteEngine) throw new Error('PasteEngine is not initialized.');
  return pasteEngine;
}

function getSettingsStore(): SettingsStore {
  if (!settingsStore) throw new Error('SettingsStore is not initialized.');
  return settingsStore;
}

function getByokStore(): ByokStore {
  if (!byokStore) throw new Error('ByokStore is not initialized.');
  return byokStore;
}

function getHistoryStore(): HistoryStore {
  if (!historyStore) throw new Error('HistoryStore is not initialized.');
  return historyStore;
}

function getPaperStore(): PaperStore {
  if (!paperStore) throw new Error('PaperStore is not initialized.');
  return paperStore;
}

function sendStatus(status: HotkeyStatus): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hotkey:status', status);
  }
}

function broadcastHistory(items: HistoryItem[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('history:changed', items);
  }
}

function positionWidgetWindow(win: BrowserWindow): void {
  const { workArea } = screen.getPrimaryDisplay();
  const [w, h] = win.getSize();
  const x = Math.round(workArea.x + (workArea.width - w) / 2);
  const y = Math.round(workArea.y + workArea.height - h - 18);
  win.setPosition(x, y, false);
}

function syncWidgetVisibility(): void {
  if (isSmokeTest || !widgetWindow || widgetWindow.isDestroyed()) return;
  const alwaysShow = getSettingsStore().get().alwaysShowWidget;
  const shouldShow = alwaysShow || widgetState.mode !== 'idle';

  if (widgetHideTimer) {
    clearTimeout(widgetHideTimer);
    widgetHideTimer = null;
  }

  if (shouldShow) {
    positionWidgetWindow(widgetWindow);
    if (!widgetWindow.isVisible()) {
      widgetWindow.showInactive();
    }
    if (widgetState.mode === 'done') {
      widgetHideTimer = setTimeout(() => {
        if (widgetState.mode === 'done') {
          updateWidgetState({
            mode: 'idle',
            message: 'Ready',
            startedAtMs: null,
            failedRecordingId: null,
          });
        }
      }, 1800);
    }
  } else if (widgetWindow.isVisible()) {
    widgetWindow.hide();
  }
}

function updateWidgetState(patch: Partial<WidgetState>): void {
  widgetState = {
    ...widgetState,
    ...patch,
    hotkey: getSettingsStore().get().hotkey,
  };
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.webContents.send('widget:state', widgetState);
  }
  syncWidgetVisibility();
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 640,
    minHeight: 480,
    title: 'Dictation',
    autoHideMenuBar: true,
    backgroundColor: '#eae2d0',
    icon: createTrayIcon(),
    show: !isSmokeTest,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.setMenuBarVisibility(false);

  const rendererHtml = path.join(__dirname, '..', 'renderer', 'index.html');
  void win.loadFile(rendererHtml, { query: { view: 'main' } });

  // Hide to tray when closed so background dictation keeps running smoothly.
  win.on('close', (event) => {
    if (!isQuitting && !isSmokeTest) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function createWidgetWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 280,
    height: 58,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // Never steal keyboard focus from Notepad, Chrome, VS Code, or Word.
    focusable: false,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  positionWidgetWindow(win);

  const rendererHtml = path.join(__dirname, '..', 'renderer', 'index.html');
  void win.loadFile(rendererHtml, { query: { view: 'widget' } });

  win.on('closed', () => {
    widgetWindow = null;
  });

  return win;
}

function createTray(): void {
  if (isSmokeTest || tray) return;
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Dictation — running in background');

  const rebuildMenu = () => {
    const alwaysShow = getSettingsStore().get().alwaysShowWidget;
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Settings & History', click: showMainWindow },
        {
          label: alwaysShow ? 'Hide Widget When Idle' : 'Keep Widget Visible',
          click: () => {
            void getSettingsStore()
              .update({ alwaysShowWidget: !alwaysShow })
              .then((updated) => {
                mainWindow?.webContents.send('settings:changed', updated);
                syncWidgetVisibility();
                rebuildMenu();
              });
          },
        },
        { type: 'separator' },
        {
          label: 'Quit Dictation',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
  };

  rebuildMenu();
  tray.on('click', showMainWindow);
}

function registerIpcHandlers(): void {
  ipcMain.handle('hotkey:get-status', (): HotkeyStatus => {
    if (!hotkeyListener) {
      return {
        state: 'error',
        hotkey: getSettingsStore().get().hotkey ?? DEFAULT_HOTKEY,
        pressedAtMs: null,
        lastDurationMs: null,
        pressCount: 0,
        releaseCount: 0,
        errorMessage: 'Hotkey listener is not initialized.',
        events: [],
      };
    }
    return hotkeyListener.getStatus();
  });

  ipcMain.handle('settings:get', (): AppSettings => getSettingsStore().get());

  ipcMain.handle('byok:get', (): ByokPublicConfig => getByokStore().getPublicConfig());

  ipcMain.handle(
    'byok:save',
    async (_event, input: SaveByokInput): Promise<ByokPublicConfig> => {
      return getByokStore().save(input);
    }
  );

  ipcMain.handle('byok:clear', async (): Promise<ByokPublicConfig> => {
    return getByokStore().clearKeys();
  });

  ipcMain.handle(
    'settings:update',
    async (_event, patch: Partial<AppSettings>): Promise<AppSettings> => {
      const prev = getSettingsStore().get();
      const updated = await getSettingsStore().update(patch);

      if (updated.hotkey !== prev.hotkey && hotkeyListener) {
        hotkeyListener.setHotkey(updated.hotkey);
      }
      widgetState = { ...widgetState, hotkey: updated.hotkey };
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.webContents.send('widget:state', widgetState);
        if (updated.theme !== prev.theme) {
          widgetWindow.webContents.send('settings:changed', updated);
        }
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('settings:changed', updated);
      }
      syncWidgetVisibility();
      return updated;
    }
  );

  ipcMain.handle('history:list', async (): Promise<HistoryItem[]> => {
    return getHistoryStore().list();
  });

  ipcMain.handle('history:delete', async (_event, id: string): Promise<boolean> => {
    const deleted = await getHistoryStore().delete(id);
    if (deleted) {
      broadcastHistory(await getHistoryStore().list());
    }
    return deleted;
  });

  ipcMain.handle('history:clear', async (): Promise<number> => {
    const count = await getHistoryStore().clear();
    broadcastHistory([]);
    console.info(`[history] cleared count=${count}`);
    return count;
  });

  ipcMain.handle('paper:get', async (): Promise<PaperDocument> => {
    return getPaperStore().init();
  });

  ipcMain.handle('paper:save', async (_event, blocks: PaperBlock[]): Promise<PaperDocument> => {
    return getPaperStore().save(blocks);
  });

  ipcMain.handle(
    'paper:save-notebook',
    async (
      _event,
      payload: { pages: PaperPage[]; activePageId: string }
    ): Promise<PaperDocument> => {
      return getPaperStore().saveNotebook(payload);
    }
  );

  ipcMain.handle('paper:clear', async (): Promise<PaperDocument> => {
    return getPaperStore().clear();
  });

  ipcMain.handle(
    'export:markdown',
    async (_event, payload: { title: string; markdown: string }): Promise<{ saved: boolean; filePath?: string }> => {
      const safeName =
        (payload.title || 'paper-page')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'paper-page';
      const result = await dialog.showSaveDialog({
        title: 'Export Page as Markdown',
        defaultPath: `${safeName}.md`,
        filters: [{ name: 'Markdown File', extensions: ['md'] }],
      });
      if (result.canceled || !result.filePath) return { saved: false };
      await fs.writeFile(result.filePath, payload.markdown, 'utf8');
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    'export:pdf',
    async (
      _event,
      payload: { title: string; html: string }
    ): Promise<{ saved: boolean; filePath?: string }> => {
      const safeName =
        (payload.title || 'paper-page')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'paper-page';
      const result = await dialog.showSaveDialog({
        title: 'Export Page as PDF',
        defaultPath: `${safeName}.pdf`,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });
      if (result.canceled || !result.filePath) return { saved: false };

      const pdfWin = new BrowserWindow({
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          javascript: false,
        },
      });
      try {
        await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(payload.html)}`);
        const pdfBytes = await pdfWin.webContents.printToPDF({
          printBackground: true,
          preferCSSPageSize: true,
          pageSize: 'A4',
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
        });
        await fs.writeFile(result.filePath, pdfBytes);
        return { saved: true, filePath: result.filePath };
      } finally {
        if (!pdfWin.isDestroyed()) {
          pdfWin.destroy();
        }
      }
    }
  );

  ipcMain.handle('paste:to-target', async (_event, text: string): Promise<PasteResult> => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.hide();
    }
    if (windowsAutomation && lastTargetHwnd && !lastTargetWasSelf) {
      windowsAutomation.setForegroundWindow(lastTargetHwnd);
    }
    await new Promise((resolve) => setTimeout(resolve, 110));
    return getPasteEngine().pasteText(text);
  });

  ipcMain.handle('widget:get-state', (): WidgetState => widgetState);

  ipcMain.handle('widget:set-state', (_event, patch: Partial<WidgetState>): void => {
    updateWidgetState(patch);
  });

  ipcMain.handle('widget:retry', (): void => {
    if (widgetState.failedRecordingId && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('widget:retry-recording', widgetState.failedRecordingId);
    }
  });

  ipcMain.handle('widget:dismiss', (): void => {
    updateWidgetState({
      mode: 'idle',
      message: 'Ready',
      startedAtMs: null,
      failedRecordingId: null,
    });
  });

  ipcMain.handle('widget:open-main', (): void => {
    showMainWindow();
  });

  ipcMain.handle('clipboard:write-text', async (_event, text: string): Promise<void> => {
    await clipboard.writeText(text);
  });

  ipcMain.handle('clipboard:write-table', async (_event, table: TableData): Promise<void> => {
    await clipboard.write([
      new ClipboardItem({
        'text/plain': tableToMarkdown(table),
        'text/html': tableToHtml(table),
      }),
    ]);
  });

  ipcMain.handle(
    'paste:table',
    async (
      _event,
      payload: { table: TableData; recordingId?: string | null }
    ): Promise<PasteResult> => {
      const markdown = tableToMarkdown(payload.table);
      const html = tableToHtml(payload.table);

      // Hide our preview window briefly & restore focus to the target app
      // so Ctrl+V lands inside Word/Notepad/Chrome/VS Code instead of our app.
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.hide();
      }
      if (windowsAutomation && lastTargetHwnd && !lastTargetWasSelf) {
        windowsAutomation.setForegroundWindow(lastTargetHwnd);
      }
      await new Promise((resolve) => setTimeout(resolve, 110));

      const pasteResult = await getPasteEngine().pasteRich({ text: markdown, html });
      const pt = pasteResult.timings;
      console.info(
        `[paste] table ok=${pasteResult.ok} rows=${payload.table.rows.length} cols=${payload.table.headers.length} totalMs=${pt.pasteTotalMs}`
      );

      if (pasteResult.ok && payload.recordingId) {
        const deleted = await getAudioStore().delete(payload.recordingId);
        if (deleted) {
          console.info(`[audio] deleted_after_table_paste id=${payload.recordingId}`);
        }
      }

      if (pasteResult.ok) {
        updateWidgetState({
          mode: 'done',
          message: `Table pasted (${payload.table.rows.length} rows)`,
          startedAtMs: null,
          failedRecordingId: null,
        });
      } else {
        showMainWindow();
      }

      return pasteResult;
    }
  );

  ipcMain.handle(
    'export:table-csv',
    async (_event, table: TableData): Promise<{ saved: boolean; filePath?: string }> => {
      const safeName =
        (table.title || 'table')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'table';
      const result = await dialog.showSaveDialog({
        title: 'Export Table as CSV',
        defaultPath: `${safeName}.csv`,
        filters: [{ name: 'CSV File', extensions: ['csv'] }],
      });
      if (result.canceled || !result.filePath) {
        return { saved: false };
      }
      await fs.writeFile(result.filePath, tableToCsv(table), 'utf8');
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    'clipboard:write-diagram',
    async (_event, payload: { diagram: DiagramData; pngBytes?: Uint8Array }): Promise<void> => {
      const items: Record<string, string | Blob> = {
        'text/plain': diagramToMermaid(payload.diagram),
      };
      if (payload.pngBytes && payload.pngBytes.byteLength > 0) {
        const copy = new Uint8Array(payload.pngBytes.byteLength);
        copy.set(payload.pngBytes);
        items['image/png'] = new Blob([copy], { type: 'image/png' });
      }
      await clipboard.write([new ClipboardItem(items)]);
    }
  );

  ipcMain.handle(
    'paste:diagram',
    async (
      _event,
      payload: {
        diagram: DiagramData;
        pngBytes?: Uint8Array;
        mode: 'image' | 'mermaid';
        recordingId?: string | null;
      }
    ): Promise<PasteResult> => {
      const mermaid = diagramToMermaid(payload.diagram);

      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.hide();
      }
      if (windowsAutomation && lastTargetHwnd && !lastTargetWasSelf) {
        windowsAutomation.setForegroundWindow(lastTargetHwnd);
      }
      await new Promise((resolve) => setTimeout(resolve, 110));

      const pasteResult =
        payload.mode === 'image' && payload.pngBytes && payload.pngBytes.byteLength > 0
          ? await getPasteEngine().pasteRich({
              text: mermaid,
              pngBytes: payload.pngBytes,
            })
          : await getPasteEngine().pasteText(mermaid);

      console.info(
        `[paste] diagram mode=${payload.mode} ok=${pasteResult.ok} nodes=${payload.diagram.nodes.length} totalMs=${pasteResult.timings.pasteTotalMs}`
      );

      if (pasteResult.ok && payload.recordingId) {
        const deleted = await getAudioStore().delete(payload.recordingId);
        if (deleted) {
          console.info(`[audio] deleted_after_diagram_paste id=${payload.recordingId}`);
        }
      }

      if (pasteResult.ok) {
        updateWidgetState({
          mode: 'done',
          message:
            payload.mode === 'image' ? 'Flow diagram pasted' : 'Mermaid code pasted',
          startedAtMs: null,
          failedRecordingId: null,
        });
      } else {
        showMainWindow();
      }

      return pasteResult;
    }
  );

  ipcMain.handle(
    'export:diagram-png',
    async (
      _event,
      payload: { title: string; pngBytes: Uint8Array }
    ): Promise<{ saved: boolean; filePath?: string }> => {
      const safeName =
        (payload.title || 'flow-diagram')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'flow-diagram';
      const result = await dialog.showSaveDialog({
        title: 'Export Flow Diagram as PNG',
        defaultPath: `${safeName}.png`,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      });
      if (result.canceled || !result.filePath) return { saved: false };
      await fs.writeFile(result.filePath, payload.pngBytes);
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    'export:diagram-mmd',
    async (_event, diagram: DiagramData): Promise<{ saved: boolean; filePath?: string }> => {
      const safeName =
        (diagram.title || 'flow-diagram')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'flow-diagram';
      const result = await dialog.showSaveDialog({
        title: 'Export Flow Diagram as Mermaid',
        defaultPath: `${safeName}.mmd`,
        filters: [{ name: 'Mermaid File', extensions: ['mmd', 'md'] }],
      });
      if (result.canceled || !result.filePath) return { saved: false };
      await fs.writeFile(result.filePath, diagramToMermaid(diagram), 'utf8');
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle('window:show-main', (): void => {
    showMainWindow();
  });

  ipcMain.handle(
    'recording:save',
    async (_event, payload: SaveRecordingPayload): Promise<SaveRecordingResult> => {
      const result = await getAudioStore().save(payload);
      const { recording, diskWriteMs } = result;
      console.info(
        `[audio] saved id=${recording.id} mime=${recording.mimeType} bytes=${recording.sizeBytes} durationMs=${recording.durationMs} startLatencyMs=${recording.startLatencyMs ?? 'na'} stopToDataMs=${payload.stopToDataMs ?? 'na'} diskWriteMs=${diskWriteMs}`
      );
      return result;
    }
  );

  ipcMain.handle('recording:list', async (): Promise<SavedRecording[]> => {
    return getAudioStore().list();
  });

  ipcMain.handle(
    'recording:read',
    async (_event, id: string): Promise<{ bytes: Uint8Array; mimeType: string }> => {
      const { bytes, recording } = await getAudioStore().readBytes(id);
      return { bytes, mimeType: recording.mimeType };
    }
  );

  ipcMain.handle('recording:delete', async (_event, id: string): Promise<boolean> => {
    const deleted = await getAudioStore().delete(id);
    if (deleted) console.info(`[audio] deleted id=${id}`);
    return deleted;
  });

  ipcMain.handle('recording:clear', async (): Promise<number> => {
    const count = await getAudioStore().clearAll();
    console.info(`[audio] cleared count=${count}`);
    return count;
  });

  ipcMain.handle(
    'backend:health',
    async (): Promise<{ ok: boolean; health?: HealthResponse; error?: string; url: string }> => {
      const client = getApiClient();
      const res = await client.checkHealth();
      return { ...res, url: client.getBaseUrl() };
    }
  );

  ipcMain.handle('paste:text', async (_event, text: string): Promise<PasteResult> => {
    const pasteResult = await getPasteEngine().pasteText(text);
    const pt = pasteResult.timings;
    console.info(
      `[paste] ok=${pasteResult.ok} chars=${text.length} snapshotMs=${pt.snapshotMs} writeMs=${pt.writeMs} settleMs=${pt.settleMs} sendKeyMs=${pt.sendKeyMs} totalMs=${pt.pasteTotalMs} restoreDelayMs=${pt.restoreDelayMs}`
    );
    return pasteResult;
  });

  ipcMain.handle(
    'dictate:send',
    async (_event, options: DictateRequestOptions): Promise<DictateClientResult> => {
      const { bytes, recording } = await getAudioStore().readBytes(options.recordingId);
      const result = await getApiClient().dictate({
        audioBytes: bytes,
        mimeType: recording.mimeType,
        durationMs: recording.durationMs,
        options,
      });

      if (result.ok && result.response) {
        const t = result.response.timings;
        console.info(
          `[dictate] ok req=${result.response.requestId} stt=${result.response.provider}/${result.response.model} llm=${result.response.llmProvider ?? 'none'}/${result.response.llmModel ?? 'none'} cleanup=${result.response.cleanupStatus ?? 'none'} bytes=${recording.sizeBytes} audioMs=${recording.durationMs} parseMs=${t.parseMs} sttMs=${t.sttMs} sttAttempts=${t.sttAttempts} llmMs=${t.llmMs} backendMs=${t.backendTotalMs} roundTripMs=${result.roundTripMs}`
        );

        let totalMs = result.roundTripMs;

        // Tables and flow diagrams ALWAYS open on the Paper Page canvas.
        // Normal text also lands directly on the Paper Page when our window was focused.
        if (
          (result.response.type === 'table' && result.response.table) ||
          (result.response.type === 'diagram' && result.response.diagram)
        ) {
          result.keptForRetry = true;
          result.audioDeleted = false;
          showMainWindow();
        } else if (lastTargetWasSelf) {
          // User dictated right inside the Paper Page window: append there and delete audio.
          const deleted = await getAudioStore().delete(recording.id);
          result.audioDeleted = deleted;
          result.keptForRetry = !deleted;
        } else if (options.autoPaste && result.response.content.length > 0) {
          const pasteResult = await getPasteEngine().pasteText(result.response.content);
          const pt = pasteResult.timings;
          result.paste = pasteResult;
          totalMs += pt.pasteTotalMs;
          console.info(
            `[paste] ok=${pasteResult.ok} chars=${result.response.content.length} snapshotMs=${pt.snapshotMs} writeMs=${pt.writeMs} settleMs=${pt.settleMs} sendKeyMs=${pt.sendKeyMs} totalMs=${pt.pasteTotalMs} restoreDelayMs=${pt.restoreDelayMs}`
          );

          if (pasteResult.ok) {
            const deleted = await getAudioStore().delete(recording.id);
            result.audioDeleted = deleted;
            result.keptForRetry = !deleted;
            if (deleted) {
              console.info(`[audio] deleted_after_paste id=${recording.id}`);
            }
          } else {
            result.keptForRetry = true;
            result.audioDeleted = false;
          }
        }

        // Save to local history (stays strictly on this PC; never uploaded).
        if (
          result.response.content.trim().length > 0 ||
          result.response.rawTranscript.trim().length > 0
        ) {
          await getHistoryStore().add({
            type: result.response.type,
            content: result.response.content,
            rawTranscript: result.response.rawTranscript,
            table: result.response.table,
            diagram: result.response.diagram,
            durationMs: recording.durationMs,
            cleanupStatus: result.response.cleanupStatus,
            totalMs,
          });
          broadcastHistory(await getHistoryStore().list());
        }
      } else {
        console.warn(
          `[dictate] fail rec=${recording.id} code=${result.error?.code ?? 'UNKNOWN'} roundTripMs=${result.roundTripMs} keptForRetry=${result.keptForRetry}`
        );
      }

      return result;
    }
  );
}

function configureMediaPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    if (permission === 'media' && url.startsWith('file://')) {
      callback(true);
      return;
    }
    callback(false);
  });
}

function cleanup(): void {
  if (widgetHideTimer) {
    clearTimeout(widgetHideTimer);
    widgetHideTimer = null;
  }
  hotkeyListener?.stop();
  hotkeyListener = null;
  pasteEngine?.dispose();
  pasteEngine = null;
  tray?.destroy();
  tray = null;
}

async function bootstrap(): Promise<void> {
  const bootStartMs = performance.now();
  app.setAppUserModelId('com.dictation.app');
  Menu.setApplicationMenu(null);

  const userDataDir = app.getPath('userData');
  settingsStore = new SettingsStore(path.join(userDataDir, 'settings.json'));
  const settings = await settingsStore.init();

  byokStore = new ByokStore(path.join(userDataDir, 'byok.json'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plainText) => safeStorage.encryptString(plainText).toString('base64'),
    decrypt: (cipherText) => safeStorage.decryptString(Buffer.from(cipherText, 'base64')),
  });
  await byokStore.init();

  historyStore = new HistoryStore(path.join(userDataDir, 'history.json'));
  await historyStore.init();

  paperStore = new PaperStore(path.join(userDataDir, 'paper-page.json'));
  await paperStore.init();

  const recordingsDir = path.join(userDataDir, 'recordings');
  audioStore = new AudioStore(recordingsDir);
  await audioStore.init();

  apiClient = new DictationApiClient({
    baseUrl: DEFAULT_BACKEND_URL,
    userDataDir,
    getCustomBaseUrl: () => getByokStore().getPublicConfig().backendUrl,
    getExtraHeaders: () => getByokStore().getRequestHeaders(),
  });
  await apiClient.getInstallToken();

  const keySender = createWindowsKeySender();
  windowsAutomation = keySender;
  keySenderReady = keySender.verifyLoaded();
  pasteEngine = new PasteEngine({
    clipboard: createElectronClipboardAdapter(),
    keySender,
    settleBeforePasteMs: 15,
    restoreDelayMs: 300,
    onRestore: (status, err) => {
      if (status === 'error') {
        console.warn(`[paste] clipboard restore error: ${err ?? 'unknown'}`);
      } else {
        console.info(`[paste] clipboard ${status}`);
      }
    },
  });

  widgetState = { ...INITIAL_WIDGET_STATE, hotkey: settings.hotkey };

  console.info(`[audio] store ready dir=${recordingsDir}`);
  console.info(`[dictate] backend url=${apiClient.getBaseUrl()}`);
  console.info(`[paste] windows key sender ready=${keySenderReady}`);

  configureMediaPermissions();
  registerIpcHandlers();

  mainWindow = createMainWindow();
  widgetWindow = createWidgetWindow();
  createTray();
  syncWidgetVisibility();

  hotkeyListener = new HotkeyListener(settings.hotkey, {
    onEvent: (event) => {
      if (event.type === 'pressed' && windowsAutomation) {
        lastTargetWasSelf = mainWindow?.isFocused() ?? false;
        if (!lastTargetWasSelf) {
          lastTargetHwnd = windowsAutomation.getForegroundWindow();
        }
      }
    },
    onStatusChange: sendStatus,
  });
  hotkeyListener.start();
  sendStatus(hotkeyListener.getStatus());

  if (isSmokeTest) {
    await new Promise<void>((resolve, reject) => {
      if (!mainWindow) {
        reject(new Error('Main window was not created.'));
        return;
      }
      if (!mainWindow.webContents.isLoading()) {
        resolve();
        return;
      }
      const timeout = setTimeout(() => reject(new Error('Renderer load timed out.')), 10000);
      mainWindow.webContents.once('did-finish-load', () => {
        clearTimeout(timeout);
        resolve();
      });
      mainWindow.webContents.once('did-fail-load', (_e, code, desc) => {
        clearTimeout(timeout);
        reject(new Error(`Renderer failed to load (${code}): ${desc}`));
      });
    });

    const preloadCheck = await mainWindow.webContents.executeJavaScript(`
      typeof window.dictationAPI?.getSettings === "function" &&
      typeof window.dictationAPI?.updateSettings === "function" &&
      typeof window.dictationAPI?.getByokConfig === "function" &&
      typeof window.dictationAPI?.saveByokConfig === "function" &&
      typeof window.dictationAPI?.clearByokKeys === "function" &&
      typeof window.dictationAPI?.listHistory === "function" &&
      typeof window.dictationAPI?.clearHistory === "function" &&
      typeof window.dictationAPI?.setWidgetState === "function"
    `);
    if (preloadCheck !== true) {
      throw new Error('Preload bridge is missing required Step 6 methods.');
    }
    if (!keySenderReady) {
      throw new Error('Windows key sender (koffi user32.dll) failed to load.');
    }

    const totalMs = Math.round(performance.now() - bootStartMs);
    console.info(
      JSON.stringify({
        result: 'SMOKE_TEST_PASS',
        hotkey: settings.hotkey,
        status: hotkeyListener.getStatus().state,
        keySenderReady,
        historyCount: (await historyStore.list()).length,
        recordingsCount: (await audioStore.list()).length,
        bootMs: totalMs,
      })
    );
    isQuitting = true;
    cleanup();
    app.exit(0);
  }
}

app.whenReady().then(() => {
  bootstrap().catch((err) => {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    console.error(`[main] startup failed: ${message}`);
    if (isSmokeTest) {
      isQuitting = true;
      cleanup();
      app.exit(1);
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  cleanup();
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    cleanup();
    app.quit();
  }
});
