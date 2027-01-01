import React, { useRef, useState } from 'react';
import { MessageSquare, Trash2, X } from 'lucide-react';
import { FlattenedAnnotation } from '../types';

export type MagicInkTool = 'select' | 'tick' | 'circle' | 'cross' | 'note';

interface MagicInkLayerProps {
  annotations: FlattenedAnnotation[];
  rotation: number;
  visible: boolean;
  activeTool: MagicInkTool;
  canEdit: boolean;
  highlightBbox?: [number, number, number, number] | null;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (ann: FlattenedAnnotation | null) => void;
  onCreateAnnotation?: (
    type: 'tick' | 'circle' | 'cross' | 'note',
    bbox: [number, number, number, number],
    label: string,
    note: string
  ) => void;
  onDeleteAnnotation?: (ann: FlattenedAnnotation) => void;
}

export function transformBbox(
  bbox: [number, number, number, number],
  rotation: number
): [number, number, number, number] {
  const [y0, x0, y1, x1] = bbox;
  const r = ((rotation % 360) + 360) % 360;
  if (r === 90) return [x0, 1000 - y1, x1, 1000 - y0];
  if (r === 180) return [1000 - y1, 1000 - x1, 1000 - y0, 1000 - x0];
  if (r === 270) return [1000 - x1, y0, 1000 - x0, y1];
  return [y0, x0, y1, x1];
}

function inverseTransformBbox(
  displayBbox: [number, number, number, number],
  rotation: number
): [number, number, number, number] {
  const r = ((rotation % 360) + 360) % 360;
  return transformBbox(displayBbox, (360 - r) % 360);
}

function makeWavyUnderlinePath(x0: number, x1: number, y: number): string {
  const width = Math.max(20, x1 - x0);
  const segs = Math.max(4, Math.min(28, Math.round(width / 26)));
  const step = width / segs;
  let d = `M ${x0} ${y}`;
  for (let i = 0; i < segs; i++) {
    const cx = x0 + i * step + step * 0.5;
    const ex = x0 + (i + 1) * step;
    const amp = i % 2 === 0 ? -5 : 5;
    d += ` Q ${cx} ${y + amp} ${ex} ${y}`;
  }
  return d;
}

function makeOrganicCirclePath(y0: number, x0: number, y1: number, x1: number): string {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.max(22, (x1 - x0) / 2 + 8);
  const ry = Math.max(16, (y1 - y0) / 2 + 7);
  // Hand-drawn slightly open red-ink ellipse with subtle natural tilt/overshoot
  return [
    `M ${cx - rx * 0.92} ${cy - ry * 0.18}`,
    `C ${cx - rx * 1.04} ${cy - ry * 0.98}, ${cx + rx * 0.78} ${cy - ry * 1.12}, ${cx + rx * 0.98} ${cy - ry * 0.15}`,
    `C ${cx + rx * 1.12} ${cy + ry * 0.85}, ${cx - rx * 0.58} ${cy + ry * 1.14}, ${cx - rx * 0.98} ${cy + ry * 0.22}`,
    `C ${cx - rx * 1.05} ${cy - ry * 0.18}, ${cx - rx * 0.62} ${cy - ry * 0.62}, ${cx - rx * 0.34} ${cy - ry * 0.74}`,
  ].join(' ');
}

interface PendingDraft {
  type: 'tick' | 'circle' | 'cross' | 'note';
  displayBbox: [number, number, number, number];
  label: string;
  note: string;
}

