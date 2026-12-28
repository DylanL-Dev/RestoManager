-- DEV candidate. Apply separately after reviewing the read-only inventory.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '45s';
select pg_advisory_xact_lock(hashtextextended('lfops-deterministic-conflicts-v1', 0));

create table private.lfops_conflict_backup_v1 (
  function_oid oid primary key,
  signature text not null,
  original_definition text not null,
  installed_definition text not null,
  original_metadata jsonb not null
);
alter table private.lfops_conflict_backup_v1 enable row level security;
revoke all on private.lfops_conflict_backup_v1 from public, anon, authenticated, service_role, resto_service_writer;

do $patch$
declare
  entry record;
  original text;
  patched text;
  metadata jsonb;
  -- Only literal PL/pgSQL raises on the reviewed routes. Named or native
  -- serialization failures are not matched. Keep the message and options.
  raise_code constant text := $rx$(^[[:blank:]]*|\mthen[[:blank:]]+)(raise[[:blank:]]+(?:exception(?:[[:blank:]]+'(?:[^']|'')*')?[[:space:]]+using[[:space:]]+errcode[[:space:]]*=[[:space:]]*|sqlstate[[:blank:]]+))'40001'([[:space:]]*(?:[,;]|using\M))$rx$;
  incident_signatures text[] := array[]::text[];
  unmatched text[];
begin
  for entry in
    select p.oid, n.nspname, p.proname, p.oid::regprocedure::text as signature, p.prosrc
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join (values
      ('public','express_claims_v2'),
      ('private','lock_express_service_v1'),
      ('private','express_edit_installed_v1'),
      ('private','express_first_seat_v1'),
      ('private','express_named_walkin_v1'),
      ('private','express_placement_v3'),
      ('private','express_seat_v1'),
      ('private','express_seat_v2'),
      ('private','express_walkin_v2'),
      ('private','publish_live_floor_v1'),
      ('private','quick_release_v1'),
      ('private','rm384_set_room_state_v1'),
      ('private','rm_release05_confirm_capacity_v1'),
      ('private','save_live_floor_draft_v1'),
      ('private','save_live_floor_ranks_v1'),
      ('public','apply_smart_placement_v3'),
      ('public','apply_smart_placement_v4'),
      ('public','booking_draft_v3'),
      ('public','move_seated_party_v1'),
      ('public','rm_release05_install_v1'),
      ('public','seat_reservation_v1'),
      ('public','seat_with_release_v1'),
      ('employee_isolation_private','lf405_write_enabled'),
      ('employee_isolation_private','act'),
      ('employee_isolation_private','reassignment'),
      ('private','rm_reception_state_v1')
    ) as scope(schema_name,function_name)
      on (n.nspname,p.proname)=(scope.schema_name,scope.function_name)
    where p.prokind='f'
    order by n.nspname,p.proname,p.oid
  loop
    original := pg_get_functiondef(entry.oid);
    if entry.signature in ('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)',
                          'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)') then
      -- These two employee RPCs already return a conflict for serialization
      -- failures. Preserve that JSON contract for conflicts transiting them.
      patched := replace(original, 'when exclusion_violation or serialization_failure or check_violation',
        'when exclusion_violation or serialization_failure or sqlstate ''PT409'' or check_violation');
      if patched=original then raise exception 'LF-OPS-P0: catch inattendu (%)',entry.signature; end if;
    elsif entry.signature='private.rm_reception_state_v1(text,text,text)' then
      -- Keep the existing verdict for old callers and for the corrected SQLSTATE.
      patched := replace(original, $old$p_code in ('23P01','40001')$old$, $new$p_code in ('23P01','40001','PT409')$new$);
      if patched=original then raise exception 'LF-OPS-P0: mapping inattendu (%)',entry.signature; end if;
    elsif position('''40001''' in entry.prosrc)>0 then
      if (select lanname from pg_language where oid=(select prolang from pg_proc where oid=entry.oid)) <> 'plpgsql' then
        raise exception 'LF-OPS-P0: langage inattendu (%)',entry.signature;
      end if;
      patched := regexp_replace(original,raise_code,$replacement$\1\2'PT409'\3$replacement$,'gim');
      if patched=original or position('''40001''' in patched)>0 then
        raise exception 'LF-OPS-P0: SQLSTATE non classé (%)',entry.signature;
      end if;
      if (entry.signature='public.express_claims_v2(text)' and entry.prosrc ~ $rx$detail[[:space:]]*=[[:space:]]*'NOT_SYNCED'$rx$)
        or (entry.signature='private.lock_express_service_v1(text)' and entry.prosrc ~ $rx$detail[[:space:]]*=[[:space:]]*'STALE_VERSION'$rx$) then
        incident_signatures := array_append(incident_signatures,entry.signature);
      end if;
    else
      continue;
    end if;
    select to_jsonb(p)-'prosrc'-'prosqlbody' into strict metadata from pg_proc p where p.oid=entry.oid;
    execute patched;
    if (select to_jsonb(p)-'prosrc'-'prosqlbody' from pg_proc p where p.oid=entry.oid) is distinct from metadata
      or pg_get_functiondef(entry.oid) is distinct from patched then
      raise exception 'LF-OPS-P0: dérive du catalogue (%)',entry.signature;
    end if;
    insert into private.lfops_conflict_backup_v1 values (entry.oid,entry.signature,original,patched,metadata);
  end loop;
  if cardinality(incident_signatures)<>2 then raise exception 'LF-OPS-P0: contrats exacts #405 et placement requis'; end if;
  select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) into unmatched
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.prokind='f' and n.nspname in ('public','private','employee_isolation_private')
    and p.prosrc ~* $rx$\mraise[[:space:]]+(?:sqlstate[[:space:]]+'40001'|exception[^;]*\merrcode[[:space:]]*=[[:space:]]*'40001')$rx$;
  if unmatched is not null then raise exception 'LF-OPS-P0: raises 40001 hors inventaire (%)', unmatched; end if;
end $patch$;
commit;
