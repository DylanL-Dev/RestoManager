-- Proposition d'armement LF391. Autorisation et recette distinctes obligatoires.
begin;
grant execute on function private.lf391_reception_room_v2(text,text),
  private.lf391_reception_notes_v2(text,text) to authenticated;
grant execute on function public.reception_availability_v2(text,integer,text,timestamptz[],integer),
  public.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text),
  public.reception_reservations_v2(date,integer) to authenticated;
grant execute on function public.reception_exterior_command_v1(text,uuid) to authenticated;
commit;
