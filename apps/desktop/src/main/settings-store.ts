import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type DictationLanguage,
  type HinglishScript,
  type HotkeyId,
  type ThemeMode,
} from '@dictation/shared';

const VALID_HOTKEYS = new Set<HotkeyId>(['RightCtrl', 'RightAlt', 'F8']);
const VALID_LANGUAGES = new Set<DictationLanguage>(['auto', 'en', 'hi', 'hinglish']);
const VALID_SCRIPTS = new Set<HinglishScript>(['roman', 'devanagari']);
const VALID_THEMES = new Set<ThemeMode>(['day', 'night']);

function normalizeDictionary(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 60);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 50) break;
  }
  return out;
}

export function sanitizeSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS, personalDictionary: [] };
  }
  const obj = raw as Record<string, unknown>;

  const hotkey =
    typeof obj.hotkey === 'string' && VALID_HOTKEYS.has(obj.hotkey as HotkeyId)
      ? (obj.hotkey as HotkeyId)
      : DEFAULT_SETTINGS.hotkey;

  const microphoneDeviceId =
    typeof obj.microphoneDeviceId === 'string'
      ? obj.microphoneDeviceId.trim().slice(0, 256)
      : DEFAULT_SETTINGS.microphoneDeviceId;

  const language =
    typeof obj.language === 'string' && VALID_LANGUAGES.has(obj.language as DictationLanguage)
      ? (obj.language as DictationLanguage)
      : DEFAULT_SETTINGS.language;

  const hinglishScript =
    typeof obj.hinglishScript === 'string' &&
    VALID_SCRIPTS.has(obj.hinglishScript as HinglishScript)
      ? (obj.hinglishScript as HinglishScript)
      : DEFAULT_SETTINGS.hinglishScript;

  return {
    hotkey,
    microphoneDeviceId,
    language,
    hinglishScript,
    personalDictionary: normalizeDictionary(obj.personalDictionary),
    autoPaste:
      typeof obj.autoPaste === 'boolean' ? obj.autoPaste : DEFAULT_SETTINGS.autoPaste,
    alwaysShowWidget:
      typeof obj.alwaysShowWidget === 'boolean'
        ? obj.alwaysShowWidget
        : DEFAULT_SETTINGS.alwaysShowWidget,
    theme:
      typeof obj.theme === 'string' && VALID_THEMES.has(obj.theme as ThemeMode)
        ? (obj.theme as ThemeMode)
        : DEFAULT_SETTINGS.theme,
  };
}

/**
 * Persists user settings locally in userData/settings.json.
 */
export class SettingsStore {
  private readonly filePath: string;
  private current: AppSettings = { ...DEFAULT_SETTINGS, personalDictionary: [] };
  private loaded = false;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  async init(): Promise<AppSettings> {
    if (this.loaded) return this.get();
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.current = sanitizeSettings(JSON.parse(raw));
    } catch {
      this.current = { ...DEFAULT_SETTINGS, personalDictionary: [] };
    }
    this.loaded = true;
    return this.get();
  }

  get(): AppSettings {
    return {
      ...this.current,
      personalDictionary: [...this.current.personalDictionary],
    };
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    await this.init();
    this.current = sanitizeSettings({
      ...this.current,
      ...patch,
    });
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.current, null, 2), 'utf8');
    return this.get();
  }
}
