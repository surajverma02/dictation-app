import { clipboard, ClipboardItem } from 'electron';
import koffi from 'koffi';
import {
  isSnapshotEmpty,
  type ClipboardAdapter,
  type ClipboardSnapshot,
  type KeySender,
  type RichClipboardContent,
} from './paste';

const VK_CONTROL = 0x11;
const VK_RCONTROL = 0xa3;
const VK_V = 0x56;
const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;

type KeybdEventFn = (bVk: number, bScan: number, dwFlags: number, dwExtraInfo: number) => void;
type GetForegroundWindowFn = () => unknown;
type SetForegroundWindowFn = (hwnd: unknown) => boolean;

export function createElectronClipboardAdapter(): ClipboardAdapter {
  return {
    async snapshot(): Promise<ClipboardSnapshot> {
      const rawItems = await clipboard.read();
      const items: Array<Record<string, Blob | string>> = [];

      for (const rawItem of rawItems) {
        const record: Record<string, Blob | string> = {};
        for (const mime of rawItem.types) {
          if (mime === 'electron application/bookmark') continue;
          try {
            const payload = await rawItem.getType(mime);
            if (payload instanceof Blob) {
              const copy = new Uint8Array(await payload.arrayBuffer());
              record[mime] = new Blob([copy], { type: payload.type || mime });
            }
          } catch {
            // Skip unreadable transient OS clipboard formats.
          }
        }
        if (Object.keys(record).length > 0) {
          items.push(record);
        }
      }

      return { items };
    },

    async writeText(text: string): Promise<void> {
      await clipboard.writeText(text);
    },

    async writeRich(content: RichClipboardContent): Promise<void> {
      const payload: Record<string, string | Blob> = {
        'text/plain': content.text,
      };
      if (content.html) {
        payload['text/html'] = content.html;
      }
      if (content.pngBytes && content.pngBytes.byteLength > 0) {
        const copy = new Uint8Array(content.pngBytes.byteLength);
        copy.set(content.pngBytes);
        payload['image/png'] = new Blob([copy], { type: 'image/png' });
      }
      await clipboard.write([new ClipboardItem(payload)]);
    },

    async readText(): Promise<string> {
      return clipboard.readText();
    },

    async restore(snapshot: ClipboardSnapshot): Promise<void> {
      if (isSnapshotEmpty(snapshot)) {
        clipboard.clear();
        return;
      }
      const items = snapshot.items.map((record) => new ClipboardItem(record));
      await clipboard.write(items);
    },
  };
}

export interface WindowsAutomation extends KeySender {
  verifyLoaded: () => boolean;
  getForegroundWindow: () => unknown;
  setForegroundWindow: (hwnd: unknown) => boolean;
}

/**
 * Direct Windows user32.dll bindings via koffi FFI:
 * - keybd_event sends Ctrl+V in < 1 ms.
 * - GetForegroundWindow/SetForegroundWindow remembers which app the user was in
 *   so pasting from the Paper Page preview returns focus to Word/Notepad/Chrome/VS Code.
 */
export function createWindowsKeySender(): WindowsAutomation {
  if (process.platform !== 'win32') {
    return {
      verifyLoaded: () => false,
      getForegroundWindow: () => null,
      setForegroundWindow: () => false,
      sendCtrlV() {
        throw new Error('Windows key sender is only supported on Windows.');
      },
    };
  }

  const user32 = koffi.load('user32.dll');
  const keybdEvent = user32.func(
    'void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)'
  ) as KeybdEventFn;
  const getForegroundWindow = user32.func(
    'uintptr_t __stdcall GetForegroundWindow()'
  ) as GetForegroundWindowFn;
  const setForegroundWindow = user32.func(
    'bool __stdcall SetForegroundWindow(uintptr_t hWnd)'
  ) as SetForegroundWindowFn;

  return {
    verifyLoaded: () =>
      typeof keybdEvent === 'function' &&
      typeof getForegroundWindow === 'function' &&
      typeof setForegroundWindow === 'function',
    getForegroundWindow: () => getForegroundWindow(),
    setForegroundWindow: (hwnd: unknown) => {
      if (!hwnd) return false;
      try {
        return setForegroundWindow(hwnd);
      } catch {
        return false;
      }
    },
    sendCtrlV(): void {
      keybdEvent(VK_RCONTROL, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, 0);
      keybdEvent(VK_CONTROL, 0, 0, 0);
      keybdEvent(VK_V, 0, 0, 0);
      keybdEvent(VK_V, 0, KEYEVENTF_KEYUP, 0);
      keybdEvent(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0);
    },
  };
}
