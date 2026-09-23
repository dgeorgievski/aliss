create table if not exists demo_studies (
 catalog_id uuid primary key,
 clinic_id text not null,
 study_uid text not null,
 display_label text not null,
 ready boolean not null default false,
 unique(clinic_id, study_uid)
);
create table if not exists demo_instances (
 catalog_id uuid not null references demo_studies(catalog_id),
 series_uid text not null,
 instance_uid text not null,
 frame_count integer not null check (frame_count=1),
 primary key(catalog_id,series_uid,instance_uid)
);
alter table cases add column if not exists demo_study_id uuid references demo_studies(catalog_id);
create table if not exists image_access_decisions (
 event_id uuid primary key,
 occurred_at timestamptz not null default now(),
 actor_subject_id text not null,
 clinic_id text not null,
 case_id uuid references cases(case_id),
 operation text not null check(operation in ('metadata','frame')),
 allowed boolean not null,
 reason text not null check(reason in ('authorized','denied')),
 check((allowed and case_id is not null and reason='authorized') or (not allowed and case_id is null and reason='denied'))
);
revoke update, delete on image_access_decisions from public;
