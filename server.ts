import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import multer from 'multer';
import { z } from 'zod';
import { and, desc, eq, inArray, asc } from 'drizzle-orm';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { jsPDF } from 'jspdf';
import { db } from './src/db/index.ts';
import {
  users,
  cases,
  caseMembers,
  collections,
  documents,
  documentPages,
  documentChunks,
  documentVersions,
  indexingJobs,
  webSources,
  chatThreads,
  chatMessages,
  savedAnswers,
  researchTemplates,
  reports,
} from './src/db/schema.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  computeSha256,
  createSignedDownloadToken,
  ensureStorageDir,
  resolveSafeStoragePath,
  stripHtmlToText,
  validatePublicWebUrl,
  validateUploadedFile,
  verifySignedDownloadToken,
} from './src/server/security.ts';
import {
  generateCitedLegalAnswer,
  generateEmbedding,
  getAvailableModels,
  hasGeminiKey,
  testGeminiConnection,
  type StructuredEvidenceItem,
} from './src/server/gemini.ts';
import {
  chunkPagePreservingClauses,
  cleanOcrAndDetectNoise,
  scoreHybridChunks,
  verifyQuoteAgainstSource,
} from './src/server/retrieval.ts';
import { runIndexingJob } from './src/server/ingest.ts';
import { SAMPLE_CASE_DOCUMENTS, SAMPLE_CASE_META } from './src/server/sampleCase.ts';

dotenv.config();
ensureStorageDir();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

async function getOrCreateAppUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email ?? '';
  const name = (req.user!.name as string | undefined) ?? email.split('@')[0] ?? 'User';
  const [user] = await db
    .insert(users)
    .values({ uid, email, displayName: name })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email, updatedAt: new Date() },
    })
    .returning();
  return user;
}

async function assertCaseAccess(userId: number, caseId: number) {
  const [owned] = await db
    .select()
    .from(cases)
    .where(and(eq(cases.id, caseId), eq(cases.ownerId, userId)))
    .limit(1);
  if (owned) return owned;

  const [member] = await db
    .select({ caseRow: cases })
    .from(caseMembers)
    .innerJoin(cases, eq(caseMembers.caseId, cases.id))
    .where(and(eq(caseMembers.caseId, caseId), eq(caseMembers.userId, userId)))
    .limit(1);

  return member?.caseRow ?? null;
}

async function seedSampleCaseForUser(userId: number) {
  const existing = await db
    .select()
    .from(cases)
    .where(and(eq(cases.ownerId, userId), eq(cases.isSample, true)))
    .limit(1);
  if (existing.length > 0) return existing[0];

  const [newCase] = await db
    .insert(cases)
    .values({
      ownerId: userId,
      title: SAMPLE_CASE_META.title,
      matterNumber: SAMPLE_CASE_META.matterNumber,
      jurisdiction: SAMPLE_CASE_META.jurisdiction,
      court: SAMPLE_CASE_META.court,
      description: SAMPLE_CASE_META.description,
      isSample: true,
    })
    .returning();

  await db.insert(caseMembers).values({
    caseId: newCase.id,
    userId,
    memberRole: 'owner',
  });

  const [colAgreements] = await db
    .insert(collections)
    .values({
      caseId: newCase.id,
      name: 'Contracts & Addenda',
      description: 'Executed agreements and contested draft addenda',
    })
    .returning();

  const [colEvidence] = await db
    .insert(collections)
    .values({
      caseId: newCase.id,
      name: 'Correspondence & Evidence',
      description: 'Notices, site inspection reports, and review call transcripts',
    })
    .returning();

  const createdDocIds: number[] = [];

  for (const spec of SAMPLE_CASE_DOCUMENTS) {
    const combinedRaw = spec.pages.map((p) => p.rawText).join('\n\n');
    const hash = computeSha256(combinedRaw);
    const reviewFlags: Array<{ page: number; reason: string; snippet: string }> = [];
    let totalQuality = 0;

    const processedPages = spec.pages.map((p) => {
      const cleaned = cleanOcrAndDetectNoise(p.rawText, p.pageNumber);
      reviewFlags.push(...cleaned.reviewFlags);
      totalQuality += cleaned.qualityScore;
      return { ...p, cleaned };
    });

    const avgQuality = Math.round(totalQuality / Math.max(1, processedPages.length));
    const collectionId = spec.docCategory === 'agreement' ? colAgreements.id : colEvidence.id;

    const [doc] = await db
      .insert(documents)
      .values({
        caseId: newCase.id,
        ownerId: userId,
        collectionId,
        title: spec.title,
        originalFilename: spec.filename,
        sourceType: spec.sourceType,
        docCategory: spec.docCategory,
        mimeType: spec.sourceType === 'audio' ? 'audio/mpeg' : spec.filename.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
        fileSize: Buffer.byteLength(combinedRaw, 'utf8'),
        contentHash: hash,
        storagePath: '',
        jurisdiction: spec.jurisdiction,
        documentDate: spec.documentDate,
        tags: spec.tags,
        versionNumber: 1,
        status: 'ready',
        ocrQualityScore: avgQuality,
        pageCount: spec.pages.length,
        reviewFlags,
        isSelectedDefault: true,
        isDeleted: false,
      })
      .returning();

    createdDocIds.push(doc.id);

    await db.insert(documentVersions).values({
      documentId: doc.id,
      versionNumber: 1,
      contentHash: hash,
      summaryNote: 'Initial sample record',
      rawSnapshotText: combinedRaw,
      cleanedSnapshotText: processedPages.map((p) => p.cleaned.cleanedText).join('\n\n'),
      approved: true,
    });

    let chunkIdx = 0;
    for (const p of processedPages) {
      await db.insert(documentPages).values({
        documentId: doc.id,
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        cleanedText: p.cleaned.cleanedText,
        extractionMethod: p.extractionMethod,
        qualityScore: p.cleaned.qualityScore,
        needsReview: p.cleaned.reviewFlags.length > 0 || p.cleaned.qualityScore < 75,
        reviewNote: p.cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
        boundingBoxes: p.bbox ? [{ ...p.bbox, text: p.cleaned.cleanedText.slice(0, 120) }] : [],
      });

      const chunks = chunkPagePreservingClauses(p.rawText, p.cleaned.cleanedText, p.pageNumber);
      for (const ch of chunks) {
        chunkIdx++;
        await db.insert(documentChunks).values({
          documentId: doc.id,
          caseId: newCase.id,
          ownerId: userId,
          versionNumber: 1,
          evidenceCode: `D${doc.id}-P${ch.pageNumber}-C${chunkIdx}`,
          pageNumber: ch.pageNumber,
          sectionHeading: ch.sectionHeading,
          clauseLabel: ch.clauseLabel,
          startOffset: ch.startOffset,
          endOffset: ch.endOffset,
          rawContent: ch.rawContent,
          cleanedContent: ch.cleanedContent,
          timestampStart: p.timestampStart ?? '',
          timestampEnd: p.timestampEnd ?? '',
          keywords: ch.keywords,
          embeddingJson: [],
          bboxJson: p.bbox ?? null,
        });
      }
    }

    await db.insert(indexingJobs).values({
      documentId: doc.id,
      caseId: newCase.id,
      ownerId: userId,
      status: 'completed',
      stage: 'ready',
      progressPercent: 100,
      attempts: 1,
      totalBatches: 1,
      batchCursor: 1,
    });
  }

  // Default research templates for Indian law workflow
  const existingTemplates = await db
    .select()
    .from(researchTemplates)
    .where(eq(researchTemplates.ownerId, userId))
    .limit(1);

  if (existingTemplates.length === 0) {
    await db.insert(researchTemplates).values([
      {
        ownerId: userId,
        name: 'Agreement Risk Review',
        category: 'agreement_review',
        description: 'Summarize binding obligations, optional services, notice provisos, and caps.',
        promptText: 'Review the selected agreements and identify all binding obligations, optional services, provisos/exceptions, notice deadlines, liquidated damages caps, and unsigned or uncertain figures. Present a concise table with citations.',
      },
      {
        ownerId: userId,
        name: 'Contradiction & Opposing Arguments',
        category: 'opposing_arguments',
        description: 'Surface conflicting dates, allegations vs findings, and counter-arguments.',
        promptText: 'Compare the parties’ claims against independent records and transcripts. Highlight every contradiction, missing notice, or disputed fact, and outline the strongest opposing arguments for both sides without predicting who wins.',
      },
      {
        ownerId: userId,
        name: 'Chronological Timeline',
        category: 'timeline',
        description: 'Build a verified date-by-date chronology grounded in the selected sources.',
        promptText: 'Construct a chronological timeline table of all key dates, notices, site inspections, calls, and deadlines found in the selected records. Mark unverified or disputed dates clearly.',
      },
      {
        ownerId: userId,
        name: 'Law Student Explainer',
        category: 'student_explanation',
        description: 'Plain-language breakdown of legal issues, clauses, and evidentiary gaps.',
        promptText: 'Explain the core legal issues, contract clauses, and evidentiary disputes in this matter in plain language suitable for an Indian law student. Distinguish allegations from findings and point out what evidence is missing.',
      },
    ]);
  }

  // Seed one initial welcome thread linked to all sample documents
  await db.insert(chatThreads).values({
    caseId: newCase.id,
    ownerId: userId,
    title: 'Force Majeure & Unsigned Addendum Review',
    selectedDocumentIds: createdDocIds,
    language: 'English',
  });

  return newCase;
}

