export type DocCategory =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'web_snapshot'
  | 'media_transcript';

export function classifyDocument(filename: string, sampleText: string, sourceType: string): DocCategory {
  if (sourceType === 'web') return 'web_snapshot';
  if (sourceType === 'audio' || sourceType === 'video') return 'media_transcript';

  const combined = `${filename}\n${sampleText.slice(0, 2000)}`.toLowerCase();
  if (
    /\b(agreement|contract|memorandum of understanding|mou|addendum|lease|deed|nda|master supply|indemnity|clauses?|schedule [a-z0-9])\b/.test(combined)
  ) {
    return 'agreement';
  }
  if (/\b(act,?\s*\d{4}|section \d+|gazette|notification|bns|bnss|bsa|ipc|crpc|cpc|constitution of india|rules,?\s*\d{4}|statute)\b/.test(combined)) {
    return 'legislation';
  }
  if (/\b(high court|supreme court|tribunal|coram|hon'ble|appellant|respondent|writ petition|scc|air\s*\d{4}|held that|order dated)\b/.test(combined)) {
    return 'judgment';
  }
  return 'case_record';
}

export function cleanOcrAndDetectNoise(rawText: string, pageNumber: number): {
  cleanedText: string;
  qualityScore: number;
  reviewFlags: Array<{ page: number; reason: string; snippet: string }>;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const freq = new Map<string, number>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 4 && trimmed.length <= 80) {
      freq.set(trimmed.toLowerCase(), (freq.get(trimmed.toLowerCase()) || 0) + 1);
    }
  }

  const kept: string[] = [];
  let noiseCount = 0;
  const reviewFlags: Array<{ page: number; reason: string; snippet: string }> = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();

    // Suppress watermarks & stamp/signature noise
    if (
      /^(confidential|draft|watermark|scanned by camscanner|page \d+ of \d+|digitally signed|sd\/-|signature illegible|stamp here|seal)$/i.test(trimmed) ||
      (freq.get(lower) ?? 0) >= 3
    ) {
      noiseCount++;
      continue;
    }

    // Broken OCR fragments (very noisy symbol runs)
    const symbolRatio = trimmed.length > 5
      ? (trimmed.replace(/[a-zA-Z0-9\s.,;:'"()\-₹/%]/g, '').length / trimmed.length)
      : 0;
    if (symbolRatio > 0.35 && trimmed.length < 60) {
      noiseCount++;
      reviewFlags.push({
        page: pageNumber,
        reason: 'Broken scan symbols suppressed — verify original page',
        snippet: trimmed.slice(0, 120),
      });
      continue;
    }

    // Flag uncertain prices, OCR placeholders, or missing signatures
    if (/\b(illegible|unclear|unreadable|\?\?\?|\[blank\]|\[tbd\]|\[signature pending\]|unsigned)\b/i.test(trimmed)) {
      reviewFlags.push({
        page: pageNumber,
        reason: 'Unclear or unconfirmed text flagged for review (do not guess price or signature)',
        snippet: trimmed.slice(0, 140),
      });
    } else if (/(?:rs\.?|inr|₹)\s*[?x_#*]+/i.test(trimmed) || /(?:rs\.?|inr|₹)\s*\d+[,.\d]*\s*\?/i.test(trimmed)) {
      reviewFlags.push({
        page: pageNumber,
        reason: 'Uncertain monetary amount flagged for human check',
        snippet: trimmed.slice(0, 140),
      });
    }

    kept.push(line);
  }

  const cleanedText = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const totalLines = Math.max(1, lines.length);
  const penalty = Math.min(55, Math.round((noiseCount / totalLines) * 80) + reviewFlags.length * 8);
  const qualityScore = Math.max(25, 100 - penalty);

  return { cleanedText, qualityScore, reviewFlags };
}

export interface ChunkResult {
  pageNumber: number;
  sectionHeading: string;
  clauseLabel: string;
  startOffset: number;
  endOffset: number;
  rawContent: string;
  cleanedContent: string;
  keywords: string;
  timestampStart?: string;
  timestampEnd?: string;
}

export function chunkPagePreservingClauses(
  rawText: string,
  cleanedText: string,
  pageNumber: number,
  maxChars = 1100
): ChunkResult[] {
  const source = cleanedText.trim() || rawText.trim();
  if (!source) return [];

  const paragraphs = source.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const chunks: ChunkResult[] = [];

  let buffer = '';
  let heading = '';
  let clause = '';
  let offset = 0;
  let chunkStart = 0;

  const flush = () => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    const rawSlice = rawText.slice(chunkStart, Math.min(rawText.length, chunkStart + trimmed.length + 120)) || trimmed;
    const words = Array.from(
      new Set(
        trimmed
          .toLowerCase()
          .replace(/[^a-z0-9₹.\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3)
      )
    ).slice(0, 60);

    chunks.push({
      pageNumber,
      sectionHeading: heading,
      clauseLabel: clause,
      startOffset: chunkStart,
      endOffset: chunkStart + trimmed.length,
      rawContent: rawSlice,
      cleanedContent: trimmed,
      keywords: words.join(' '),
    });
    buffer = '';
    chunkStart = offset;
  };

  for (const para of paragraphs) {
    const pTrim = para.trim();
    const isHeading = /^(clause|section|article|schedule|annexure|proviso|\d+\.)\s*/i.test(pTrim) && pTrim.length < 140;
    const isProviso = /^(provided that|provided further|notwithstanding|subject to|except that)/i.test(pTrim);

    if (isHeading) {
      heading = pTrim.slice(0, 100);
      const clauseMatch = pTrim.match(/^(clause|section|article|schedule|annexure|\d+(?:\.\d+)*)\s*[A-Za-z0-9.-]*/i);
      if (clauseMatch) clause = clauseMatch[0];
    }

    // Keep provisos attached to the preceding clause when possible
    if (buffer.length + pTrim.length + 2 > maxChars && !isProviso && buffer.length > 150) {
      flush();
    }

    if (!buffer) {
      chunkStart = source.indexOf(pTrim, Math.max(0, offset - 20));
      if (chunkStart < 0) chunkStart = offset;
    }

    buffer = buffer ? `${buffer}\n\n${pTrim}` : pTrim;
    offset += pTrim.length + 2;
  }

  flush();
  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

const CONTRARY_TERMS = [
  'notwithstanding', 'however', 'contrary', 'dispute', 'disputed', 'denied', 'denies',
  'except', 'unless', 'subject to', 'superseded', 'amended', 'unsigned', 'revoked',
  'rejected', 'alleged', 'contradict', 'inconsistent', 'without prejudice', 'delay',
];

export function scoreHybridChunks<T extends {
  id: number;
  cleanedContent: string;
  sectionHeading: string;
  keywords: string;
  embeddingJson: number[];
}>(
  chunks: T[],
  query: string,
  queryEmbedding: number[],
  topK = 8
): Array<{ chunk: T; score: number; keywordScore: number; semanticScore: number; isContraryCandidate: boolean }> {
  const queryTokens = Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2)
    )
  );

  const scored = chunks.map((chunk) => {
    const haystack = `${chunk.sectionHeading} ${chunk.cleanedContent} ${chunk.keywords}`.toLowerCase();
    let hits = 0;
    for (const tok of queryTokens) {
      if (haystack.includes(tok)) {
        hits += tok.length > 5 ? 1.5 : 1.0;
      }
    }
    const keywordScore = queryTokens.length ? Math.min(1, hits / (queryTokens.length * 1.1)) : 0;
    const semanticScore = queryEmbedding.length && chunk.embeddingJson?.length
      ? Math.max(0, cosineSimilarity(queryEmbedding, chunk.embeddingJson))
      : 0;

    const isContraryCandidate = CONTRARY_TERMS.some((term) => haystack.includes(term));
    const combined =
      semanticScore > 0
        ? semanticScore * 0.62 + keywordScore * 0.34 + (isContraryCandidate ? 0.04 : 0)
        : keywordScore * 0.92 + (isContraryCandidate ? 0.08 : 0);

    return { chunk, score: combined, keywordScore, semanticScore, isContraryCandidate };
  });

  scored.sort((a, b) => b.score - a.score);

  // Even if keyword matches are zero, return top candidate passages so Gemini is never blocked!
  const selected = scored.slice(0, topK);

  // Ensure at least 1 contrary candidate is included if available outside topK
  const hasContrary = selected.some((s) => s.isContraryCandidate);
  if (!hasContrary) {
    const bestContrary = scored.slice(topK).find((s) => s.isContraryCandidate);
    if (bestContrary && selected.length >= topK) {
      selected[selected.length - 1] = bestContrary;
    }
  }

  return selected;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/[^\w\s₹.,:;'"()\-/%]/g, '')
    .trim();
}

export function verifyQuoteAgainstSource(quote: string, sourceText: string): {
  verified: boolean;
  precisionNote: string;
} {
  const normQuote = normalizeForMatch(quote);
  const normSource = normalizeForMatch(sourceText);

  if (normQuote.length < 8) {
    return { verified: false, precisionNote: 'Quote too short to verify accurately.' };
  }
  if (normSource.includes(normQuote)) {
    return { verified: true, precisionNote: 'Exact passage verified on original page.' };
  }

  // Fallback token overlap check (>= 80% consecutive or word overlap) for OCR punctuation drift
  const qWords = normQuote.split(' ').filter((w) => w.length > 2);
  if (qWords.length >= 4) {
    const matchCount = qWords.filter((w) => normSource.includes(w)).length;
    const ratio = matchCount / qWords.length;
    if (ratio >= 0.85) {
      return {
        verified: true,
        precisionNote: 'Matched after minor spacing/OCR normalization — review original page for exact punctuation.',
      };
    }
  }

  return { verified: false, precisionNote: 'Quoted text could not be confirmed verbatim in the selected source version.' };
}
