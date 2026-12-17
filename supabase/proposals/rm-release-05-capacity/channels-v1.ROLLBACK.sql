-- Run after disabling restomanager.rm_release05_capacity in all booking sessions.
begin;
set local lock_timeout = '3s';

do $unpatch$
declare
  target regprocedure;
  definition text;
begin
  foreach target in array array[
    'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)'::regprocedure,
    'private.rm015_commit(uuid,jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if cardinality(string_to_array(definition,'/* RM_RELEASE05_CHANNELS_BEGIN */')) <> 2
      or cardinality(string_to_array(definition,'/* RM_RELEASE05_CHANNELS_END */')) <> 2 then
      raise exception 'RM-RELEASE-05: marqueurs de repli inattendus pour %.', target;
    end if;
    if target='public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)'::regprocedure then
      if cardinality(string_to_array(definition,'/* RM_RELEASE05_PROMISE_BEGIN */')) <> 2
        or cardinality(string_to_array(definition,'/* RM_RELEASE05_PROMISE_END */')) <> 2 then
        raise exception 'RM-RELEASE-05: marqueurs de repli de la promesse inattendus.';
      end if;
      definition := replace(split_part(definition,'/* RM_RELEASE05_PROMISE_BEGIN */',1),
        E'elsif p_action in (''confirm'',''confirm_promised'') then\n  ', 'elsif p_action=''confirm'' then')
        ||split_part(definition,'/* RM_RELEASE05_PROMISE_END */',2);
    end if;
    execute split_part(definition,'/* RM_RELEASE05_CHANNELS_BEGIN */',1)
      ||ltrim(split_part(definition,'/* RM_RELEASE05_CHANNELS_END */',2), E' \t\n\r');
  end loop;
end
$unpatch$;
revoke execute on function private.rm_release05_confirm_capacity_v1(uuid,uuid,uuid[],text)
  from resto_service_writer, rm015_public_writer;
drop policy rm_release05_channel_scope on private.rm_release05_capacity_commitments;
revoke select, insert on private.rm_release05_capacity_commitments
  from resto_service_writer, rm015_public_writer;
commit;
