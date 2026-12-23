-- LF-OPS-P0 (#404) — scénarios fictifs à deux postes. Chaque assertion lève une exception en échec.
\set ON_ERROR_STOP on
create function pg_temp.ok(c boolean,label text) returns text language plpgsql as $$
begin if c is not true then raise exception 'ÉCHEC : %',label; end if; return 'OK · '||label; end $$;
create function pg_temp.err(stmt text) returns text language plpgsql as $$
declare d text;
begin execute stmt; return 'none';
exception when others then get stacked diagnostics d=pg_exception_detail; return coalesce(nullif(d,''),sqlstate); end $$;
create function pg_temp.as_staff(u text,role text,venue text) returns void language sql as $$
 select set_config('request.jwt.claim.sub',u,false),set_config('test.role',role,false),set_config('test.venue',venue,false) $$;
create function pg_temp.as_post() returns void language sql as $$
 select set_config('request.jwt.claim.sub','',false),set_config('test.role','',false),set_config('test.venue','',false) $$;
create function pg_temp.rev() returns text language sql as $$ select private.rm012_sync_api()->>'revision' $$;
create function pg_temp.ver(p_id text) returns uuid language sql as $$ select edit_version from public.reservations r where r.id=p_id::uuid $$;

-- Données fictives : établissement A (deux appareils du même compte), établissement B, une session PIN.
insert into public.restaurant_service_changes values('a0000000-0000-4000-8000-000000000001',1),('b0000000-0000-4000-8000-000000000002',1);
insert into public.reservations(id,restaurant_id,status,starts_at) values
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','confirmed',clock_timestamp()+interval '10 minutes'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','confirmed',clock_timestamp()+interval '15 minutes'),
 ('10000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000002','confirmed',clock_timestamp()+interval '10 minutes'),
 ('10000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','seated',clock_timestamp()-interval '30 minutes');
insert into employee_isolation_private.employee_profiles values('e0000000-0000-4000-8000-000000000001',null);
insert into employee_isolation_private.employee_sessions values('\x01','e0000000-0000-4000-8000-000000000001',null,clock_timestamp()+interval '1 hour');

\set A '''a0000000-0000-4000-8000-000000000001'''
\set U '''f0000000-0000-4000-8000-000000000001'''
\set U2 '''f0000000-0000-4000-8000-000000000009'''
\set D1 '''d0000000-0000-4000-8000-000000000001'''
\set D2 '''d0000000-0000-4000-8000-000000000002'''
\set R1 '''10000000-0000-4000-8000-000000000001'''
\set R2 '''10000000-0000-4000-8000-000000000002'''
\set R3 '''10000000-0000-4000-8000-000000000003'''
\set R4 '''10000000-0000-4000-8000-000000000004'''

