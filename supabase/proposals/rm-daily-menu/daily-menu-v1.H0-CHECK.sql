-- Contrôle H0, LECTURE SEULE, à faire relire puis exécuter par un administrateur avant toute décision d'installation.
-- Il liste ce qui est ; il ne prouve pas que personne d'autre ne pourra jamais se donner un droit.
begin read only;
set local search_path=pg_catalog;
-- 1. Appartenances entrantes ET sortantes des rôles du menu (attendu : cinq lignes, membre postgres, admin seul).
select 'appartenance' controle,m.roleid::regrole::text role,m.member::regrole::text membre,m.grantor::regrole::text donne_par,m.admin_option,m.inherit_option,m.set_option
from pg_auth_members m where m.roleid::regrole::text like 'rm\_menu%' or m.member::regrole::text like 'rm\_menu%' order by 2,3;
-- 2. Qui peut devenir « authenticated » et donc se faire passer pour l'API (attendu : authenticator et les administrateurs).
select 'devient authenticated' controle,r.rolname,r.rolcanlogin connexion,r.rolsuper superutilisateur,r.rolbypassrls
from pg_roles r where r.rolname<>'authenticated' and pg_has_role(r.oid,'authenticated','SET') order by 2;
-- 3. « authenticated » ne doit pas pouvoir se connecter directement (attendu : f).
select 'connexion directe authenticated' controle,rolcanlogin from pg_roles where rolname='authenticated';
-- 4. Administrateurs capables de se redonner un rôle du menu (attendu : postgres et superutilisateurs).
select 'peut se redonner un rôle du menu' controle,r.rolname from pg_roles r where r.rolsuper
  or exists (select 1 from pg_auth_members m where m.roleid::regrole::text like 'rm\_menu%' and m.admin_option and pg_has_role(r.oid,m.member,'USAGE')) order by 2;
rollback;
