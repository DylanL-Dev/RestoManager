/* Page autonome : aucun client Supabase, aucune session. `?metier=server` ouvre directement un parcours. */
import {mountLearning} from './lf-learning.mjs';
const metier = new URLSearchParams(location.search).get('metier'), model = window.RestoLearning;
let storage = null; try { storage = window.localStorage; } catch { /* navigation privée : progression non conservée */ }
const brand = text => String(text).replaceAll('RestoManager', 'LiveFloor');
window.LiveFloorLearning = mountLearning(document.getElementById('learning'), {
  scope: 'page-autonome', storage, faq: (model?.faq ?? []).map(f => ({...f, title: brand(f.title), text: brand(f.text)})), lexicon: (model?.lexicon ?? []).map(([w, m]) => [w, brand(m)])
});
if (metier) window.LiveFloorLearning.open(metier);
