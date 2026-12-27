import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('lawyer'), // lawyer | student | admin
  preferredLanguage: text('preferred_language').notNull().default('English'),
  selectedModel: text('selected_model').notNull().default('gemini-helium'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const cases = pgTable('cases', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  matterNumber: text('matter_number').notNull().default(''),
  jurisdiction: text('jurisdiction').notNull().default('India'),
  court: text('court').notNull().default(''),
  description: text('description').notNull().default(''),
  status: text('status').notNull().default('active'), // active | archived
  isSample: boolean('is_sample').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [
  index('cases_owner_idx').on(t.ownerId),
]);

export const caseMembers = pgTable('case_members', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  memberRole: text('member_role').notNull().default('owner'), // owner | editor | viewer
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  uniqueIndex('case_members_unique_idx').on(t.caseId, t.userId),
]);

export const collections = pgTable('collections', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('collections_case_idx').on(t.caseId),
]);

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  collectionId: integer('collection_id').references(() => collections.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  originalFilename: text('original_filename').notNull(),
  sourceType: text('source_type').notNull().default('file'), // file | text | web | audio | video
  docCategory: text('doc_category').notNull().default('case_record'), // agreement | legislation | judgment | case_record | web_snapshot | media_transcript
  mimeType: text('mime_type').notNull().default('text/plain'),
  fileSize: integer('file_size').notNull().default(0),
  contentHash: text('content_hash').notNull().default(''),
  storagePath: text('storage_path').notNull().default(''),
  jurisdiction: text('jurisdiction').notNull().default('India'),
  documentDate: text('document_date').notNull().default(''),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  versionNumber: integer('version_number').notNull().default(1),
  status: text('status').notNull().default('queued'), // queued | processing | ready | error | disabled
  ocrQualityScore: integer('ocr_quality_score').notNull().default(100),
  pageCount: integer('page_count').notNull().default(0),
  sourceUrl: text('source_url').notNull().default(''),
  errorMessage: text('error_message').notNull().default(''),
  reviewFlags: jsonb('review_flags').$type<Array<{ page: number; reason: string; snippet: string }>>().notNull().default([]),
  rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>().notNull().default({}),
  isSelectedDefault: boolean('is_selected_default').notNull().default(true),
  isDeleted: boolean('is_deleted').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [
  index('docs_case_idx').on(t.caseId),
  index('docs_owner_idx').on(t.ownerId),
  index('docs_hash_idx').on(t.caseId, t.contentHash),
]);

export const documentVersions = pgTable('document_versions', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id')
    .references(() => documents.id, { onDelete: 'cascade' })
    .notNull(),
  versionNumber: integer('version_number').notNull(),
  contentHash: text('content_hash').notNull().default(''),
  summaryNote: text('summary_note').notNull().default(''),
  rawSnapshotText: text('raw_snapshot_text').notNull().default(''),
  cleanedSnapshotText: text('cleaned_snapshot_text').notNull().default(''),
  approved: boolean('approved').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('doc_versions_doc_idx').on(t.documentId),
]);

export const documentPages = pgTable('document_pages', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id')
    .references(() => documents.id, { onDelete: 'cascade' })
    .notNull(),
  pageNumber: integer('page_number').notNull(),
  rawText: text('raw_text').notNull().default(''),
  cleanedText: text('cleaned_text').notNull().default(''),
  extractionMethod: text('extraction_method').notNull().default('native'), // native | gemini_vision | corrected | transcript
  qualityScore: integer('quality_score').notNull().default(100),
  needsReview: boolean('needs_review').notNull().default(false),
  reviewNote: text('review_note').notNull().default(''),
  boundingBoxes: jsonb('bounding_boxes').$type<Array<{ x: number; y: number; w: number; h: number; text: string }>>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  uniqueIndex('doc_pages_unique_idx').on(t.documentId, t.pageNumber),
]);

