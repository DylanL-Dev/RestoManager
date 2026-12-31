-- LF-PIN-CAPACITY-01 v3. Garde de capacité à l'installation depuis un poste PIN.
-- PROPOSITION NON APPLIQUÉE. Ajoute une fonction et un déclencheur ; ne modifie aucun objet existant.
-- Repli : pin-install-guard-v3.ROLLBACK.sql, AVANT first-installation-v1.ROLLBACK.sql.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';
set local search_path = '';

-- Verrous avant tout contrôle : écritures et DDL suspendus sur le dossier et l'engagement, DDL sur les tables lues.
lock table public.reservations, private.rm_release05_capacity_commitments in share row exclusive mode;
lock table private.rm_release05_qa_control, public.reservation_tables, public.restaurant_hours,
  public.service_closures in access share mode;

create function pg_temp.lf_pin_drift(p_installed boolean) returns text language sql volatile as $check$
  select string_agg(v.label,', ') from (values
    -- Garde Responsable : jamais modifiée, contrôlée avant et après.
    ('garde Responsable',exists(select 1 from pg_proc p where p.oid=to_regprocedure('private.rm_release05_guard_install_v1()')
      and md5(pg_get_functiondef(p.oid))='5b4806a063ffe20d97e40231a1afe83f' and p.prokind='f'
      and p.proowner=to_regrole('resto_service_writer') and p.proacl::text='{resto_service_writer=X/resto_service_writer}')),
    ('déclencheur Responsable',(select count(*)=1 and bool_and(t.tgname='rm_release05_guard_install' and t.tgenabled='O'
      and t.tgrelid=to_regclass('public.reservations') and md5(pg_get_triggerdef(t.oid))='db0a89836c235aca59f41eaf85d4f566')
      from pg_trigger t where t.tgfoid=to_regprocedure('private.rm_release05_guard_install_v1()'))),
    -- Objets de ce lot : absents, ou exactement ceux créés ici.
    ('fonction PIN',case when p_installed then
      (select count(*)=1 and bool_and(p.oid=to_regprocedure('private.rm_release05_guard_pin_install_v1()')
        and md5(pg_get_functiondef(p.oid))='4242b63e298575ce1fa5243a0060f3a5' and p.prokind='f'
        and p.prosecdef and p.provolatile='v' and p.proparallel='u' and not p.proleakproof and not p.proisstrict
        and p.prorettype='trigger'::regtype and p.proconfig=array['search_path=""']
        and p.prolang=(select l.oid from pg_language l where l.lanname='plpgsql')
        and p.proowner=to_regrole('postgres') and p.proacl::text='{postgres=X/postgres}')
        from pg_proc p where p.pronamespace=to_regnamespace('private') and p.proname='rm_release05_guard_pin_install_v1')
      else not exists(select 1 from pg_proc p where p.pronamespace=to_regnamespace('private')
        and p.proname='rm_release05_guard_pin_install_v1') end),
    ('déclencheur PIN',case when p_installed then
      (select count(*)=1 and bool_and(t.tgname='rm_release05_guard_pin_install' and t.tgenabled='O'
        and t.tgrelid=to_regclass('public.reservations') and t.tgtype=19 and not t.tgisinternal
        and t.tgfoid=to_regprocedure('private.rm_release05_guard_pin_install_v1()')
        and t.tgconstraint=0 and t.tgparentid=0 and not t.tgdeferrable and t.tgnargs=0
        and md5(pg_get_triggerdef(t.oid))='681ac4b6577f34c0365a9967ef3acc84')
        from pg_trigger t where t.tgname='rm_release05_guard_pin_install'
          or t.tgfoid=to_regprocedure('private.rm_release05_guard_pin_install_v1()'))
      else not exists(select 1 from pg_trigger t where t.tgname='rm_release05_guard_pin_install') end),
    -- Dépendances et chemin PIN unique, au catalogue DEV relevé en lecture seule.
    ('act',exists(select 1 from pg_proc p where p.oid=to_regprocedure('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)')
      and md5(pg_get_functiondef(p.oid))='4f997cc78a81572abd4aee75f15cfdd3' and p.prokind='f'
      and p.proowner=to_regrole('postgres') and p.proacl::text='{postgres=X/postgres,rm_employee_isolation_service=X/postgres}')),
    ('rm012_now',exists(select 1 from pg_proc p where p.oid=to_regprocedure('private.rm012_now()')
      and md5(pg_get_functiondef(p.oid))='4053a3d89fde684550829df80e6e1fad' and p.prokind='f'
      and p.proowner=to_regrole('resto_service_writer') and p.proacl::text='{resto_service_writer=X/resto_service_writer}')),
    ('same_service',exists(select 1 from pg_proc p where p.oid=to_regprocedure('private.rm_release05_same_service_v1(uuid,timestamptz,timestamptz,timestamptz)')
      and md5(pg_get_functiondef(p.oid))='fe37c2731cd2a370a929217424f73e0c' and p.prokind='f'
      and p.proowner=to_regrole('postgres') and p.proacl::text='{postgres=X/postgres,resto_service_writer=X/postgres}')),
    ('droits de postgres',has_schema_privilege('postgres','private','USAGE')
      and coalesce(has_function_privilege('postgres',to_regprocedure('private.rm012_now()'),'EXECUTE'),false)),
    ('tables lues',(select count(*)=5 from pg_class c where c.relkind='r' and c.relowner=to_regrole('postgres')
      and c.relrowsecurity and not c.relforcerowsecurity and c.oid in (to_regclass('private.rm_release05_qa_control'),
        to_regclass('private.rm_release05_capacity_commitments'),to_regclass('public.reservation_tables'),
        to_regclass('public.restaurant_hours'),to_regclass('public.service_closures')))),
    ('clés des engagements',(select count(*)=2 and bool_and(k.convalidated and not k.condeferrable
        and (k.conname::text,pg_get_constraintdef(k.oid)) in (
          ('rm_release05_capacity_commitments_pkey','PRIMARY KEY (reservation_id)'),
          ('rm_release05_capacity_commitments_reservation_id_fkey',
            'FOREIGN KEY (reservation_id) REFERENCES public.reservations(id) ON DELETE CASCADE')))
      from pg_constraint k where k.conrelid=to_regclass('private.rm_release05_capacity_commitments') and k.contype in ('p','f','u','x'))),
    ('rôle natif',exists(select 1 from pg_roles r where r.rolname='rm_employee_isolation_service'
      and not (r.rolcanlogin or r.rolinherit or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication))),
    ('connexion de la passerelle',exists(select 1 from pg_roles r where r.rolname='rm_employee_gateway_login'
      and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole))),
    -- [membre, ADMIN, INHERIT, SET] : la passerelle peut prendre le rôle, postgres peut seulement l'administrer.
    ('membres du rôle natif',(select jsonb_agg(jsonb_build_array(m.member::regrole::text,m.admin_option,m.inherit_option,m.set_option)
        order by m.member::regrole::text) from pg_auth_members m where m.roleid=to_regrole('rm_employee_isolation_service'))
      ='[["postgres",true,false,false],["rm_employee_gateway_login",false,false,true]]'::jsonb),
    ('rôle natif sans autre rôle',not exists(select 1 from pg_auth_members m where m.member=to_regrole('rm_employee_isolation_service'))),
    ('rôles exposés',not exists(select 1 from pg_roles r where r.rolname in
      ('anon','authenticated','authenticator','service_role','resto_service_writer','rm015_public_writer')
      and pg_has_role(r.oid,to_regrole('rm_employee_isolation_service'),'MEMBER')))
  ) v(label,ok) where v.ok is not true
