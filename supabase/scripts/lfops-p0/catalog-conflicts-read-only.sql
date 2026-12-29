-- Read-only inventory before and after the migration. Never evaluates the RPCs.
begin read only;
set local search_path=pg_catalog;
select p.oid::regprocedure::text as signature, l.lanname as language,
  pg_get_userbyid(p.proowner) as owner,p.proacl,p.prosecdef,p.proconfig,
  md5(pg_get_functiondef(p.oid)) as definition_md5,
  p.prosrc ~* $rx$\mraise[[:space:]]+(?:sqlstate[[:space:]]+'40001'|exception[^;]*\merrcode[[:space:]]*=[[:space:]]*'40001')$rx$ as raises_40001,
  p.prosrc ~* $rx$\mraise[[:space:]]+(?:sqlstate[[:space:]]+'PT409'|exception[^;]*\merrcode[[:space:]]*=[[:space:]]*'PT409')$rx$ as raises_pt409,
  array(select distinct token[1] from regexp_matches(p.prosrc,$rx$detail[[:space:]]*=[[:space:]]*'([A-Z_]+)'$rx$,'gi') token order by 1) as details
from pg_proc p join pg_namespace n on p.pronamespace=n.oid join pg_language l on l.oid=p.prolang
where p.prokind='f' and n.nspname in ('public','private','employee_isolation_private')
  and (position('40001' in p.prosrc)>0 or position('PT409' in p.prosrc)>0)
order by signature;
rollback;
