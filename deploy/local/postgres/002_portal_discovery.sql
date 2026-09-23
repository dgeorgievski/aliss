begin;

alter table assignment_directory add column if not exists display_label varchar(80);

update assignment_directory
set display_label = case subject_id
  when '10000000-0000-0000-0000-000000000001' then 'Synthetic Radiologist A1'
  when '10000000-0000-0000-0000-000000000002' then 'Synthetic Radiologist A2'
  when '20000000-0000-0000-0000-000000000001' then 'Synthetic Radiologist B1'
  else 'Synthetic Radiologist'
end
where display_label is null;

alter table assignment_directory alter column display_label set not null;
alter table assignment_directory drop constraint if exists assignment_directory_display_label_length;
alter table assignment_directory add constraint assignment_directory_display_label_length check (char_length(display_label) between 1 and 80);

create index if not exists cases_assigned_by_clinic_subject
  on cases(clinic_id, assigned_radiologist_subject_id, state, created_at, case_id);

commit;