$check$;

do $stop$
declare drift text;
begin
  if current_user<>'postgres' then raise exception 'LF-PIN-CAPACITY-01 : exécuter comme postgres, rien n’a été modifié.'; end if;
  drift := pg_temp.lf_pin_drift(false);
  if drift is not null then
    raise exception 'LF-PIN-CAPACITY-01 : écart avant application (%), rien n’a été modifié.',drift;
  end if;
end
$stop$;

create function private.rm_release05_guard_pin_install_v1() returns trigger
language plpgsql security definer set search_path = ''
as $guard$
declare
  commitment private.rm_release05_capacity_commitments%rowtype;
begin
  -- The PIN gateway only moves the status. Anything else is not this path.
  if (new.id,new.restaurant_id,new.starts_at,new.ends_at)
    is distinct from (old.id,old.restaurant_id,old.starts_at,old.ends_at) then
    raise exception 'Dossier modifié pendant l’installation.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into commitment from private.rm_release05_capacity_commitments where reservation_id=old.id;
  if commitment.kind='promised' and commitment.promised_tables is distinct from array(
    select a.table_id from public.reservation_tables a
    where a.restaurant_id=old.restaurant_id and a.reservation_id=old.id order by a.table_id
  ) then
    raise exception 'Cette réservation conserve sa table promise.' using errcode='23P01',detail='PROMISED_TABLE';
  end if;
  if commitment.kind is null or not exists(select 1 from private.rm_release05_qa_control c
    where c.enabled and c.restaurant_id=old.restaurant_id) then
    return new;
  end if;
  -- The capacity witness belongs to a signed-in manager: a PIN session can never hold one.
  if commitment.kind='revisable' then
    raise exception 'Installation réservée aux Arrivées du service.' using errcode='22023',detail='CAPACITY_INSTALL_REQUIRED';
  end if;
  if not private.rm_release05_same_service_v1(old.restaurant_id,old.starts_at,old.ends_at,private.rm012_now()) then
    raise exception 'Dossier hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  return new;
end
$guard$;
revoke all on function private.rm_release05_guard_pin_install_v1() from public,anon,authenticated,service_role;

-- The role is set by the Edge for its own transaction. It stays visible inside SECURITY DEFINER
-- functions, and no other caller ever evaluates the function.
create trigger rm_release05_guard_pin_install before update of status on public.reservations
for each row when (old.status in ('reserved','confirmed','late','arrived') and new.status='seated'
  and current_setting('role')='rm_employee_isolation_service')
execute function private.rm_release05_guard_pin_install_v1();

-- PostgreSQL ne verrouille ni les fonctions ni les rôles : tout est recontrôlé juste avant de valider.
do $stop$
declare drift text;
begin
  if current_user<>'postgres' then raise exception 'LF-PIN-CAPACITY-01 : exécuter comme postgres, rien n’a été modifié.'; end if;
  drift := pg_temp.lf_pin_drift(true);
  if drift is not null then
    raise exception 'LF-PIN-CAPACITY-01 : écart après création (%), rien n’a été modifié.',drift;
  end if;
end
$stop$;
drop function pg_temp.lf_pin_drift(boolean);
commit;
