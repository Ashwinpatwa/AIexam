import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  FileUp,
  Layers,
  Loader2,
  MessageSquarePlus,
  MousePointer2,
  RotateCw,
  Square,
  X as XIcon,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FlattenedAnnotation } from '../types';
import { MagicInkLayer, MagicInkTool } from './MagicInkLayer';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPageViewerProps {
  fileBlob: Blob | null;
  mimeType: string;
  fileName: string;
  activePage: number;
  onActivePageChange: (page: number) => void;
  onPageCountDetected?: (count: number) => void;
  onAttachLocalFile?: (file: File) => void;
  annotations?: FlattenedAnnotation[];
  showMagicInk?: boolean;
  onToggleMagicInk?: () => void;
  canEditAnnotations?: boolean;
  highlightTarget?: { pageNumber: number; bbox: [number, number, number, number] } | null;
  selectedAnnotationId?: string | null;
  onSelectAnnotation?: (ann: FlattenedAnnotation | null) => void;
  onCreateAnnotation?: (
    pageNumber: number,
    type: 'tick' | 'circle' | 'cross' | 'note',
    bbox: [number, number, number, number],
    label: string,
    note: string
  ) => void;
  onDeleteAnnotation?: (ann: FlattenedAnnotation) => void;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  label?: string;
  isActive?: boolean;
  onClick?: () => void;
  overlay?: React.ReactNode;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  rotation,
  label,
  isActive,
  onClick,
  overlay,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function render() {
      setRendering(true);
      setError('');
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: scale * dpr, rotation });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.style.width = `${Math.ceil(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.ceil(viewport.height / dpr)}px`;

        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch (err: unknown) {
        const name = (err as { name?: string })?.name;
        if (cancelled || name === 'RenderingCancelledException') return;
        setError('Could not render page.');
        setRendering(false);
      }
    }

    void render();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore already cancelled render tasks
        }
      }
    };
  }, [pdfDoc, pageNumber, scale, rotation]);

  return (
    <div
      data-pdf-page={pageNumber}
      onClick={onClick}
      className={`inline-flex flex-col items-center bg-white border rounded-lg shadow-sm p-2 transition-colors max-w-full ${
        isActive ? 'border-blue-600 ring-2 ring-blue-600/15' : 'border-slate-200'
      } ${onClick ? 'cursor-pointer' : ''}`}
    >
      {label && (
        <div className="w-full flex items-center justify-between text-[11px] font-mono text-slate-500 pb-1.5 mb-1.5 border-b border-slate-100 px-1">
          <span>{label}</span>
          {rendering && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
        </div>
      )}
      <div className="max-w-full overflow-x-auto flex items-center justify-center relative min-h-[120px]">
        {error ? (
          <div className="text-xs text-red-600 px-4 py-8">{error}</div>
        ) : (
          <div className="relative inline-block">
            <canvas ref={canvasRef} className="block max-w-none bg-white" />
            {!rendering && overlay}
          </div>
        )}
      </div>
    </div>
  );
};

