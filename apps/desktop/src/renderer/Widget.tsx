import { useEffect, useState } from 'react';
import {
  HOTKEY_LABELS,
  INITIAL_WIDGET_STATE,
  type WidgetState,
} from '@dictation/shared';

export function Widget() {
  const [state, setState] = useState<WidgetState>(INITIAL_WIDGET_STATE);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    document.body.classList.add('widget-body');
    const api = window.dictationAPI;
    if (!api) return;

    let active = true;
    void api.getSettings().then((s) => {
      if (active) document.documentElement.dataset.theme = s.theme;
    });
    const unsubSettings = api.onSettingsChanged((s) => {
      if (active) document.documentElement.dataset.theme = s.theme;
    });
    void api.getWidgetState().then((initial) => {
      if (active) setState(initial);
    });
    const unsub = api.onWidgetState((next) => {
      if (active) setState(next);
    });

    return () => {
      active = false;
      unsub();
      unsubSettings();
      document.body.classList.remove('widget-body');
    };
  }, []);

  useEffect(() => {
    if (state.mode !== 'listening' || state.startedAtMs === null) {
      setElapsedMs(0);
      return;
    }
    const start = state.startedAtMs;
    const tick = () => setElapsedMs(Math.max(0, Date.now() - start));
    tick();
    const timer = window.setInterval(tick, 80);
    return () => window.clearInterval(timer);
  }, [state.mode, state.startedAtMs]);

  const label =
    state.mode === 'listening'
      ? `listening · ${(elapsedMs / 1000).toFixed(1)}s`
      : state.mode === 'processing'
        ? 'writing…'
        : state.mode === 'done'
          ? 'pasted'
          : state.mode === 'error'
            ? 'error'
            : HOTKEY_LABELS[state.hotkey].toLowerCase();

  return (
    <div className="espresso-widget-wrap">
      <div
        className={`espresso-pill espresso-${state.mode}`}
        onClick={() => {
          if (state.mode !== 'error') {
            void window.dictationAPI?.openMainWindow();
          }
        }}
        title={state.message}
      >
        <span className="espresso-dot" />
        <span className="espresso-label">{label}</span>
        {state.mode === 'error' && (
          <div className="espresso-actions">
            {state.failedRecordingId && (
              <button
                type="button"
                className="espresso-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  void window.dictationAPI?.retryFromWidget();
                }}
              >
                retry
              </button>
            )}
            <button
              type="button"
              className="espresso-btn"
              onClick={(e) => {
                e.stopPropagation();
                void window.dictationAPI?.dismissWidget();
              }}
            >
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