// ---------------------------------------------------------------------------
// Health & Public Status
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, geminiConfigured: hasGeminiKey() });
});

// ---------------------------------------------------------------------------
// Auth Bootstrap & Settings
// ---------------------------------------------------------------------------
app.post('/api/bootstrap', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    await seedSampleCaseForUser(user.id);
    const userCases = await db
      .select()
      .from(cases)
      .where(eq(cases.ownerId, user.id))
      .orderBy(desc(cases.updatedAt));
    const templates = await db
      .select()
      .from(researchTemplates)
      .where(eq(researchTemplates.ownerId, user.id))
      .orderBy(asc(researchTemplates.createdAt));

    res.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        preferredLanguage: user.preferredLanguage,
        selectedModel: user.selectedModel,
      },
      cases: userCases,
      templates,
      geminiConfigured: hasGeminiKey(),
      models: getAvailableModels(),
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'Could not initialize your workspace. Please try again.' });
  }
});

app.patch('/api/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const schema = z.object({
      displayName: z.string().max(120).optional(),
      role: z.enum(['lawyer', 'student']).optional(),
      preferredLanguage: z.enum(['English', 'Hindi', 'Hinglish']).optional(),
      selectedModel: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings values.' });
      return;
    }
    const [updated] = await db
      .update(users)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    res.json({ user: updated });
  } catch (err) {
    console.error('Settings update error:', err);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

app.get('/api/models', requireAuth, (_req, res) => {
  res.json({ models: getAvailableModels(), geminiConfigured: hasGeminiKey() });
});

app.post('/api/models/test', requireAuth, async (req: AuthRequest, res) => {
  try {
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'gemini-helium';
    const result = await testGeminiConnection(modelId);
    res.json(result);
  } catch (err) {
    console.error('Model test error:', err);
    res.status(500).json({ ok: false, message: 'Connection test failed.' });
  }
});

// ---------------------------------------------------------------------------
// Cases / Matters (Strict Per-User Isolation)
// ---------------------------------------------------------------------------
app.get('/api/cases', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const rows = await db
      .select()
      .from(cases)
      .where(eq(cases.ownerId, user.id))
      .orderBy(desc(cases.updatedAt));
    res.json({ cases: rows });
  } catch (err) {
    console.error('List cases error:', err);
    res.status(500).json({ error: 'Could not load cases.' });
  }
});

app.post('/api/cases', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const schema = z.object({
      title: z.string().min(2).max(200),
      matterNumber: z.string().max(100).optional(),
      jurisdiction: z.string().max(100).optional(),
      court: z.string().max(160).optional(),
      description: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid case title.' });
      return;
    }
    const [created] = await db
      .insert(cases)
      .values({
        ownerId: user.id,
        title: parsed.data.title.trim(),
        matterNumber: parsed.data.matterNumber?.trim() || '',
        jurisdiction: parsed.data.jurisdiction?.trim() || 'India',
        court: parsed.data.court?.trim() || '',
        description: parsed.data.description?.trim() || '',
      })
      .returning();

    await db.insert(caseMembers).values({
      caseId: created.id,
      userId: user.id,
      memberRole: 'owner',
    });

    res.status(201).json({ case: created });
  } catch (err) {
    console.error('Create case error:', err);
    res.status(500).json({ error: 'Could not create case.' });
  }
});