export const PdfPageViewer: React.FC<PdfPageViewerProps> = ({
  fileBlob,
  mimeType,
  fileName,
  activePage,
  onActivePageChange,
  onPageCountDetected,
  onAttachLocalFile,
  annotations = [],
  showMagicInk = true,
  onToggleMagicInk,
  canEditAnnotations = false,
  highlightTarget = null,
  selectedAnnotationId = null,
  onSelectAnnotation,
  onCreateAnnotation,
  onDeleteAnnotation,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1.0);
  const [rotation, setRotation] = useState(0);
  const [scrollMode, setScrollMode] = useState<'single' | 'all'>('single');
  const [showThumbs, setShowThumbs] = useState(true);
  const [activeTool, setActiveTool] = useState<MagicInkTool>('select');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const isPdf = mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');

  const annsByPage = (pageNum: number) => annotations.filter((a) => a.pageNumber === pageNum);
  const totalTickCount = annotations.filter((a) => a.type === 'tick').length;
  const totalIssueCount = annotations.filter(
    (a) => a.type === 'circle' || a.type === 'cross'
  ).length;
  const totalNoteCount = annotations.filter(
    (a) => a.type === 'note' || a.type === 'underline'
  ).length;

  const renderOverlayForPage = (pageNum: number) => (
    <MagicInkLayer
      annotations={annsByPage(pageNum)}
      rotation={rotation}
      visible={showMagicInk}
      activeTool={activeTool}
      canEdit={canEditAnnotations && Boolean(onCreateAnnotation)}
      highlightBbox={
        highlightTarget && highlightTarget.pageNumber === pageNum ? highlightTarget.bbox : null
      }
      selectedAnnotationId={selectedAnnotationId}
      onSelectAnnotation={(ann) => onSelectAnnotation?.(ann)}
      onCreateAnnotation={(type, bbox, label, note) => {
        onCreateAnnotation?.(pageNum, type, bbox, label, note);
        setActiveTool('select');
      }}
      onDeleteAnnotation={onDeleteAnnotation}
    />
  );

  useEffect(() => {
    setPdfDoc(null);
    setNumPages(0);
    setLoadError('');
    setImageUrl(null);
    setRotation(0);

    if (!fileBlob) return;

    if (!isPdf) {
      const url = URL.createObjectURL(fileBlob);
      setImageUrl(url);
      setNumPages(1);
      onPageCountDetected?.(1);
      return () => URL.revokeObjectURL(url);
    }

    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setLoadingDoc(true);

    fileBlob
      .arrayBuffer()
      .then((buf) => {
        if (cancelled) return null;
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        return loadingTask.promise;
      })
      .then((doc) => {
        if (cancelled || !doc) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        onPageCountDetected?.(doc.numPages);
        if (activePage > doc.numPages) {
          onActivePageChange(1);
        }
        setLoadingDoc(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError('Unable to parse this PDF file.');
        setLoadingDoc(false);
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [fileBlob, isPdf]);

  // Smoothly scroll to activePage when in continuous scroll mode
  useEffect(() => {
    if (scrollMode !== 'all' || !scrollContainerRef.current) return;
    const el = scrollContainerRef.current.querySelector(`[data-pdf-page="${activePage}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [activePage, scrollMode]);

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (picked && onAttachLocalFile) {
      onAttachLocalFile(picked);
    }
    e.target.value = '';
  };

  if (!fileBlob) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-8 bg-slate-50">
        <FileUp className="w-8 h-8 text-slate-300 mb-3" />
        <div className="text-sm font-semibold text-slate-800">
          Scanned copy not cached on this browser
        </div>
        <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
          Raw PDFs stay local to the device that uploaded them. Attach the student&apos;s scanned
          PDF or image here to preview every page side-by-side.
        </p>
        {onAttachLocalFile && (
          <label className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer">
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              onChange={handleFilePick}
              className="sr-only"
            />
            <FileUp className="w-3.5 h-3.5" />
            Attach Local Scan
          </label>
        )}
      </div>
    );
  }

  const clampedPage = Math.max(1, Math.min(numPages || 1, activePage));
  const pagesArray = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div className="h-full flex flex-col min-h-0 bg-slate-100">
      {/* Compact PDF Toolbar */}
      <div className="px-3 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1">
          {isPdf && numPages > 1 && (
            <>
              <button
                type="button"
                disabled={clampedPage <= 1}
                onClick={() => onActivePageChange(Math.max(1, clampedPage - 1))}
                className="p-1 text-slate-600 hover:bg-slate-100 rounded disabled:opacity-35 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                type="number"
                min={1}
                max={numPages}
                value={clampedPage}
                onChange={(e) => {
                  const val = Math.round(Number(e.target.value));
                  if (val >= 1 && val <= numPages) onActivePageChange(val);
                }}
                className="w-11 px-1 py-0.5 text-center font-mono text-xs border border-slate-200 rounded bg-white"
                aria-label="Current page"
              />
              <span className="text-xs font-mono text-slate-500 pr-1">/ {numPages}</span>
              <button
                type="button"
                disabled={clampedPage >= numPages}
                onClick={() => onActivePageChange(Math.min(numPages, clampedPage + 1))}
                className="p-1 text-slate-600 hover:bg-slate-100 rounded disabled:opacity-35 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
          {!isPdf && <span className="text-xs font-mono text-slate-500 px-1">Image Scan · 1/1</span>}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))}
            className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1.0)}
            className="px-1.5 py-0.5 text-[11px] font-mono text-slate-700 hover:bg-slate-100 rounded tabular-nums cursor-pointer"
            title="Reset zoom"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
            className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
            title="Rotate 90 degrees"
            aria-label="Rotate 90 degrees"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          {isPdf && numPages > 1 && (
            <>
              <span className="w-px h-4 bg-slate-200 mx-0.5" />
              <button
                type="button"
                onClick={() => setScrollMode((m) => (m === 'single' ? 'all' : 'single'))}
                className={`p-1 rounded cursor-pointer ${
                  scrollMode === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
                title={scrollMode === 'all' ? 'Switch to single page' : 'Show all pages'}
                aria-label={scrollMode === 'all' ? 'Switch to single page' : 'Show all pages'}
              >
                {scrollMode === 'all' ? (
                  <Layers className="w-3.5 h-3.5" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowThumbs((v) => !v)}
                className={`px-1.5 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                  showThumbs
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-500 hover:bg-slate-100'
                }`}
                title="Toggle page strip"
              >
                Pages
              </button>
            </>
          )}
        </div>
      </div>

      {/* Magic Ink Bar */}
      {(annotations.length > 0 || canEditAnnotations) && (
        <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {onToggleMagicInk && (
              <button
                type="button"
                onClick={onToggleMagicInk}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  showMagicInk
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {showMagicInk ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                Magic Ink
              </button>
            )}
            <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
              <span className="text-emerald-700 font-semibold">{totalTickCount}✓</span>
              {' · '}
              <span className="text-red-700 font-semibold">{totalIssueCount}○</span>
              {totalNoteCount > 0 && (
                <>
                  {' · '}
                  <span className="text-amber-800">{totalNoteCount} note{totalNoteCount === 1 ? '' : 's'}</span>
                </>
              )}
            </span>
          </div>

          {canEditAnnotations && onCreateAnnotation && (
            <div className="flex items-center gap-0.5 p-0.5 bg-white border border-slate-200 rounded-md">
              {(
                [
                  { id: 'select', icon: MousePointer2, label: 'Select' },
                  { id: 'tick', icon: Check, label: 'Tick' },
                  { id: 'circle', icon: Circle, label: 'Circle' },
                  { id: 'cross', icon: XIcon, label: 'Cross' },
                  { id: 'note', icon: MessageSquarePlus, label: 'Note' },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const active = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => setActiveTool(tool.id)}
                    title={
                      tool.id === 'circle'
                        ? 'Drag to circle a mistake'
                        : tool.id === 'select'
                        ? 'Inspect marks'
                        : `Click sheet to place ${tool.label.toLowerCase()}`
                    }
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer ${
                      active
                        ? tool.id === 'tick'
                          ? 'bg-emerald-700 text-white'
                          : tool.id === 'circle' || tool.id === 'cross'
                          ? 'bg-red-700 text-white'
                          : 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                    aria-label={tool.label}
                  >
                    <Icon className="w-3 h-3" />
                    <span className="hidden xl:inline">{tool.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Viewer Body */}
      <div className="flex-1 min-h-0 flex">
        {/* Multi-page Thumbnail Strip */}
        {isPdf && pdfDoc && numPages > 1 && showThumbs && (
          <div className="w-20 shrink-0 border-r border-slate-200 bg-white overflow-y-auto p-2 space-y-2">
            {pagesArray.map((p) => {
              const pageAnns = annsByPage(p);
              const pageErrs = pageAnns.filter(
                (a) => a.type === 'circle' || a.type === 'cross'
              ).length;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => onActivePageChange(p)}
                  className={`w-full flex flex-col items-center p-1 rounded-md border transition-colors cursor-pointer ${
                    clampedPage === p
                      ? 'border-blue-600 bg-blue-50/40'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="pointer-events-none">
                    <PdfPageCanvas pdfDoc={pdfDoc} pageNumber={p} scale={0.1} rotation={rotation} />
                  </div>
                  <div className="w-full flex items-center justify-center gap-1 mt-1">
                    <span
                      className={`text-[10px] font-mono ${
                        clampedPage === p ? 'font-bold text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      P{p}
                    </span>
                    {pageAnns.length > 0 && (
                      <span
                        className={`text-[9px] font-mono font-semibold tabular-nums ${
                          pageErrs > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        ·{pageAnns.length}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Canvas Area */}
        <div
          ref={scrollContainerRef}
          className="flex-1 min-w-0 overflow-auto p-4 flex flex-col items-center gap-4"
        >
          {loadingDoc ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
              Rendering scanned PDF pages...
            </div>
          ) : loadError ? (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3 mt-6">
              {loadError}
            </div>
          ) : isPdf && pdfDoc ? (
            scrollMode === 'all' ? (
              pagesArray.map((p) => (
                <PdfPageCanvas
                  key={p}
                  pdfDoc={pdfDoc}
                  pageNumber={p}
                  scale={zoom * 0.88}
                  rotation={rotation}
                  label={`Page ${p} of ${numPages}`}
                  isActive={clampedPage === p}
                  onClick={() => onActivePageChange(p)}
                  overlay={renderOverlayForPage(p)}
                />
              ))
            ) : (
              <PdfPageCanvas
                pdfDoc={pdfDoc}
                pageNumber={clampedPage}
                scale={zoom * 0.92}
                rotation={rotation}
                label={`Page ${clampedPage} of ${numPages}`}
                overlay={renderOverlayForPage(clampedPage)}
              />
            )
          ) : imageUrl ? (
            <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-2 inline-block max-w-full overflow-auto">
              <div
                className="relative inline-block transition-transform"
                style={{
                  transform: `rotate(${rotation}deg)`,
                  width: zoom <= 1 ? '100%' : `${Math.round(zoom * 100)}%`,
                }}
              >
                <img
                  src={imageUrl}
                  alt={`Scanned copy: ${fileName}`}
                  className="block w-full h-auto"
                />
                {renderOverlayForPage(1)}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
