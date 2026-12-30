-- Repli de l'IDENTITÉ PIN pour UN SEUL établissement : ses sessions et ses codes d'association en attente
-- expirent. Le suivi et les réservations au PIN de cet établissement sont désarmés aussi : réarmer
-- l'identité ne les réactive donc jamais.
-- Dans la même session, avant ce fichier :
--   set lf366.rollback_venue = '<uuid de l''établissement autorisé>';
-- Échoue sans rien changer si l'établissement manque, est inconnu ou n'est pas activé, si le catalogue
-- diffère de l'attendu, ou après 5 s d'attente. Une seconde exécution est donc refusée.
-- Ne touche ni aux autres établissements, ni aux droits SQL partagés, ni aux profils, postes, preuves de
-- poste, réservations, reçus et audit. Une coupure générale est une autre décision, non couverte ici.
begin;
set local lock_timeout='5s';
set local search_path=pg_catalog;
do $rollback$
declare
  venue uuid := nullif(current_setting('lf366.rollback_venue',true),'')::uuid;
  issues text; changed integer; stamp timestamptz;
begin
  if venue is null then raise exception 'LF366: établissement à désarmer non précisé'; end if;
  -- Même verrou que l'association, l'ouverture, le suivi et l'écriture : attend la fin de l'opération en cours.
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));

  -- Catalogue attendu. Le port du suivi peut manquer s'il n'a jamais été installé.
  with port(signature,body) as (values
    ('manage(uuid,uuid,text,uuid,text,bytea)','3df924fe7fa86a90faf51ec9e61fc6ed'),
    ('pair(bytea)','71b6dc188cbb332ba1a88163df795ba8'),
    ('open_session(bytea,uuid,bytea)','a8b5d7adf119323631b88ce224c6ae37'),
    ('session_state(bytea,bytea)','7b48942384674b6bf315a3c7298e0297'),
    ('close_session(bytea,bytea)','ec13bd9b887ab55b304b56a3b7a8515c'),
    ('desk_read_v1(bytea,bytea,text)','3cd5487ec6f6aedbdbf94befe6c64465')
  ), port_state as (
    select port.*,p.*,n.nspowner from port
      join pg_namespace n on n.nspname='hotel_reception_private'
      left join pg_proc p on p.oid=to_regprocedure('hotel_reception_private.'||port.signature)
  ), relation as (
    select c.*,n.nspowner from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='hotel_reception_private' and c.relkind in ('r','p')
  ), issue(label) as (
    select 'schéma absent' where to_regnamespace('hotel_reception_private') is null
    union all select 'table absente : '||t from unnest(array['venues','sessions','posts']) t
      where to_regclass('hotel_reception_private.'||t) is null
    union all select 'fonction : '||signature from port_state
      where case when oid is null then signature<>'desk_read_v1(bytea,bytea,text)' or to_regclass('hotel_reception_private.desk_venues') is not null
        else md5(replace(prosrc,E'\r',''))<>body or not prosecdef or proowner<>nspowner or proconfig is distinct from array['search_path=""']
          or proacl is null or exists (select 1 from aclexplode(proacl) a
            where a.grantee not in (proowner,coalesce(to_regrole('rm_hotel_reception_gateway')::oid,proowner))) end
    union all select 'table : '||relname from relation
      where relname in ('venues','desk_venues','booking_venues','sessions','posts')
        and (relowner<>nspowner or not relrowsecurity or row_security_active(oid) or relhasrules)
    union all select 'déclencheur : '||t.tgname from pg_trigger t join relation r on r.oid=t.tgrelid
      where not t.tgisinternal and r.relname in ('venues','desk_venues','booking_venues','sessions','posts')
        and (r.relname,t.tgname)<>('booking_venues','booking_activation_v1')
    -- Un futur module activable par établissement devra être ajouté ici, jamais oublié en silence.
    union all select 'module inconnu : '||r.relname from relation r join pg_attribute a on a.attrelid=r.oid
      where a.attname='enabled' and not a.attisdropped and r.relname not in ('venues','desk_venues','booking_venues')
  ) select string_agg(label,' ; ' order by label) into issues from issue;
  if issues is not null then raise exception 'LF366: catalogue inattendu, rien n’est changé : %',issues; end if;

  update hotel_reception_private.venues set enabled=false where restaurant_id=venue and enabled;
  get diagnostics changed = row_count;
  if changed<>1 then raise exception 'LF366: état inattendu, cet établissement n’est pas activé'; end if;
  if to_regclass('hotel_reception_private.desk_venues') is not null then
    update hotel_reception_private.desk_venues set enabled=false where restaurant_id=venue and enabled;
  end if;
  if to_regclass('hotel_reception_private.booking_venues') is not null then
    update hotel_reception_private.booking_venues set enabled=false where restaurant_id=venue and enabled;
  end if;
  stamp := clock_timestamp();
  update hotel_reception_private.sessions set expires_at=stamp where restaurant_id=venue and expires_at>stamp;
  update hotel_reception_private.posts set pair_expires_at=stamp where restaurant_id=venue and pair_expires_at>stamp;
end $rollback$;
commit;
