/* RestoManager · écran de démarrage LiveFloor (v2, RM-DESIGN-01)
   À charger SANS defer, juste après <div id="integrationLoading">.
   - ajoute le logo dessiné, la barre indéterminée et l'aide affichée si l'attente se prolonge ;
   - reflète trois états déjà exposés par la page : session vérifiée (restomanager:notification-context),
     appareil hors ligne, fichier de l'application impossible à charger ;
   - quand l'app retire l'écran (v3-connected-auth.js : .remove()), une copie s'efface en fondu.
   Ne vérifie aucune session et ne choisit jamais quand l'écran disparaît. Aucune donnée lue ni envoyée. */
(() => {
  const el = document.getElementById('integrationLoading');
  if (!el || el.dataset.rmBoot) return;
  el.dataset.rmBoot = '1';
  // Seul le texte qui change est annoncé, pas tout l'écran à chaque étape.
  el.setAttribute('aria-atomic', 'false');
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; };

  // Toque de l'en-tête LiveFloor (asset/img/restomanager-chef-white.svg), tracée ici pour ne rien télécharger.
  const mark = make('div', 'rm-boot-mark');
  mark.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  for (const [d, len] of [['M6 13.87A4 4 0 0 1 6.38 6a6 6 0 0 1 11.24 0A4 4 0 0 1 18 13.87V21H6Z', 62], ['M6 17h12', 12]]) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.style.setProperty('--len', len);
    svg.append(p);
  }
  mark.append(svg);
  el.prepend(mark);

  const bar = make('div', 'rm-boot-bar');
  bar.setAttribute('aria-hidden', 'true');
  const help = make('div', 'rm-boot-help');
  const slow = make('p', 'rm-boot-slow', 'La connexion prend plus de temps que prévu…');
  const retry = make('button', 'rm-boot-retry', 'Actualiser');
  retry.type = 'button';
  retry.addEventListener('click', () => location.reload());
  help.append(slow, retry);
  const status = el.querySelector('p');
  (status || el.querySelector('strong') || mark).after(bar, help);

  let step = status?.textContent ?? '', failed = false;
  const say = text => { if (status && status.textContent !== text) status.textContent = text; };
  const paint = () => {
    const offline = !failed && navigator.onLine === false;
    el.dataset.state = failed ? 'error' : offline ? 'offline' : 'pending';
    say(failed ? 'LiveFloor n’a pas pu se charger. Vérifiez la connexion, puis actualisez.' : offline ? 'Appareil hors ligne. Vérifiez la connexion Internet.' : step);
  };
  const verified = () => {
    const role = window.RestoNotificationContext?.role;
    if (!role) return;
    step = role === 'reception' ? 'Session vérifiée. Ouverture de l’espace Réception…' : 'Session vérifiée. Ouverture de l’espace Restaurant…';
    paint();
  };
  // Sans ce fichier, rien ne peut ni valider la session ni retirer l'écran : l'attente serait sans fin.
  const broken = event => {
    if (event.target?.tagName !== 'SCRIPT' || !/\/v3-connected-auth\.js(?:\?|$)/.test(event.target.src)) return;
    failed = true;
    paint();
  };
  window.addEventListener('restomanager:notification-context', verified);
  window.addEventListener('offline', paint);
  window.addEventListener('online', paint);
  window.addEventListener('error', broken, true);
  paint();

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mo = new MutationObserver(() => {
    if (el.isConnected) return;
    mo.disconnect();
    window.removeEventListener('restomanager:notification-context', verified);
    window.removeEventListener('offline', paint);
    window.removeEventListener('online', paint);
    window.removeEventListener('error', broken, true);
    const ghost = el.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.removeAttribute('role');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.querySelector('.rm-boot-help')?.remove();
    ghost.className = 'rm-boot-exit';
    document.body.append(ghost);
    const done = () => ghost.remove();
    ghost.addEventListener('animationend', e => { if (e.target === ghost) done(); });
    setTimeout(done, reduce ? 200 : 400);
  });
  mo.observe(el.parentNode || document.body, { childList: true });
})();
