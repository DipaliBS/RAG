import path from 'node:path';
import fs from 'node:fs';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { eq, and } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  documents,
  documentPages,
  documentChunks,
  documentVersions,
  indexingJobs,
} from '../db/schema.ts';
import {
  computeSha256,
  resolveSafeStoragePath,
} from './security.ts';
import {
  classifyDocument,
  cleanOcrAndDetectNoise,
  chunkPagePreservingClauses,
} from './retrieval.ts';
import {
  extractTextWithGeminiVision,
  generateEmbedding,
  transcribeMediaWithTimestamps,
} from './gemini.ts';

export interface ExtractedPage {
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  extractionMethod: 'native' | 'gemini_vision' | 'corrected' | 'transcript';
  qualityScore: number;
  needsReview: boolean;
  reviewNote: string;
  boundingBoxes: Array<{ x: number; y: number; w: number; h: number; text: string }>;
  timestampStart?: string;
  timestampEnd?: string;
}

async function extractPdfPages(buffer: Buffer): Promise<ExtractedPage[]> {
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true, disableFontFace: true });
    const pdfDoc = await loadingTask.promise;
    const pages: ExtractedPage[] = [];

    const maxPages = Math.min(pdfDoc.numPages, 60);
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();
      const strings: string[] = [];
      for (const item of content.items) {
        if ('str' in item && typeof item.str === 'string') {
          strings.push(item.str);
          if ('hasEOL' in item && item.hasEOL) {
            strings.push('\n');
          }
        }
      }
      const rawText = strings.join(' ').replace(/[ \t]+\n/g, '\n').trim();

      if (rawText.length < 30) {
        pages.push({
          pageNumber: pageNum,
          rawText: rawText || '[Low native text detected — scanned page may require Gemini Vision OCR or manual review.]',
          cleanedText: rawText || '',
          extractionMethod: 'native',
          qualityScore: 25,
          needsReview: true,
          reviewNote: 'Scanned or image-heavy page with little embedded text. Verify original PDF page carefully.',
          boundingBoxes: [],
        });
      } else {
        const cleaned = cleanOcrAndDetectNoise(rawText, pageNum);
        pages.push({
          pageNumber: pageNum,
          rawText,
          cleanedText: cleaned.cleanedText,
          extractionMethod: 'native',
          qualityScore: cleaned.qualityScore,
          needsReview: cleaned.qualityScore < 75 || cleaned.reviewFlags.length > 0,
          reviewNote: cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
          boundingBoxes: [],
        });
      }
    }
    return pages.length ? pages : [
      {
        pageNumber: 1,
        rawText: '[PDF contained no extractable pages.]',
        cleanedText: '',
        extractionMethod: 'native',
        qualityScore: 20,
        needsReview: true,
        reviewNote: 'PDF returned zero readable pages.',
        boundingBoxes: [],
      },
    ];
  } catch (err) {
    console.error('PDF extraction fallback triggered:', err);
    return [
      {
        pageNumber: 1,
        rawText: '[Could not parse PDF native text automatically. Original file is preserved in private storage for viewing.]',
        cleanedText: '',
        extractionMethod: 'native',
        qualityScore: 20,
        needsReview: true,
        reviewNote: 'PDF parsing failed — reprocess with Gemini Vision or paste corrected text.',
        boundingBoxes: [],
      },
    ];
  }
}

