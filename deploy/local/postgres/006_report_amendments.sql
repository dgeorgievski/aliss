-- Additive cutover. Old reporting writers must be stopped before applying.
begin;
lock table case_reports in access exclusive mode;
lock table report_audit_events in access exclusive mode;
create table if not exists reporting_migrations (
 migration text primary key,
 completed_at timestamptz not null default now()
);

-- PostgreSQL text is valid server-encoded Unicode; convert_to preserves exact UTF-8.
create or replace function report_content_sha256(findings text, impression text)
returns text language sql immutable strict parallel safe as $$
 select encode(sha256(convert_to('aliss-report-content-v1','UTF8') || decode('00','hex')
   || int4send(octet_length(convert_to(findings,'UTF8'))) || convert_to(findings,'UTF8')
   || int4send(octet_length(convert_to(impression,'UTF8'))) || convert_to(impression,'UTF8')), 'hex')
$$;

create table if not exists case_report_versions (
 case_id uuid not null references cases(case_id) on delete restrict,
 version_number bigint not null check(version_number>0),
 finalized_revision bigint not null check(finalized_revision>0),
 findings text not null check(char_length(findings)<=10000 and length(btrim(findings))>0),
 impression text not null check(char_length(impression)<=10000 and length(btrim(impression))>0),
 author_subject_id text not null,
 finalized_at timestamptz not null,
 predecessor_version bigint,
 amendment_reason text,
 hash_format text not null check(hash_format='aliss-report-content-v1'),
 content_sha256 text not null check(content_sha256 ~ '^[0-9a-f]{64}$'),
 primary key(case_id,version_number),
 unique(case_id,finalized_revision),
 foreign key(case_id,predecessor_version) references case_report_versions(case_id,version_number) on delete restrict,
 check((version_number=1 and predecessor_version is null and amendment_reason is null)
    or (version_number>1 and predecessor_version is not null and predecessor_version=version_number-1 and amendment_reason is not null
        and length(btrim(amendment_reason))>0 and char_length(amendment_reason)<=10000)),
 check(content_sha256=report_content_sha256(findings,impression))
);
create table if not exists case_report_heads (
 case_id uuid primary key references cases(case_id) on delete restrict,
 last_revision bigint not null check(last_revision>=0),
 current_version bigint,
 foreign key(case_id,current_version) references case_report_versions(case_id,version_number) on delete restrict
);
create table if not exists case_report_drafts (
 case_id uuid primary key references cases(case_id) on delete restrict,
 revision bigint not null check(revision>0),
 findings text not null check(char_length(findings)<=10000),
 impression text not null check(char_length(impression)<=10000),
 author_subject_id text not null,
 updated_at timestamptz not null default clock_timestamp(),
 predecessor_version bigint,
 amendment_reason text,
 foreign key(case_id,predecessor_version) references case_report_versions(case_id,version_number) on delete restrict,
 check((predecessor_version is null and amendment_reason is null)
    or (predecessor_version is not null and amendment_reason is not null
        and length(btrim(amendment_reason))>0 and char_length(amendment_reason)<=10000))
);
create or replace function preserve_report_version() returns trigger language plpgsql as $$
begin
 raise exception 'Final report version is immutable';
end $$;
drop trigger if exists preserve_report_version on case_report_versions;
create trigger preserve_report_version before update or delete on case_report_versions
for each row execute function preserve_report_version();

alter table report_audit_events add column if not exists report_version bigint;
alter table report_audit_events add column if not exists predecessor_version bigint;
alter table report_audit_events drop constraint if exists report_audit_events_action_check;
alter table report_audit_events add constraint report_audit_events_action_check
 check(action in ('report.draft_saved','report.finalized','report.amendment_started'));
drop index if exists report_single_finalization;
create unique index if not exists report_finalized_revision on report_audit_events(case_id,report_revision)
 where action='report.finalized';

do $$
begin
 if not exists(select 1 from reporting_migrations where migration='006_report_amendments') then
  insert into case_report_versions(case_id,version_number,finalized_revision,findings,impression,
    author_subject_id,finalized_at,hash_format,content_sha256)
   select case_id,1,revision,findings,impression,author_subject_id,finalized_at,
     'aliss-report-content-v1',report_content_sha256(findings,impression)
   from case_reports where state='Final';
  insert into case_report_drafts(case_id,revision,findings,impression,author_subject_id,updated_at)
   select case_id,revision,findings,impression,author_subject_id,updated_at from case_reports where state='Draft';
  insert into case_report_heads(case_id,last_revision,current_version)
   select case_id,revision,case when state='Final' then 1::bigint else null end from case_reports;
  -- No historical audit row is rewritten or invented.
  if (select count(*) from case_report_heads) <> (select count(*) from case_reports)
     or (select count(*) from case_report_versions) <> (select count(*) from case_reports where state='Final')
     or (select count(*) from case_report_drafts) <> (select count(*) from case_reports where state='Draft')
     or exists(select 1 from case_reports r join case_report_heads h using(case_id)
       where h.last_revision<>r.revision or h.current_version is distinct from case when r.state='Final' then 1::bigint else null end)
     or exists(select 1 from case_reports r join case_report_versions v using(case_id)
       where r.state='Final' and (v.version_number<>1 or v.finalized_revision<>r.revision
         or v.findings<>r.findings or v.impression<>r.impression or v.author_subject_id<>r.author_subject_id
         or v.finalized_at<>r.finalized_at or v.content_sha256<>report_content_sha256(r.findings,r.impression)))
     or exists(select 1 from case_reports r join case_report_drafts d using(case_id)
       where r.state='Draft' and (d.revision<>r.revision or d.findings<>r.findings or d.impression<>r.impression
         or d.author_subject_id<>r.author_subject_id or d.updated_at<>r.updated_at)) then
   raise exception 'Report migration preservation validation failed';
  end if;
  insert into reporting_migrations(migration) values('006_report_amendments');
 end if;
end $$;
commit;
