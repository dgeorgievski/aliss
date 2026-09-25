-- Durable reservations deliberately outlive failed archive imports. Never delete archive data here.
create table if not exists study_uploads (
 upload_id uuid primary key,
 clinic_id text not null,
 creator text not null,
 status text not null check(status in ('receiving','processing','ready','failed')),
 manifest jsonb,
 catalog_id uuid unique references demo_studies(catalog_id),
 failure_code text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((status='ready')=(catalog_id is not null)),
 check(status<>'ready' or manifest is not null)
);
create table if not exists upload_uid_claims (
 uid text primary key,
 upload_id uuid not null references study_uploads(upload_id)
);
create table if not exists upload_events (
 event_id uuid primary key,
 upload_id uuid not null references study_uploads(upload_id),
 outcome text not null,
 occurred_at timestamptz not null default now()
);
revoke update, delete on upload_events from public;
