alter table public.vault_meta
  add column if not exists key_revision bigint not null default 1,
  add column if not exists previous_wrapped_dek text,
  add column if not exists previous_dek_iv text,
  add column if not exists previous_kdf_params jsonb,
  add column if not exists previous_verifier_ciphertext text,
  add column if not exists previous_verifier_iv text,
  add column if not exists previous_key_valid_until timestamptz,
  add column if not exists recovery_kdf_params jsonb,
  add column if not exists recovery_wrapped_dek text,
  add column if not exists recovery_dek_iv text,
  add column if not exists recovery_verifier_ciphertext text,
  add column if not exists recovery_verifier_iv text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_meta_previous_wrapper_complete'
      and conrelid = 'public.vault_meta'::regclass
  ) then
    alter table public.vault_meta
      add constraint vault_meta_previous_wrapper_complete
      check (
        (previous_kdf_params is null and previous_wrapped_dek is null and previous_dek_iv is null
          and previous_verifier_ciphertext is null and previous_verifier_iv is null and previous_key_valid_until is null)
        or
        (previous_kdf_params is not null and previous_wrapped_dek is not null and previous_dek_iv is not null
          and previous_verifier_ciphertext is not null and previous_verifier_iv is not null and previous_key_valid_until is not null)
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'vault_meta_recovery_wrapper_complete'
      and conrelid = 'public.vault_meta'::regclass
  ) then
    alter table public.vault_meta
      add constraint vault_meta_recovery_wrapper_complete
      check (
        (recovery_kdf_params is null and recovery_wrapped_dek is null and recovery_dek_iv is null
          and recovery_verifier_ciphertext is null and recovery_verifier_iv is null)
        or
        (recovery_kdf_params is not null and recovery_wrapped_dek is not null and recovery_dek_iv is not null
          and recovery_verifier_ciphertext is not null and recovery_verifier_iv is not null)
      );
  end if;
end;
$$;

create extension if not exists pg_cron with schema pg_catalog;

create or replace function public.purge_expired_vault_key_rollbacks()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.vault_meta
  set previous_wrapped_dek = null,
      previous_dek_iv = null,
      previous_kdf_params = null,
      previous_verifier_ciphertext = null,
      previous_verifier_iv = null,
      previous_key_valid_until = null,
      key_revision = key_revision + 1
  where previous_key_valid_until <= now();
$$;

revoke all on function public.purge_expired_vault_key_rollbacks() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'vault-key-rollback-purge';

  perform cron.schedule(
    'vault-key-rollback-purge',
    '0 * * * *',
    'select public.purge_expired_vault_key_rollbacks();'
  );
end;
$$;
