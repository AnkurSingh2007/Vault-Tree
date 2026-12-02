create table if not exists public.nodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id),
  parent_id uuid references public.nodes(id) on delete cascade,
  ciphertext text not null,
  iv text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint nodes_iv_unique_per_row unique (id, iv)
);

create table if not exists public.vault_meta (
  user_id uuid primary key references auth.users(id),
  kdf_params jsonb not null,
  wrapped_dek text not null,
  dek_iv text not null,
  verifier_ciphertext text not null,
  verifier_iv text not null,
  created_at timestamptz not null default now()
);

create index if not exists nodes_user_parent_idx on public.nodes(user_id, parent_id);

create or replace function public.set_updated_at()
returns trigger language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists nodes_set_updated_at on public.nodes;
create trigger nodes_set_updated_at
before update on public.nodes
for each row execute function public.set_updated_at();

alter table public.nodes enable row level security;
alter table public.vault_meta enable row level security;

drop policy if exists "nodes_select_own" on public.nodes;
create policy "nodes_select_own" on public.nodes for select using (user_id = auth.uid());
drop policy if exists "nodes_insert_own" on public.nodes;
create policy "nodes_insert_own" on public.nodes for insert with check (user_id = auth.uid());
drop policy if exists "nodes_update_own" on public.nodes;
create policy "nodes_update_own" on public.nodes for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "nodes_delete_own" on public.nodes;
create policy "nodes_delete_own" on public.nodes for delete using (user_id = auth.uid());

drop policy if exists "vault_meta_select_own" on public.vault_meta;
create policy "vault_meta_select_own" on public.vault_meta for select using (user_id = auth.uid());
drop policy if exists "vault_meta_insert_own" on public.vault_meta;
create policy "vault_meta_insert_own" on public.vault_meta for insert with check (user_id = auth.uid());
drop policy if exists "vault_meta_update_own" on public.vault_meta;
create policy "vault_meta_update_own" on public.vault_meta for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "vault_meta_delete_own" on public.vault_meta;
create policy "vault_meta_delete_own" on public.vault_meta for delete using (user_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.nodes, public.vault_meta to authenticated;