export async function extractBufferToPages(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<{ pages: ExtractedPage[]; reviewFlags: Array<{ page: number; reason: string; snippet: string }> }> {
  const ext = path.extname(filename).toLowerCase();
  const allFlags: Array<{ page: number; reason: string; snippet: string }> = [];

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    const pages = await extractPdfPages(buffer);
    for (const p of pages) {
      if (p.needsReview) {
        allFlags.push({
          page: p.pageNumber,
          reason: p.reviewNote || 'Unclear scan page requires review',
          snippet: p.rawText.slice(0, 140),
        });
      }
    }
    return { pages, reviewFlags: allFlags };
  }

  if (ext === '.docx' || mimeType.includes('wordprocessingml')) {
    const res = await mammoth.extractRawText({ buffer });
    const raw = (res.value || '').trim();
    const cleaned = cleanOcrAndDetectNoise(raw, 1);
    allFlags.push(...cleaned.reviewFlags);
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: raw,
          cleanedText: cleaned.cleanedText,
          extractionMethod: 'native',
          qualityScore: cleaned.qualityScore,
          needsReview: cleaned.qualityScore < 75 || cleaned.reviewFlags.length > 0,
          reviewNote: cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
          boundingBoxes: [],
        },
      ],
      reviewFlags: allFlags,
    };
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv' || mimeType.includes('spreadsheetml') || mimeType.includes('ms-excel')) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const pages: ExtractedPage[] = workbook.SheetNames.slice(0, 20).map((sheetName, idx) => {
      const sheet = workbook.Sheets[sheetName];
      const csvText = XLSX.utils.sheet_to_csv(sheet).trim();
      const raw = `Sheet: ${sheetName}\n${csvText}`;
      const cleaned = cleanOcrAndDetectNoise(raw, idx + 1);
      allFlags.push(...cleaned.reviewFlags);
      return {
        pageNumber: idx + 1,
        rawText: raw,
        cleanedText: cleaned.cleanedText,
        extractionMethod: 'native',
        qualityScore: cleaned.qualityScore,
        needsReview: cleaned.reviewFlags.length > 0,
        reviewNote: cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
        boundingBoxes: [],
      };
    });
    return { pages: pages.length ? pages : [{ pageNumber: 1, rawText: '', cleanedText: '', extractionMethod: 'native', qualityScore: 50, needsReview: true, reviewNote: 'Empty spreadsheet', boundingBoxes: [] }], reviewFlags: allFlags };
  }

  if (mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff'].includes(ext)) {
    const base64 = buffer.toString('base64');
    const resolvedMime = mimeType.startsWith('image/') ? mimeType : `image/${ext.replace('.', '') === 'jpg' ? 'jpeg' : ext.replace('.', '')}`;
    const vision = await extractTextWithGeminiVision(base64, resolvedMime, 1);
    if (vision && vision.rawText.trim()) {
      allFlags.push(...vision.reviewFlags);
      return {
        pages: [
          {
            pageNumber: 1,
            rawText: vision.rawText,
            cleanedText: vision.cleanedText,
            extractionMethod: 'gemini_vision',
            qualityScore: vision.reviewFlags.length ? 68 : 92,
            needsReview: vision.reviewFlags.length > 0,
            reviewNote: vision.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
            boundingBoxes: [],
          },
        ],
        reviewFlags: allFlags,
      };
    }
    allFlags.push({
      page: 1,
      reason: 'Image OCR requires an active Gemini API key — connect Gemini in Settings and click Reprocess, or paste text.',
      snippet: filename,
    });
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: '[Image preserved in private storage. Connect Gemini API to extract text via vision OCR, or enter corrected text.]',
          cleanedText: '',
          extractionMethod: 'native',
          qualityScore: 30,
          needsReview: true,
          reviewNote: 'Vision OCR pending Gemini connection.',
          boundingBoxes: [],
        },
      ],
      reviewFlags: allFlags,
    };
  }

  if (mimeType.startsWith('audio/') || mimeType.startsWith('video/') || ['.mp3', '.wav', '.m4a', '.ogg', '.mp4', '.webm'].includes(ext)) {
    const base64 = buffer.toString('base64');
    const segments = await transcribeMediaWithTimestamps(base64, mimeType || 'audio/mpeg');
    if (segments && segments.length > 0) {
      const text = segments.map((s) => `[${s.timestampStart} - ${s.timestampEnd}] ${s.text}`).join('\n\n');
      return {
        pages: [
          {
            pageNumber: 1,
            rawText: text,
            cleanedText: text,
            extractionMethod: 'transcript',
            qualityScore: 88,
            needsReview: false,
            reviewNote: '',
            boundingBoxes: [],
            timestampStart: segments[0].timestampStart,
            timestampEnd: segments[segments.length - 1].timestampEnd,
          },
        ],
        reviewFlags: [],
      };
    }
    allFlags.push({
      page: 1,
      reason: 'Audio/video transcription requires an active Gemini API key — connect Gemini in Settings and click Reprocess.',
      snippet: filename,
    });
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: '[Media file preserved in private storage. Connect Gemini API to transcribe with timestamps.]',
          cleanedText: '',
          extractionMethod: 'transcript',
          qualityScore: 30,
          needsReview: true,
          reviewNote: 'Transcription pending Gemini connection.',
          boundingBoxes: [],
        },
      ],
      reviewFlags: allFlags,
    };
  }

  // Plain text / Markdown
  const raw = buffer.toString('utf8').trim();
  const cleaned = cleanOcrAndDetectNoise(raw, 1);
  allFlags.push(...cleaned.reviewFlags);
  return {
    pages: [
      {
        pageNumber: 1,
        rawText: raw,
        cleanedText: cleaned.cleanedText,
        extractionMethod: 'native',
        qualityScore: cleaned.qualityScore,
        needsReview: cleaned.qualityScore < 75 || cleaned.reviewFlags.length > 0,
        reviewNote: cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
        boundingBoxes: [],
      },
    ],
    reviewFlags: allFlags,
  };
}

