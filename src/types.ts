export interface AppUser {
  id: number;
  email: string;
  displayName: string;
  role: 'lawyer' | 'student' | 'admin';
  preferredLanguage: 'English' | 'Hindi' | 'Hinglish';
  selectedModel: string;
}

export interface CaseRecord {
  id: number;
  ownerId: number;
  title: string;
  matterNumber: string;
  jurisdiction: string;
  court: string;
  description: string;
  status: string;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: number;
  caseId: number;
  name: string;
  description: string;
}

export interface IndexingJobRecord {
  id: number;
  documentId: number;
  status: string;
  stage: string;
  progressPercent: number;
  attempts: number;
  errorMessage: string;
}

export interface ReviewFlag {
  page: number;
  reason: string;
  snippet: string;
}

export interface DocumentRecord {
  id: number;
  caseId: number;
  collectionId: number | null;
  title: string;
  originalFilename: string;
  sourceType: 'file' | 'text' | 'web' | 'audio' | 'video';
  docCategory: string;
  mimeType: string;
  fileSize: number;
  contentHash: string;
  jurisdiction: string;
  documentDate: string;
  tags: string[];
  versionNumber: number;
  status: 'queued' | 'processing' | 'ready' | 'error' | 'disabled';
  ocrQualityScore: number;
  pageCount: number;
  sourceUrl: string;
  errorMessage: string;
  reviewFlags: ReviewFlag[];
  isSelectedDefault: boolean;
  createdAt: string;
  updatedAt: string;
  latestJob?: IndexingJobRecord | null;
}

export interface DocumentPageRecord {
  id: number;
  documentId: number;
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  extractionMethod: string;
  qualityScore: number;
  needsReview: boolean;
  reviewNote: string;
  boundingBoxes: Array<{ x: number; y: number; w: number; h: number; text: string }>;
}

export interface DocumentVersionRecord {
  id: number;
  documentId: number;
  versionNumber: number;
  summaryNote: string;
  cleanedSnapshotText: string;
  approved: boolean;
  createdAt: string;
}

export interface CitationItem {
  id: string;
  evidenceCode: string;
  documentId: number;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number;
  quote: string;
  claim: string;
  verified: boolean;
  precisionNote: string;
  sourceType: string;
  sourceUrl?: string;
  timestampStart?: string;
  bbox?: { x: number; y: number; w: number; h: number } | null;
}

export interface ChatThreadRecord {
  id: number;
  caseId: number;
  title: string;
  selectedDocumentIds: number[];
  language: 'English' | 'Hindi' | 'Hinglish';
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: number;
  threadId: number;
  role: 'user' | 'assistant';
  content: string;
  answerMode: string;
  modelUsed: string;
  citations: CitationItem[];
  gapsNote: string;
  followUps: string[];
  createdAt: string;
}

export interface SavedAnswerRecord {
  id: number;
  caseId: number;
  title: string;
  content: string;
  citations: CitationItem[];
  tags: string[];
  createdAt: string;
}

export interface WebSourceRecord {
  id: number;
  caseId: number;
  documentId: number | null;
  url: string;
  title: string;
  sourceKind: string;
  refreshSchedule: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  lastFetchedAt: string | null;
  diffSummary: string;
  createdAt: string;
}

export interface TemplateRecord {
  id: number;
  name: string;
  category: string;
  description: string;
  promptText: string;
}

export interface ReportRecord {
  id: number;
  caseId: number;
  title: string;
  reportType: string;
  content: string;
  citations: CitationItem[];
  createdAt: string;
}

export interface ModelOption {
  id: string;
  label: string;
  description: string;
}