app.delete('/api/cases/:caseId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!Number.isInteger(caseId)) {
      res.status(400).json({ error: 'Invalid case ID.' });
      return;
    }
    const [owned] = await db
      .select()
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.ownerId, user.id)))
      .limit(1);
    if (!owned) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }

    // Remove stored files belonging to this case before cascading row delete
    const caseDocs = await db
      .select({ storagePath: documents.storagePath })
      .from(documents)
      .where(eq(documents.caseId, caseId));
    for (const d of caseDocs) {
      if (d.storagePath) {
        try {
          const p = resolveSafeStoragePath(d.storagePath);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore missing file
        }
      }
    }

    await db.delete(cases).where(eq(cases.id, caseId));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete case error:', err);
    res.status(500).json({ error: 'Could not delete case.' });
  }
});

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/collections', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const rows = await db
      .select()
      .from(collections)
      .where(eq(collections.caseId, caseId))
      .orderBy(asc(collections.name));
    res.json({ collections: rows });
  } catch (err) {
    console.error('Collections error:', err);
    res.status(500).json({ error: 'Could not load collections.' });
  }
});

app.post('/api/cases/:caseId/collections', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Collection name is required.' });
      return;
    }
    const [row] = await db
      .insert(collections)
      .values({
        caseId,
        name: name.slice(0, 120),
        description: typeof req.body?.description === 'string' ? req.body.description.slice(0, 300) : '',
      })
      .returning();
    res.status(201).json({ collection: row });
  } catch (err) {
    console.error('Create collection error:', err);
    res.status(500).json({ error: 'Could not create collection.' });
  }
});

// ---------------------------------------------------------------------------
// Knowledge Base: Documents, Upload, Versions, Corrections, Reprocess, Delete
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/documents', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const docs = await db
      .select()
      .from(documents)
      .where(and(eq(documents.caseId, caseId), eq(documents.isDeleted, false)))
      .orderBy(desc(documents.updatedAt));

    const jobs = await db
      .select()
      .from(indexingJobs)
      .where(eq(indexingJobs.caseId, caseId))
      .orderBy(desc(indexingJobs.updatedAt));

    const jobByDoc = new Map<number, typeof jobs[number]>();
    for (const j of jobs) {
      if (!jobByDoc.has(j.documentId)) {
        jobByDoc.set(j.documentId, j);
      }
    }

    res.json({
      documents: docs.map((d) => ({
        ...d,
        latestJob: jobByDoc.get(d.id) ?? null,
      })),
    });
  } catch (err) {
    console.error('List documents error:', err);
    res.status(500).json({ error: 'Could not load documents.' });
  }
});

app.post('/api/cases/:caseId/documents/upload', requireAuth, upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a file to upload.' });
      return;
    }

    const check = validateUploadedFile(file.originalname, file.mimetype, file.size);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }

    const hash = computeSha256(file.buffer);
    const duplicate = await db
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(and(eq(documents.caseId, caseId), eq(documents.contentHash, hash), eq(documents.isDeleted, false)))
      .limit(1);

    const safeFileName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `${user.id}/${caseId}/${Date.now()}_${safeFileName}`;
    const absPath = resolveSafeStoragePath(storageKey);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, file.buffer);

    const title = (typeof req.body?.title === 'string' && req.body.title.trim()) || file.originalname.replace(/\.[^.]+$/, '');
    const tagsRaw = typeof req.body?.tags === 'string' ? req.body.tags : '';
    const tags = tagsRaw.split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 12);
    const collectionId = req.body?.collectionId ? Number(req.body.collectionId) : null;
    const documentDate = typeof req.body?.documentDate === 'string' ? req.body.documentDate.trim() : '';
    const jurisdiction = typeof req.body?.jurisdiction === 'string' && req.body.jurisdiction.trim() ? req.body.jurisdiction.trim() : 'India';

    const sourceType = file.mimetype.startsWith('audio/')
      ? 'audio'
      : file.mimetype.startsWith('video/')
        ? 'video'
        : 'file';

    const [doc] = await db
      .insert(documents)
      .values({
        caseId,
        ownerId: user.id,
        collectionId: Number.isInteger(collectionId) ? collectionId : null,
        title: title.slice(0, 200),
        originalFilename: file.originalname.slice(0, 200),
        sourceType,
        mimeType: file.mimetype || 'application/octet-stream',
        fileSize: file.size,
        contentHash: hash,
        storagePath: storageKey,
        jurisdiction,
        documentDate,
        tags,
        versionNumber: 1,
        status: 'queued',
        isSelectedDefault: true,
        isDeleted: false,
      })
      .returning();

    const [job] = await db
      .insert(indexingJobs)
      .values({
        documentId: doc.id,
        caseId,
        ownerId: user.id,
        status: 'queued',
        stage: 'pending',
        progressPercent: 5,
      })
      .returning();

    // Run indexing job asynchronously without blocking the upload response
    setImmediate(() => {
      runIndexingJob(job.id).catch((e) => console.error('Background job error:', e));
    });

    res.status(201).json({
      document: doc,
      job,
      duplicateWarning: duplicate.length ? `Identical file already exists: "${duplicate[0].title}".` : null,
    });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Upload failed. Please try again.' });
  }
});

app.post('/api/cases/:caseId/documents/text', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }

    const schema = z.object({
      title: z.string().min(2).max(200),
      text: z.string().min(10).max(250000),
      tags: z.array(z.string()).optional(),
      documentDate: z.string().optional(),
      jurisdiction: z.string().optional(),
      collectionId: z.number().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a title and at least 10 characters of text.' });
      return;
    }

    const hash = computeSha256(parsed.data.text);
    const [doc] = await db
      .insert(documents)
      .values({
        caseId,
        ownerId: user.id,
        collectionId: parsed.data.collectionId ?? null,
        title: parsed.data.title.trim(),
        originalFilename: `${parsed.data.title.trim().replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`,
        sourceType: 'text',
        mimeType: 'text/plain',
        fileSize: Buffer.byteLength(parsed.data.text, 'utf8'),
        contentHash: hash,
        storagePath: '',
        jurisdiction: parsed.data.jurisdiction || 'India',
        documentDate: parsed.data.documentDate || '',
        tags: (parsed.data.tags || []).slice(0, 12),
        versionNumber: 1,
        status: 'queued',
        isSelectedDefault: true,
        isDeleted: false,
      })
      .returning();

    await db.insert(documentPages).values({
      documentId: doc.id,
      pageNumber: 1,
      rawText: parsed.data.text,
      cleanedText: parsed.data.text,
      extractionMethod: 'native',
      qualityScore: 95,
      needsReview: false,
    });

    const [job] = await db
      .insert(indexingJobs)
      .values({
        documentId: doc.id,
        caseId,
        ownerId: user.id,
        status: 'queued',
        stage: 'pending',
        progressPercent: 10,
      })
      .returning();

    await runIndexingJob(job.id);
    const [readyDoc] = await db.select().from(documents).where(eq(documents.id, doc.id)).limit(1);
    res.status(201).json({ document: readyDoc });
  } catch (err) {
    console.error('Paste text error:', err);
    res.status(500).json({ error: 'Could not save pasted text.' });
  }
});

