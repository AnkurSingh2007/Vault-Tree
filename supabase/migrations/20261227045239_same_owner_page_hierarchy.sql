-- Review and test against an isolated staging backup before applying.
-- Do not repair or delete existing cross-account links implicitly.
-- Validation fails atomically if legacy data contains any invalid links.
alter table public.nodes
  add constraint nodes_owner_id_unique unique (user_id, id);
alter table public.nodes
  add constraint nodes_parent_same_owner_fkey
  foreign key (user_id, parent_id) references public.nodes(user_id, id)
  on delete cascade;
alter table public.nodes
  add constraint nodes_self_parent_forbidden check (parent_id is distinct from id);
alter table public.nodes drop constraint nodes_parent_id_fkey;
-- No anonymous table privileges, even if the project previously granted defaults.
revoke all on public.nodes, public.vault_meta from anon;
