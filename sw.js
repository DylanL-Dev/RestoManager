/* RM-014: shell only; never cache Auth/REST, release checks, or a candidate update as published. */
const CACHE='restomanager-shell-20261126-rmsec0304b-lf366resp1-lf454ux1-lf391desk3-lfrecmentions1-rmac3-rmac3on1-rmac4-lfmobile1-rmac5-lfmentions1-rmac6-paxmotion1-rmtv1-lf414desk4-lftableson1-lfreturn2-lf411-lfrecfix1-lfredirect1-lfdash1-lfcontrast1-rmuxpack11fix2-startup1-lfboot3-lfbrand1-coupdefeu2027-4-lfexpressfocus1-devonly1-safety1-service1-roomguard1-b3-ops04-arrivals-sheet1-feedback1-ops051-firstseat1-minuit3-livefloor-lf19-design02l2-passage3-menu1-arr1-rm-release-05-cache1-cfux1-gestiondark1-employee2-dev-region1-sess2-recux2-rm05bff1-menualias1-occ1-rec1-boot27v1-focus1-lf382-recsuite1-rm384-raccord4-mentions2-refresh1-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lot0fix1-lfhold1-lfconfirm1';
const ROOT=new URL('./',self.registration.scope).pathname;
const SHELL=["rm-boot.css", "rm-boot.js", "ui/brand/livefloor-brand.css", "asset/brand/livefloor-horizontal-couleur-fond-sombre.svg", "asset/brand/favicon.svg", "asset/brand/favicon-32.png", "asset/brand/apple-touch-icon.png", "asset/brand/icon-192.png", "asset/brand/icon-512.png", "asset/brand/maskable-512.png", "rm-ux-pack.css", "rm-ux-pack.js", "rm-coupdefeu.css", "rm-coupdefeu.js", "asset/img/logo.png", "asset/img/restomanager-chef-white.svg", "booking-availability.js", "booking-draft.js", "index.html", "lucide-local.js", "manifest.json", "placement-express-adapter.mjs", "placement-gateway.js", "pwa-icon.svg", "reception-service-overview.js", "reservation-details.js", "reservation-edit.js", "reservation-engine.js", "resto-errors.js", "restomanager-env.js", "service-snapshot.js", "service-sync.js", "service-v3-add-choice.js", "service-v3-app-release.js", "service-v3-arrival-preview.css", "service-v3-arrival-preview.js", "service-v3-booking-director-choices.js", "service-v3-calendar-picker.css", "service-v3-calendar-picker.js", "service-v3-closure.js", "service-v3-closeout.css", "service-v3-closeout-model.js", "service-v3-closeout.js", "service-v3-confirm.js", "service-v3-dialogs.js", "service-v3-express-data.mjs", "service-rooms/placement-scope.mjs", "service-v3-express.css", "service-v3-express.mjs", "service-v3-fb-alerts.js", "service-v3-feedback.js", "service-v3-fusion-builder.css", "service-v3-fusions.js", "service-v3-history.js", "service-v3-kpi-detail.js", "service-v3-lucide.js", "service-v3-motion.js", "service-v3-management-categories.css", "service-v3-notification-model.js", "service-v3-notifications.css", "service-v3-passage-cards.css", "service-v3-passage-cards.js", "vendor/qrcode-generator-1.4.4.js", "service-v3-publication-model.js", "service-v3-publication.js", "service-v3-public-booking.js", "service-v3-portal-photo.js", "service-v3-portal-profile.js", "public-restaurant-profile.mjs", "service-v3-public-booking.css", "service-v3-quick-release.js", "service-v3-refresh.js", "service-v3-reminders.js", "service-v3-report-download.js", "service-v3-report-metrics.js", "service-v3-reservation-fields.css", "service-v3-reservation-list-rm005.css", "service-v3-reservations.js", "service-v3-room-choices.js", "service-v3-screens.js", "service-v3-select-picker.js", "service-v3-shared-closure.js", "service-v3-shifts.js", "service-v3-slot-capacity.js", "service-v3-table-admin.js", "service-v3-table-choices.js", "service-v3-table-pressure.js", "service-v3-table-store.js", "service-v3-theme.js", "service-v3-time-picker.js", "service-v3-tutorial.css", "service-v3-tutorial.js", "service-v3-tutorial-model.js", "service-v3-tutorial-training.js", "service-v3-walkin-fast.js", "service-v3-weekly-schedule.css", "service-v3-weekly-schedule.js", "service-v3.css", "service-v3.html", "service-v3.js", "smart-placement-engine.js", "supabase-service-bridge.js", "ui/booking-slot-cards.css", "ui/tokens.css", "v3-connected-auth.js", "v3-connected.html", "v3-supabase-booking.js", "vendor/supabase-js.mjs", "vendor/supabase-js-2.119.0.umd.js", "v3-quick-actions.js", "v3-booking-type-visual.js", "redirect-v3-connected.js"].map(path=>ROOT+path);
// The production package uses a -main cache version, including when served on loopback for review.
const LIVE_FLOOR=['rm-livefloor.js','rm-livefloor-connection.mjs','rm-livefloor-data.mjs'].map(path=>ROOT+path);
const SIMULATION=ROOT+'service-v3-express-simulation.mjs';
const cacheSimulation=!CACHE.endsWith('-main')&&
 (['restomanager-v3-supabase-integration.onrender.com','localhost','127.0.0.1'].includes(self.location.hostname)||self.location.origin==='https://dev.livefloor.fr');
