import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';

export const STORAGE_BASE_DIR = path.resolve('/tmp', 'caseleaf-storage');

export function ensureStorageDir(): void {
  if (!fs.existsSync(STORAGE_BASE_DIR)) {
    fs.mkdirSync(STORAGE_BASE_DIR, { recursive: true });
  }
}

export function resolveSafeStoragePath(relativeKey: string): string {
  ensureStorageDir();
  const safeKey = relativeKey.replace(/[^a-zA-Z0-9._/-]/g, '_');
  const resolved = path.resolve(STORAGE_BASE_DIR, safeKey);
  if (!resolved.startsWith(STORAGE_BASE_DIR + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

export function computeSha256(content: Buffer | string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.docx', '.doc', '.txt', '.md', '.csv', '.xlsx', '.xls',
  '.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff',
  '.mp3', '.wav', '.m4a', '.ogg', '.mp4', '.webm',
]);

export function validateUploadedFile(filename: string, mimeType: string, size: number): { valid: boolean; error?: string } {
  if (size <= 0) {
    return { valid: false, error: 'The uploaded file is empty.' };
  }
  if (size > MAX_FILE_SIZE_BYTES) {
    return { valid: false, error: 'File exceeds the 20 MB upload limit.' };
  }
  const ext = path.extname(filename).toLowerCase();
  const allowedByExt = ALLOWED_EXTENSIONS.has(ext);
  const allowedByMime =
    mimeType.startsWith('text/') ||
    mimeType.startsWith('image/') ||
    mimeType.startsWith('audio/') ||
    mimeType.startsWith('video/') ||
    mimeType === 'application/pdf' ||
    mimeType.includes('wordprocessingml') ||
    mimeType.includes('spreadsheetml') ||
    mimeType.includes('ms-excel') ||
    mimeType.includes('msword') ||
    mimeType === 'application/octet-stream';

  if (!allowedByExt && !allowedByMime) {
    return { valid: false, error: `Unsupported file type (${ext || mimeType}). Please upload PDF, DOCX, TXT, Markdown, spreadsheets, images, audio, or video.` };
  }
  return { valid: true };
}

function isPrivateIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80:')) return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      return isPrivateIpAddress(mapped);
    }
    return false;
  }
  return true;
}

export async function validatePublicWebUrl(rawUrl: string): Promise<{ safe: boolean; normalizedUrl?: string; error?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, error: 'Please enter a valid web address starting with https:// or http://.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, error: 'Only public http:// and https:// web pages are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, error: 'URLs with embedded credentials are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { safe: false, error: 'Private, loopback, and local network addresses are blocked for security.' };
  }

  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) {
      return { safe: false, error: 'Private IP addresses are blocked for security.' };
    }
    return { safe: true, normalizedUrl: parsed.toString() };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      return { safe: false, error: 'Could not resolve this domain name.' };
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        return { safe: false, error: 'This address resolves to a private network and cannot be fetched.' };
      }
    }
  } catch {
    return { safe: false, error: 'Could not verify the domain address before fetching.' };
  }

  return { safe: true, normalizedUrl: parsed.toString() };
}

export function createSignedDownloadToken(documentId: number, ownerUid: string, ttlSeconds = 300): string {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const secret = process.env['DOWNLOAD_SIGNING_SECRET'] || EPHEMERAL_SIGNING_KEY;
  const payload = `${documentId}:${ownerUid}:${expiresAt}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

export function verifySignedDownloadToken(token: string, expectedDocId: number): { valid: boolean; ownerUid?: string } {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 4) return { valid: false };
    const [docIdStr, ownerUid, expiresStr, sig] = parts;
    if (Number(docIdStr) !== expectedDocId) return { valid: false };
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return { valid: false };
    const secret = process.env['DOWNLOAD_SIGNING_SECRET'] || EPHEMERAL_SIGNING_KEY;
    const payload = `${docIdStr}:${ownerUid}:${expiresStr}`;
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const sigBuf = Buffer.from(sig, 'hex');
    const expBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expBuf.length) return { valid: false };
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return { valid: false };
    return { valid: true, ownerUid };
  } catch {
    return { valid: false };
  }
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