app.get('/api/documents/:docId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const docId = Number(req.params['docId']);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.ownerId, user.id), eq(documents.isDeleted, false)))
      .limit(1);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const pages = await db
      .select()
      .from(documentPages)
      .where(eq(documentPages.documentId, doc.id))
      .orderBy(asc(documentPages.pageNumber));

    const versions = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, doc.id))
      .orderBy(desc(documentVersions.versionNumber));

    const jobs = await db
      .select()
      .from(indexingJobs)
      .where(eq(indexingJobs.documentId, doc.id))
      .orderBy(desc(indexingJobs.updatedAt));

    const signedDownloadToken = doc.storagePath
      ? createSignedDownloadToken(doc.id, user.uid, 300)
      : null;

    res.json({
      document: doc,
      pages,
      versions,
      jobs,
      downloadUrl: signedDownloadToken ? `/api/documents/${doc.id}/file?token=${encodeURIComponent(signedDownloadToken)}` : null,
      pdfUrl: signedDownloadToken && doc.mimeType === 'application/pdf'
        ? `/api/documents/${doc.id}/file?token=${encodeURIComponent(signedDownloadToken)}`
        : null,
    });
  } catch (err) {
    console.error('Get document error:', err);
    res.status(500).json({ error: 'Could not load document details.' });
  }
});

// Expiring private file download link (validates HMAC token with TTL & docId)
app.get('/api/documents/:docId/file', async (req, res) => {
  try {
    const docId = Number(req.params['docId']);
    const token = typeof req.query['token'] === 'string' ? req.query['token'] : '';
    const verified = verifySignedDownloadToken(token, docId);
    if (!verified.valid || !verified.ownerUid) {
      res.status(403).json({ error: 'Download link is invalid or expired.' });
      return;
    }

    const [doc] = await db
      .select({ doc: documents, ownerUid: users.uid })
      .from(documents)
      .innerJoin(users, eq(documents.ownerId, users.id))
      .where(and(eq(documents.id, docId), eq(documents.isDeleted, false)))
      .limit(1);

    if (!doc || doc.ownerUid !== verified.ownerUid || !doc.doc.storagePath) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const absPath = resolveSafeStoragePath(doc.doc.storagePath);
    if (!fs.existsSync(absPath)) {
      res.status(404).json({ error: 'Stored file is no longer available.' });
      return;
    }

    res.setHeader('Content-Type', doc.doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${doc.doc.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    fs.createReadStream(absPath).pipe(res);
  } catch (err) {
    console.error('File download error:', err);
    res.status(500).json({ error: 'Could not serve file.' });
  }
});

app.patch('/api/documents/:docId/pages/:pageNum', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const docId = Number(req.params['docId']);
    const pageNum = Number(req.params['pageNum']);

    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.ownerId, user.id), eq(documents.isDeleted, false)))
      .limit(1);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const correctedText = typeof req.body?.cleanedText === 'string' ? req.body.cleanedText.trim() : '';
    if (!correctedText) {
      res.status(400).json({ error: 'Corrected text cannot be empty.' });
      return;
    }

    await db
      .update(documentPages)
      .set({
        cleanedText: correctedText,
        extractionMethod: 'corrected',
        qualityScore: 100,
        needsReview: false,
        reviewNote: 'Manually verified and corrected by user.',
      })
      .where(and(eq(documentPages.documentId, doc.id), eq(documentPages.pageNumber, pageNum)));

    const nextVer = doc.versionNumber + 1;
    await db
      .update(documents)
      .set({ versionNumber: nextVer, status: 'queued', updatedAt: new Date() })
      .where(eq(documents.id, doc.id));

    const [job] = await db
      .insert(indexingJobs)
      .values({ documentId: doc.id, caseId: doc.caseId, ownerId: user.id, status: 'queued', stage: 'pending', progressPercent: 10 })
      .returning();

    await runIndexingJob(job.id);
    res.json({ updated: true, versionNumber: nextVer });
  } catch (err) {
    console.error('Page correction error:', err);
    res.status(500).json({ error: 'Could not save correction.' });
  }
});

app.post('/api/documents/:docId/reprocess', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const docId = Number(req.params['docId']);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.ownerId, user.id), eq(documents.isDeleted, false)))
      .limit(1);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const [job] = await db
      .insert(indexingJobs)
      .values({ documentId: doc.id, caseId: doc.caseId, ownerId: user.id, status: 'queued', stage: 'pending', progressPercent: 5 })
      .returning();

    setImmediate(() => {
      runIndexingJob(job.id).catch((e) => console.error('Reprocess error:', e));
    });
    res.json({ job });
  } catch (err) {
    console.error('Reprocess error:', err);
    res.status(500).json({ error: 'Could not reprocess document.' });
  }
});

// Immediately disable deleted source and purge derived pages/chunks/jobs/file
app.delete('/api/documents/:docId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const docId = Number(req.params['docId']);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, docId), eq(documents.ownerId, user.id)))
      .limit(1);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    // Immediate disable so concurrent retrieval never reads it
    await db
      .update(documents)
      .set({ isDeleted: true, status: 'disabled', updatedAt: new Date() })
      .where(eq(documents.id, doc.id));

    await db.delete(documentChunks).where(eq(documentChunks.documentId, doc.id));
    await db.delete(documentPages).where(eq(documentPages.documentId, doc.id));
    await db.delete(indexingJobs).where(eq(indexingJobs.documentId, doc.id));

    if (doc.storagePath) {
      try {
        const p = resolveSafeStoragePath(doc.storagePath);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore missing file
      }
    }

    await db.delete(documents).where(eq(documents.id, doc.id));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete document error:', err);
    res.status(500).json({ error: 'Could not delete document.' });
  }
});

