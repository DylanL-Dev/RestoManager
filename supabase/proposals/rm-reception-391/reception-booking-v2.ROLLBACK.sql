-- Désarme seulement les trois entrées v2. Aucun dossier ou reçu supprimé.
begin;
revoke execute on function public.reception_availability_v2(text,integer,text,timestamptz[],integer),
  public.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text),
  public.reception_reservations_v2(date,integer) from public, anon, authenticated, service_role;
commit;
