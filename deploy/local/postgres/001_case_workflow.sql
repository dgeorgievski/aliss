create table if not exists cases (
  case_id uuid primary key, clinic_id text not null, study_uid text not null,
  state text not null check (state in ('awaiting_assignment','assigned')),
  assigned_radiologist_subject_id text, created_by_subject_id text not null,
  version bigint not null check (version > 0), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint cases_state_assignee check ((state='awaiting_assignment' and assigned_radiologist_subject_id is null) or (state='assigned' and assigned_radiologist_subject_id is not null)),
  constraint cases_clinic_study_uid unique (clinic_id, study_uid)
);
create index if not exists cases_awaiting_by_clinic on cases(clinic_id,state,created_at,case_id);
create table if not exists assignment_directory (subject_id text primary key, clinic_id text not null, role text not null check (role='radiologist'), active boolean not null);
insert into assignment_directory(subject_id,clinic_id,role,active) values ('10000000-0000-0000-0000-000000000001','clinic-a','radiologist',true),('10000000-0000-0000-0000-000000000002','clinic-a','radiologist',true),('20000000-0000-0000-0000-000000000001','clinic-b','radiologist',true) on conflict (subject_id) do update set clinic_id=excluded.clinic_id,role=excluded.role,active=excluded.active;
create table if not exists audit_events (
 event_id uuid primary key, clinic_id text not null, case_id uuid not null references cases(case_id) on delete restrict, actor_subject_id text not null,
 action text not null check (action in ('case.created','case.assigned')), outcome text not null check (outcome='success'), case_version bigint not null, correlation_id text not null, occurred_at timestamptz not null default now()
);
revoke update, delete on audit_events from public;