// ---------------------------------------------------------------------------
// Authorised Website & Sitemap Import (with SSRF protection)
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/web-sources', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const rows = await db
      .select()
      .from(webSources)
      .where(eq(webSources.caseId, caseId))
      .orderBy(desc(webSources.createdAt));
    res.json({ webSources: rows });
  } catch (err) {
    console.error('List web sources error:', err);
    res.status(500).json({ error: 'Could not load website sources.' });
  }
});

app.post('/api/cases/:caseId/web-sources', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }

    const urlInput = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const refreshSchedule = ['manual', 'weekly', 'monthly'].includes(req.body?.refreshSchedule)
      ? req.body.refreshSchedule
      : 'manual';

    const check = await validatePublicWebUrl(urlInput);
    if (!check.safe || !check.normalizedUrl) {
      res.status(400).json({ error: check.error || 'Invalid or unsafe URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let bodyText = '';
    let pageTitle = check.normalizedUrl;
    let isSitemap = false;
    try {
      const response = await fetch(check.normalizedUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'CaseleafAI-LegalResearch/1.0' },
      });
      if (response.status >= 300 && response.status < 400) {
        res.status(400).json({ error: 'Redirects are blocked for safety. Please enter the final public page URL directly.' });
        return;
      }
      if (!response.ok) {
        res.status(400).json({ error: `Website returned status ${response.status}. Confirm the page allows public access.` });
        return;
      }
      const rawHtml = (await response.text()).slice(0, 400000);
      if (rawHtml.includes('<urlset') || check.normalizedUrl.endsWith('.xml')) {
        isSitemap = true;
        const locs = Array.from(rawHtml.matchAll(/<loc>(.*?)<\/loc>/gi)).map((m) => m[1]).slice(0, 30);
        bodyText = `Sitemap URLs discovered (${locs.length}):\n${locs.join('\n')}`;
        pageTitle = `Sitemap: ${new URL(check.normalizedUrl).hostname}`;
      } else {
        const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (titleMatch) pageTitle = stripHtmlToText(titleMatch[1]).slice(0, 140) || pageTitle;
        bodyText = stripHtmlToText(rawHtml);
      }
    } catch {
      res.status(400).json({ error: 'Could not reach the supplied public web address within 10 seconds.' });
      return;
    } finally {
      clearTimeout(timer);
    }

    if (!bodyText || bodyText.length < 30) {
      res.status(400).json({ error: 'No readable public text could be extracted from this page.' });
      return;
    }

    const hash = computeSha256(bodyText);
    const [doc] = await db
      .insert(documents)
      .values({
        caseId,
        ownerId: user.id,
        title: pageTitle,
        originalFilename: `${new URL(check.normalizedUrl).hostname}.txt`,
        sourceType: 'web',
        docCategory: 'web_snapshot',
        mimeType: 'text/plain',
        fileSize: Buffer.byteLength(bodyText, 'utf8'),
        contentHash: hash,
        storagePath: '',
        sourceUrl: check.normalizedUrl,
        jurisdiction: 'India',
        tags: [isSitemap ? 'Sitemap' : 'Web Snapshot'],
        versionNumber: 1,
        status: 'queued',
        isSelectedDefault: true,
        isDeleted: false,
      })
      .returning();

    await db.insert(documentPages).values({
      documentId: doc.id,
      pageNumber: 1,
      rawText: bodyText.slice(0, 50000),
      cleanedText: bodyText.slice(0, 50000),
      extractionMethod: 'native',
      qualityScore: 95,
      needsReview: false,
    });

    const [job] = await db
      .insert(indexingJobs)
      .values({ documentId: doc.id, caseId, ownerId: user.id, status: 'queued', stage: 'pending', progressPercent: 10 })
      .returning();
    await runIndexingJob(job.id);

    const [source] = await db
      .insert(webSources)
      .values({
        caseId,
        ownerId: user.id,
        documentId: doc.id,
        url: check.normalizedUrl,
        title: pageTitle,
        sourceKind: isSitemap ? 'sitemap' : 'page',
        refreshSchedule,
        approvalStatus: 'pending',
        lastFetchedAt: new Date(),
        lastHash: hash,
        diffSummary: 'Initial snapshot captured. Review and approve before relying in final memos.',
      })
      .returning();

    res.status(201).json({ webSource: source, documentId: doc.id });
  } catch (err) {
    console.error('Web import error:', err);
    res.status(500).json({ error: 'Could not import web source.' });
  }
});

app.patch('/api/web-sources/:id/approve', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const id = Number(req.params['id']);
    const status = ['approved', 'rejected', 'pending'].includes(req.body?.approvalStatus)
      ? req.body.approvalStatus
      : 'approved';
    const [updated] = await db
      .update(webSources)
      .set({ approvalStatus: status })
      .where(and(eq(webSources.id, id), eq(webSources.ownerId, user.id)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Web source not found.' });
      return;
    }
    res.json({ webSource: updated });
  } catch (err) {
    console.error('Web approve error:', err);
    res.status(500).json({ error: 'Could not update approval status.' });
  }
});

// ---------------------------------------------------------------------------
// Chat Threads, History, Search, Cited Q&A & Local Search Fallback
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/threads', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
    let rows = await db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.caseId, caseId), eq(chatThreads.ownerId, user.id)))
      .orderBy(desc(chatThreads.updatedAt));
    if (q) {
      rows = rows.filter((r) => r.title.toLowerCase().includes(q));
    }
    res.json({ threads: rows });
  } catch (err) {
    console.error('List threads error:', err);
    res.status(500).json({ error: 'Could not load chat history.' });
  }
});

app.post('/api/cases/:caseId/threads', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const docs = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.caseId, caseId), eq(documents.isDeleted, false)));

    const [thread] = await db
      .insert(chatThreads)
      .values({
        caseId,
        ownerId: user.id,
        title: typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 120) : 'New Research',
        selectedDocumentIds: Array.isArray(req.body?.selectedDocumentIds)
          ? req.body.selectedDocumentIds.map(Number).filter(Number.isInteger)
          : docs.map((d) => d.id),
        language: ['English', 'Hindi', 'Hinglish'].includes(req.body?.language)
          ? req.body.language
          : user.preferredLanguage,
      })
      .returning();
    res.status(201).json({ thread });
  } catch (err) {
    console.error('Create thread error:', err);
    res.status(500).json({ error: 'Could not create research thread.' });
  }
});

