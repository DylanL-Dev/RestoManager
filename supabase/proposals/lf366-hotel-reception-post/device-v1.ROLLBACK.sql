-- Retrait de l'association durable. Les postes et profils restent ; un appareil rechargé devra être associé de nouveau.
-- Refusé tant qu'un établissement est activé : désarmer d'abord avec hotel-reception-pin-v1.ROLLBACK.sql.
begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $$ begin
  if current_user<>'postgres' or to_regnamespace('hotel_reception_device_private') is null then
    raise exception 'LF366 appareil: rien à retirer'; end if;
  lock table hotel_reception_private.venues in share mode;
  if exists (select 1 from hotel_reception_private.venues where enabled) then
    raise exception 'LF366 appareil: un établissement est encore activé, rien n’est changé'; end if;
end $$;
drop function hotel_reception_device_private.pair_v1(bytea,bytea);
drop function hotel_reception_device_private.key_v1(uuid);
drop function hotel_reception_device_private.resume_v1(uuid,bytea,bytea,timestamptz);
drop table hotel_reception_device_private.used_challenges;
drop table hotel_reception_device_private.keys;
drop schema hotel_reception_device_private;
commit;
