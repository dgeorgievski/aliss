create table if not exists case_reports (
 case_id uuid primary key references cases(case_id) on delete restrict,
 state text not null check(state in ('Draft','Final')),
 revision bigint not null check(revision > 0),
 findings text not null check(char_length(findings)<=10000),
 impression text not null check(char_length(impression)<=10000),
 author_subject_id text not null, updated_at timestamptz not null default now(),
 finalized_at timestamptz,
 check ((state='Draft' and finalized_at is null) or
        (state='Final' and finalized_at is not null and length(btrim(findings))>0 and length(btrim(impression))>0))
);
create table if not exists report_audit_events (
 event_id uuid primary key, case_id uuid not null references cases(case_id) on delete restrict,
 clinic_id text not null, actor_subject_id text not null,
 action text not null check(action in ('report.draft_saved','report.finalized')),
 report_revision bigint not null check(report_revision>0),
 correlation_id text not null, occurred_at timestamptz not null default now()
);
-- After amendment cutover, multiple finalized versions per case are legitimate.
do $$
declare amendments_complete boolean := false;
begin
 if to_regclass('reporting_migrations') is not null then
  execute 'select exists(select 1 from reporting_migrations where migration=$1)'
   into amendments_complete using '006_report_amendments';
 end if;
 if not amendments_complete then
  create unique index if not exists report_single_finalization
   on report_audit_events(case_id) where action='report.finalized';
 end if;
end $$;
create or replace function preserve_final_report() returns trigger language plpgsql as $$
begin
 if old.state='Final' then raise exception 'Final report is immutable'; end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists preserve_final_report on case_reports;
create trigger preserve_final_report before update or delete on case_reports for each row execute function preserve_final_report();
revoke update,delete on report_audit_events from public;
