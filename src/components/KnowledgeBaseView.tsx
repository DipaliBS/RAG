import React, { useRef, useState } from 'react';
import {
  Upload,
  FilePlus2,
  FolderPlus,
  Search,
  Eye,
  RefreshCw,
  Trash2,
  AlertTriangle,
  CheckSquare,
  Square,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { CollectionRecord, DocumentRecord } from '../types';

interface KnowledgeBaseViewProps {
  caseId: number;
  documents: DocumentRecord[];
  collections: CollectionRecord[];
  selectedDocIds: number[];
  onToggleSelectDoc: (docId: number) => void;
  onSelectAll: (ids: number[]) => void;
  onInspectDoc: (docId: number) => void;
  onRefresh: () => void;
}

export function KnowledgeBaseView({
  caseId,
  documents,
  collections,
  selectedDocIds,
  onToggleSelectDoc,
  onSelectAll,
  onInspectDoc,
  onRefresh,
}: KnowledgeBaseViewProps) {
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [search, setSearch] = useState('');
  const [activeCollection, setActiveCollection] = useState<number | 'all'>('all');

  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteTags, setPasteTags] = useState('');
  const [newColName, setNewColName] = useState('');
  const [showNewCol, setShowNewCol] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadError('');
    setUploadNotice('');
    const warnings: string[] = [];

    for (const file of Array.from(fileList)) {
      try {
        const fd = new FormData();
        fd.append('file', file);
        if (activeCollection !== 'all') {
          fd.append('collectionId', String(activeCollection));
        }
        const res = await authFetch(`/api/cases/${caseId}/documents/upload`, {
          method: 'POST',
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) {
          setUploadError(data.error || `Failed to upload ${file.name}.`);
        } else if (data.duplicateWarning) {
          warnings.push(data.duplicateWarning);
        }
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : `Upload error on ${file.name}.`);
      }
    }

    setUploading(false);
    setUploadNotice(
      warnings.length
        ? `Uploaded. ${warnings.join(' ')}`
        : 'Upload accepted. Indexing job is running — status changes to Ready only after indexing finishes.'
    );
    onRefresh();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    setUploading(true);
    try {
      const res = await authFetch(`/api/cases/${caseId}/documents/text`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle.trim(),
          text: pasteText.trim(),
          tags: pasteTags.split(',').map((t) => t.trim()).filter(Boolean),
          collectionId: activeCollection !== 'all' ? activeCollection : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadError(data.error || 'Could not save pasted text.');
        return;
      }
      setShowPasteModal(false);
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setUploadNotice('Text saved and indexed.');
      onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    await authFetch(`/api/cases/${caseId}/collections`, {
      method: 'POST',
      body: JSON.stringify({ name: newColName.trim() }),
    });
    setNewColName('');
    setShowNewCol(false);
    onRefresh();
  };

  const handleReprocess = async (docId: number) => {
    await authFetch(`/api/documents/${docId}/reprocess`, { method: 'POST' });
    setUploadNotice('Reprocessing job queued.');
    onRefresh();
  };

  const handleDelete = async (doc: DocumentRecord) => {
    await authFetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
    setUploadNotice(`"${doc.title}" disabled and derived index purged.`);
    onRefresh();
  };

  const filtered = documents.filter((d) => {
    const matchCol = activeCollection === 'all' || d.collectionId === activeCollection;
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      d.title.toLowerCase().includes(q) ||
      d.originalFilename.toLowerCase().includes(q) ||
      d.tags.some((t) => t.toLowerCase().includes(q)) ||
      d.docCategory.toLowerCase().includes(q);
    return matchCol && matchSearch;
  });

  const formatCategory = (cat: string) => cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-editorial text-3xl font-bold text-[#142019]">Knowledge Base</h2>
          <p className="text-sm text-[#4C5B52] mt-1">
            Upload PDFs, scanned records, DOCX, spreadsheets, images, audio/video, or pasted notes. Select which sources ground your research chat.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewCol((v) => !v)}
            className="px-3 py-2 text-xs font-medium border border-[#DCE4DF] bg-white hover:bg-[#F2F7F4] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            New Collection
          </button>
          <button
            type="button"
            onClick={() => setShowPasteModal(true)}
            className="px-3 py-2 text-xs font-medium border border-[#DCE4DF] bg-white hover:bg-[#F2F7F4] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            Paste Text
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-4 py-2 text-xs font-medium bg-[#1B4332] hover:bg-[#23533E] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5" />
            {uploading ? 'Uploading...' : 'Upload Files'}
          </button>
        </div>
      </div>

      {showNewCol && (
        <form onSubmit={handleCreateCollection} className="flex items-center gap-2 bg-white border border-[#DCE4DF] rounded-lg p-3 max-w-md">
          <input
            type="text"
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            placeholder="Collection name (e.g., Pleadings)"
            className="flex-1 text-xs px-2.5 py-1.5 border border-[#DCE4DF] rounded-md focus:outline-none focus:border-[#1B4332]"
          />
          <button type="submit" className="px-3 py-1.5 text-xs bg-[#1B4332] text-white rounded-md cursor-pointer">
            Add
          </button>
        </form>
      )}

      {/* Drag & Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          uploadFiles(e.dataTransfer.files);
        }}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        className={`border border-dashed rounded-xl px-6 py-6 text-center cursor-pointer transition-colors ${
          dragActive
            ? 'border-[#1B4332] bg-[#E6EFEA]'
            : 'border-[#B9C8BF] bg-white hover:border-[#1B4332] hover:bg-[#F2F7F4]/50'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept=".pdf,.docx,.doc,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.mp4,.webm"
          onChange={(e) => uploadFiles(e.target.files)}
        />
        <Upload className="w-5 h-5 text-[#1B4332] mx-auto mb-2" aria-hidden="true" />
        <p className="text-sm font-medium text-[#142019]">
          Drop files here or click to browse
        </p>
        <p className="text-xs text-[#4C5B52] mt-1">
          PDF, Scanned PDF, DOCX, TXT, Markdown, XLSX/CSV, Images, Audio & Video · Max 20 MB per file
        </p>
      </div>

      {uploadError && (
        <div role="alert" className="text-xs text-[#8C1D18] bg-[#FDF2F2] border border-[#F2C6C4] rounded-lg px-4 py-2.5">
          {uploadError}
        </div>
      )}
      {uploadNotice && (
        <div role="status" className="text-xs text-[#1B4332] bg-[#F2F7F4] border border-[#C6DDD0] rounded-lg px-4 py-2.5">
          {uploadNotice}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4DF] pb-3">
        <div className="flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveCollection('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              activeCollection === 'all' ? 'bg-[#1B4332] text-white' : 'text-[#4C5B52] hover:bg-[#F2F7F4]'
            }`}
          >
            All ({documents.length})
          </button>
          {collections.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActiveCollection(c.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                activeCollection === c.id ? 'bg-[#1B4332] text-white' : 'text-[#4C5B52] hover:bg-[#F2F7F4]'
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#4C5B52] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter sources..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-[#DCE4DF] rounded-md focus:outline-none focus:border-[#1B4332] w-48"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              const readyIds = filtered.filter((d) => d.status === 'ready').map((d) => d.id);
              onSelectAll(readyIds);
            }}
            className="text-xs text-[#1B4332] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Select all ready
          </button>
        </div>
      </div>

      {/* Document Table */}
      <div className="bg-white border border-[#DCE4DF] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#DCE4DF] bg-[#F8FAF8] text-[11px] font-medium text-[#4C5B52]">
                <th className="py-2.5 px-3 w-10">Use</th>
                <th className="py-2.5 px-3">Source Document</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Status & Progress</th>
                <th className="py-2.5 px-3 text-right">Quality</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE4DF] text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#4C5B52]">
                    No documents match your filter. Upload a file or paste text above.
                  </td>
                </tr>
              ) : (
                filtered.map((doc) => {
                  const isSelected = selectedDocIds.includes(doc.id);
                  const hasFlags = (doc.reviewFlags?.length ?? 0) > 0;
                  return (
                    <tr key={doc.id} className="hover:bg-[#F8FAF8] transition-colors">
                      <td className="py-3 px-3 align-top">
                        <button
                          type="button"
                          onClick={() => onToggleSelectDoc(doc.id)}
                          aria-label={isSelected ? `Exclude ${doc.title}` : `Include ${doc.title}`}
                          className="text-[#1B4332] cursor-pointer mt-0.5"
                        >
                          {isSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-[#9FB0A6]" />}
                        </button>
                      </td>
                      <td className="py-3 px-3 align-top max-w-sm">
                        <button
                          type="button"
                          onClick={() => onInspectDoc(doc.id)}
                          className="font-medium text-[#142019] hover:text-[#1B4332] text-left hover:underline cursor-pointer"
                        >
                          {doc.title}
                        </button>
                        <div className="text-[11px] text-[#4C5B52] mt-0.5 tabular-nums">
                          v{doc.versionNumber} · {doc.pageCount || 1} p.
                          {doc.documentDate ? ` · ${doc.documentDate}` : ''}
                          {doc.tags.length > 0 ? ` · ${doc.tags.slice(0, 3).join(', ')}` : ''}
                        </div>
                        {hasFlags && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-[#8A6A32] mt-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{doc.reviewFlags.length} review flag(s)</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-[#4C5B52] whitespace-nowrap">
                        {formatCategory(doc.docCategory)}
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <div className={`font-medium ${
                          doc.status === 'ready'
                            ? 'text-[#1B4332]'
                            : doc.status === 'error'
                              ? 'text-[#8C1D18]'
                              : 'text-[#8A6A32]'
                        }`}>
                          {doc.status === 'ready'
                            ? 'Ready'
                            : doc.status === 'error'
                              ? 'Error'
                              : doc.status === 'processing'
                                ? `Indexing (${doc.latestJob?.progressPercent ?? 40}%)`
                                : 'Queued'}
                        </div>
                        {doc.status === 'processing' && (
                          <div className="w-24 h-1.5 bg-[#E6EFEA] rounded-full mt-1 overflow-hidden">
                            <div
                              className="h-full bg-[#1B4332]"
                              style={{ width: `${doc.latestJob?.progressPercent ?? 40}%` }}
                            />
                          </div>
                        )}
                        {doc.errorMessage && (
                          <p className="text-[11px] text-[#8C1D18] max-w-[200px] truncate mt-0.5">{doc.errorMessage}</p>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top text-right tabular-nums text-[#4C5B52]">
                        {doc.ocrQualityScore}%
                      </td>
                      <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onInspectDoc(doc.id)}
                            className="p-1.5 text-[#4C5B52] hover:text-[#1B4332] hover:bg-[#F2F7F4] rounded cursor-pointer"
                            title="Inspect & correct text"
                            aria-label={`Inspect ${doc.title}`}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReprocess(doc.id)}
                            className="p-1.5 text-[#4C5B52] hover:text-[#1B4332] hover:bg-[#F2F7F4] rounded cursor-pointer"
                            title="Reprocess indexing"
                            aria-label={`Reprocess ${doc.title}`}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(doc)}
                            className="p-1.5 text-[#4C5B52] hover:text-[#8C1D18] hover:bg-[#FDF2F2] rounded cursor-pointer"
                            title="Delete and purge derived index"
                            aria-label={`Delete ${doc.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paste Text Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE4DF] rounded-xl w-full max-w-xl p-6 space-y-4">
            <h3 className="font-editorial text-2xl font-bold text-[#142019]">Add Pasted Legal Text</h3>
            <form onSubmit={handlePasteSubmit} className="space-y-3">
              <div>
                <label htmlFor="paste-title" className="block text-xs font-medium mb-1">Title</label>
                <input
                  id="paste-title"
                  type="text"
                  required
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder="e.g., Board Resolution Extract dated 12 May 2024"
                  className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
                />
              </div>
              <div>
                <label htmlFor="paste-tags" className="block text-xs font-medium mb-1">Tags (comma-separated)</label>
                <input
                  id="paste-tags"
                  type="text"
                  value={pasteTags}
                  onChange={(e) => setPasteTags(e.target.value)}
                  placeholder="Notice, Amendment, Draft"
                  className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
                />
              </div>
              <div>
                <label htmlFor="paste-body" className="block text-xs font-medium mb-1">Document text</label>
                <textarea
                  id="paste-body"
                  required
                  rows={8}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste clauses, notes, correspondence, or statute text..."
                  className="w-full px-3 py-2 text-xs font-mono border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasteModal(false)}
                  className="px-4 py-2 text-xs border border-[#DCE4DF] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-2 text-xs bg-[#1B4332] text-white rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {uploading ? 'Indexing...' : 'Save & Index'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