// Cache exact URLs for the DEV update so a failed network fetch cannot select a prior release.
const DEV_RELEASE_IMPORTS=[
 "ui/reception-hotel/hotel-reception-manager.mjs?v=lf366resp1",
 "ui/reception-hotel/hotel-post-names.mjs?v=lf366resp1",
 "ui/reception-hotel/hotel-reception-manager.css?v=lf366resp1",
 "rm-coupdefeu.js?v=2027.4-ops04-1-sheet-lfexpressfocus1",
 "ui/reception-desk/desk-host.mjs?v=lf391desk3-lfrecmentions1",
 "ui/reception-desk/reception-desk.mjs?v=lf391desk3-lfrecmentions1",
 "ui/reception-desk/desk-booking.mjs?v=lf391desk3-lfrecmentions1",
 "ui/reception-desk/desk-profiles.mjs?v=lf391desk3-lfrecmentions1",
 "ui/reception-desk/reception-desk.css?v=lf391desk3-lfrecmentions1",
 "service-v3-tutorial-model.js?v=20261228-lf411-lfdeskguide1-lfrecdoc1",
 "service-v3-tutorial.js?v=20261228-lf411-lfdeskguide1-lfrecdoc1",
 "ui/tables-v2/tables-entry.mjs?v=rmtv1-lfreturn2",
 "ui/tables-v2/tables-connect.mjs?v=rmtv1-lfreturn2",
 "ui/tables-v2/tables-mount.mjs?v=rmtv1-lfreturn2",
 "ui/tables-v2/desk-entry.mjs?v=lf414desk5",
 "ui/tables-v2/desk-connect.mjs?v=lf414desk5",
 "ui/tables-v2/desk-view.mjs?v=lf414desk5",
 "ui/tables-v2/desk-actions.mjs?v=lf414desk5",
 "ui/tables-v2/desk-ranks.mjs?v=lf414desk5",
 "ui/tables-v2/desk-icons.mjs?v=lf414desk5",
 "ui/tables-v2/desk.css?v=lf414desk5",
 "ui/learning/learning-content.mjs?v=20261228-lf411",
 "ui/learning/learning-hub.mjs?v=20261228-lf411",
 "ui/learning/practice-engine.mjs?v=20261228-lf411",
 "ui/learning/tips.mjs?v=20261228-lf411",
 "ui/learning/milestones.mjs?v=20261228-lf411",
 "ui/learning/learning.css?v=20261228-lf411",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1",
 "ui/reception/connected.mjs?v=recux2-recsuite1-rm384r4-rm406rec1-lfrecfix1-lf391desk3-lfrecmentions1",
 "ui/reception/reception-space.mjs?v=rm395-refresh1-lfrecfix1-lfrecmentions1",
 "ui/reception/notifications.mjs?v=lfrecfix1",
 "ui/reception/slot-board.mjs?v=lfrecfix1",
 "ui/reception/reception.css?v=lfrecfix1",

 "service-v3.css?v=20261124-rmux034b-lfmobile1",
 "rm-ux-pack.css?v=rmdesign02l2-lfmobile1-paxmotion1",
 "rm-coupdefeu.css?v=2027.4-minuit3-lfcontrast1",
 "ui/add-client/add-client-entry.mjs?v=rmac6",
 "ui/add-client/add-client-connect.mjs?v=rmac6",
 "ui/add-client/booking-account-guard.mjs?v=rmac6",
 "ui/add-client/booking-mentions-port.mjs?v=rmac6",
 "ui/add-client/add-client-mount.mjs?v=rmac6",
 "ui/add-client/add-client-adapter.mjs?v=rmac6",
 "ui/add-client/booking-form-bridge.mjs?v=rmac6",
 "ui/add-client/add-client-view.mjs?v=rmac6",
 "ui/add-client/add-client-model.mjs?v=rmac6",
 "ui/add-client/add-client.css?v=rmac6",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1",
 "service-rooms/employee-placement-projection.mjs?v=rm384-placement2-lf366-policy1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-lf382-rm384r2-lf405-claim1-lf366-policy1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-lf382-rm384r2-lf405-claim1-lf366-policy1-lfexpressfocus1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-lf382-rm384r2-lf405-claim1-lf366-policy1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-lf382-rm384r2-lf405-claim1-lf366-policy1-lfexpressfocus1",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-rec1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-rec1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1-lfexpressfocus1",
 "ui/employee/rm-employee-floor.mjs?v=rm384r2-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-session.mjs?v=sess2-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-session.mjs?v=sess2-rm366-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1-rmtv1-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1-rmtv1-lf405-claim1-lf366-policy1-lfexpressfocus1",
 "ui/employee/rm-employee-ui.mjs?v=sess1-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-ui.mjs?v=sess2-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-ui.mjs?v=sess2-rm364-lf405-claim1-lf366-policy1",
 "ui/employee/rm-employee-work-policy.mjs?v=lf366-policy1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1",
 "service-v3-express.css?v=2027.4-ops051-lf11-passage1-passage2-menu1-arr1-menualias1-cfux1-lf405-claim1",
 "placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1",
 "placement-gateway.js?v=2027.4-first-seat-passage1-rm05c1-lf405-claim1",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382-rm384r2-roomsraccord2-lf405-claim1",
 "rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1-lf382-rm384r2-lf405-claim1",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-lf405-claim1",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1",
 "service-sync.js?v=20261108-tables-display-rm05c1-mentions2-lf405-claim1",
 "service-v3-closeout.js?v=20261126-rmux11.1-rm05c1-lf405-claim1",
 "service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1",
 "service-v3-express-simulation.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-lf382-rm384r2-lf405-claim1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-lf382-rm384r2-lf405-claim1",
 "service-v3-fb-alerts.js?v=20261116-rm014-rm05c1-lf405-claim1",
 "service-v3-public-booking.js?v=20261122-rm01513-hotel-icon-rm05c1-lf405-claim1-lf454ux1",
 "service-v3-fusions.js?v=20261112-management-layout1-lf454ux1",
 "service-v3-report-download.js?v=20261106-metrics-audit1-lf454ux1",
 "service-v3-portal-photo.js?v=20261120-rm0158-lf454ux1",
 "service-v3-theme.js?v=20261107-custom-trigger1-lf454ux1",
 "service-v3-app-release.js?v=20261117-rm016-newsbutton1-lf454ux1",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-rec1-lf382-rm384r2-lf405-claim1",
 "service-v3-shared-closure.js?v=20261117-rm012-rm05c1-lf405-claim1",
 "supabase-service-bridge.js?v=20261108-tables-display-rm05c1-mentions2-lf405-claim1",
 "supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1",
 "supabase-service-bridge.js?v=20261109-twins1-rm05c1-mentions2-lf405-claim1",
 "supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1",
 "ui/employee/rm-employee-floor.mjs?v=rm384r2-lf405-claim1",
 "ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1-lf405-claim1",
 "ui/employee/rm-employee-session.mjs?v=sess2-lf405-claim1",
 "ui/employee/rm-employee-session.mjs?v=sess2-rm366-lf405-claim1",
 "ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1-lf405-claim1",
 "ui/employee/rm-employee-ui.mjs?v=sess1-lf405-claim1",
 "ui/employee/rm-employee-ui.mjs?v=sess2-lf405-claim1",
 "ui/employee/rm-employee-ui.mjs?v=sess2-rm364-lf405-claim1",
 "ui/live-floor/lf-passage.mjs?v=rm05b-lf382-rm384r2-lf405-claim1",
 "ui/service-rooms/room-manager-host.mjs?v=rm-design-01-raccord2-lf405-claim1",
 "ui/service-rooms/rooms-quick-access.mjs?v=rm-design-01-raccord2-lf405-claim1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1",
 "v3-supabase-booking.js?v=2027.4-minuit3-passage1-rm05c1-rm384r2-lf405-claim1",
 "v3-supabase-booking.js?v=2027.4-minuit3-passage1-rm05c1-rm384r2-lf405-claim1-lfhold1-lfconfirm1-lfmentions1",
 "ui/tables-v2/tables-entry.mjs?v=rmtv1",
 "service-rooms/capacity.mjs",
 "service-rooms/policy.mjs",
 "ui/tables-v2/tables-connect.mjs?v=rmtv1",
 "ui/tables-v2/tables-mount.mjs?v=rmtv1",
 "ui/tables-v2/tables-access.mjs?v=rmtv1",
 "ui/tables-v2/tables-sources.mjs?v=rmtv1",
 "ui/tables-v2/tables-model.mjs?v=rmtv1",
 "ui/tables-v2/tables-view.mjs?v=rmtv1",
 "ui/tables-v2/tables-badges.mjs?v=rmtv1",
 "ui/tables-v2/tables-icons.mjs?v=rmtv1",
 "ui/tables-v2/tables-v2.css?v=rmtv1",
 "supabase-login.js?v=20261128-rmb4-staff-email-rm366-nav1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1",
 "service-v3-shifts.js?v=20261112-weekly1-hours-save1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1",
 "ui/employee/rm-employee-navigation.mjs?v=rm366-nav1",
 "ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1",
 "ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1",
 "ui/employee/rm-employee-session.mjs?v=sess2-rm366",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2",
 "service-v3.js?v=20261116-rm013a1-rmux02.2d-rm05c1-roomsraccord2-lot0fix1-lfdash1",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382-rm384r2-roomsraccord2",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2",
 "ui/service-rooms/room-manager-host.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/rooms-board-flag.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/rooms-quick-access.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/arrival-basis-host.mjs?v=rm-design-01-raccord2-rec1",
 "ui/service-rooms/arrival-basis-host.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/arrival-basis.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/rooms-board.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/rooms-board-model.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/rooms-board.css?v=rm-design-01-raccord2",
 "ui/service-rooms/room-manager.mjs?v=rm-design-01-raccord2",
 "ui/service-rooms/room-manager.css?v=rm-design-01-raccord2",
 "service-snapshot.js?v=2027.4-minuit3-rm05c1-lf382-mentions2",
 "service-sync.js?v=20261108-tables-display-rm05c1-mentions2",
 "supabase-service-bridge.js?v=20261108-tables-display-rm05c1-mentions2",
 "supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2",
 "supabase-service-bridge.js?v=20261109-twins1-rm05c1-mentions2",
 "supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2",
 "supabase-service-bridge.js?v=sync2-rm05c1-mentions2",
 "ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2",

 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4",
 "service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-lf382-rm384r2",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382-rm384r2",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2",
 "rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1-lf382-rm384r2",
 "placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-rec1-lf382-rm384r2",
 "v3-supabase-booking.js?v=2027.4-minuit3-passage1-rm05c1-rm384r2",
 "service-v3-express-simulation.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2",
 "ui/live-floor/lf-passage.mjs?v=rm05b-lf382-rm384r2",
 "ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2",
 "ui/employee/rm-employee-floor.mjs?v=rm384r2",
 "ui/reception/connected.mjs?v=recux2-recsuite1-rm384r4-rm406rec1",
 "ui/reception/connected.mjs?v=recux2-recsuite1-rm384r4",
 "service-rooms/placement-scope.mjs?v=rm384-placement2",
 "service-rooms/placement-projection.mjs?v=rm384-placement2",
 "service-rooms/employee-placement-projection.mjs?v=rm384-placement2",
 "ui/service-rooms/room-manager-host.mjs?v=rm384-host3",
 "ui/service-rooms/room-manager-host.mjs?v=rm-design-01-raccord1",
 "ui/service-rooms/rooms-board-flag.mjs?v=rm-design-01-raccord1",
 "ui/service-rooms/rooms-quick-access.mjs?v=rm-design-01-raccord1",
 "ui/service-rooms/arrival-basis-host.mjs?v=rm-design-01-raccord1",
 "ui/service-rooms/arrival-basis.mjs?v=rm-design-01-raccord1",
 "ui/service-rooms/rooms-board.mjs",
 "ui/service-rooms/rooms-board-model.mjs",
 "ui/service-rooms/rooms-board.css",
 "ui/reception/capacity-gateway.mjs",
 "ui/service-rooms/room-manager.mjs",
 "ui/service-rooms/room-manager.css",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-rec1-lf382",
 "service-snapshot.js?v=2027.4-minuit3-rm05c1-lf382",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-menualias1-lf382",
 "service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382",
 "rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1-lf382",
 "ui/live-floor/lf-final.css?v=rm05b-lf382",
 "ui/live-floor/lf-toolbar.mjs?v=rm05b-lf382-lf454ux1",
 "ui/live-floor/lf-expected-panel.mjs?v=rm05b-lf382",
 "ui/live-floor/lf-passage.mjs?v=rm05b-lf382",
 "ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382",
 "ui/live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382",
 "ui/live-floor/lf-icons.mjs?v=rm05b-lf382",
 "service-v3-dialogs.js?v=20261108-tables-display-cfux1-rm05c1",
 "service-v3-express.css?v=2027.4-ops051-lf11-passage1-passage2-menu1-arr1-menualias1-cfux1",
 "booking-draft.js?v=20261117-rm016-readonly-rm05c1",
 "booking-draft.js?v=20261117-rm016-readonly-rm05c1-lfhold1-lfconfirm1-lfmentions1",
 "placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1",
 "placement-gateway.js?v=2027.4-first-seat-passage1-rm05c1",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1",
 "rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1",
 "rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1",
 "ui/fullscreen-forms/rm-fullscreen-forms.mjs?v=rm05bff1",
 "ui/fullscreen-forms/rm-fullscreen-forms.css?v=rm05bff1",
 "rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1",
 "service-snapshot.js?v=2027.4-minuit3-rm05c1",
 "service-sync.js?v=20261108-tables-display-rm05c1",
 "service-v3-closeout.js?v=20261126-rmux11.1-rm05c1",
 "service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1",
 "service-v3-express-data.mjs?v=2027.4-ops051-passage1-rm05c1",
 "service-v3-express-simulation.mjs?v=2027.4-ops051-passage1-rm05c1",
 "service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1",
 "service-v3-fb-alerts.js?v=20261108-tables-display-rm05c1",
 "service-v3-fb-alerts.js?v=20261116-rm014-rm05c1",
 "service-v3-public-booking.js?v=20261122-rm01513-hotel-icon-rm05c1",
 "service-v3-reservations.js?v=20261108-nav01-back1-rm05c1",
 "service-v3-reservations.js?v=20261120-rm0159-rmux02.1c-rmux02.2d-rm05c1",
 "service-v3-screens.js?v=2027.4-ops051-lf11-rm05c1",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1",
 "service-v3-shared-closure.js?v=20261108-tables-display-rm05c1",
 "service-v3-shared-closure.js?v=20261117-rm012-rm05c1",
 "service-v3.js?v=20261108-rush-icon1-rm05c1",
 "service-v3.js?v=20261116-rm013a1-rmux02.2d-rm05c1",
 "smart-placement-engine.js?v=20261106-preview1-rm05c1",
 "smart-placement-engine.js?v=2027.4-minuit3-passage1-rm05c1",
 "supabase-service-bridge.js?v=20261108-tables-display-rm05c1",
 "supabase-service-bridge.js?v=20261109-supabase119-rm05c1",
 "supabase-service-bridge.js?v=20261109-twins1-rm05c1",
 "supabase-service-bridge.js?v=20261117-rm012-rm05c1",
 "supabase-service-bridge.js?v=sync2-rm05c1",
 "v3-connected-auth.js?v=20261109-mobile-account2-rm05c1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1",
 "v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-rec1",
 "service-v3-screens.js?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-rec1",
 "service-v3-notification-model.js?v=20261116-rm014-swipe1-rec1",
 "reservation-details.js?v=20261108-tables-display",
 "ui/reception/availability-panel.css",
 "ui/reception/availability-panel.mjs",
 "ui/reception/booking-flow.mjs",
 "ui/reception/connected.mjs?v=recux2",
 "ui/reception/engine-adapter.mjs",
 "ui/reception/notifications.mjs",
 "ui/reception/reception-space.mjs",
 "ui/reception/reception-space.mjs?v=rm395-refresh1",
 "ui/reception/reception.css",
 "ui/reception/reservations-view.mjs",
 "ui/reception/server-gateway.mjs",
 "ui/reception/service-slots.mjs",
 "ui/reception/slot-board.mjs",
 "ui/reception/mentions-gateway.mjs",
 "ui/reception/mentions-gateway.mjs?v=lfrecmentions1",
 "ui/reception/capacity-gateway.mjs",
 "ui/employee/rm-employee-manager.mjs?v=emp3-sess2",
 "ui/employee/rm-employee-api.mjs?v=sess2",
 "ui/employee/rm-employee-ui.mjs?v=sess2",
 "ui/employee/rm-employee-session.mjs?v=sess2",
 "ui/employee/rm-employee-manager.css?v=sess2",
 "v3-supabase-booking.js?v=20261108-tables-display-rm05c1",
 "v3-supabase-booking.js?v=2027.4-minuit3-passage1-rm05c1"
].map(path=>ROOT+path);
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(async cache=>{
  await Promise.all((cacheSimulation?[...SHELL,SIMULATION,...LIVE_FLOOR,...DEV_RELEASE_IMPORTS]:SHELL).map(async url=>{const response=await fetch(url,{cache:'reload'});if(!response.ok)throw Error('PWA resource unavailable: '+url);await cache.put(url,response)}));
 }));
 // Deliberately no skipWaiting: installing a version must never reload or take over a draft.
});
self.addEventListener('activate',event=>{
 event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async clients=>{
  // Existing tabs retain their versioned resources. Cleanup only when no window depends on them.
  if(!clients.length){const keys=await caches.keys();await Promise.all(keys.filter(key=>key.startsWith('restomanager-shell-')&&key!==CACHE).map(key=>caches.delete(key)))}
 }));
});
async function checkClients(){
 const clients=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(client=>{const path=new URL(client.url).pathname;return path.startsWith(ROOT)&&!isPublicPortal(path)});
 const answers=await Promise.all(clients.map(client=>new Promise(resolve=>{
  const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();resolve(false)},2200);
  channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();const state=event.data;resolve(state?.type==='RESTO_UPDATE_STATE'&&!state.dirty&&!state.busy)};
  client.postMessage({type:'RESTO_UPDATE_CHECK'},[channel.port2]);
 })));
 return answers.every(Boolean);
}
self.addEventListener('message',event=>{
 if(!['RESTO_CAN_UPDATE','RESTO_APPLY_UPDATE'].includes(event.data?.type)||!event.ports[0])return;
 event.waitUntil((async()=>{
  const ok=await checkClients();
  if(ok&&event.data.type==='RESTO_APPLY_UPDATE')await self.skipWaiting();
  event.ports[0].postMessage({ok,message:ok?'':'Une autre fenêtre contient une saisie ou ne répond pas.'});
 })());
});
// The independent public demo must never receive the authenticated shell as offline fallback.
function isPublicPortal(path){return path===ROOT+'reservation'||path.startsWith(ROOT+'reservation/')}
self.addEventListener('fetch',event=>{
 const request=event.request;if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin||!url.pathname.startsWith(ROOT)||isPublicPortal(url.pathname))return;
 if(url.pathname===ROOT+'employee-station.html')return;
 if((url.pathname===SIMULATION||LIVE_FLOOR.includes(url.pathname))&&!cacheSimulation)return;
 if(url.pathname.endsWith('/app-release.json')||url.searchParams.has('release-check')||url.searchParams.has('check'))return;
 if(request.mode!=='navigate'&&!/\.(?:m?js|css|svg|png|webmanifest|json)$/.test(url.pathname))return;
 event.respondWith(fetch(request).then(response=>{
  if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(request,copy)))}return response;
 }).catch(async()=>{
  const shell={cacheName:CACHE};
  const exact=await caches.match(request,shell)||await caches.match(request);
  if(/(?:-lf382|-rm384r[234]|-mentions2|^rm384r2|^rm384-placement2|^rm384-host3|-roomsraccord2|-rm406rec1|^rm-design-01-raccord2-rec1|^rm-design-01-raccord[12]|-rm366-(?:nav1|return1|lock1)|^rm366-nav1|^sess2-rm366|-hours-save1|(?:^|-)lf405-claim1|(?:^|-)lf366-policy1|-lot0fix1|-lfdash1|-lfcontrast1|-lfhold1|-lfconfirm1|(?:^|-)paxmotion1|^rmac3|^rmac4|^rmac5|^rmac6|-lfmobile1|-lfmentions1|^rmtv1(?:-lfreturn2)?|(?:^|-)lf414desk4|(?:^|-)lf414desk3|-lf411|(?:^|-)lfrecfix1|-lfdeskguide1|(?:^|-)lf391desk2|(?:^|-)lf391desk3|(?:^|-)lf391desk1|(?:^|-)lf414desk5|-lf454ux1|(?:^|-)lfexpressfocus1|(?:^|-)lfrecdoc1|(?:^|-)lfrecmentions1|(?:^|-)lf366resp1)$/.test(url.searchParams.get('v')||''))return exact||Response.error();
  return exact||await caches.match(url.pathname,shell)||await caches.match(url.pathname)
   ||(request.mode==='navigate'?await caches.match(ROOT+'v3-connected.html',shell)||await caches.match(ROOT+'v3-connected.html'):null)
   ||Response.error();
 }));
});
