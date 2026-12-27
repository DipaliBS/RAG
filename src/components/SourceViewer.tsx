import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Download,
  ExternalLink,
  AlertTriangle,
  Check,
  Edit3,
  Clock,
  FileText,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type {
  CitationItem,
  DocumentPageRecord,
  DocumentRecord,
  DocumentVersionRecord,
} from '../types';

interface SourceViewerProps {
  documentId: number | null;
  activeCitation: CitationItem | null;
  onClose: () => void;
  onCorrected: () => void;
}

export function SourceViewer({ documentId, activeCitation, onClose, onCorrected }: SourceViewerProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [pages, setPages] = useState<DocumentPageRecord[]>([]);
  const [versions, setVersions] = useState<DocumentVersionRecord[]>([]);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  const [activePageNum, setActivePageNum] = useState(1);
  const [tab, setTab] = useState<'passage' | 'pdf' | 'versions'>('passage');
  const [textView, setTextView] = useState<'cleaned' | 'raw'>('cleaned');
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(1.1);
  const [pdfStatus, setPdfStatus] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setEditing(false);

    authFetch(`/api/documents/${documentId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load source document.');
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setDoc(data.document);
        setPages(data.pages || []);
        setVersions(data.versions || []);
        setDownloadUrl(data.downloadUrl || null);
        setPdfUrl(data.pdfUrl || null);
        const targetPage = activeCitation?.pageNumber || 1;
        setActivePageNum(targetPage);
        setTab(data.pdfUrl ? 'pdf' : 'passage');
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load document.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, activeCitation?.id]);

  // Render PDF page with PDF.js when a real PDF binary URL is available
  useEffect(() => {
    if (tab !== 'pdf' || !pdfUrl || !canvasRef.current) return;
    let active = true;
    setPdfStatus('Loading page...');

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
        const loadingTask = pdfjs.getDocument({ url: pdfUrl });
        const pdf = await loadingTask.promise;
        if (!active) return;
        const clampedPage = Math.max(1, Math.min(activePageNum, pdf.numPages));
        const page = await pdf.getPage(clampedPage);
        const viewport = page.getViewport({ scale: zoom });
        const canvas = canvasRef.current;
        if (!canvas || !active) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        if (active) setPdfStatus('');
      } catch {
        if (active) setPdfStatus('PDF preview unavailable — switch to Extracted Text tab to inspect the verified quote.');
      }
    })();

    return () => {
      active = false;
    };
  }, [tab, pdfUrl, activePageNum, zoom]);

  if (!documentId) {
    return (
      <aside className="hidden xl:flex flex-col w-[380px] border-l border-[#DCE4DF] bg-white px-6 py-10 text-center items-center justify-center">
        <FileText className="w-8 h-8 text-[#9FB0A6] mb-3" aria-hidden="true" />
        <p className="text-sm font-medium text-[#142019] mb-1">Source Viewer</p>
        <p className="text-xs text-[#4C5B52] max-w-[240px] leading-relaxed">
          Click any inline citation marker or select a document from the Knowledge Base to inspect the original page and supporting text.
        </p>
      </aside>
    );
  }

  const currentPage = pages.find((p) => p.pageNumber === activePageNum) || pages[0];
  const displayText = currentPage
    ? textView === 'cleaned'
      ? currentPage.cleanedText || currentPage.rawText
      : currentPage.rawText
    : '';

  const quoteToHighlight = activeCitation?.documentId === documentId && activeCitation.pageNumber === activePageNum
    ? activeCitation.quote.trim()
    : '';

  const renderHighlightedText = (text: string, quote: string) => {
    if (!quote || quote.length < 8) return <span className="whitespace-pre-wrap">{text}</span>;
    const idx = text.toLowerCase().indexOf(quote.toLowerCase().slice(0, 60));
    if (idx < 0) return <span className="whitespace-pre-wrap">{text}</span>;
    const matchLen = Math.min(quote.length, text.length - idx);
    return (
      <span className="whitespace-pre-wrap">
        {text.slice(0, idx)}
        <mark className="bg-[#F5EFE4] text-[#142019] border-b-2 border-[#B08D57] px-0.5 rounded-xs">
          {text.slice(idx, idx + matchLen)}
        </mark>
        {text.slice(idx + matchLen)}
      </span>
    );
  };

  const handleSaveCorrection = async () => {
    if (!doc || !currentPage || !editText.trim()) return;
    setSaving(true);
    try {
      const res = await authFetch(`/api/documents/${doc.id}/pages/${currentPage.pageNumber}`, {
        method: 'PATCH',
        body: JSON.stringify({ cleanedText: editText }),
      });
      if (!res.ok) throw new Error('Could not save correction.');
      setEditing(false);
      onCorrected();
      const refreshed = await authFetch(`/api/documents/${doc.id}`);
      const data = await refreshed.json();
      setDoc(data.document);
      setPages(data.pages || []);
      setVersions(data.versions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside
      aria-label="Source Viewer"
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[440px] xl:static xl:w-[420px] xl:z-auto border-l border-[#DCE4DF] bg-white flex flex-col"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#DCE4DF] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#142019] truncate">
            {doc?.title || 'Loading source...'}
          </h3>
          {doc && (
            <div className="text-xs text-[#4C5B52] mt-0.5 tabular-nums">
              v{doc.versionNumber} · {doc.pageCount || 1} page(s) · Quality {doc.ocrQualityScore}%
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="p-1.5 text-[#4C5B52] hover:text-[#142019] hover:bg-[#F2F7F4] rounded-md cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Active Citation Card */}
      {activeCitation && activeCitation.documentId === documentId && (
        <div className="px-4 py-3 bg-[#F5EFE4]/60 border-b border-[#E5D7BC]">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#6B4F1F] mb-1">
            <span>
              Citation [{activeCitation.evidenceCode}] · Page {activeCitation.pageNumber}
              {activeCitation.timestampStart ? ` · ${activeCitation.timestampStart}` : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5 text-[#1B4332]" />
              {activeCitation.verified ? 'Verified' : 'Unverified'}
            </span>
          </div>
          <p className="prose-legal text-xs text-[#142019] italic line-clamp-4">
            “{activeCitation.quote}”
          </p>
          {activeCitation.precisionNote && (
            <p className="text-[11px] text-[#5B4D33] mt-1">{activeCitation.precisionNote}</p>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="px-4 pt-2 border-b border-[#DCE4DF] flex items-center justify-between gap-2">
        <div className="flex items-center gap-4 text-xs font-medium">
          {pdfUrl && (
            <button
              type="button"
              onClick={() => setTab('pdf')}
              className={`pb-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'pdf' ? 'border-[#1B4332] text-[#1B4332]' : 'border-transparent text-[#4C5B52] hover:text-[#142019]'
              }`}
            >
              Original PDF
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('passage')}
            className={`pb-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'passage' ? 'border-[#1B4332] text-[#1B4332]' : 'border-transparent text-[#4C5B52] hover:text-[#142019]'
            }`}
          >
            Text & Review
          </button>
          <button
            type="button"
            onClick={() => setTab('versions')}
            className={`pb-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'versions' ? 'border-[#1B4332] text-[#1B4332]' : 'border-transparent text-[#4C5B52] hover:text-[#142019]'
            }`}
          >
            Versions ({versions.length})
          </button>
        </div>

        <div className="flex items-center gap-1 pb-1.5">
          {doc?.sourceUrl && (
            <a
              href={doc.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1 text-[#4C5B52] hover:text-[#1B4332]"
              title="Open web snapshot source"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1 text-[#4C5B52] hover:text-[#1B4332]"
              title="Expiring private download link"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {loading && <div className="text-xs text-[#4C5B52]">Loading source passage...</div>}
        {error && <div className="text-xs text-[#8C1D18] bg-[#FDF2F2] border border-[#F2C6C4] p-3 rounded-lg">{error}</div>}

        {!loading && doc && tab === 'pdf' && pdfUrl && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#4C5B52]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={activePageNum <= 1}
                  onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                  className="p-1 rounded border border-[#DCE4DF] disabled:opacity-40 cursor-pointer"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 tabular-nums">
                  Page {activePageNum} / {Math.max(1, doc.pageCount)}
                </span>
                <button
                  type="button"
                  disabled={activePageNum >= Math.max(1, doc.pageCount)}
                  onClick={() => setActivePageNum((p) => p + 1)}
                  className="p-1 rounded border border-[#DCE4DF] disabled:opacity-40 cursor-pointer"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))} className="p-1 rounded border border-[#DCE4DF] cursor-pointer" aria-label="Zoom out">
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={() => setZoom((z) => Math.min(2.0, z + 0.15))} className="p-1 rounded border border-[#DCE4DF] cursor-pointer" aria-label="Zoom in">
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {pdfStatus && <div className="text-xs text-[#4C5B52]">{pdfStatus}</div>}
            <div className="relative overflow-auto border border-[#DCE4DF] rounded-lg bg-[#F1F5F2] p-2">
              <canvas ref={canvasRef} className="max-w-full h-auto block mx-auto" />
              {activeCitation?.bbox && (
                <div
                  className="absolute pointer-events-none border-2 border-[#B08D57] bg-[#B08D57]/15"
                  style={{
                    left: `${activeCitation.bbox.x}%`,
                    top: `${activeCitation.bbox.y}%`,
                    width: `${activeCitation.bbox.w}%`,
                    height: `${activeCitation.bbox.h}%`,
                  }}
                />
              )}
            </div>
            <p className="text-[11px] text-[#4C5B52]">
              If exact region precision is unavailable on scanned pages, switch to <strong>Text & Review</strong> to inspect the verified quote.
            </p>
          </div>
        )}

        {!loading && doc && tab === 'passage' && (
          <div className="space-y-3">
            {/* Page selector & Raw/Cleaned switch */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 text-xs">
                <button
                  type="button"
                  disabled={activePageNum <= 1}
                  onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                  className="p-1 border border-[#DCE4DF] rounded disabled:opacity-40 cursor-pointer"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 tabular-nums text-[#4C5B52]">
                  Page {activePageNum} of {Math.max(1, pages.length)}
                </span>
                <button
                  type="button"
                  disabled={activePageNum >= pages.length}
                  onClick={() => setActivePageNum((p) => p + 1)}
                  className="p-1 border border-[#DCE4DF] rounded disabled:opacity-40 cursor-pointer"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1 bg-[#F2F7F4] p-0.5 rounded-md text-xs">
                <button
                  type="button"
                  onClick={() => setTextView('cleaned')}
                  className={`px-2 py-1 rounded cursor-pointer ${textView === 'cleaned' ? 'bg-white text-[#1B4332] font-medium' : 'text-[#4C5B52]'}`}
                >
                  Cleaned
                </button>
                <button
                  type="button"
                  onClick={() => setTextView('raw')}
                  className={`px-2 py-1 rounded cursor-pointer ${textView === 'raw' ? 'bg-white text-[#1B4332] font-medium' : 'text-[#4C5B52]'}`}
                >
                  Original OCR
                </button>
              </div>
            </div>

            {/* Timestamp metadata for media transcripts */}
            {doc.sourceType === 'audio' || doc.sourceType === 'video' ? (
              <div className="flex items-center gap-1.5 text-xs text-[#4C5B52]">
                <Clock className="w-3.5 h-3.5 text-[#8A6A32]" />
                <span>Timestamped transcript — confirm exact phrasing against the recording.</span>
              </div>
            ) : null}

            {/* OCR / Uncertainty Warnings */}
            {(currentPage?.needsReview || (doc.reviewFlags?.length ?? 0) > 0) && (
              <div className="bg-[#FDF8EC] border border-[#E5D2A7] rounded-lg p-3 text-xs text-[#6B4F1F] space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Review flagged for uncertain text or signature</span>
                </div>
                {currentPage?.reviewNote && <p>{currentPage.reviewNote}</p>}
                <p className="text-[11px] opacity-85">
                  Never guess missing prices or assume an unsigned draft is binding. Edit below to save a verified version.
                </p>
              </div>
            )}

            {/* Bounding box highlight note if scanned */}
            {currentPage?.extractionMethod === 'gemini_vision' && !pdfUrl && (
              <div className="text-[11px] text-[#4C5B52] bg-[#F2F7F4] border border-[#DCE4DF] rounded-md px-2.5 py-1.5">
                Scanned record excerpt ({currentPage.extractionMethod.replace('_', ' ')}). Exact PDF coordinate highlighting is unavailable when no original PDF binary is attached.
              </div>
            )}

            {editing ? (
              <div className="space-y-2">
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={14}
                  className="w-full p-3 text-xs font-mono border border-[#1B4332] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 text-xs border border-[#DCE4DF] rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveCorrection}
                    className="px-3 py-1.5 text-xs bg-[#1B4332] text-white rounded-md cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Re-indexing...' : 'Save & Re-index'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="prose-legal text-sm text-[#142019] bg-[#F8FAF8] border border-[#DCE4DF] rounded-lg p-4 leading-relaxed">
                  {displayText
                    ? renderHighlightedText(displayText, quoteToHighlight)
                    : <span className="text-xs text-[#4C5B52] italic">No extracted text stored for this page.</span>}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditText(currentPage?.cleanedText || currentPage?.rawText || '');
                    setEditing(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-[#1B4332] hover:underline cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Correct OCR text and re-index
                </button>
              </div>
            )}
          </div>
        )}

        {!loading && doc && tab === 'versions' && (
          <div className="space-y-3">
            {versions.length === 0 ? (
              <p className="text-xs text-[#4C5B52]">No version history recorded yet.</p>
            ) : (
              versions.map((v) => (
                <div key={v.id} className="border-b border-[#DCE4DF] pb-3 last:border-b-0">
                  <div className="flex items-center justify-between text-xs font-medium text-[#142019]">
                    <span className="tabular-nums">Version {v.versionNumber}</span>
                    <span className="text-[#4C5B52] font-normal tabular-nums">
                      {new Date(v.createdAt).toLocaleDateString('en-IN')}
                    </span>
                  </div>
                  <p className="text-xs text-[#4C5B52] mt-1">{v.summaryNote}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
