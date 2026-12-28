function serviceReady() {
  return REAL && live() && snapshot?.fresh && bridge.serviceActions();
}

function openService(record, tables = []) {
  const row = record && snapshot?.reservations.find(r => String(r.id) === record.rid);
  if (!serviceReady() || (record && !row) || !bridge.service({
    revision:snapshot.revision, reservationId:record?.rid, status:row?.status,
    tables:tables.map(({tableId,num}) => ({id:tableId,number:num}))
  }, {table:tables[0]?.id, record:record?.id, passage:!record&&!tables.length})) {
    toast('Action indisponible. Vérifiez la synchronisation et le service affiché.', null, true);
  }
}

function serviceTableActions(table, status) {
  if (!serviceReady() || table.num == null || status.proj) return '';
  if (status.r && (status.k === 'seated' || status.k === 'over')) {
    return '<div class="acts"><button class="btn main" type="button" data-service="record">Gérer l’installation</button></div>';
  }
  const booking = status.r && status.r.inService
    ? '<button class="btn main" type="button" data-service="record">Placer la réservation</button>' : '';
  const passage = bridge.employee
    ? employeeWalkinAvailable(table,status) ? '<button class="btn" type="button" data-service="employee-walkin">Passage sans réservation</button>' : ''
    : ['free','booked','late'].includes(status.k) && SV.key && NOW >= SV.s && NOW <= SV.e
      ? '<button class="btn" type="button" data-service="passage">Passage</button>' : '';
  return booking || passage ? `<div class="acts">${booking}${passage}</div>` : '';
}

function employeeWalkinAvailable(table,status) {
  return !status.r && status.k==='free' && snapshot?.rights?.can?.walkinExterior===true &&
    snapshot.roomPlacement?.permitsNew([table.num])===true && bridge.employeeWalkin;
}

$('#pop').addEventListener('click', e => {
  const action = e.target.closest('[data-service]');
  if (!action || !serviceReady()) return;
  e.stopImmediatePropagation();
  const table = TABLES(S).find(t => t.id === sel);
  if (!table) return;
  if (action.dataset.service === 'employee-walkin') {
    if (employeeWalkinAvailable(table,state(table))) bridge.employeeWalkin(table.tableId);
  } else if (action.dataset.service === 'passage') openService(null, [table]);
  else {
    const row = state(table).r;
    if (row) openService(row, row.status === 'seated' || row.table?.length > 1 ? [] : [table]);
  }
});
function realPassageAction() {
  return !bridge.employee && serviceReady() && SV.key && NOW >= SV.s && NOW <= SV.e
    ? `<button class="btn" type="button" data-service-passage>${I(IC.walk)}Passage sans réservation</button>` : '';
}
$('#side').addEventListener('click', e => {
  if (e.target.closest('[data-service-passage]')) openService(null);
});
$('#arrival').addEventListener('click', e => {
  if (place && e.target.closest('[data-service-booking]')) openService(place);
});

function focusService({table, record, passage}) {
  const item = [...root.querySelectorAll('.tb[data-id]')].find(node => node.dataset.id === table) ??
    [...root.querySelectorAll('[data-g]')].find(node => node.dataset.g === record) ??
    (passage ? $('[data-service-passage]') : null);
  (item ?? (planFull ? fullExit : $(phoneMenuQuery.matches ? '#meBtn' : '#srcBtn'))).focus({preventScroll:true});
}
