import { useMemo, useState } from 'react';
import {
  diagramToListText,
  diagramToMermaid,
  normalizeLinearDiagram,
  type DiagramData,
} from '@dictation/shared';
import {
  layoutFlowDiagram,
  renderDiagramToPngBytes,
  renderFlowDiagramSvg,
} from './diagram-svg';

export interface DiagramPaperPageProps {
  diagram: DiagramData;
  rawTranscript?: string;
  recordingId?: string | null;
  animateIn?: boolean;
  onChange: (next: DiagramData) => void;
  onPaste: (mode: 'image' | 'mermaid', pngBytes?: Uint8Array) => Promise<void>;
  onRetry?: () => Promise<void>;
  onRemove: () => Promise<void>;
}

export function DiagramPaperPage({
  diagram,
  rawTranscript,
  recordingId,
  animateIn = false,
  onChange,
  onPaste,
  onRetry,
  onRemove,
}: DiagramPaperPageProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showMermaid, setShowMermaid] = useState(false);

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback((prev) => (prev === msg ? null : prev)), 1500);
  };

  const layoutState = useMemo(() => {
    try {
      return { ok: true as const, layout: layoutFlowDiagram(diagram) };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Diagram failed to render.',
      };
    }
  }, [diagram]);

  const mermaidCode = useMemo(() => diagramToMermaid(diagram), [diagram]);
  const listFallback = useMemo(() => diagramToListText(diagram), [diagram]);

  const getPngBytes = async (): Promise<Uint8Array> => {
    const rendered = renderFlowDiagramSvg(diagram);
    return renderDiagramToPngBytes(rendered);
  };

  const handlePaste = async (mode: 'image' | 'mermaid') => {
    setBusy(true);
    try {
      const pngBytes = mode === 'image' ? await getPngBytes() : undefined;
      await onPaste(mode, pngBytes);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Paste failed');
    } finally {
      setBusy(false);
    }
  };

  const updateStepLabel = (idx: number, label: string) => {
    onChange({
      ...diagram,
      nodes: diagram.nodes.map((n, i) => (i === idx ? { ...n, label } : n)),
    });
  };

  const addStep = () => {
    onChange(normalizeLinearDiagram(diagram.title, [...diagram.nodes.map((n) => n.label), 'Step']));
  };

  const removeStep = (idx: number) => {
    if (diagram.nodes.length <= 2) return;
    onChange(
      normalizeLinearDiagram(
        diagram.title,
        diagram.nodes.filter((_, i) => i !== idx).map((n) => n.label)
      )
    );
  };

  return (
    <article className="paper-block ink-diagram-block">
      {diagram.title.trim() && (
        <div className="block-title-wrap">
          <input
            type="text"
            className="paper-section-title"
            value={diagram.title}
            onChange={(e) => onChange({ ...diagram, title: e.target.value })}
            placeholder="FLOW DIAGRAM"
            aria-label="Diagram title"
          />
          <div className="title-dash-rule" aria-hidden="true" />
        </div>
      )}

      {layoutState.ok ? (
        <div className="ink-diagram-scroll">
          <svg
            className={`ink-diagram-svg ${animateIn ? 'ink-draw-active' : ''}`}
            viewBox={`0 0 ${layoutState.layout.width} ${layoutState.layout.height}`}
            width={layoutState.layout.width}
            height={layoutState.layout.height}
            role="img"
            aria-label={diagram.title || 'Flow diagram'}
          >
            {layoutState.layout.edges.map((edge) => (
              <g key={edge.key}>
                <path
                  d={edge.shaftPath}
                  pathLength="100"
                  className={animateIn ? 'ink-stroke-draw' : ''}
                  style={animateIn ? { animationDelay: `${edge.delaySec}s` } : undefined}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeDasharray={edge.dashed ? '4 3' : undefined}
                />
                <path
                  d={edge.headPath}
                  pathLength="100"
                  className={animateIn ? 'ink-stroke-draw-fast' : ''}
                  style={animateIn ? { animationDelay: `${edge.delaySec + 0.12}s` } : undefined}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {edge.label && (
                  <text
                    x={edge.labelX}
                    y={edge.labelY}
                    textAnchor="middle"
                    className={`ink-svg-label ${animateIn ? 'ink-label-fade' : ''}`}
                    style={animateIn ? { animationDelay: `${edge.delaySec + 0.08}s` } : undefined}
                    fontSize="11"
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            ))}

            {layoutState.layout.shapes.map((shape) => {
              const lineHeight = 16;
              const startY = shape.cy - ((shape.lines.length - 1) * lineHeight) / 2 + 5;
              return (
                <g key={shape.id}>
                  <path
                    d={shape.outlinePath}
                    pathLength="100"
                    className={animateIn ? 'ink-stroke-draw' : ''}
                    style={animateIn ? { animationDelay: `${shape.delaySec}s` } : undefined}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={shape.ghostPath}
                    pathLength="100"
                    className={animateIn ? 'ink-stroke-draw' : ''}
                    style={animateIn ? { animationDelay: `${shape.delaySec + 0.04}s` } : undefined}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="0.55"
                    opacity="0.35"
                  />
                  {shape.lines.map((line, i) => (
                    <text
                      key={i}
                      x={shape.cx}
                      y={startY + i * lineHeight}
                      textAnchor="middle"
                      className={`ink-svg-label ${animateIn ? 'ink-label-fade' : ''}`}
                      style={
                        animateIn ? { animationDelay: `${shape.delaySec + 0.14}s` } : undefined
                      }
                      fontSize="13.5"
                    >
                      {line}
                    </text>
                  ))}
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="ink-fallback-list">
          <div className="ink-fallback-msg">
            Could not draw diagram ({layoutState.error}). Steps as a list:
          </div>
          <pre className="ink-mermaid-pre">{listFallback}</pre>
        </div>
      )}

      {showEditor && (
        <div className="ink-step-editor">
          {diagram.nodes.map((node, idx) => (
            <div key={node.id} className="ink-step-row">
              <span className="ink-step-tag">
                {node.kind === 'start' ? 'OVAL' : node.kind === 'end' ? 'OVAL' : 'BOX'}
              </span>
              <input
                type="text"
                className="ink-cell-input ink-step-input"
                value={node.label}
                onChange={(e) => updateStepLabel(idx, e.target.value)}
                aria-label={`Step ${idx + 1} label`}
              />
              <button
                type="button"
                className="ink-row-del"
                disabled={diagram.nodes.length <= 2}
                onClick={() => removeStep(idx)}
                title="Remove step"
              >
                ×
              </button>
            </div>
          ))}
          <button type="button" className="ink-action" onClick={addStep}>
            + Add step
          </button>
        </div>
      )}

      {showMermaid && (
        <pre className="ink-mermaid-pre" aria-label="Mermaid code">
          {mermaidCode}
        </pre>
      )}

      <div className="block-hover-bar" role="toolbar" aria-label="Diagram actions">
        <button
          type="button"
          className="ink-action ink-action-strong"
          disabled={busy || !layoutState.ok}
          onClick={() => void handlePaste('image')}
        >
          Paste img
        </button>
        <button
          type="button"
          className="ink-action"
          disabled={busy}
          onClick={() => void handlePaste('mermaid')}
        >
          Paste Mermaid
        </button>
        <button
          type="button"
          className="ink-action"
          disabled={!layoutState.ok}
          onClick={() => {
            void getPngBytes().then((png) =>
              window.dictationAPI?.copyDiagram(diagram, png).then(() => flash('Copied'))
            );
          }}
        >
          Copy img
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => {
            void window.dictationAPI?.copyText(mermaidCode);
            flash('Copied Mermaid');
          }}
        >
          Mermaid
        </button>
        <button
          type="button"
          className="ink-action"
          disabled={!layoutState.ok}
          onClick={() => {
            void getPngBytes().then((png) =>
              window.dictationAPI?.exportDiagramPng(diagram.title, png).then((r) => {
                if (r.saved) flash('Saved PNG');
              })
            );
          }}
        >
          PNG
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => {
            void window.dictationAPI?.exportDiagramMermaid(diagram).then((r) => {
              if (r.saved) flash('Saved .mmd');
            });
          }}
        >
          .mmd
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => setShowEditor((p) => !p)}
        >
          {showEditor ? 'Done' : 'Edit'}
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => setShowMermaid((p) => !p)}
        >
          {showMermaid ? 'Hide code' : 'Code'}
        </button>
        {recordingId && onRetry && (
          <button type="button" className="ink-action" onClick={() => void onRetry()}>
            Retry
          </button>
        )}
        <button
          type="button"
          className="ink-action ink-action-muted"
          title={rawTranscript ? `Source: ${rawTranscript}` : 'Remove diagram'}
          onClick={() => void onRemove()}
        >
          Remove
        </button>
        {feedback && <span className="ink-feedback">{feedback}</span>}
      </div>
    </article>
  );
}