export const documentChunks = pgTable('document_chunks', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id')
    .references(() => documents.id, { onDelete: 'cascade' })
    .notNull(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  versionNumber: integer('version_number').notNull().default(1),
  evidenceCode: text('evidence_code').notNull(), // e.g., E1, E2, or docId-p1-c1
  pageNumber: integer('page_number').notNull().default(1),
  sectionHeading: text('section_heading').notNull().default(''),
  clauseLabel: text('clause_label').notNull().default(''),
  startOffset: integer('start_offset').notNull().default(0),
  endOffset: integer('end_offset').notNull().default(0),
  rawContent: text('raw_content').notNull(),
  cleanedContent: text('cleaned_content').notNull(),
  timestampStart: text('timestamp_start').notNull().default(''),
  timestampEnd: text('timestamp_end').notNull().default(''),
  keywords: text('keywords').notNull().default(''),
  embeddingJson: jsonb('embedding_json').$type<number[]>().notNull().default([]),
  bboxJson: jsonb('bbox_json').$type<{ x: number; y: number; w: number; h: number } | null>().default(null),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('chunks_case_idx').on(t.caseId),
  index('chunks_doc_idx').on(t.documentId),
]);

export const indexingJobs = pgTable('indexing_jobs', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id')
    .references(() => documents.id, { onDelete: 'cascade' })
    .notNull(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  status: text('status').notNull().default('queued'), // queued | running | completed | failed | cancelled
  stage: text('stage').notNull().default('pending'), // pending | extract | ocr_review | chunk | embed | ready
  progressPercent: integer('progress_percent').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  batchCursor: integer('batch_cursor').notNull().default(0),
  totalBatches: integer('total_batches').notNull().default(1),
  errorMessage: text('error_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [
  index('jobs_doc_idx').on(t.documentId),
  index('jobs_owner_idx').on(t.ownerId),
]);

export const webSources = pgTable('web_sources', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  documentId: integer('document_id').references(() => documents.id, {
    onDelete: 'set null',
  }),
  url: text('url').notNull(),
  title: text('title').notNull().default(''),
  sourceKind: text('source_kind').notNull().default('page'), // page | sitemap
  refreshSchedule: text('refresh_schedule').notNull().default('manual'), // manual | weekly | monthly
  approvalStatus: text('approval_status').notNull().default('approved'), // pending | approved | rejected
  lastFetchedAt: timestamp('last_fetched_at'),
  lastHash: text('last_hash').notNull().default(''),
  diffSummary: text('diff_summary').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('web_sources_case_idx').on(t.caseId),
]);

export const chatThreads = pgTable('chat_threads', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull().default('New Research'),
  selectedDocumentIds: jsonb('selected_document_ids').$type<number[]>().notNull().default([]),
  language: text('language').notNull().default('English'),
  previousInteractionId: text('previous_interaction_id').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => [
  index('threads_case_idx').on(t.caseId),
  index('threads_owner_idx').on(t.ownerId),
]);

export const chatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  threadId: integer('thread_id')
    .references(() => chatThreads.id, { onDelete: 'cascade' })
    .notNull(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // user | assistant
  content: text('content').notNull(),
  answerMode: text('answer_mode').notNull().default('gemini'), // gemini | local_search | unavailable
  modelUsed: text('model_used').notNull().default(''),
  citations: jsonb('citations').$type<Array<{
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
  }>>().notNull().default([]),
  gapsNote: text('gaps_note').notNull().default(''),
  followUps: jsonb('follow_ups').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('messages_thread_idx').on(t.threadId),
]);

export const savedAnswers = pgTable('saved_answers', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  messageId: integer('message_id').references(() => chatMessages.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  content: text('content').notNull(),
  citations: jsonb('citations').$type<Array<Record<string, unknown>>>().notNull().default([]),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('saved_owner_idx').on(t.ownerId),
]);

export const researchTemplates = pgTable('research_templates', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  category: text('category').notNull().default('custom'), // agreement_review | risk_memo | student_explainer | timeline | opposing_arguments | custom
  description: text('description').notNull().default(''),
  promptText: text('prompt_text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  caseId: integer('case_id')
    .references(() => cases.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  reportType: text('report_type').notNull().default('memo'), // agreement_review | legal_risks | student_explanation | timeline | opposing_arguments | memo
  content: text('content').notNull(),
  citations: jsonb('citations').$type<Array<Record<string, unknown>>>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => [
  index('reports_case_idx').on(t.caseId),
]);
