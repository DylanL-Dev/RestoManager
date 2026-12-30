-- Désarme la commande et les trois entrées et les helpers v2. Aucun dossier ou reçu supprimé.
begin;
revoke execute on function public.reception_availability_v2(text,integer,text,timestamptz[],integer),
  public.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text),
  public.reception_reservations_v2(date,integer) from public, anon, authenticated, service_role;
revoke execute on function private.lf391_reception_room_v2(text,text),
  private.lf391_reception_notes_v2(text,text) from public, anon, authenticated, service_role;
revoke execute on function public.reception_exterior_command_v1(text,uuid) from public, anon, authenticated, service_role;
commit;
