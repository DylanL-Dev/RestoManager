-- Proposition d'armement LF391. Autorisation et recette distinctes obligatoires.
begin;
do $$ begin
  if to_regprocedure('public.reception_reservations_v2(date,integer)') is not null then
    raise exception 'Le contrat public historique doit rester absent.';
  end if;
end $$;
alter function private.reception_availability_v2(text,integer,text,timestamptz[],integer) set schema public;
alter function private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text) set schema public;
alter function private.reception_reservations_v3(date,integer) set schema public;
alter function private.reception_exterior_command_v1(text,uuid) set schema public;

grant execute on function private.lf391_reception_room_v2(text,text),
  private.lf391_reception_notes_v2(text,text) to authenticated;
grant execute on function public.reception_availability_v2(text,integer,text,timestamptz[],integer),
  public.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text),
  public.reception_reservations_v3(date,integer) to authenticated;
grant execute on function public.reception_exterior_command_v1(text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