app.get('/api/threads/:threadId/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const threadId = Number(req.params['threadId']);
    const [thread] = await db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.ownerId, user.id)))
      .limit(1);
    if (!thread) {
      res.status(404).json({ error: 'Thread not found.' });
      return;
    }
    const messages = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.threadId, threadId), eq(chatMessages.ownerId, user.id)))
      .orderBy(asc(chatMessages.createdAt));
    res.json({ thread, messages });
  } catch (err) {
    console.error('Load messages error:', err);
    res.status(500).json({ error: 'Could not load messages.' });
  }
});

app.delete('/api/threads/:threadId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const threadId = Number(req.params['threadId']);
    await db
      .delete(chatThreads)
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.ownerId, user.id)));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete thread error:', err);
    res.status(500).json({ error: 'Could not delete thread.' });
  }
});

app.delete('/api/messages/:messageId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const messageId = Number(req.params['messageId']);
    await db
      .delete(chatMessages)
      .where(and(eq(chatMessages.id, messageId), eq(chatMessages.ownerId, user.id)));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete message error:', err);
    res.status(500).json({ error: 'Could not delete message.' });
  }
});

app.post('/api/threads/:threadId/ask', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const threadId = Number(req.params['threadId']);
    const [thread] = await db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.ownerId, user.id)))
      .limit(1);
    if (!thread) {
      res.status(404).json({ error: 'Thread not found.' });
      return;
    }

    const caseRow = await assertCaseAccess(user.id, thread.caseId);
    if (!caseRow) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const language = ['English', 'Hindi', 'Hinglish'].includes(req.body?.language)
      ? req.body.language
      : thread.language;
    const mode = req.body?.mode === 'local_search' ? 'local_search' : 'gemini';
    const researchMode = typeof req.body?.researchMode === 'string' ? req.body.researchMode : '';
    const selectedIds: number[] = Array.isArray(req.body?.selectedDocumentIds)
      ? req.body.selectedDocumentIds.map(Number).filter(Number.isInteger)
      : thread.selectedDocumentIds;

    if (!question) {
      res.status(400).json({ error: 'Please enter a question.' });
      return;
    }

    // Update thread metadata on first prompt or source change
    const newTitle = thread.title === 'New Research' ? question.slice(0, 68) : thread.title;
    await db
      .update(chatThreads)
      .set({
        title: newTitle,
        selectedDocumentIds: selectedIds,
        language,
        updatedAt: new Date(),
      })
      .where(eq(chatThreads.id, thread.id));

    const [userMsg] = await db
      .insert(chatMessages)
      .values({
        threadId: thread.id,
        caseId: thread.caseId,
        ownerId: user.id,
        role: 'user',
        content: question,
        answerMode: mode,
      })
      .returning();

    // Load active non-deleted ready documents strictly scoped to this case & owner
    const activeDocs = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.caseId, thread.caseId),
          eq(documents.ownerId, user.id),
          eq(documents.isDeleted, false),
          eq(documents.status, 'ready')
        )
      );

    const allowedDocs = selectedIds.length
      ? activeDocs.filter((d) => selectedIds.includes(d.id))
      : activeDocs;
    const allowedDocMap = new Map(allowedDocs.map((d) => [d.id, d]));
    const allowedDocIds = allowedDocs.map((d) => d.id);

    const candidateChunks = allowedDocIds.length
      ? await db
          .select()
          .from(documentChunks)
          .where(
            and(
              eq(documentChunks.caseId, thread.caseId),
              eq(documentChunks.ownerId, user.id),
              inArray(documentChunks.documentId, allowedDocIds)
            )
          )
      : [];

    // Hybrid search (even if query embedding is empty, scoreHybridChunks never blocks on 0 keyword hits)
    const queryEmb = mode === 'gemini' && hasGeminiKey() ? await generateEmbedding(question) : [];
    const ranked = scoreHybridChunks(candidateChunks, question, queryEmb, 10);

    const evidenceItems: StructuredEvidenceItem[] = ranked.map((r, i) => {
      const doc = allowedDocMap.get(r.chunk.documentId)!;
      return {
        evidenceCode: `E${i + 1}`,
        documentId: doc.id,
        documentTitle: doc.title,
        versionNumber: doc.versionNumber,
        pageNumber: r.chunk.pageNumber,
        sectionHeading: r.chunk.sectionHeading,
        cleanedContent: r.chunk.cleanedContent,
        sourceType: doc.sourceType,
        sourceUrl: doc.sourceUrl || undefined,
        timestampStart: r.chunk.timestampStart || undefined,
        bbox: r.chunk.bboxJson ?? null,
      };
    });

    const evidenceByCode = new Map(evidenceItems.map((e) => [e.evidenceCode, e]));

    // Local Search mode (explicitly separate from Gemini)
    if (mode === 'local_search' || !hasGeminiKey()) {
      const unavailableNotice =
        mode !== 'local_search' && !hasGeminiKey()
          ? 'Gemini is currently unavailable because no API key is configured on the server. Showing **Local Evidence Search** excerpts from your selected sources instead:\n\n'
          : '**Local Evidence Search** (exact passages from your selected sources):\n\n';

      const excerptList = evidenceItems.slice(0, 5).map((e) => {
        const snippet = e.cleanedContent.replace(/\s+/g, ' ').slice(0, 240);
        return `- **${e.documentTitle}** (Page ${e.pageNumber}${e.timestampStart ? `, ${e.timestampStart}` : ''}) [${e.evidenceCode}]: “${snippet}${e.cleanedContent.length > 240 ? '…' : ''}”`;
      });

      const localCitations = evidenceItems.slice(0, 5).map((e, idx) => ({
        id: `local-${Date.now()}-${idx}`,
        evidenceCode: e.evidenceCode,
        documentId: e.documentId,
        documentTitle: e.documentTitle,
        versionNumber: e.versionNumber,
        pageNumber: e.pageNumber,
        quote: e.cleanedContent.slice(0, 220),
        claim: `Matching passage from ${e.documentTitle}`,
        verified: true,
        precisionNote: 'Direct excerpt returned by local keyword search.',
        sourceType: e.sourceType,
        sourceUrl: e.sourceUrl,
        timestampStart: e.timestampStart,
        bbox: e.bbox,
      }));

      const content =
        evidenceItems.length === 0
          ? 'No ready documents are selected for this matter. Select or upload at least one source to search.'
          : `${unavailableNotice}${excerptList.join('\n\n')}`;

      const [assistantMsg] = await db
        .insert(chatMessages)
        .values({
          threadId: thread.id,
          caseId: thread.caseId,
          ownerId: user.id,
          role: 'assistant',
          content,
          answerMode: mode === 'local_search' ? 'local_search' : 'unavailable',
          modelUsed: '',
          citations: localCitations,
          gapsNote:
            mode !== 'local_search' && !hasGeminiKey()
              ? 'Add GEMINI_API_KEY in Settings → Secrets to enable full Gemini synthesis and claim verification.'
              : 'Local search displays matching passages only; switch to Gemini mode for legal reasoning and Hindi/Hinglish answers.',
          followUps: [
            'Compare Addendum No. 1 against the Master Supply Agreement',
            'List all dates and notice deadlines in these documents',
            'Highlight any unsigned or unclear figures flagged for review',
          ],
        })
        .returning();

      res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
      return;
    }

    // History for follow-up context resolution
    const history = await db
      .select({ role: chatMessages.role, content: chatMessages.content })
      .from(chatMessages)
      .where(eq(chatMessages.threadId, thread.id))
      .orderBy(asc(chatMessages.createdAt));

    // Attempt 1 with Gemini
    let result = await generateCitedLegalAnswer({
      question,
      language,
      modelId: user.selectedModel || 'gemini-helium',
      caseTitle: caseRow.title,
      jurisdiction: caseRow.jurisdiction,
      evidence: evidenceItems,
      conversationHistory: history.slice(0, -1),
      researchMode,
    });

    if ('error' in result) {
      const [errMsg] = await db
        .insert(chatMessages)
        .values({
          threadId: thread.id,
          caseId: thread.caseId,
          ownerId: user.id,
          role: 'assistant',
          content: `${result.error}\n\nYou can switch to **Local Search** in the composer toolbar to inspect matching document excerpts immediately.`,
          answerMode: 'unavailable',
          modelUsed: user.selectedModel || 'gemini-helium',
          citations: [],
          gapsNote: result.error,
          followUps: [],
        })
        .returning();
      res.json({ userMessage: userMsg, assistantMessage: errMsg });
      return;
    }

    // Server-side citation verification (checks IDs, permissions, versions, and exact quotes)
    const verifyClaims = (claims: Array<{ claim: string; evidenceCode: string; quote: string; category: string }>) => {
      const verified: typeof chatMessages.$inferInsert.citations = [];
      let invalidCount = 0;
      for (let i = 0; i < claims.length; i++) {
        const c = claims[i];
        const ev = evidenceByCode.get(c.evidenceCode);
        if (!ev) {
          invalidCount++;
          continue;
        }
        const check = verifyQuoteAgainstSource(c.quote, ev.cleanedContent);
        if (!check.verified) {
          invalidCount++;
          continue;
        }
        verified.push({
          id: `cit-${Date.now()}-${i}`,
          evidenceCode: ev.evidenceCode,
          documentId: ev.documentId,
          documentTitle: ev.documentTitle,
          versionNumber: ev.versionNumber,
          pageNumber: ev.pageNumber,
          quote: c.quote,
          claim: c.claim,
          verified: true,
          precisionNote: check.precisionNote,
          sourceType: ev.sourceType,
          sourceUrl: ev.sourceUrl,
          timestampStart: ev.timestampStart,
          bbox: ev.bbox,
        });
      }
      return { verified, invalidCount };
    };

    let verification = verifyClaims(result.data.claims);

    // Retry ONCE if any claims failed server-side quote verification
    if (verification.invalidCount > 0 && evidenceItems.length > 0) {
      const retry = await generateCitedLegalAnswer({
        question,
        language,
        modelId: user.selectedModel || 'gemini-helium',
        caseTitle: caseRow.title,
        jurisdiction: caseRow.jurisdiction,
        evidence: evidenceItems,
        conversationHistory: history.slice(0, -1),
        researchMode,
        strictRetryNote:
          'IMPORTANT: A previous draft contained quotes that did not match the supplied passages verbatim. Copy EVERY `quote` character-for-character from its exact [E#] passage, and omit any claim that lacks verbatim support.',
      });
      if (!('error' in retry)) {
        const retryCheck = verifyClaims(retry.data.claims);
        if (retryCheck.verified.length >= verification.verified.length) {
          result = retry;
          verification = retryCheck;
        }
      }
    }

    const gapParts = [result.data.gapsNote].filter(Boolean);
    if (verification.invalidCount > 0) {
      gapParts.push(
        `${verification.invalidCount} claim(s) were omitted because their supporting quotes could not be verified verbatim against the selected source version.`
      );
    }

    const [assistantMsg] = await db
      .insert(chatMessages)
      .values({
        threadId: thread.id,
        caseId: thread.caseId,
        ownerId: user.id,
        role: 'assistant',
        content: result.data.answer,
        answerMode: 'gemini',
        modelUsed: result.modelUsed,
        citations: verification.verified,
        gapsNote: gapParts.join(' '),
        followUps: result.data.followUps,
      })
      .returning();

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err) {
    console.error('Ask error:', err);
    res.status(500).json({ error: 'Could not generate an answer right now. Please try again.' });
  }
});