select pg_temp.as_staff(:U,'fb_admin',:A);
-- 1. Acquisition par l’appareil 1, sans changer statut ni version (pas d’étape Arrivé).
select pg_temp.ver(:R1) as v1 \gset
select pg_temp.rev() as r0 \gset
select pg_temp.ok((public.express_claim_v1(:'r0',:R1,:'v1','accompany',:D1)->>'status')='claimed','appareil 1 prend en charge');
select pg_temp.ok((select status from public.reservations where id=:R1)='confirmed' and pg_temp.ver(:R1)=:'v1','statut et version inchangés');
select pg_temp.ok(pg_temp.rev()::int=:'r0'::int+1,'révision du service avancée (synchronisation)');
-- 2. Concurrence : appareil 2 du même compte, puis poste PIN : refus.
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R1,:'v1','accompany',:D2))='CLAIMED_ELSEWHERE','appareil 2 refusé');
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',:'r0',:R1,:'v1','accompany',:D1))='STALE_VERSION','révision périmée refusée');
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R1,gen_random_uuid(),'accompany',:D1))='STALE_VERSION','version périmée refusée');
select pg_temp.as_post();
select pg_temp.ok((employee_isolation_private.act('\x00','\x01','accompany',:R1,:'v1')->>'code')='conflict','poste PIN ne peut pas reprendre');
select pg_temp.ok((employee_isolation_private.act('\x00','\x01','install',:R1,:'v1')->>'code')='conflict','poste PIN ne peut pas installer');
select pg_temp.ok((select status from public.reservations where id=:R1)='confirmed','aucune écriture après refus');
-- 3. Annulation : seul le titulaire annule.
select pg_temp.as_staff(:U,'fb_admin',:A);
select public.express_claim_v1(pg_temp.rev(),:R1,:'v1','cancel-claim',:D2);
select pg_temp.ok(exists(select from employee_isolation_private.employee_claims where reservation_id=:R1),'annulation par un autre appareil sans effet');
select pg_temp.ok((public.express_claim_v1(pg_temp.rev(),:R1,:'v1','cancel-claim',:D1)->>'status')='released','annulation par le titulaire');
select pg_temp.ok(not exists(select from employee_isolation_private.employee_claims where reservation_id=:R1),'prise en charge supprimée');
-- 4. Expiration : une prise en charge expirée est reprise par un autre appareil.
select public.express_claim_v1(pg_temp.rev(),:R1,:'v1','accompany',:D1);
update employee_isolation_private.employee_claims set expires_at=clock_timestamp()-interval '1 second' where reservation_id=:R1;
select pg_temp.ok((public.express_claim_v1(pg_temp.rev(),:R1,:'v1','accompany',:D2)->>'status')='claimed','reprise après expiration');
-- 5. Lecture : titulaire sans nom, propre vs autre.
select pg_temp.ok((public.express_claims_v1(pg_temp.rev(),:D2)->'claims')=format('[{"own": true, "holder": "staff", "reservation_id": "%s"}]',:R1)::jsonb,'liste : propre à l’appareil 2');
select pg_temp.ok((public.express_claims_v1(pg_temp.rev(),:D1)->'claims'->0->>'own')='false','liste : autre pour l’appareil 1');
-- 6. Installation par le compte titulaire puis libération automatique de la prise en charge.
update public.reservations set status='seated' where id=:R1;
select pg_temp.ok(not exists(select from employee_isolation_private.employee_claims where reservation_id=:R1),'installé : prise en charge libérée');
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R1,pg_temp.ver(:R1),'accompany',:D1))='STALE_VERSION','double prise en charge après installation impossible');
-- 7. Poste PIN titulaire : le Restaurant partagé ne peut ni prendre ni installer.
select pg_temp.ver(:R2) as v2 \gset
select pg_temp.as_post();
select pg_temp.ok((employee_isolation_private.act('\x00','\x01','accompany',:R2,:'v2')->>'ok')='true','poste PIN prend en charge');
select pg_temp.as_staff(:U,'fb_admin',:A);
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R2,pg_temp.ver(:R2),'accompany',:D1))='CLAIMED_ELSEWHERE','Restaurant refusé pendant la prise en charge PIN');
select pg_temp.ok(pg_temp.err(format('update public.reservations set status=%L where id=%L','seated',:R2))='CLAIMED_ELSEWHERE','installation Restaurant refusée');
select pg_temp.ok((public.express_claims_v1(pg_temp.rev(),:D1)->'claims'->0->>'holder')='post','liste : titulaire poste, sans identité');
-- 8. Session PIN révoquée : la prise en charge n’est plus vivante.
update employee_isolation_private.employee_sessions set revoked_at=clock_timestamp();
select pg_temp.ok((public.express_claim_v1(pg_temp.rev(),:R2,pg_temp.ver(:R2),'accompany',:D1)->>'status')='claimed','reprise après session révoquée');
-- 9. Droits et tenant.
select pg_temp.as_staff(:U2,'fb_admin',:A);
select pg_temp.ok(pg_temp.err(format('update public.reservations set status=%L where id=%L','seated',:R2))='CLAIMED_ELSEWHERE','autre compte staff : installation refusée');
select pg_temp.as_staff(:U,'reception',:A);
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R2,pg_temp.ver(:R2),'accompany',:D1))='FORBIDDEN','Accueil (reception) refusé');
select pg_temp.ok(pg_temp.err(format('select public.express_claims_v1(%L,%L)',pg_temp.rev(),:D1))='FORBIDDEN','lecture Accueil refusée');
select pg_temp.as_staff(:U,'fb_admin',:A);
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R3,pg_temp.ver(:R3),'accompany',:D1))='FORBIDDEN','autre établissement refusé');
select pg_temp.ok(pg_temp.err(format('select public.express_claim_v1(%L,%L,%L,%L,%L)',pg_temp.rev(),:R4,pg_temp.ver(:R4),'accompany',:D1))='STALE_VERSION','dossier déjà installé refusé');
select pg_temp.ok(not has_function_privilege('anon','public.express_claim_v1(text,uuid,uuid,text,uuid)','EXECUTE'),'anon sans accès');
select pg_temp.ok(not has_function_privilege('rm_employee_isolation_service','private.express_claim_v1(text,uuid,uuid,text,uuid)','EXECUTE'),'passerelle employé sans accès staff');
-- 10. Retour arrière propre.
