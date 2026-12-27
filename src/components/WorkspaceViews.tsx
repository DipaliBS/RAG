import React, { useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  ExternalLink,
  Check,
  X,
  Play,
  Globe,
  FileDown,
  Wifi,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type {
  AppUser,
  CaseRecord,
  ModelOption,
  ReportRecord,
  SavedAnswerRecord,
  TemplateRecord,
  WebSourceRecord,
} from '../types';

async function downloadExport(endpoint: string, payload: Record<string, unknown>, filename: string) {
  const res = await authFetch(endpoint, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Export failed.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Cases Manager
// ---------------------------------------------------------------------------
export function CasesView({
  cases,
  activeCaseId,
  onSelectCase,
  onRefresh,
}: {
  cases: CaseRecord[];
  activeCaseId: number | null;
  onSelectCase: (id: number) => void;
  onRefresh: () => void;
}) {
  const [title, setTitle] = useState('');
  const [matterNumber, setMatterNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India');
  const [court, setCourt] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title, matterNumber, jurisdiction, court, description }),
      });
      if (res.ok) {
        const data = await res.json();
        setTitle('');
        setMatterNumber('');
        setCourt('');
        setDescription('');
        onRefresh();
        if (data.case?.id) onSelectCase(data.case.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number) => {
    await authFetch(`/api/cases/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="font-editorial text-3xl font-bold text-[#142019]">Matters & Cases</h2>
        <p className="text-sm text-[#4C5B52] mt-1">
          Each matter maintains strictly separated documents, chat history, citations, and exports.
        </p>
      </div>

      <form onSubmit={handleCreate} className="bg-white border border-[#DCE4DF] rounded-xl p-6 space-y-4">
        <h3 className="text-sm font-semibold text-[#142019]">Open a New Matter</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Case title (e.g., Rao Builders v. Kaveri Logistics)"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
          <input
            value={matterNumber}
            onChange={(e) => setMatterNumber(e.target.value)}
            placeholder="Matter number (optional)"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
          <input
            value={jurisdiction}
            onChange={(e) => setJurisdiction(e.target.value)}
            placeholder="Jurisdiction (e.g., India — Delhi HC)"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
          <input
            value={court}
            onChange={(e) => setCourt(e.target.value)}
            placeholder="Court or tribunal"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
        </div>
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Brief issue summary (optional)"
          className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
        />
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 text-xs font-medium bg-[#1B4332] hover:bg-[#23533E] text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          {busy ? 'Creating...' : 'Create Matter'}
        </button>
      </form>

      <div className="divide-y divide-[#DCE4DF] bg-white border border-[#DCE4DF] rounded-xl">
        {cases.map((c) => (
          <div key={c.id} className="p-5 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectCase(c.id)}
                  className="font-semibold text-base text-[#142019] hover:text-[#1B4332] hover:underline cursor-pointer text-left"
                >
                  {c.title}
                </button>
                {c.id === activeCaseId && (
                  <span className="text-xs font-medium text-[#1B4332]">· Active</span>
                )}
              </div>
              <div className="text-xs text-[#4C5B52] mt-1 tabular-nums">
                {c.matterNumber || 'No number'} · {c.jurisdiction}
                {c.court ? ` · ${c.court}` : ''}
                {c.isSample ? ' · Fictional sample case' : ''}
              </div>
              {c.description && <p className="text-xs text-[#4C5B52] mt-2 leading-relaxed">{c.description}</p>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectCase(c.id)}
                className="px-3 py-1.5 text-xs border border-[#DCE4DF] hover:bg-[#F2F7F4] rounded-md cursor-pointer"
              >
                Open
              </button>
              <button
                type="button"
                onClick={() => handleDelete(c.id)}
                className="p-1.5 text-[#4C5B52] hover:text-[#8C1D18] rounded-md cursor-pointer"
                aria-label={`Delete ${c.title}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Saved Answers View
// ---------------------------------------------------------------------------
export function SavedAnswersView({
  savedAnswers,
  onRefresh,
}: {
  savedAnswers: SavedAnswerRecord[];
  onRefresh: () => void;
}) {
  const handleDelete = async (id: number) => {
    await authFetch(`/api/saved-answers/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h2 className="font-editorial text-3xl font-bold text-[#142019]">Saved Answers</h2>
        <p className="text-sm text-[#4C5B52] mt-1">Bookmarked research findings with verified references ready for export.</p>
      </div>
      {savedAnswers.length === 0 ? (
        <div className="bg-white border border-[#DCE4DF] rounded-xl p-10 text-center text-sm text-[#4C5B52]">
          No saved answers in this matter yet. Click <strong>Save</strong> beneath any research answer in chat.
        </div>
      ) : (
        <div className="space-y-4">
          {savedAnswers.map((item) => (
            <div key={item.id} className="bg-white border border-[#DCE4DF] rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#142019]">{item.title}</h3>
                  <div className="text-xs text-[#4C5B52] tabular-nums mt-0.5">
                    Saved {new Date(item.createdAt).toLocaleDateString('en-IN')} · {item.citations.length} reference(s)
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => downloadExport('/api/export/pdf', { title: item.title, content: item.content, citations: item.citations }, `${item.title.slice(0, 40)}.pdf`)}
                    className="px-2.5 py-1 text-xs border border-[#DCE4DF] hover:bg-[#F2F7F4] rounded inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadExport('/api/export/docx', { title: item.title, content: item.content, citations: item.citations }, `${item.title.slice(0, 40)}.docx`)}
                    className="px-2.5 py-1 text-xs border border-[#DCE4DF] hover:bg-[#F2F7F4] rounded inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileDown className="w-3 h-3" /> DOCX
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="p-1.5 text-[#4C5B52] hover:text-[#8C1D18] cursor-pointer"
                    aria-label="Delete saved answer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="prose-legal text-sm text-[#142019] whitespace-pre-wrap">{item.content}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Website Sources (SSRF-Safe Public URL & Sitemap Import)
// ---------------------------------------------------------------------------
export function WebSourcesView({
  caseId,
  webSources,
  onRefresh,
  onInspectDoc,
}: {
  caseId: number;
  webSources: WebSourceRecord[];
  onRefresh: () => void;
  onInspectDoc: (docId: number) => void;
}) {
  const [url, setUrl] = useState('');
  const [schedule, setSchedule] = useState('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await authFetch(`/api/cases/${caseId}/web-sources`, {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), refreshSchedule: schedule }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not import this web page.');
        return;
      }
      setUrl('');
      setNotice('Public snapshot captured and indexed. Review and approve it below.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const setApproval = async (id: number, approvalStatus: 'approved' | 'rejected') => {
    await authFetch(`/api/web-sources/${id}/approve`, {
      method: 'PATCH',
      body: JSON.stringify({ approvalStatus }),
    });
    onRefresh();
  };

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <h2 className="font-editorial text-3xl font-bold text-[#142019]">Website Sources</h2>
        <p className="text-sm text-[#4C5B52] mt-1">
          Import permitted public legal URLs or XML sitemaps. Private networks, redirects, and local addresses are blocked automatically.
        </p>
      </div>

      <form onSubmit={handleImport} className="bg-white border border-[#DCE4DF] rounded-xl p-5 flex flex-col sm:flex-row gap-3">
        <input
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.org/public-act-or-sitemap.xml"
          className="flex-1 px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
        />
        <select
          value={schedule}
          onChange={(e) => setSchedule(e.target.value)}
          className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg bg-white"
        >
          <option value="manual">Manual refresh</option>
          <option value="weekly">Weekly refresh</option>
          <option value="monthly">Monthly refresh</option>
        </select>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 text-xs font-medium bg-[#1B4332] hover:bg-[#23533E] text-white rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <Globe className="w-3.5 h-3.5" />
          {busy ? 'Fetching...' : 'Capture Snapshot'}
        </button>
      </form>

      {error && <div className="text-xs text-[#8C1D18] bg-[#FDF2F2] border border-[#F2C6C4] p-3 rounded-lg">{error}</div>}
      {notice && <div className="text-xs text-[#1B4332] bg-[#F2F7F4] border border-[#C6DDD0] p-3 rounded-lg">{notice}</div>}

      <div className="bg-white border border-[#DCE4DF] rounded-xl divide-y divide-[#DCE4DF]">
        {webSources.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#4C5B52]">No website snapshots captured for this matter yet.</div>
        ) : (
          webSources.map((ws) => (
            <div key={ws.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[#142019] truncate">{ws.title || ws.url}</span>
                  <a href={ws.url} target="_blank" rel="noopener noreferrer" className="text-[#4C5B52] hover:text-[#1B4332]">
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="text-xs text-[#4C5B52] mt-0.5">
                  {ws.sourceKind} · {ws.refreshSchedule} refresh · Status: <strong className="capitalize">{ws.approvalStatus}</strong>
                </div>
                {ws.diffSummary && <p className="text-xs text-[#4C5B52] mt-1">{ws.diffSummary}</p>}
              </div>
              <div className="flex items-center gap-2">
                {ws.documentId && (
                  <button
                    type="button"
                    onClick={() => onInspectDoc(ws.documentId!)}
                    className="px-2.5 py-1 text-xs border border-[#DCE4DF] rounded hover:bg-[#F2F7F4] cursor-pointer"
                  >
                    Snapshot
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setApproval(ws.id, 'approved')}
                  className="p-1.5 text-[#1B4332] hover:bg-[#F2F7F4] rounded cursor-pointer"
                  title="Approve source"
                >
                  <Check className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setApproval(ws.id, 'rejected')}
                  className="p-1.5 text-[#8C1D18] hover:bg-[#FDF2F2] rounded cursor-pointer"
                  title="Reject source"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports & Custom Templates
// ---------------------------------------------------------------------------
export function ReportsTemplatesView({
  templates,
  reports,
  onRunTemplate,
  onRefresh,
}: {
  templates: TemplateRecord[];
  reports: ReportRecord[];
  onRunTemplate: (promptText: string, label: string) => void;
  onRefresh: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [promptText, setPromptText] = useState('');

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !promptText.trim()) return;
    await authFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ name, description, promptText }),
    });
    setName('');
    setDescription('');
    setPromptText('');
    onRefresh();
  };

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h2 className="font-editorial text-3xl font-bold text-[#142019]">Reports & Templates</h2>
        <p className="text-sm text-[#4C5B52] mt-1">
          Run structured Indian legal workflows across your selected documents and export grounded memos to PDF or DOCX.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {templates.map((t) => (
          <div key={t.id} className="bg-white border border-[#DCE4DF] rounded-xl p-5 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#142019]">{t.name}</h3>
              <p className="text-xs text-[#4C5B52] mt-1 leading-relaxed">{t.description || t.promptText.slice(0, 140)}</p>
            </div>
            <div>
              <button
                type="button"
                onClick={() => onRunTemplate(t.promptText, t.name)}
                className="px-3 py-1.5 text-xs font-medium bg-[#1B4332] hover:bg-[#23533E] text-white rounded-md inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3 h-3" /> Run in Chat
              </button>
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={handleSaveTemplate} className="bg-white border border-[#DCE4DF] rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[#142019]">Create Custom Template</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Template name (e.g., Lease Indemnity Audit)"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description"
            className="px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
          />
        </div>
        <textarea
          required
          rows={3}
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          placeholder="Instructions for how Caseleaf AI should review the selected sources..."
          className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg focus:outline-none focus:border-[#1B4332]"
        />
        <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#1B4332] text-white rounded-lg cursor-pointer">
          Save Template
        </button>
      </form>

      {reports.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[#142019]">Generated Reports</h3>
          <div className="bg-white border border-[#DCE4DF] rounded-xl divide-y divide-[#DCE4DF]">
            {reports.map((r) => (
              <div key={r.id} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-[#142019]">{r.title}</div>
                  <div className="text-xs text-[#4C5B52] tabular-nums">
                    {r.reportType.replace(/_/g, ' ')} · {new Date(r.createdAt).toLocaleDateString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadExport('/api/export/pdf', { title: r.title, content: r.content, citations: r.citations }, `${r.title.slice(0, 40)}.pdf`)}
                    className="px-2.5 py-1 text-xs border border-[#DCE4DF] rounded hover:bg-[#F2F7F4] cursor-pointer"
                  >
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadExport('/api/export/docx', { title: r.title, content: r.content, citations: r.citations }, `${r.title.slice(0, 40)}.docx`)}
                    className="px-2.5 py-1 text-xs border border-[#DCE4DF] rounded hover:bg-[#F2F7F4] cursor-pointer"
                  >
                    DOCX
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings View (No API Key Input — Server-Side Secret Managed)
// ---------------------------------------------------------------------------
export function SettingsView({
  user,
  models,
  geminiConfigured,
  onUpdated,
}: {
  user: AppUser;
  models: ModelOption[];
  geminiConfigured: boolean;
  onUpdated: (u: AppUser) => void;
}) {
  const [role, setRole] = useState<'lawyer' | 'student'>(user.role === 'student' ? 'student' : 'lawyer');
  const [language, setLanguage] = useState<'English' | 'Hindi' | 'Hinglish'>(user.preferredLanguage);
  const [selectedModel, setSelectedModel] = useState(user.selectedModel || 'gemini-helium');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [testing, setTesting] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    setSaveMsg('');
    try {
      const res = await authFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ role, preferredLanguage: language, selectedModel }),
      });
      if (res.ok) {
        const data = await res.json();
        onUpdated(data.user);
        setSaveMsg('Preferences saved.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await authFetch('/api/models/test', {
        method: 'POST',
        body: JSON.stringify({ modelId: selectedModel }),
      });
      const data = await res.json();
      setTestResult(data);
    } catch {
      setTestResult({ ok: false, message: 'Could not run connection test right now.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="p-6 lg:p-8 max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="font-editorial text-3xl font-bold text-[#142019]">Settings</h2>
        <p className="text-sm text-[#4C5B52] mt-1">
          Configure your research language, role, and Gemini model selection.
        </p>
      </div>

      <div className="bg-white border border-[#DCE4DF] rounded-xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="pref-role" className="block text-xs font-medium text-[#142019] mb-1">Workspace role</label>
            <select
              id="pref-role"
              value={role}
              onChange={(e) => setRole(e.target.value as 'lawyer' | 'student')}
              className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg bg-white"
            >
              <option value="lawyer">Lawyer / Chamber</option>
              <option value="student">Law Student</option>
            </select>
          </div>

          <div>
            <label htmlFor="pref-lang" className="block text-xs font-medium text-[#142019] mb-1">Answer language</label>
            <select
              id="pref-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
              className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg bg-white"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Hinglish">Hinglish</option>
            </select>
          </div>
        </div>

        <div className="border-t border-[#DCE4DF] pt-5 space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="pref-model" className="text-xs font-semibold text-[#142019]">
              Gemini Model Selection
            </label>
            <span className={`text-xs ${geminiConfigured ? 'text-[#1B4332]' : 'text-[#8A6A32]'}`}>
              {geminiConfigured ? 'Server key configured' : 'Server key not detected — Local Search active'}
            </span>
          </div>

          <select
            id="pref-model"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-[#DCE4DF] rounded-lg bg-white"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          <p className="text-xs text-[#4C5B52]">
            {models.find((m) => m.id === selectedModel)?.description}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-3.5 py-2 text-xs font-medium border border-[#DCE4DF] hover:bg-[#F2F7F4] rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Wifi className="w-3.5 h-3.5" />
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 text-xs font-medium bg-[#1B4332] hover:bg-[#23533E] text-white rounded-lg cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
            {saveMsg && <span className="text-xs text-[#1B4332]">{saveMsg}</span>}
          </div>

          {testResult && (
            <div className={`text-xs p-3 rounded-lg border ${
              testResult.ok
                ? 'bg-[#F2F7F4] border-[#C6DDD0] text-[#1B4332]'
                : 'bg-[#FDF8EC] border-[#E5D2A7] text-[#6B4F1F]'
            }`}>
              {testResult.message}
              {testResult.ok && testResult.latencyMs ? ` (${testResult.latencyMs} ms)` : ''}
            </div>
          )}
        </div>

        <div className="border-t border-[#DCE4DF] pt-4 text-xs text-[#4C5B52] leading-relaxed">
          Keys are managed strictly on the server via environment variables (<strong>Settings → Secrets</strong> in AI Studio, or Vercel Environment Variables after deployment). Caseleaf AI never asks for or stores API keys in browser storage.
        </div>
      </div>
    </div>
  );
}
