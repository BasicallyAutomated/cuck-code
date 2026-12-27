-- An import the safety scan refused for its licences alone (2026-11-30): the licence classes that blocked it
-- (a JSON array of LicenceClass), so its starter may import it anyway for that project (../anyway.ts), which sets them
-- in the project's own licence settings. Null for every other item, and again once it is imported anyway.
alter table code_import_items add column blocked_licences jsonb;
