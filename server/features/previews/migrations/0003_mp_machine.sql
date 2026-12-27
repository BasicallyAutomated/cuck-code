-- A page's game server on a worker (ledger A2c.4): the machine and the project's folder there, and who named them
-- (the lease each server takes is theirs; their level on the machine is checked again at every start). All three or
-- none: none = the project's sandbox on the hub, as before.
alter table preview_pages add column mp_machine_id text;
alter table preview_pages add column mp_machine_folder text
  check (mp_machine_folder is null or (char_length(mp_machine_folder) between 2 and 1000 and mp_machine_folder like '/%'));
alter table preview_pages add column mp_machine_user text;
