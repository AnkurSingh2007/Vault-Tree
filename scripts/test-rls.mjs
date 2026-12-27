// Disposable PGlite only; no real connection or project credentials.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
try {
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    create schema cron;
    create table cron.job(jobid bigint,jobname text);
    create function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
    create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
  `);
  for (const file of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')).sort()) {
    const sql = (await readFile('supabase/migrations/'+file,'utf8'))
      .replace(/create extension if not exists pg_cron with schema pg_catalog;/i, '-- pg_cron stubbed in local PGlite');
    await db.exec(sql);
  }
  await db.exec(await readFile('supabase/tests/same_owner_page_hierarchy.sql','utf8'));
  const r=await db.query(`select
     has_table_privilege('anon','public.nodes','select') as anon_nodes,
     has_table_privilege('anon','public.vault_meta','select') as anon_meta,
     has_function_privilege('authenticated','public.purge_expired_vault_key_rollbacks()','execute') as purge_granted`);
  assert.deepEqual(r.rows,[{anon_nodes:false,anon_meta:false,purge_granted:false}]);
  console.log('PASS synthetic local PostgreSQL: same-owner create/move, tenant isolation, safe cascade, anonymous and privileged RPC grants. Scheduler mocked, not verified.');
} finally { await db.close(); }
