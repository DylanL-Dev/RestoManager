-- Désarmement des réservations au PIN pour UN SEUL établissement. La consultation (#447) continue.
-- Dans la même session, avant ce fichier :
--   set lf366.rollback_venue = '<uuid de l''établissement autorisé>';
-- Échoue sans rien changer si l'établissement manque, est inconnu ou n'est pas dans l'état attendu
-- (activé), ou si le module ou son déclencheur d'activation diffère de l'attendu. Les autres établissements, les droits SQL de la passerelle, les réservations, l'audit et
-- les droits personnels ne sont pas touchés. Coupure générale : bookingEnabled=false dans l'Edge.
begin;
set local lock_timeout='5s';
set local search_path=pg_catalog;
do $rollback$
declare
  venue uuid := nullif(current_setting('lf366.rollback_venue',true),'')::uuid;
  activation text; others text; changed integer;
begin
  if venue is null then raise exception 'LF366: établissement à désarmer non précisé'; end if;
  -- Attend la fin d'une écriture en cours dans cet établissement.
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));

  -- Seul déclencheur admis sur booking_venues, vérifié jusqu'au corps de sa fonction : il s'exécute pendant
  -- ce repli et pourrait sinon écrire ailleurs. Même contrôle dans les trois scripts de repli.
  if to_regclass('hotel_reception_private.booking_venues') is not null then
    select case
      when not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where c.oid=to_regclass('hotel_reception_private.booking_venues') and c.relkind='r' and c.relowner=n.nspowner
          and c.relrowsecurity and not c.relhasrules and not row_security_active(c.oid)) then 'table'
      when (select count(*) from pg_trigger t
        where t.tgrelid=to_regclass('hotel_reception_private.booking_venues') and not t.tgisinternal)<>1 then 'nombre de déclencheurs'
      when not exists (select 1 from pg_trigger t
        where t.tgrelid=to_regclass('hotel_reception_private.booking_venues') and not t.tgisinternal
          and t.tgname='booking_activation_v1' and t.tgfoid=to_regprocedure('hotel_reception_private.booking_activation_v1()')
          and t.tgtype=23 and t.tgenabled='O' and t.tgnargs=0 and t.tgqual is null and t.tgattr=''::int2vector
          and t.tgoldtable is null and t.tgnewtable is null and t.tgconstraint=0 and t.tgparentid=0) then 'déclencheur'
      when not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
        where p.oid=to_regprocedure('hotel_reception_private.booking_activation_v1()')
          and md5(replace(p.prosrc,E'\r',''))='dfd128408f661611d9a373b5b8ff1456'
          and p.prokind='f' and l.lanname='plpgsql' and p.prorettype='trigger'::regtype and not p.prosecdef
          and p.proowner=n.nspowner and p.proconfig=array['search_path=""'] and p.proacl is not null
          and not exists (select 1 from aclexplode(p.proacl) a where a.grantee<>p.proowner)) then 'fonction'
      end into activation;
    if activation is not null then
      raise exception 'LF366: activation des réservations inattendue, rien n’est changé : %',activation;
    end if;
  else
    raise exception 'LF366: module de réservation absent';
  end if;
  select coalesce(string_agg(b.restaurant_id||':'||b.enabled,',' order by b.restaurant_id),'') into others
    from hotel_reception_private.booking_venues b where b.restaurant_id<>venue;
  update hotel_reception_private.booking_venues set enabled=false where restaurant_id=venue and enabled;
  get diagnostics changed = row_count;
  if changed<>1 then raise exception 'LF366: état inattendu, cet établissement n’est pas activé'; end if;
  if others is distinct from (select coalesce(string_agg(b.restaurant_id||':'||b.enabled,',' order by b.restaurant_id),'')
      from hotel_reception_private.booking_venues b where b.restaurant_id<>venue) then
    raise exception 'LF366: un autre établissement a changé pendant le repli, recommencer';
  end if;
end $rollback$;
commit;