export const MagicInkLayer: React.FC<MagicInkLayerProps> = ({
  annotations,
  rotation,
  visible,
  activeTool,
  canEdit,
  highlightBbox,
  selectedAnnotationId,
  onSelectAnnotation,
  onCreateAnnotation,
  onDeleteAnnotation,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);
  const [dragCurr, setDragCurr] = useState<[number, number] | null>(null);
  const [draft, setDraft] = useState<PendingDraft | null>(null);

  const toNormPoint = (clientX: number, clientY: number): [number, number] | null => {
    const el = layerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = Math.max(0, Math.min(1000, Math.round(((clientX - rect.left) / rect.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((clientY - rect.top) / rect.height) * 1000)));
    return [y, x];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || activeTool === 'select' || draft) return;
    if ((e.target as HTMLElement).closest('[data-ink-ui="true"]')) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'circle') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragStart(pt);
      setDragCurr(pt);
    } else {
      const [y, x] = pt;
      const box: [number, number, number, number] =
        activeTool === 'note'
          ? [Math.max(0, y - 16), Math.max(0, x - 16), Math.min(1000, y + 16), Math.min(1000, x + 16)]
          : [Math.max(0, y - 28), Math.max(0, x - 28), Math.min(1000, y + 28), Math.min(1000, x + 28)];
      setDraft({
        type: activeTool,
        displayBbox: box,
        label: activeTool === 'tick' ? '+1' : activeTool === 'cross' ? '×' : '',
        note: '',
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    if (pt) setDragCurr(pt);
  };

  const handlePointerUp = () => {
    if (!dragStart || !dragCurr) return;
    const y0 = Math.min(dragStart[0], dragCurr[0]);
    const x0 = Math.min(dragStart[1], dragCurr[1]);
    const y1 = Math.max(dragStart[0], dragCurr[0]);
    const x1 = Math.max(dragStart[1], dragCurr[1]);
    setDragStart(null);
    setDragCurr(null);

    const finalBox: [number, number, number, number] =
      y1 - y0 < 20 || x1 - x0 < 20
        ? [
            Math.max(0, y0 - 26),
            Math.max(0, x0 - 52),
            Math.min(1000, y0 + 26),
            Math.min(1000, x0 + 52),
          ]
        : [y0, x0, y1, x1];

    setDraft({
      type: 'circle',
      displayBbox: finalBox,
      label: 'Mistake',
      note: '',
    });
  };

  const commitDraft = () => {
    if (!draft || !onCreateAnnotation) return;
    const storedBbox = inverseTransformBbox(draft.displayBbox, rotation);
    onCreateAnnotation(draft.type, storedBbox, draft.label.trim(), draft.note.trim());
    setDraft(null);
  };

  const isInteractive = canEdit && activeTool !== 'select';
  const showOverlay = visible || Boolean(highlightBbox) || isInteractive || Boolean(draft);
  if (!showOverlay) return null;

  const selectedAnn = visible
    ? annotations.find((a) => a.id === selectedAnnotationId) || null
    : null;

  const dragPreviewBox: [number, number, number, number] | null =
    dragStart && dragCurr
      ? [
          Math.min(dragStart[0], dragCurr[0]),
          Math.min(dragStart[1], dragCurr[1]),
          Math.max(dragStart[0], dragCurr[0]),
          Math.max(dragStart[1], dragCurr[1]),
        ]
      : null;

  const transformedHighlight = highlightBbox ? transformBbox(highlightBbox, rotation) : null;

  return (
    <div
      ref={layerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onClick={(e) => {
        if (activeTool === 'select' && !(e.target as HTMLElement).closest('[data-ink-ui="true"]')) {
          onSelectAnnotation(null);
        }
      }}
      className={`absolute inset-0 z-10 select-none ${
        isInteractive ? 'cursor-crosshair' : 'pointer-events-none'
      }`}
    >
      {/* Vector Magic Ink Layer (ticks, hand-drawn circles, crosses, wavy underlines) */}
      <svg
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        className="w-full h-full pointer-events-none overflow-visible"
      >
        {/* Active step spotlight ring */}
        {transformedHighlight && (
          <rect
            x={Math.max(0, transformedHighlight[1] - 6)}
            y={Math.max(0, transformedHighlight[0] - 6)}
            width={Math.min(1000, transformedHighlight[3] - transformedHighlight[1] + 12)}
            height={Math.min(1000, transformedHighlight[2] - transformedHighlight[0] + 12)}
            rx={10}
            fill="rgba(37, 99, 235, 0.08)"
            stroke="#2563eb"
            strokeWidth={2.5}
            strokeDasharray="7 4"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Existing Magic Ink Marks */}
        {visible &&
          annotations.map((ann) => {
            const [y0, x0, y1, x1] = transformBbox(ann.bbox, rotation);
            const isSelected = ann.id === selectedAnnotationId;
            const cx = (x0 + x1) / 2;
            const cy = (y0 + y1) / 2;

            if (ann.type === 'tick') {
              const size = Math.max(24, Math.min(54, Math.min(x1 - x0, y1 - y0) * 0.95));
              const tx = Math.min(955, Math.max(12, x1 - size * 0.35));
              const ty = Math.min(955, Math.max(20, cy));
              return (
                <g key={ann.id} opacity={isSelected ? 1 : 0.94}>
                  {isSelected && (
                    <circle
                      cx={tx + size * 0.15}
                      cy={ty}
                      r={size * 0.72}
                      fill="rgba(5, 150, 105, 0.12)"
                      stroke="#059669"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <path
                    d={`M ${tx - size * 0.42} ${ty + size * 0.02} L ${tx - size * 0.08} ${ty + size * 0.36} L ${tx + size * 0.65} ${ty - size * 0.48}`}
                    fill="none"
                    stroke="#059669"
                    strokeWidth={isSelected ? 4 : 3.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            }

            if (ann.type === 'circle') {
              return (
                <g key={ann.id}>
                  <rect
                    x={x0}
                    y={y0}
                    width={Math.max(18, x1 - x0)}
                    height={Math.max(16, y1 - y0)}
                    rx={12}
                    fill={isSelected ? 'rgba(220, 38, 38, 0.13)' : 'rgba(220, 38, 38, 0.06)'}
                    stroke="none"
                  />
                  <path
                    d={makeOrganicCirclePath(y0, x0, y1, x1)}
                    fill="none"
                    stroke="#dc2626"
                    strokeWidth={isSelected ? 3.5 : 2.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            }

            if (ann.type === 'cross') {
              const s = Math.max(18, Math.min(38, Math.min(x1 - x0, y1 - y0) * 0.55));
              return (
                <g key={ann.id}>
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={s * 1.25}
                      fill="rgba(220, 38, 38, 0.12)"
                      stroke="#dc2626"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <path
                    d={`M ${cx - s * 0.72} ${cy - s * 0.7} L ${cx + s * 0.72} ${cy + s * 0.72} M ${cx + s * 0.7} ${cy - s * 0.72} L ${cx - s * 0.72} ${cy + s * 0.7}`}
                    fill="none"
                    stroke="#dc2626"
                    strokeWidth={isSelected ? 3.8 : 3}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            }

            if (ann.type === 'underline') {
              return (
                <path
                  key={ann.id}
                  d={makeWavyUnderlinePath(x0, x1, Math.min(990, y1 + 2))}
                  fill="none"
                  stroke={isSelected ? '#b45309' : '#d97706'}
                  strokeWidth={isSelected ? 3.2 : 2.5}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              );
            }

            // Note anchor dot
            return (
              <circle
                key={ann.id}
                cx={cx}
                cy={cy}
                r={isSelected ? 10 : 7}
                fill="#dc2626"
                stroke="#ffffff"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

        {/* Drag preview when drawing a circle */}
        {dragPreviewBox && (
          <path
            d={makeOrganicCirclePath(...dragPreviewBox)}
            fill="rgba(220, 38, 38, 0.08)"
            stroke="#dc2626"
            strokeWidth={2.5}
            strokeDasharray="5 4"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Draft circle preview */}
        {draft && draft.type === 'circle' && (
          <path
            d={makeOrganicCirclePath(...draft.displayBbox)}
            fill="rgba(220, 38, 38, 0.1)"
            stroke="#dc2626"
            strokeWidth={2.6}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {/* Crisp Non-Distorted HTML Hit Targets & Labels */}
      {visible &&
        annotations.map((ann) => {
          const [y0, x0, y1, x1] = transformBbox(ann.bbox, rotation);
          const isSelected = ann.id === selectedAnnotationId;
          const colorCls =
            ann.type === 'tick'
              ? 'text-emerald-800 border-emerald-300/90 bg-emerald-50/95'
              : ann.type === 'underline'
              ? 'text-amber-900 border-amber-300/90 bg-amber-50/95'
              : 'text-red-800 border-red-300/90 bg-red-50/95';
          const shortTag =
            ann.label?.trim() || (ann.type === 'note' ? `${ann.questionNumber}` : '');
          const placeLeft = x1 > 790;

          return (
            <React.Fragment key={`hit-${ann.id}`}>
              {/* Clickable hit target covering the exact annotation area */}
              <button
                type="button"
                data-ink-ui="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAnnotation(isSelected ? null : ann);
                }}
                title={`${ann.questionNumber}${ann.label ? ` · ${ann.label}` : ''}${
                  ann.note ? `: ${ann.note}` : ''
                }`}
                style={{
                  top: `${y0 / 10}%`,
                  left: `${x0 / 10}%`,
                  width: `${Math.max(3.6, (x1 - x0) / 10)}%`,
                  height: `${Math.max(3.2, (y1 - y0) / 10)}%`,
                }}
                className="absolute pointer-events-auto bg-transparent hover:bg-slate-900/[0.03] rounded cursor-pointer focus:outline-none"
                aria-label={`${ann.type} mark for ${ann.questionNumber}`}
              />

              {/* Crisp floating ink label / note chip */}
              {(shortTag || ann.type === 'note') && (
                <button
                  type="button"
                  data-ink-ui="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAnnotation(isSelected ? null : ann);
                  }}
                  style={{
                    top: `${Math.max(0.5, Math.min(93, y0 / 10 - (ann.type === 'circle' ? 3.2 : 0.4)))}%`,
                    left: placeLeft ? undefined : `${Math.min(82, Math.max(0.8, (ann.type === 'note' ? x0 : x1) / 10 + 0.6))}%`,
                    right: placeLeft ? `${Math.max(0.8, 100 - x0 / 10 + 0.6)}%` : undefined,
                  }}
                  className={`absolute pointer-events-auto inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold leading-none border rounded shadow-xs whitespace-nowrap max-w-[140px] truncate cursor-pointer transition-transform ${colorCls} ${
                    isSelected ? 'ring-2 ring-blue-500/40 scale-105 z-20' : 'hover:scale-105 z-10'
                  }`}
                >
                  {ann.type === 'note' && <MessageSquare className="w-2.5 h-2.5 shrink-0" />}
                  <span className="truncate">{shortTag || 'Note'}</span>
                </button>
              )}
            </React.Fragment>
          );
        })}

      {/* Selected Annotation Popover */}
      {selectedAnn && !draft && (() => {
        const [y0, x0, y1] = transformBbox(selectedAnn.bbox, rotation);
        const popTop = y1 > 740 ? Math.max(2, y0 / 10 - 19) : Math.min(80, y1 / 10 + 1.5);
        const popLeft = Math.max(2, Math.min(54, x0 / 10));
        return (
          <div
            data-ink-ui="true"
            onClick={(e) => e.stopPropagation()}
            style={{ top: `${popTop}%`, left: `${popLeft}%` }}
            className="absolute z-30 w-60 max-w-[92%] bg-white border border-slate-200 rounded-lg shadow-lg p-3 pointer-events-auto text-left"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-[11px] font-mono font-semibold text-slate-900">
                {selectedAnn.questionNumber}
                {selectedAnn.stepNumber ? ` · Step ${selectedAnn.stepNumber}` : ''}
                {' · '}
                <span className="capitalize">
                  {selectedAnn.type === 'tick'
                    ? 'Correct'
                    : selectedAnn.type === 'circle'
                    ? 'Error Circled'
                    : selectedAnn.type === 'cross'
                    ? 'Incorrect'
                    : selectedAnn.type === 'underline'
                    ? 'Partial / Check'
                    : 'Note'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectAnnotation(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close note"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {selectedAnn.label && (
              <div className="text-xs font-semibold text-slate-800 mt-1">{selectedAnn.label}</div>
            )}
            {selectedAnn.note && (
              <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{selectedAnn.note}</p>
            )}
            <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
              <span>{selectedAnn.author === 'faculty' ? 'Faculty mark' : 'Magic Ink'}</span>
              {canEdit && onDeleteAnnotation && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteAnnotation(selectedAnn);
                    onSelectAnnotation(null);
                  }}
                  className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 font-medium cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Remove
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Inline Draft Creator Popover (Faculty-added Magic Ink mark) */}
      {draft && (() => {
        const [y0, x0, y1] = draft.displayBbox;
        const popTop = y1 > 700 ? Math.max(2, y0 / 10 - 24) : Math.min(72, y1 / 10 + 1.5);
        const popLeft = Math.max(2, Math.min(48, x0 / 10));
        return (
          <div
            data-ink-ui="true"
            onClick={(e) => e.stopPropagation()}
            style={{ top: `${popTop}%`, left: `${popLeft}%` }}
            className="absolute z-40 w-64 max-w-[92%] bg-white border border-slate-300 rounded-lg shadow-xl p-3 pointer-events-auto space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-900 capitalize">
                Add {draft.type === 'circle' ? 'Red Circle' : draft.type} Mark
              </span>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitDraft();
                if (e.key === 'Escape') setDraft(null);
              }}
              placeholder={draft.type === 'tick' ? '+1 mark' : 'Short tag (e.g. Sign error)'}
              maxLength={40}
              className="w-full px-2 py-1 text-xs border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-600"
            />
            <textarea
              rows={2}
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              placeholder="Margin note for student (optional)..."
              maxLength={220}
              className="w-full px-2 py-1 text-xs border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-600"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={commitDraft}
                className="px-2.5 py-1 text-[11px] font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
              >
                Place Mark
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
