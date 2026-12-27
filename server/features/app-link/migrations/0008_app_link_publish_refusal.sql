-- P.9: a publish the hub refused before it opened one (2026-11-27: a person in several organizations with Cuck Code on
-- got "The hub refused to publish (unauthorized)" and no way on): the refusal is kept as the project's newest publish,
-- with the hub's reason in `code`, its words in `message` and, when it asks which organization, the organizations to
-- choose from (a JSON array of { id, name }) here. Local mode (SQLite); written in the shared subset.
alter table app_link_publishes add column organizations text;