// ---------------------------------------------------------------------------
// Saved Answers, Templates, Reports & Exports (DOCX / PDF)
// ---------------------------------------------------------------------------
app.get('/api/cases/:caseId/saved-answers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const rows = await db
      .select()
      .from(savedAnswers)
      .where(and(eq(savedAnswers.caseId, caseId), eq(savedAnswers.ownerId, user.id)))
      .orderBy(desc(savedAnswers.createdAt));
    res.json({ savedAnswers: rows });
  } catch (err) {
    console.error('Saved answers error:', err);
    res.status(500).json({ error: 'Could not load saved answers.' });
  }
});

app.post('/api/cases/:caseId/saved-answers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const [row] = await db
      .insert(savedAnswers)
      .values({
        caseId,
        ownerId: user.id,
        messageId: typeof req.body?.messageId === 'number' ? req.body.messageId : null,
        title: String(req.body?.title || 'Saved Legal Note').slice(0, 180),
        content: String(req.body?.content || ''),
        citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
        tags: Array.isArray(req.body?.tags) ? req.body.tags : [],
      })
      .returning();
    res.status(201).json({ savedAnswer: row });
  } catch (err) {
    console.error('Save answer error:', err);
    res.status(500).json({ error: 'Could not save answer.' });
  }
});

