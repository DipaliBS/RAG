-- ============================================================================
-- Caseleaf AI — Fresh Supabase PostgreSQL Setup Script (SETUP.sql)
-- Run this once in Supabase Dashboard -> SQL Editor on a fresh database.
-- Enables pgvector, creates tables, indexes, Row-Level Security (RLS),
-- and configures the private storage bucket for case documents.
-- ============================================================================

-- 1. Extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. Profiles (synced with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  role text not null default 'lawyer' check (role in ('lawyer', 'student', 'admin')),
  preferred_language text not null default 'English' check (preferred_language in ('English', 'Hindi', 'Hinglish')),
  selected_model text not null default 'gemini-helium',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Cases / Matters
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  matter_number text not null default '',
  jurisdiction text not null default 'India',
  court text not null default '',
  description text not null default '',
  status text not null default 'active' check (status in ('active', 'archived')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_cases_owner on public.cases(owner_id);

-- 4. Case Memberships (enforces strict per-matter isolation)
create table if not exists public.case_members (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  member_role text not null default 'owner' check (member_role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  unique(case_id, user_id)
);

-- Helper: check if the current authenticated user is a member of a case
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.case_members cm
    where cm.case_id = target_case_id and cm.user_id = auth.uid()
  ) or exists (
    select 1 from public.cases c
    where c.id = target_case_id and c.owner_id = auth.uid()
  );
$$;

-- 5. Collections
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

-- 6. Documents
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  collection_id uuid references public.collections(id) on delete set null,
  title text not null,
  original_filename text not null,
  source_type text not null default 'file',
  doc_category text not null default 'case_record',
  mime_type text not null default 'text/plain',
  file_size bigint not null default 0,
  content_hash text not null default '',
  storage_path text not null default '',
  jurisdiction text not null default 'India',
  document_date text not null default '',
  tags text[] not null default '{}',
  version_number int not null default 1,
  status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'error', 'disabled')),
  ocr_quality_score int not null default 100,
  page_count int not null default 0,
  source_url text not null default '',
  error_message text not null default '',
  review_flags jsonb not null default '[]'::jsonb,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_docs_case on public.documents(case_id);
create index if not exists idx_docs_hash on public.documents(case_id, content_hash);

-- 7. Document Versions & Pages
create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version_number int not null,
  content_hash text not null default '',
  summary_note text not null default '',
  raw_snapshot_text text not null default '',
  cleaned_snapshot_text text not null default '',
  approved boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  page_number int not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  extraction_method text not null default 'native',
  quality_score int not null default 100,
  needs_review boolean not null default false,
  review_note text not null default '',
  bounding_boxes jsonb not null default '[]'::jsonb,
  unique(document_id, page_number)
);

-- 8. Document Chunks with pgvector & Full-Text Search
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  version_number int not null default 1,
  evidence_code text not null,
  page_number int not null default 1,
  section_heading text not null default '',
  clause_label text not null default '',
  start_offset int not null default 0,
  end_offset int not null default 0,
  raw_content text not null,
  cleaned_content text not null,
  timestamp_start text not null default '',
  timestamp_end text not null default '',
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(section_heading, '') || ' ' || coalesce(cleaned_content, ''))) stored,
  bbox_json jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_case on public.document_chunks(case_id);
create index if not exists idx_chunks_fts on public.document_chunks using gin(fts);
create index if not exists idx_chunks_embedding on public.document_chunks using hnsw (embedding vector_cosine_ops);

-- 9. Persistent Resumable Indexing Jobs
create table if not exists public.indexing_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  stage text not null default 'pending',
  progress_percent int not null default 0,
  attempts int not null default 0,
  max_attempts int not null default 3,
  batch_cursor int not null default 0,
  total_batches int not null default 1,
  error_message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 10. Website Sources, Chat Threads, Messages, Saved Answers, Templates & Reports
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  document_id uuid references public.documents(id) on delete set null,
  url text not null,
  title text not null default '',
  source_kind text not null default 'page',
  refresh_schedule text not null default 'manual',
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  last_fetched_at timestamptz,
  last_hash text not null default '',
  diff_summary text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New Research',
  selected_document_ids uuid[] not null default '{}',
  language text not null default 'English',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  answer_mode text not null default 'gemini',
  model_used text not null default '',
  citations jsonb not null default '[]'::jsonb,
  gaps_note text not null default '',
  follow_ups text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.research_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  category text not null default 'custom',
  description text not null default '',
  prompt_text text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  report_type text not null default 'memo',
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 11. Enable Row-Level Security (RLS) on all tables
alter table public.profiles enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.collections enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_chunks enable row level security;
alter table public.indexing_jobs enable row level security;
alter table public.web_sources enable row level security;
alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.research_templates enable row level security;
alter table public.reports enable row level security;

-- Policies
create policy "profiles_self" on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy "cases_member_access" on public.cases for all using (public.is_case_member(id)) with check (owner_id = auth.uid());
create policy "case_members_access" on public.case_members for select using (user_id = auth.uid() or public.is_case_member(case_id));
create policy "collections_member_access" on public.collections for all using (public.is_case_member(case_id)) with check (public.is_case_member(case_id));
create policy "documents_member_access" on public.documents for all using (public.is_case_member(case_id) and not is_deleted) with check (public.is_case_member(case_id));
create policy "doc_versions_access" on public.document_versions for select using (exists (select 1 from public.documents d where d.id = document_id and public.is_case_member(d.case_id)));
create policy "doc_pages_access" on public.document_pages for all using (exists (select 1 from public.documents d where d.id = document_id and public.is_case_member(d.case_id)));
create policy "chunks_member_access" on public.document_chunks for select using (public.is_case_member(case_id));
create policy "jobs_member_access" on public.indexing_jobs for all using (public.is_case_member(case_id));
create policy "web_sources_access" on public.web_sources for all using (public.is_case_member(case_id));
create policy "threads_member_access" on public.chat_threads for all using (public.is_case_member(case_id));
create policy "messages_member_access" on public.chat_messages for all using (public.is_case_member(case_id));
create policy "saved_answers_access" on public.saved_answers for all using (public.is_case_member(case_id));
create policy "templates_owner_access" on public.research_templates for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "reports_member_access" on public.reports for all using (public.is_case_member(case_id));

-- 12. Private Storage Bucket for Legal Documents
insert into storage.buckets (id, name, public, file_size_limit)
values ('case-documents', 'case-documents', false, 20971520)
on conflict (id) do nothing;

create policy "private_docs_owner_read"
on storage.objects for select
using (bucket_id = 'case-documents' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "private_docs_owner_write"
on storage.objects for insert
with check (bucket_id = 'case-documents' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "private_docs_owner_delete"
on storage.objects for delete
using (bucket_id = 'case-documents' and auth.uid()::text = (storage.foldername(name))[1]);
