// RM-TABLES-UX — raccord au poste employé (PIN). Chargé seulement si employee-station.html porte
// <meta name="rm-employee-tables-v2" content="on">. Même cycle de vie que le plan Live Floor du poste :
// ouvert à la demande hors de #employeeRoot, détruit par le poste avant tout changement de session, de
// portée ou de racine. Les droits, la fraîcheur et les gestes restent ceux du poste ; rien n'est écrit ici.
import { loadTablesStyles } from './tables-entry.mjs?v=rmtv1';
import { mountEmployeeTables } from './tables-mount.mjs?v=rmtv1';

export async function createStationTables(source, { root, session, decodeDetails, actions, exit }) {
  const doc = source.document;
  await loadTablesStyles(doc);
  let screen = null, panel = null;
  function close() {
    const current = screen, node = panel; screen = panel = null;
    try { current?.destroy(); } finally { if (node) { node.remove(); root.hidden = false; } }
  }
  return Object.freeze({
    close,
    get mounted() { return screen !== null; },
    /** false : preuve insuffisante, l'interface du poste reste en place. */
    open() {
      if (screen) return true;
      if (typeof session()?.generation !== 'string') return false; // sans identité de session, jamais monté
      const node = panel = doc.createElement('main');
      node.className = 'rmtv-station'; node.setAttribute('aria-label', 'Tables');
      node.innerHTML = '<p class="rmtv-act"><button type="button" class="rmtv-btn">Retour au service</button></p>';
      doc.body.append(node);
      screen = mountEmployeeTables(source, { enabled: true, container: node, session, decodeDetails, actions, events: ['restomanager:employee-snapshot'], onFallback: () => { close(); exit(); } });
      if (!screen) { close(); return false; }
      root.hidden = true;
      const back = node.querySelector('.rmtv-act button');
      node.prepend(back.parentElement);
      back.addEventListener('click', () => { close(); exit(); });
      back.focus({ preventScroll: true });
      return true;
    },
  });
}
