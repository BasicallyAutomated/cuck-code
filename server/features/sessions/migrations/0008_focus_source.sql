-- Who set a session's focus (review fix 2026-11-21; ../focus.ts): null when a person (or the run's own working folder)
-- named it, `suggested` when the server suggested it from the first turn's paths (`suggestFocus`). A suggested focus
-- still scopes retrieval, but `remember` and the learner give a new note its area only on the note's own evidence.
alter table agent_sessions add column focus_source text check (focus_source is null or focus_source = 'suggested');