export async function runIndexingJob(jobId: number): Promise<void> {
  const [job] = await db.select().from(indexingJobs).where(eq(indexingJobs.id, jobId)).limit(1);
  if (!job || job.status === 'cancelled') return;

  const [doc] = await db.select().from(documents).where(eq(documents.id, job.documentId)).limit(1);
  if (!doc || doc.isDeleted) {
    await db
      .update(indexingJobs)
      .set({ status: 'cancelled', stage: 'cancelled', updatedAt: new Date() })
      .where(eq(indexingJobs.id, jobId));
    return;
  }

  try {
    await db
      .update(indexingJobs)
      .set({
        status: 'running',
        stage: 'extract',
        progressPercent: 15,
        attempts: job.attempts + 1,
        errorMessage: '',
        updatedAt: new Date(),
      })
      .where(eq(indexingJobs.id, jobId));

    await db
      .update(documents)
      .set({ status: 'processing', errorMessage: '', updatedAt: new Date() })
      .where(eq(documents.id, doc.id));

    let pages: ExtractedPage[] = [];
    let reviewFlags: Array<{ page: number; reason: string; snippet: string }> = [];

    // Reprocess existing stored pages if text/web or if file exists on disk
    const existingPages = await db
      .select()
      .from(documentPages)
      .where(eq(documentPages.documentId, doc.id));

    if (doc.storagePath) {
      const safePath = resolveSafeStoragePath(doc.storagePath);
      if (fs.existsSync(safePath)) {
        const buffer = fs.readFileSync(safePath);
        const extracted = await extractBufferToPages(buffer, doc.originalFilename, doc.mimeType);
        pages = extracted.pages;
        reviewFlags = extracted.reviewFlags;
      }
    }

    if (!pages.length && existingPages.length > 0) {
      pages = existingPages.map((p) => {
        const cleaned = cleanOcrAndDetectNoise(p.rawText, p.pageNumber);
        reviewFlags.push(...cleaned.reviewFlags);
        return {
          pageNumber: p.pageNumber,
          rawText: p.rawText,
          cleanedText: p.extractionMethod === 'corrected' ? p.cleanedText : cleaned.cleanedText,
          extractionMethod: p.extractionMethod as ExtractedPage['extractionMethod'],
          qualityScore: cleaned.qualityScore,
          needsReview: p.needsReview || cleaned.reviewFlags.length > 0 || cleaned.qualityScore < 75,
          reviewNote: p.reviewNote || cleaned.reviewFlags.map((f) => f.reason).slice(0, 2).join('; '),
          boundingBoxes: p.boundingBoxes ?? [],
        };
      });
    }

    await db
      .update(indexingJobs)
      .set({ stage: 'chunk', progressPercent: 45, updatedAt: new Date() })
      .where(eq(indexingJobs.id, jobId));

    // Delete previous derived chunks & rewrite pages atomically per document
    await db.delete(documentChunks).where(eq(documentChunks.documentId, doc.id));
    await db.delete(documentPages).where(eq(documentPages.documentId, doc.id));

    let combinedRaw = '';
    let combinedClean = '';
    let totalQuality = 0;
    let chunkCounter = 0;
    const allChunksToInsert: Array<typeof documentChunks.$inferInsert> = [];

    for (const p of pages) {
      combinedRaw += `\n\n--- Page ${p.pageNumber} ---\n${p.rawText}`;
      combinedClean += `\n\n--- Page ${p.pageNumber} ---\n${p.cleanedText || p.rawText}`;
      totalQuality += p.qualityScore;

      await db.insert(documentPages).values({
        documentId: doc.id,
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        extractionMethod: p.extractionMethod,
        qualityScore: p.qualityScore,
        needsReview: p.needsReview,
        reviewNote: p.reviewNote,
        boundingBoxes: p.boundingBoxes,
      });

      const pageChunks = chunkPagePreservingClauses(p.rawText, p.cleanedText, p.pageNumber);
      for (const ch of pageChunks) {
        chunkCounter++;
        allChunksToInsert.push({
          documentId: doc.id,
          caseId: doc.caseId,
          ownerId: doc.ownerId,
          versionNumber: doc.versionNumber,
          evidenceCode: `D${doc.id}-P${ch.pageNumber}-C${chunkCounter}`,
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
          bboxJson: null,
        });
      }
    }

    await db
      .update(indexingJobs)
      .set({
        stage: 'embed',
        progressPercent: 72,
        totalBatches: Math.max(1, Math.ceil(allChunksToInsert.length / 4)),
        updatedAt: new Date(),
      })
      .where(eq(indexingJobs.id, jobId));

    // Bounded batch embedding (max 8 chunks embedded per document to protect quotas)
    const embedLimit = Math.min(allChunksToInsert.length, 8);
    for (let i = 0; i < embedLimit; i++) {
      const emb = await generateEmbedding(allChunksToInsert[i].cleanedContent);
      if (emb.length > 0) {
        allChunksToInsert[i].embeddingJson = emb;
      }
    }

    if (allChunksToInsert.length > 0) {
      await db.insert(documentChunks).values(allChunksToInsert);
    }

    const avgQuality = pages.length ? Math.round(totalQuality / pages.length) : 0;
    const category = classifyDocument(doc.originalFilename, combinedClean || combinedRaw, doc.sourceType);
    const hash = computeSha256(combinedRaw || doc.originalFilename);

    await db.insert(documentVersions).values({
      documentId: doc.id,
      versionNumber: doc.versionNumber,
      contentHash: hash,
      summaryNote: `Indexed version ${doc.versionNumber} (${pages.length} page(s), ${allChunksToInsert.length} clause chunk(s))`,
      rawSnapshotText: combinedRaw.slice(0, 20000),
      cleanedSnapshotText: combinedClean.slice(0, 20000),
      approved: true,
    });

    await db
      .update(documents)
      .set({
        docCategory: category,
        pageCount: pages.length,
        ocrQualityScore: avgQuality,
        contentHash: hash,
        reviewFlags,
        status: 'ready',
        errorMessage: '',
        updatedAt: new Date(),
      })
      .where(and(eq(documents.id, doc.id), eq(documents.isDeleted, false)));

    await db
      .update(indexingJobs)
      .set({
        status: 'completed',
        stage: 'ready',
        progressPercent: 100,
        batchCursor: Math.max(1, Math.ceil(allChunksToInsert.length / 4)),
        updatedAt: new Date(),
      })
      .where(eq(indexingJobs.id, jobId));
  } catch (err) {
    console.error('Indexing job failed:', err);
    const msg = err instanceof Error ? err.message : 'Indexing failed unexpectedly.';
    const shouldFail = job.attempts + 1 >= job.maxAttempts;

    await db
      .update(indexingJobs)
      .set({
        status: shouldFail ? 'failed' : 'queued',
        stage: shouldFail ? 'failed' : 'pending',
        errorMessage: msg,
        updatedAt: new Date(),
      })
      .where(eq(indexingJobs.id, jobId));

    await db
      .update(documents)
      .set({ status: 'error', errorMessage: msg, updatedAt: new Date() })
      .where(eq(documents.id, doc.id));
  }
}
