-- LF-PIN-CAPACITY-01 v3 : repli exact. À exécuter AVANT first-installation-v1.ROLLBACK.sql.
-- act, rm012_now et les rôles ne sont pas contrôlés : leur évolution ne doit pas empêcher un repli.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';
set local search_path = '';

-- Mode exigé par DROP TRIGGER, pris d'emblée : aucun renforcement de verrou après le contrôle.
lock table public.reservations in access exclusive mode;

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
      else not exists(select 1 from pg_trigger t where t.tgname='rm_release05_guard_pin_install') end)
  ) v(label,ok) where v.ok is not true
$check$;

do $stop$
declare drift text;
begin
  if current_user<>'postgres' then raise exception 'LF-PIN-CAPACITY-01 : exécuter comme postgres, rien n’a été modifié.'; end if;
  drift := pg_temp.lf_pin_drift(true);
  if drift is not null then
    raise exception 'LF-PIN-CAPACITY-01 : écart avant repli (%), rien n’a été modifié.',drift;
  end if;
end
$stop$;

drop trigger rm_release05_guard_pin_install on public.reservations;
drop function private.rm_release05_guard_pin_install_v1();

do $stop$
declare drift text;
begin
  if current_user<>'postgres' then raise exception 'LF-PIN-CAPACITY-01 : exécuter comme postgres, rien n’a été modifié.'; end if;
  drift := pg_temp.lf_pin_drift(false);
  if drift is not null then
    raise exception 'LF-PIN-CAPACITY-01 : écart après repli (%), rien n’a été modifié.',drift;
  end if;
end
$stop$;
drop function pg_temp.lf_pin_drift(boolean);
commit;
