-- Run against a disposable test database only, with migrations applied.
-- Uses synthetic Auth IDs; no real vault records are read or written.
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into public.nodes (id,user_id,parent_id,ciphertext,iv)
values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',null,'synthetic','iv-a'),
       ('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',null,'synthetic','iv-b');
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$
begin
  if (select count(*) from public.nodes) <> 1 then raise exception 'Tenant read isolation failed'; end if;
  begin
    insert into public.nodes(id,user_id,parent_id,ciphertext,iv)
    values ('33333333-3333-4333-8333-333333333333','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','synthetic','iv-c');
    raise exception 'Cross-tenant parent accepted';
  exception when foreign_key_violation then null; end;
  insert into public.nodes(id,user_id,parent_id,ciphertext,iv)
  values ('44444444-4444-4444-8444-444444444444','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','synthetic','iv-d');
  begin
    update public.nodes set parent_id='22222222-2222-4222-8222-222222222222'
    where id='44444444-4444-4444-8444-444444444444';
    raise exception 'Cross-tenant move accepted';
  exception when foreign_key_violation then null; end;
  delete from public.nodes where id='11111111-1111-4111-8111-111111111111';
  if (select count(*) from public.nodes) <> 0 then raise exception 'Own cascade failed'; end if;
end;
$$;
reset role;
do $$ begin
 if (select count(*) from public.nodes where id='22222222-2222-4222-8222-222222222222') <> 1 then raise exception 'Other tenant record lost'; end if;
end $$;
rollback;
