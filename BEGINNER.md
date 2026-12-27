# Caseleaf AI — Beginner Guide & Deployment Notes

Welcome! Caseleaf AI is a legal research workspace built for Indian lawyers and law students. It helps you upload contracts, scanned PDFs, court records, and transcripts, ask questions in **English, Hindi, or Hinglish**, and verify every citation against the exact source passage.

---

## 1. What Is Running Right Now (AI Studio Preview)

Because AI Studio runs **React + Vite + Express** apps with hosted **Cloud SQL for PostgreSQL** and **Firebase Auth**, this live preview uses:
- **Database**: Cloud SQL for PostgreSQL (all 15 Caseleaf AI tables created and verified).
- **Sign-in**: Google Sign-In and Email/Password registration, verification, and password reset.
- **AI Engine**: Official `@google/genai` SDK running strictly on the server (`/api/*`), using `GEMINI_API_KEY` from **Settings → Secrets**.
- **Sample Case**: Automatically created on your first sign-in — *Mehta Infra Pvt. Ltd. v. Deccan Solar Works LLP* (a fictional Indian commercial arbitration with contradictory evidence, a noisy scanned addendum with a missing price & signature, and a timestamped procurement call transcript).

---

## 2. Setting Up a Separate Supabase + Vercel Deployment

If you later deploy a separate copy using **Supabase** and **Vercel**:

1. Create a free Supabase project.
2. Open **SQL Editor** in Supabase and paste the entire contents of `SETUP.sql` from the project root, then click **Run**. This sets up `pgvector`, tables, indexes, Row-Level Security (RLS) policies, and the private `case-documents` storage bucket.
3. In **Authentication → URL Configuration**, set your **Site URL** to your production Vercel domain so email confirmation and password reset links return to the right place.
4. Add **exactly these four Environment Variables** in Vercel (in this order):
   - `NEXT_PUBLIC_SUPABASE_URL` *(public)*
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` *(public)*
   - `SUPABASE_SECRET_KEY` *(server-only — never expose to browser)*
   - `GEMINI_API_KEY` *(server-only — never expose to browser)*

*(These four names are already listed in `.env.example` in the exact order.)*

---

## 3. Background Indexing Jobs & Quotas

- Uploading a file validates its type and size (up to **20 MB**) and queues a persistent job in the `indexing_jobs` table.
- A document is only marked **Ready** after text extraction, OCR noise suppression, clause chunking, and embedding complete.
- **Bounded embedding batches**: To stay safely within Gemini API free-tier rate limits, Caseleaf AI embeds up to 8 chunks per document per indexing run. You can click **Reprocess** on any document after updating text or connecting a paid Gemini tier.
- **Model unavailable fallback**: If `GEMINI_API_KEY` is missing or hits a quota limit, the chat clearly tells you and offers **Local Search Only** so you can still search exact excerpts from your case files.

---

## 4. Security Safeguards Built In

- **Matter & user isolation**: Every API route verifies your sign-in token and checks case ownership before reading, searching, citing, exporting, or deleting data.
- **Private downloads**: Original uploaded files are served via short-lived signed links (5-minute expiry).
- **Safe web imports**: Importing public URLs or sitemaps blocks `localhost`, private IP ranges, metadata hosts, and redirects.
- **Immediate delete purge**: Deleting a document disables it immediately and deletes its derived pages, chunks, jobs, and stored file.
- **No secrets in Git**: `.env*` files are excluded via `.gitignore` (only `.env.example` with blank placeholders is tracked).

---

## 5. Verification Checklist

### Verified in this workspace
- [x] Production build & TypeScript check pass cleanly without live keys
- [x] Cloud SQL PostgreSQL schema applied and verified (15 tables)
- [x] Fictional Indian arbitration sample case with contradictory evidence & noisy scan included
- [x] Drag-and-drop upload, DOCX/XLSX/PDF/text extraction, OCR noise cleaning, uncertainty flags
- [x] Hybrid retrieval that never blocks on zero keyword matches
- [x] Server-side verbatim quote verification with single retry & omission of unverified claims
- [x] PDF.js viewer with highlighted regions, text correction, version history, and DOCX/PDF exports
- [x] SSRF-safe web & sitemap import with approval workflow
- [x] `SETUP.sql` and `.env.example` (exact 4 variable names) created at project root

### Needs your live keys / final check
- [ ] Add `GEMINI_API_KEY` in **Settings → Secrets** and run **Test Connection** in Caseleaf AI Settings
- [ ] Test live Gemini vision OCR on a real scanned PDF/image from your own files
- [ ] Test live audio/video transcription with timestamps on a sample recording
- [ ] If moving to Supabase + Vercel, port the Express routes in `server.ts` to Next.js App Router route handlers (`app/api/*/route.ts`) using `@supabase/ssr` and `@supabase/supabase-js`

---

## 6. Troubleshooting

- **"Gemini API is not connected"**: Add `GEMINI_API_KEY` in **Settings → Secrets** (AI Studio) or Vercel Environment Variables, then restart the app and click **Test Connection** in Settings.
- **Sign-in window blocked**: Allow pop-ups for this preview tab, or use Email & Password sign-in on the login card.
- **Scanned PDF shows little text**: Open the document in the right-hand **Source Viewer**, inspect the original page, and either connect Gemini for vision OCR or click **Correct OCR text and re-index**.
- **Website import blocked**: Make sure the URL is a direct public `https://` page with no login wall or redirect.
