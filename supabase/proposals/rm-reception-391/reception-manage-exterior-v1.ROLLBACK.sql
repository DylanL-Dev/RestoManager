-- Option de gestion uniquement. Ne supprime ni réservations ni reçus.
begin;
revoke execute on function public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text)
  from public, anon, authenticated, service_role;
commit;
