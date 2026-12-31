-- RM-RELEASE-05-EMPLOYEE-SERVER — retour arrière de employee-server-v1.PROPOSAL.sql.
-- Ne touche ni aux réservations, ni aux rangs persistés (live_floor_service_ranks),
-- ni aux comptes Auth / staff_profiles : seules les données du module employés sont retirées.
begin;
drop function if exists public.employee_open_session_v1(uuid,text), public.employee_rights_v1(text),
  public.employee_close_session_v1(text), public.employee_profiles_v1(),
  public.employee_service_arrivals_v1(text,text), public.employee_save_profile_v1(text,uuid,text,text,text),
  public.employee_revoke_v1(text,uuid), public.employee_assign_rank_v1(text,uuid,date,text,text);
drop function if exists private.employee_open_session_v1(uuid,text), private.employee_rights_v1(text),
  private.employee_close_session_v1(text), private.employee_profiles_v1(),
  private.employee_service_arrivals_v1(text,text), private.employee_save_profile_v1(text,uuid,text,text,text),
  private.employee_revoke_v1(text,uuid), private.employee_assign_rank_v1(text,uuid,date,text,text),
  private.employee_manager_ctx(text), private.employee_scope_tables(private.employee_sessions),
  private.employee_rights(private.employee_sessions), private.employee_session_rank(private.employee_sessions),
  private.employee_session_ctx(text), private.employee_service_at(uuid,timestamptz),
  private.employee_service_window(uuid,date,text), private.employee_account_context(), private.employee_pin_ok(text);
drop table if exists private.employee_sessions, private.employee_rank_assignments,
  private.employee_post_throttle, private.employee_profiles, private.employee_module;
commit;