app.delete('/api/saved-answers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const id = Number(req.params['id']);
    await db
      .delete(savedAnswers)
      .where(and(eq(savedAnswers.id, id), eq(savedAnswers.ownerId, user.id)));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete saved error:', err);
    res.status(500).json({ error: 'Could not delete saved answer.' });
  }
});

app.get('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const rows = await db
      .select()
      .from(researchTemplates)
      .where(eq(researchTemplates.ownerId, user.id))
      .orderBy(asc(researchTemplates.createdAt));
    res.json({ templates: rows });
  } catch (err) {
    console.error('Templates error:', err);
    res.status(500).json({ error: 'Could not load templates.' });
  }
});

app.post('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const name = String(req.body?.name || '').trim();
    const promptText = String(req.body?.promptText || '').trim();
    if (!name || !promptText) {
      res.status(400).json({ error: 'Template name and prompt are required.' });
      return;
    }
    const [row] = await db
      .insert(researchTemplates)
      .values({
        ownerId: user.id,
        name: name.slice(0, 120),
        category: String(req.body?.category || 'custom'),
        description: String(req.body?.description || '').slice(0, 300),
        promptText: promptText.slice(0, 4000),
      })
      .returning();
    res.status(201).json({ template: row });
  } catch (err) {
    console.error('Create template error:', err);
    res.status(500).json({ error: 'Could not save template.' });
  }
});

app.get('/api/cases/:caseId/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const rows = await db
      .select()
      .from(reports)
      .where(and(eq(reports.caseId, caseId), eq(reports.ownerId, user.id)))
      .orderBy(desc(reports.createdAt));
    res.json({ reports: rows });
  } catch (err) {
    console.error('Reports list error:', err);
    res.status(500).json({ error: 'Could not load reports.' });
  }
});

app.post('/api/cases/:caseId/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrCreateAppUser(req);
    const caseId = Number(req.params['caseId']);
    if (!(await assertCaseAccess(user.id, caseId))) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const [row] = await db
      .insert(reports)
      .values({
        caseId,
        ownerId: user.id,
        title: String(req.body?.title || 'Research Report').slice(0, 200),
        reportType: String(req.body?.reportType || 'memo'),
        content: String(req.body?.content || ''),
        citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
      })
      .returning();
    res.status(201).json({ report: row });
  } catch (err) {
    console.error('Create report error:', err);
    res.status(500).json({ error: 'Could not save report.' });
  }
});

app.post('/api/export/docx', requireAuth, async (req: AuthRequest, res) => {
  try {
    const title = String(req.body?.title || 'Caseleaf AI Legal Memo');
    const content = String(req.body?.content || '');
    const citations: Array<{ evidenceCode?: string; documentTitle?: string; pageNumber?: number; quote?: string }> =
      Array.isArray(req.body?.citations) ? req.body.citations : [];

    const children: Paragraph[] = [
      new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      new Paragraph({
        children: [new TextRun({ text: 'Prepared with Caseleaf AI · Verify all citations against original records before filing.', italics: true, size: 18 })],
      }),
      new Paragraph({ text: '' }),
    ];

    for (const line of content.split('\n')) {
      children.push(new Paragraph({ children: [new TextRun({ text: line, size: 22 })] }));
    }

    if (citations.length > 0) {
      children.push(new Paragraph({ text: '' }));
      children.push(new Paragraph({ text: 'Verified References', heading: HeadingLevel.HEADING_2 }));
      for (const c of citations) {
        children.push(
          new Paragraph({
            children: [
              new TextRun({ text: `[${c.evidenceCode || 'Ref'}] ${c.documentTitle || 'Source'} (Page ${c.pageNumber || 1}): `, bold: true, size: 20 }),
              new TextRun({ text: `"${c.quote || ''}"`, italics: true, size: 20 }),
            ],
          })
        );
      }
    }

    const doc = new Document({ sections: [{ children }] });
    const buf = await Packer.toBuffer(doc);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}.docx"`);
    res.send(buf);
  } catch (err) {
    console.error('DOCX export error:', err);
    res.status(500).json({ error: 'Could not generate DOCX export.' });
  }
});

app.post('/api/export/pdf', requireAuth, async (req: AuthRequest, res) => {
  try {
    const title = String(req.body?.title || 'Caseleaf AI Legal Memo');
    const content = String(req.body?.content || '');
    const citations: Array<{ evidenceCode?: string; documentTitle?: string; pageNumber?: number; quote?: string }> =
      Array.isArray(req.body?.citations) ? req.body.citations : [];

    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const margin = 48;
    const maxWidth = 500;
    let y = 56;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(16);
    pdf.text(pdf.splitTextToSize(title, maxWidth), margin, y);
    y += 28;

    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(9);
    pdf.text('Caseleaf AI Legal Research Memo — Confirm citations against original documents before filing.', margin, y);
    y += 22;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    const bodyLines = pdf.splitTextToSize(content.replace(/[#*_`]/g, ''), maxWidth);
    for (const line of bodyLines) {
      if (y > 780) {
        pdf.addPage();
        y = 56;
      }
      pdf.text(line, margin, y);
      y += 14;
    }

    if (citations.length > 0) {
      y += 16;
      if (y > 760) {
        pdf.addPage();
        y = 56;
      }
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(12);
      pdf.text('Verified References', margin, y);
      y += 18;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      for (const c of citations) {
        const refText = `[${c.evidenceCode || 'Ref'}] ${c.documentTitle || 'Source'} (p. ${c.pageNumber || 1}): "${c.quote || ''}"`;
        const refLines = pdf.splitTextToSize(refText, maxWidth);
        for (const rl of refLines) {
          if (y > 785) {
            pdf.addPage();
            y = 56;
          }
          pdf.text(rl, margin, y);
          y += 12;
        }
        y += 6;
      }
    }

    const pdfBuf = Buffer.from(pdf.output('arraybuffer'));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    console.error('PDF export error:', err);
    res.status(500).json({ error: 'Could not generate PDF export.' });
  }
});

// ---------------------------------------------------------------------------
// Frontend Serving (Vite Dev Middleware vs Production Build)
// ---------------------------------------------------------------------------
const PORT = 3000;

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Caseleaf AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
