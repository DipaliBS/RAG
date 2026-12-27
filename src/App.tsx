import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Scale,
  PanelLeft,
  Plus,
  MessageSquare,
  FolderOpen,
  Briefcase,
  Bookmark,
  Globe,
  FileText,
  Settings,
  LogOut,
  Search,
  Send,
  Copy,
  RotateCcw,
  Trash2,
  BookmarkPlus,
  Edit2,
  Check,
  Download,
  AlertCircle,
  PanelRight,
} from 'lucide-react';
import { auth, authFetch, logOut } from './lib/firebase';
import { AuthScreen } from './components/AuthScreen';
import { SourceViewer } from './components/SourceViewer';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import {
  CasesView,
  ReportsTemplatesView,
  SavedAnswersView,
  SettingsView,
  WebSourcesView,
} from './components/WorkspaceViews';
import type {
  AppUser,
  CaseRecord,
  ChatMessageRecord,
  ChatThreadRecord,
  CitationItem,
  CollectionRecord,
  DocumentRecord,
  ModelOption,
  ReportRecord,
  SavedAnswerRecord,
  TemplateRecord,
  WebSourceRecord,
} from './types';

type NavView = 'chat' | 'knowledge' | 'cases' | 'saved' | 'web' | 'reports' | 'settings';

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<number | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [threads, setThreads] = useState<ChatThreadRecord[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswerRecord[]>([]);
  const [webSources, setWebSources] = useState<WebSourceRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(false);

  const [view, setView] = useState<NavView>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [viewerDocId, setViewerDocId] = useState<number | null>(null);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);

  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [composer, setComposer] = useState('');
  const [answerLang, setAnswerLang] = useState<'English' | 'Hindi' | 'Hinglish'>('English');
  const [answerMode, setAnswerMode] = useState<'gemini' | 'local_search'>('gemini');
  const [asking, setAsking] = useState(false);
  const [chatError, setChatError] = useState('');
  const [toast, setToast] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const bootstrap = useCallback(async () => {
    if (!fbUser) return;
    try {
      const res = await authFetch('/api/bootstrap', { method: 'POST' });
      if (!res.ok) return;
      const data = await res.json();
      setAppUser(data.user);
      setCases(data.cases || []);
      setTemplates(data.templates || []);
      setModels(data.models || []);
      setGeminiConfigured(Boolean(data.geminiConfigured));
      if (data.user?.preferredLanguage) {
        setAnswerLang(data.user.preferredLanguage);
      }
      if (!data.geminiConfigured) {
        setAnswerMode('local_search');
      }
      if (data.cases?.length && !activeCaseId) {
        setActiveCaseId(data.cases[0].id);
      }
    } catch (err) {
      console.error('Bootstrap error:', err);
    }
  }, [fbUser, activeCaseId]);

  useEffect(() => {
    if (fbUser) bootstrap();
  }, [fbUser, bootstrap]);

  const loadCaseData = useCallback(async (caseId: number) => {
    try {
      const [docsRes, colsRes, threadsRes, savedRes, webRes, repRes] = await Promise.all([
        authFetch(`/api/cases/${caseId}/documents`),
        authFetch(`/api/cases/${caseId}/collections`),
        authFetch(`/api/cases/${caseId}/threads`),
        authFetch(`/api/cases/${caseId}/saved-answers`),
        authFetch(`/api/cases/${caseId}/web-sources`),
        authFetch(`/api/cases/${caseId}/reports`),
      ]);
      const [docsData, colsData, threadsData, savedData, webData, repData] = await Promise.all([
        docsRes.json(),
        colsRes.json(),
        threadsRes.json(),
        savedRes.json(),
        webRes.json(),
        repRes.json(),
      ]);

      const loadedDocs: DocumentRecord[] = docsData.documents || [];
      setDocuments(loadedDocs);
      setCollections(colsData.collections || []);
      setThreads(threadsData.threads || []);
      setSavedAnswers(savedData.savedAnswers || []);
      setWebSources(webData.webSources || []);
      setReports(repData.reports || []);

      const readyIds = loadedDocs.filter((d) => d.status === 'ready').map((d) => d.id);
      setSelectedDocIds((prev) => {
        const valid = prev.filter((id) => readyIds.includes(id));
        return valid.length ? valid : readyIds;
      });

      if (threadsData.threads?.length) {
        setActiveThreadId((prev) =>
          threadsData.threads.some((t: ChatThreadRecord) => t.id === prev)
            ? prev
            : threadsData.threads[0].id
        );
      } else {
        setActiveThreadId(null);
        setMessages([]);
      }
    } catch (err) {
      console.error('Load case data error:', err);
    }
  }, []);

  useEffect(() => {
    if (fbUser && activeCaseId) {
      loadCaseData(activeCaseId);
    }
  }, [fbUser, activeCaseId, loadCaseData]);

  // Poll indexing jobs only while any document is queued or processing
  useEffect(() => {
    if (!activeCaseId) return;
    const hasActiveJob = documents.some((d) => d.status === 'queued' || d.status === 'processing');
    if (!hasActiveJob) return;
    const timer = setInterval(() => {
      loadCaseData(activeCaseId);
    }, 2500);
    return () => clearInterval(timer);
  }, [activeCaseId, documents, loadCaseData]);

  const loadThreadMessages = useCallback(async (threadId: number) => {
    try {
      const res = await authFetch(`/api/threads/${threadId}/messages`);
      if (!res.ok) return;
      const data = await res.json();
      setMessages(data.messages || []);
    } catch (err) {
      console.error('Load messages error:', err);
    }
  }, []);

  useEffect(() => {
    if (fbUser && activeThreadId) {
      loadThreadMessages(activeThreadId);
    }
  }, [fbUser, activeThreadId, loadThreadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, asking]);

  const activeCase = useMemo(
    () => cases.find((c) => c.id === activeCaseId) ?? null,
    [cases, activeCaseId]
  );

  const filteredThreads = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(q));
  }, [threads, historyQuery]);

  const readySelectedDocs = useMemo(
    () => documents.filter((d) => d.status === 'ready' && selectedDocIds.includes(d.id)),
    [documents, selectedDocIds]
  );

  const suggestedQuestions = useMemo(() => {
    if (activeCase?.isSample) {
      return [
        'What contradicts the Supplier’s Force Majeure claim and site handover allegation?',
        'Is Addendum No. 1 signed, and what is the revised Batch B unit price?',
        'Distinguish binding obligations from optional services and targets with citations.',
        'Explain the Section 21 arbitration notice deadline in Hinglish.',
      ];
    }
    if (readySelectedDocs.length > 0) {
      return [
        `Summarize key obligations, exceptions, and dates across ${readySelectedDocs.length} selected source(s).`,
        'List any missing signatures, unclear prices, or contradictory statements.',
        'Build a chronological timeline of events grounded in these records.',
      ];
    }
    return ['Upload documents to the Knowledge Base to begin cited legal research.'];
  }, [activeCase, readySelectedDocs]);

  const handleNewResearch = async () => {
    if (!activeCaseId) return;
    const res = await authFetch(`/api/cases/${activeCaseId}/threads`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'New Research',
        selectedDocumentIds: selectedDocIds,
        language: answerLang,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setThreads((prev) => [data.thread, ...prev]);
      setActiveThreadId(data.thread.id);
      setMessages([]);
      setView('chat');
    }
  };

  const handleAsk = async (overrideQuestion?: string, researchMode?: string) => {
    const q = (overrideQuestion ?? composer).trim();
    if (!q || !activeCaseId || asking) return;
    setChatError('');
    setAsking(true);
    setView('chat');

    try {
      let threadId = activeThreadId;
      if (!threadId) {
        const created = await authFetch(`/api/cases/${activeCaseId}/threads`, {
          method: 'POST',
          body: JSON.stringify({
            title: q.slice(0, 68),
            selectedDocumentIds: selectedDocIds,
            language: answerLang,
          }),
        });
        const createdData = await created.json();
        if (!created.ok) throw new Error(createdData.error || 'Could not create thread.');
        threadId = createdData.thread.id;
        setActiveThreadId(threadId);
        setThreads((prev) => [createdData.thread, ...prev]);
      }

      if (!overrideQuestion) setComposer('');

      const res = await authFetch(`/api/threads/${threadId}/ask`, {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          language: answerLang,
          mode: answerMode,
          selectedDocumentIds: selectedDocIds,
          researchMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate answer.');

      setMessages((prev) => [...prev, data.userMessage, data.assistantMessage]);
      loadCaseData(activeCaseId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setAsking(false);
    }
  };

  const handleCopy = (msg: ChatMessageRecord) => {
    navigator.clipboard.writeText(msg.content);
    setCopiedId(msg.id);
    showToast('Copied to clipboard.');
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSaveAnswer = async (msg: ChatMessageRecord) => {
    if (!activeCaseId) return;
    const title = msg.content.replace(/[#*_`]/g, '').split('\n')[0].slice(0, 80) || 'Saved Answer';
    const res = await authFetch(`/api/cases/${activeCaseId}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        messageId: msg.id,
        title,
        content: msg.content,
        citations: msg.citations,
      }),
    });
    if (res.ok) {
      showToast('Saved to matter bookmarks.');
      loadCaseData(activeCaseId);
    }
  };

  const handleDeleteMessage = async (msgId: number) => {
    await authFetch(`/api/messages/${msgId}`, { method: 'DELETE' });
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  };

  const handleExportAnswer = async (msg: ChatMessageRecord, fmt: 'pdf' | 'docx') => {
    const title = `${activeCase?.title || 'Caseleaf'} Research Memo`;
    const res = await authFetch(`/api/export/${fmt}`, {
      method: 'POST',
      body: JSON.stringify({ title, content: msg.content, citations: msg.citations }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Caseleaf_Memo.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openCitation = (c: CitationItem) => {
    setActiveCitation(c);
    setViewerDocId(c.documentId);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAF8] flex items-center justify-center text-sm text-[#4C5B52]">
        Loading Caseleaf AI...
      </div>
    );
  }

  if (!fbUser) {
    return <AuthScreen />;
  }

  const navItems: Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'chat', label: 'Research Chat', icon: MessageSquare },
    { id: 'knowledge', label: 'Knowledge Base', icon: FolderOpen },
    { id: 'cases', label: 'Cases', icon: Briefcase },
    { id: 'saved', label: 'Saved Answers', icon: Bookmark },
    { id: 'web', label: 'Website Sources', icon: Globe },
    { id: 'reports', label: 'Reports & Templates', icon: FileText },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="h-screen w-full overflow-hidden flex bg-[#F8FAF8] text-[#142019]">
      {/* Left Collapsible Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'w-[264px]' : 'w-0'
        } transition-all duration-200 overflow-hidden bg-[#1B4332] text-white flex flex-col shrink-0`}
      >
        <div className="px-4 py-4 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="w-5 h-5 text-[#D8BF8E] shrink-0" aria-hidden="true" />
            <span className="font-editorial text-xl font-bold tracking-tight whitespace-nowrap">
              Caseleaf AI
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="p-1 text-white/75 hover:text-white rounded cursor-pointer"
            aria-label="Collapse sidebar"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Case Switcher */}
        <div className="px-3 py-3 border-b border-white/10 space-y-2">
          <label htmlFor="case-switcher" className="block text-[11px] text-[#B6CCC0]">
            Active Matter
          </label>
          <select
            id="case-switcher"
            value={activeCaseId ?? ''}
            onChange={(e) => setActiveCaseId(Number(e.target.value))}
            className="w-full px-2.5 py-2 text-xs bg-[#122F22] border border-white/15 rounded-lg text-white focus:outline-none focus:border-[#D8BF8E]"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleNewResearch}
            className="w-full py-2 px-3 bg-[#D8BF8E] hover:bg-[#CBB07A] text-[#0F261C] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Research
          </button>
        </div>

        {/* Primary Navigation */}
        <nav className="px-2 py-2 space-y-0.5 border-b border-white/10" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-white/15 text-white' : 'text-[#DCE8E1] hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Searchable History */}
        <div className="flex-1 overflow-hidden flex flex-col px-3 py-3">
          <div className="relative mb-2">
            <Search className="w-3 h-3 text-[#B6CCC0] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Search history..."
              className="w-full pl-7 pr-2.5 py-1.5 text-[11px] bg-[#122F22] border border-white/10 rounded-md text-white placeholder:text-[#9DB6A8] focus:outline-none focus:border-[#D8BF8E]"
            />
          </div>
          <div className="flex-1 overflow-y-auto space-y-0.5">
            {filteredThreads.map((t) => (
              <div key={t.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveThreadId(t.id);
                    setView('chat');
                  }}
                  className={`flex-1 text-left px-2 py-1.5 rounded text-[11px] truncate cursor-pointer ${
                    activeThreadId === t.id && view === 'chat'
                      ? 'bg-white/15 text-white'
                      : 'text-[#C7D9CF] hover:bg-white/10'
                  }`}
                >
                  {t.title}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await authFetch(`/api/threads/${t.id}`, { method: 'DELETE' });
                    setThreads((prev) => prev.filter((x) => x.id !== t.id));
                    if (activeThreadId === t.id) {
                      setActiveThreadId(null);
                      setMessages([]);
                    }
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 text-white/60 hover:text-white cursor-pointer"
                  aria-label="Delete chat thread"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Account Footer */}
        <div className="px-3 py-3 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium truncate">{appUser?.displayName || fbUser.email}</div>
            <div className="text-[11px] text-[#B6CCC0] truncate">{appUser?.role || 'lawyer'}</div>
          </div>
          <button
            type="button"
            onClick={() => logOut()}
            className="p-1.5 text-white/75 hover:text-white hover:bg-white/10 rounded cursor-pointer"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Clean Single-Line Top Bar */}
        <header className="h-14 px-4 lg:px-6 bg-white border-b border-[#DCE4DF] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 text-[#4C5B52] hover:text-[#142019] hover:bg-[#F2F7F4] rounded-md cursor-pointer"
                aria-label="Expand sidebar"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#142019] truncate">
                {activeCase?.title || 'Caseleaf AI Workspace'}
              </div>
              <div className="text-[11px] text-[#4C5B52] truncate tabular-nums">
                {activeCase?.jurisdiction || 'India'} · {readySelectedDocs.length} of {documents.length} source(s) selected
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setView('knowledge')}
              className="px-3 py-1.5 text-xs font-medium border border-[#DCE4DF] hover:bg-[#F2F7F4] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              Manage Sources
            </button>
            <button
              type="button"
              onClick={() => setViewerDocId((prev) => prev || readySelectedDocs[0]?.id || documents[0]?.id || null)}
              className="p-1.5 text-[#4C5B52] hover:text-[#1B4332] hover:bg-[#F2F7F4] rounded-md cursor-pointer"
              title="Toggle source viewer"
              aria-label="Toggle source viewer"
            >
              <PanelRight className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Workspace Viewport */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main className="flex-1 overflow-y-auto flex flex-col min-w-0">
            {view === 'chat' && (
              <div className="flex-1 flex flex-col min-h-0">
                {/* Chat Messages Scroll Region */}
                <div className="flex-1 overflow-y-auto px-4 lg:px-10 py-6 space-y-6">
                  {!geminiConfigured && (
                    <div className="max-w-3xl mx-auto bg-[#FDF8EC] border border-[#E5D2A7] rounded-lg px-4 py-2.5 text-xs text-[#6B4F1F] flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>Gemini API is not connected yet — using <strong>Local Evidence Search</strong>. You can check status in Settings.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setView('settings')}
                        className="underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Settings
                      </button>
                    </div>
                  )}

                  {messages.length === 0 ? (
                    <div className="max-w-3xl mx-auto py-8 space-y-6">
                      <div>
                        <h1 className="font-editorial text-3xl lg:text-4xl font-bold text-[#142019] text-balance">
                          Research {activeCase?.title || 'your case records'}
                        </h1>
                        <p className="text-sm text-[#4C5B52] mt-2 leading-relaxed max-w-2xl">
                          Ask direct legal questions in English, Hindi, or Hinglish. Answers cite only approved selected sources, flag uncertain scans, and distinguish allegations from findings.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {suggestedQuestions.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => handleAsk(q)}
                            className="text-left p-4 bg-white border border-[#DCE4DF] hover:border-[#1B4332] rounded-xl text-xs text-[#142019] leading-relaxed transition-colors cursor-pointer"
                          >
                            {q}
                          </button>
                        ))}
                      </div>

                      {readySelectedDocs.length > 0 && (
                        <div className="pt-2 border-t border-[#DCE4DF]">
                          <div className="text-[11px] font-medium text-[#4C5B52] mb-2">
                            Selected matter sources ({readySelectedDocs.length}):
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                            {readySelectedDocs.map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() => setViewerDocId(d.id)}
                                className="text-[#1B4332] hover:underline cursor-pointer"
                              >
                                {d.title}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto space-y-6 pb-4">
                      {messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={msg.role === 'user' ? 'flex justify-end' : 'space-y-3'}
                        >
                          {msg.role === 'user' ? (
                            <div className="max-w-[82%] bg-[#1B4332] text-white rounded-xl px-4 py-3 text-sm leading-relaxed">
                              <div>{msg.content}</div>
                              <div className="mt-2 flex items-center justify-end gap-2 text-[11px] text-white/70">
                                <button
                                  type="button"
                                  onClick={() => setComposer(msg.content)}
                                  className="hover:text-white inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit2 className="w-3 h-3" /> Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAsk(msg.content)}
                                  className="hover:text-white inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" /> Retry
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="bg-white border border-[#DCE4DF] rounded-xl p-5 space-y-4">
                              <div className="flex items-center justify-between text-[11px] text-[#4C5B52]">
                                <span>
                                  {msg.answerMode === 'gemini'
                                    ? `Gemini · ${msg.modelUsed || 'gemini-helium'}`
                                    : msg.answerMode === 'local_search'
                                      ? 'Local Evidence Search'
                                      : 'Model Unavailable — Fallback'}
                                </span>
                                <span className="tabular-nums">
                                  {msg.citations.length} verified citation(s)
                                </span>
                              </div>

                              <div className="prose-legal text-[14.5px] text-[#142019] space-y-2.5 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:w-full [&_table]:text-xs [&_table]:border-collapse [&_th]:border [&_th]:border-[#DCE4DF] [&_th]:bg-[#F8FAF8] [&_th]:p-2 [&_th]:text-left [&_td]:border [&_td]:border-[#DCE4DF] [&_td]:p-2">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                  {msg.content}
                                </ReactMarkdown>
                              </div>

                              {/* Compact Clickable Verified Citations */}
                              {msg.citations.length > 0 && (
                                <div className="border-t border-[#DCE4DF] pt-3 space-y-2">
                                  <div className="text-[11px] font-medium text-[#4C5B52]">References (click to open original page):</div>
                                  <div className="flex flex-wrap gap-2">
                                    {msg.citations.map((c) => (
                                      <button
                                        key={c.id}
                                        type="button"
                                        onClick={() => openCitation(c)}
                                        className="text-left px-2.5 py-1.5 text-[11px] border border-[#DCE4DF] bg-[#F8FAF8] hover:border-[#B08D57] hover:bg-[#F5EFE4]/60 rounded-md transition-colors cursor-pointer"
                                      >
                                        <span className="font-mono font-medium text-[#1B4332]">[{c.evidenceCode}]</span>{' '}
                                        <span className="text-[#142019]">{c.documentTitle.slice(0, 32)}</span>{' '}
                                        <span className="text-[#4C5B52] tabular-nums">
                                          p.{c.pageNumber}{c.timestampStart ? ` · ${c.timestampStart}` : ''}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {msg.gapsNote && (
                                <div className="text-xs text-[#6B4F1F] bg-[#FDF8EC] border border-[#E5D2A7] rounded-lg px-3 py-2">
                                  {msg.gapsNote}
                                </div>
                              )}

                              {/* Message Actions */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#DCE4DF] text-xs text-[#4C5B52]">
                                <div className="flex items-center gap-3">
                                  <button type="button" onClick={() => handleCopy(msg)} className="inline-flex items-center gap-1 hover:text-[#1B4332] cursor-pointer">
                                    {copiedId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                    Copy
                                  </button>
                                  <button type="button" onClick={() => handleSaveAnswer(msg)} className="inline-flex items-center gap-1 hover:text-[#1B4332] cursor-pointer">
                                    <BookmarkPlus className="w-3.5 h-3.5" /> Save
                                  </button>
                                  <button type="button" onClick={() => handleExportAnswer(msg, 'pdf')} className="inline-flex items-center gap-1 hover:text-[#1B4332] cursor-pointer">
                                    <Download className="w-3.5 h-3.5" /> PDF
                                  </button>
                                  <button type="button" onClick={() => handleExportAnswer(msg, 'docx')} className="inline-flex items-center gap-1 hover:text-[#1B4332] cursor-pointer">
                                    <Download className="w-3.5 h-3.5" /> DOCX
                                  </button>
                                </div>
                                <button type="button" onClick={() => handleDeleteMessage(msg.id)} className="inline-flex items-center gap-1 hover:text-[#8C1D18] cursor-pointer">
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                              </div>

                              {/* Follow-up suggestions */}
                              {msg.followUps?.length > 0 && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {msg.followUps.map((f) => (
                                    <button
                                      key={f}
                                      type="button"
                                      onClick={() => handleAsk(f)}
                                      className="text-[11px] text-[#1B4332] hover:underline cursor-pointer"
                                    >
                                      → {f}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}

                      {asking && (
                        <div className="bg-white border border-[#DCE4DF] rounded-xl p-5 text-xs text-[#4C5B52]">
                          Searching approved sources and verifying citations...
                        </div>
                      )}
                      {chatError && (
                        <div role="alert" className="text-xs text-[#8C1D18] bg-[#FDF2F2] border border-[#F2C6C4] rounded-lg px-4 py-2.5">
                          {chatError}
                        </div>
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {/* Bottom Composer */}
                <div className="border-t border-[#DCE4DF] bg-white px-4 lg:px-10 py-3 shrink-0">
                  <div className="max-w-3xl mx-auto space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Response language"
                          value={answerLang}
                          onChange={(e) => setAnswerLang(e.target.value as 'English' | 'Hindi' | 'Hinglish')}
                          className="px-2 py-1 border border-[#DCE4DF] rounded-md bg-white text-xs"
                        >
                          <option value="English">English</option>
                          <option value="Hindi">Hindi</option>
                          <option value="Hinglish">Hinglish</option>
                        </select>
                        <select
                          aria-label="Answer mode"
                          value={answerMode}
                          onChange={(e) => setAnswerMode(e.target.value as 'gemini' | 'local_search')}
                          className="px-2 py-1 border border-[#DCE4DF] rounded-md bg-white text-xs"
                        >
                          <option value="gemini">Gemini Cited Answer</option>
                          <option value="local_search">Local Search Only</option>
                        </select>
                      </div>
                      <span className="text-[11px] text-[#4C5B52] tabular-nums">
                        Grounded in {readySelectedDocs.length} selected source(s)
                      </span>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleAsk();
                      }}
                      className="flex items-end gap-2"
                    >
                      <textarea
                        rows={2}
                        value={composer}
                        onChange={(e) => setComposer(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            handleAsk();
                          }
                        }}
                        placeholder="Ask about clauses, provisos, contradictory evidence, dates, or missing figures..."
                        className="flex-1 resize-none px-3.5 py-2.5 text-sm border border-[#DCE4DF] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20 focus:border-[#1B4332]"
                      />
                      <button
                        type="submit"
                        disabled={asking || !composer.trim()}
                        className="h-[46px] px-4 bg-[#1B4332] hover:bg-[#23533E] text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Ask
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            )}

            {view === 'knowledge' && activeCaseId && (
              <KnowledgeBaseView
                caseId={activeCaseId}
                documents={documents}
                collections={collections}
                selectedDocIds={selectedDocIds}
                onToggleSelectDoc={(id) =>
                  setSelectedDocIds((prev) =>
                    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                  )
                }
                onSelectAll={(ids) => setSelectedDocIds(ids)}
                onInspectDoc={(id) => {
                  setActiveCitation(null);
                  setViewerDocId(id);
                }}
                onRefresh={() => loadCaseData(activeCaseId)}
              />
            )}

            {view === 'cases' && (
              <CasesView
                cases={cases}
                activeCaseId={activeCaseId}
                onSelectCase={(id) => {
                  setActiveCaseId(id);
                  setView('chat');
                }}
                onRefresh={bootstrap}
              />
            )}

            {view === 'saved' && activeCaseId && (
              <SavedAnswersView
                savedAnswers={savedAnswers}
                onRefresh={() => loadCaseData(activeCaseId)}
              />
            )}

            {view === 'web' && activeCaseId && (
              <WebSourcesView
                caseId={activeCaseId}
                webSources={webSources}
                onRefresh={() => loadCaseData(activeCaseId)}
                onInspectDoc={(docId) => setViewerDocId(docId)}
              />
            )}

            {view === 'reports' && (
              <ReportsTemplatesView
                templates={templates}
                reports={reports}
                onRunTemplate={(prompt, label) => handleAsk(prompt, label)}
                onRefresh={() => {
                  bootstrap();
                  if (activeCaseId) loadCaseData(activeCaseId);
                }}
              />
            )}

            {view === 'settings' && appUser && (
              <SettingsView
                user={appUser}
                models={models}
                geminiConfigured={geminiConfigured}
                onUpdated={(u) => {
                  setAppUser(u);
                  setAnswerLang(u.preferredLanguage);
                }}
              />
            )}
          </main>

          {/* Right-Hand Source Viewer */}
          <SourceViewer
            documentId={viewerDocId}
            activeCitation={activeCitation}
            onClose={() => {
              setViewerDocId(null);
              setActiveCitation(null);
            }}
            onCorrected={() => {
              if (activeCaseId) loadCaseData(activeCaseId);
            }}
          />
        </div>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-[#1B4332] text-white text-xs px-4 py-2.5 rounded-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
