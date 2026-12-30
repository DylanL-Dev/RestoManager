// LF414 — rangs attribués pour le service en cours. Lecture seule, même table et mêmes droits que Live Floor.
//
// Seule une attribution enregistrée POUR CE SERVICE est affichée. Rangs désactivés, non attribués ou
// illisibles : aucune mention de rang, et l'écran fonctionne pareil. Le rang ne limite pas le Responsable.
import { serviceFrame } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import { managerAccess } from './tables-access.mjs?v=rmtv1';

const COLOR = /^#[0-9a-f]{6}$/i, EVERY = 60_000;
const query = async (restaurant, day, key) => {
  const { supabase } = await import('../../supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1');
  const { data, error } = await supabase.from('live_floor_service_ranks').select('revision,sections').eq('restaurant_id', restaurant).eq('service_day', day).eq('service_key', key).maybeSingle();
  if (error) throw error;
  return data;
};

/** Table (identifiant du catalogue) → rang. Toute forme inattendue donne « aucun rang ». */
export function ranksByTable(row) {
  const found = new Map();
  if (!Array.isArray(row?.sections)) return found;
  for (const s of row.sections) if (typeof s?.name === 'string' && s.name.trim() && Array.isArray(s.tables)) for (const id of s.tables) found.set(String(id), Object.freeze({ name: s.name.trim(), color: COLOR.test(s.color ?? '') ? s.color : null }));
  return found;
}

export function createDeskRanks(source, onChange, read = query) {
  let address = '', at = -Infinity, ranks = new Map(), generation = 0;
  function refresh() {
    const context = source.RestoNotificationContext, owner = managerAccess(source), frame = owner.kind === 'manager' && source.ReservationEngine ? serviceFrame(source.ReservationEngine, Date.now()) : null;
    const wanted = frame?.key ? JSON.stringify([owner.key, frame.day, frame.key]) : '';
    if (wanted !== address) { address = wanted; at = -Infinity; ranks = new Map(); }
    if (!wanted || source.navigator.onLine === false || source.performance.now() - at < EVERY) return;
    at = source.performance.now(); const mine = ++generation;
    void read(context.restaurantId, frame.day, frame.key).then(ranksByTable, () => new Map()).then(next => { if (mine === generation && wanted === address) { ranks = next; onChange(); } });
  }
  return Object.freeze({ refresh, of: id => ranks.get(String(id)) ?? null, close() { generation++; ranks = new Map(); address = ''; } });
}
