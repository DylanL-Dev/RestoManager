/* RestoManager · écran de démarrage LiveFloor (v3, RM-DESIGN-01)
   À charger SANS defer, juste après <div id="integrationLoading">.
   - ajoute le logo (le nom écrit reste lu par les lecteurs d'écran), la barre indéterminée et un message si l'attente se prolonge ;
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

  // Logo officiel, version empilée pour fond sombre (kit LiveFloor du 29/12/2026). Tracés exacts, dans la page : rien à télécharger.
  const mark = make('div', 'rm-boot-mark');
  mark.setAttribute('aria-hidden', 'true');
  const shape = (tag, attributes) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v); return n; };
  const svg = shape('svg', { viewBox: '0 32 505 284' });
  const symbol = shape('g', { transform: 'translate(124.5)' });
  symbol.append(
    shape('path', { class: 'rm-boot-seat', d: 'M46 32H78A14 14 0 0 1 92 46V88A76 76 0 0 0 168 164H210A14 14 0 0 1 224 178V210A14 14 0 0 1 210 224H104A72 72 0 0 1 32 152V46A14 14 0 0 1 46 32z' }),
    shape('circle', { class: 'rm-boot-table', cx: 168, cy: 88, r: 56 }),
  );
  svg.append(symbol, shape('path', { class: 'rm-boot-word', d: 'M53.61 256V307.32L46.35 300.15H90.11V314.5H37.46V256ZM94.46 269.26 102.49 270.82 110.45 269.26V314.5H94.46ZM102.42 265.59Q98.28 265.59 95.71 263.53Q93.13 261.46 93.13 257.87Q93.13 254.36 95.71 252.26Q98.28 250.15 102.42 250.15Q106.71 250.15 109.24 252.26Q111.78 254.36 111.78 257.87Q111.78 261.46 109.24 263.53Q106.71 265.59 102.42 265.59ZM146.23 306.93 140.77 306.86 156.22 269.96H173.22L152.4 314.5H134.22L113.4 269.96H131.02ZM202.3 315.75Q194.19 315.75 187.83 312.78Q181.47 309.82 177.81 304.48Q174.14 299.13 174.14 292.04Q174.14 285.09 177.65 279.83Q181.16 274.56 187.28 271.6Q193.41 268.64 201.13 268.64Q209.16 268.64 214.82 272.11Q220.47 275.58 223.55 281.9Q226.63 288.21 226.63 296.79H187.01V287.2H217.66L212.44 290.55Q212.13 287.12 210.72 284.74Q209.32 282.36 207.02 281.12Q204.72 279.87 201.52 279.87Q198.01 279.87 195.51 281.27Q193.02 282.68 191.61 285.13Q190.21 287.59 190.21 290.87Q190.21 295.08 192.12 298Q194.03 300.93 197.74 302.49Q201.44 304.05 206.82 304.05Q211.74 304.05 216.61 302.76Q221.49 301.47 225.46 299.13V309.27Q220.86 312.39 214.97 314.07Q209.08 315.75 202.3 315.75ZM240.89 279.95H283.32V293.6H240.89ZM284.8 256V269.65H241.44L249.16 261.93V314.5H233.01V256ZM290.56 254.44H306.55V314.5H290.56ZM340.3 315.75Q331.72 315.75 325.33 312.82Q318.93 309.9 315.34 304.56Q311.76 299.21 311.76 292.27Q311.76 285.17 315.34 279.87Q318.93 274.56 325.33 271.6Q331.72 268.64 340.3 268.64Q348.81 268.64 355.24 271.6Q361.68 274.56 365.26 279.87Q368.85 285.17 368.85 292.27Q368.85 299.21 365.26 304.56Q361.68 309.9 355.24 312.82Q348.81 315.75 340.3 315.75ZM340.3 303.97Q344.2 303.97 346.97 302.57Q349.74 301.16 351.22 298.51Q352.71 295.86 352.71 292.27Q352.71 288.53 351.22 285.91Q349.74 283.3 346.97 281.9Q344.2 280.49 340.3 280.49Q336.4 280.49 333.6 281.9Q330.79 283.3 329.31 285.91Q327.82 288.53 327.82 292.19Q327.82 295.86 329.31 298.51Q330.79 301.16 333.6 302.57Q336.4 303.97 340.3 303.97ZM400.58 315.75Q392 315.75 385.6 312.82Q379.21 309.9 375.62 304.56Q372.03 299.21 372.03 292.27Q372.03 285.17 375.62 279.87Q379.21 274.56 385.6 271.6Q392 268.64 400.58 268.64Q409.08 268.64 415.52 271.6Q421.95 274.56 425.54 279.87Q429.13 285.17 429.13 292.27Q429.13 299.21 425.54 304.56Q421.95 309.9 415.52 312.82Q409.08 315.75 400.58 315.75ZM400.58 303.97Q404.48 303.97 407.25 302.57Q410.02 301.16 411.5 298.51Q412.98 295.86 412.98 292.27Q412.98 288.53 411.5 285.91Q410.02 283.3 407.25 281.9Q404.48 280.49 400.58 280.49Q396.68 280.49 393.87 281.9Q391.06 283.3 389.58 285.91Q388.1 288.53 388.1 292.19Q388.1 295.86 389.58 298.51Q391.06 301.16 393.87 302.57Q396.68 303.97 400.58 303.97ZM432.23 269.96H448.45L451.11 285.87V314.5H435.19V284.94ZM472.01 269.26V282.83Q469.67 282.36 467.6 282.17Q465.54 281.97 463.82 281.97Q460.39 281.97 457.5 283.34Q454.62 284.7 452.86 287.82Q451.11 290.94 451.11 296.17L448.06 292.43Q448.69 287.59 449.94 283.34Q451.18 279.09 453.33 275.77Q455.47 272.46 458.67 270.55Q461.87 268.64 466.47 268.64Q467.8 268.64 469.2 268.79Q470.61 268.95 472.01 269.26Z' }));
  mark.append(svg);
  el.prepend(mark);

  const bar = make('div', 'rm-boot-bar');
  bar.setAttribute('aria-hidden', 'true');
  const help = make('div', 'rm-boot-help');
  const slow = make('p', 'rm-boot-slow');
  const retry = make('button', 'rm-boot-retry', 'Actualiser');
  retry.type = 'button';
  retry.hidden = true;
  retry.addEventListener('click', () => location.reload());
  help.append(slow, retry);
  const status = el.querySelector('p');
  (status || el.querySelector('strong') || mark).after(bar, help);

  /* Attente : rassurer d'abord. « Actualiser » n'apparaît que sur un problème réel, ou après WAIT.stuck sans aucune
     réponse récente. Tant que des réponses arrivent, on attend encore, jusqu'à WAIT.limit. */
  const WAIT = { soon: 8000, long: 20000, stuck: 45000, limit: 90000, answer: 15000 };
  const started = Date.now();
  let step = status?.textContent ?? '', ready = false, failed = false, answered = started, wait = '', timer = 0;
  const set = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
  const paint = () => {
    const offline = navigator.onLine === false;
    el.dataset.state = failed ? 'error' : offline ? 'offline' : 'pending';
    el.dataset.wait = wait;
    if (failed || offline) {
      set(status, offline ? 'Appareil hors ligne. Vérifiez la connexion Internet.' : 'LiveFloor n’a pas pu se charger.');
      set(slow, !failed ? 'Dès le retour du réseau, le chargement reprend s’il le peut.' : offline ? '' : 'Vérifiez la connexion, puis actualisez. Si le problème continue, prévenez votre responsable.');
    } else {
      set(status, step);
      set(slow, wait === 'stuck' ? 'L’attente est inhabituelle, sans erreur signalée. Vous pouvez patienter ou actualiser. Si cela se répète, prévenez votre responsable.'
        : wait === 'long' ? 'Le chargement continue. Il prend plus de temps que d’habitude, vous n’avez rien à faire.'
        : wait === 'soon' ? (ready ? 'Préparation de votre espace…' : 'Encore quelques secondes…') : '');
    }
    retry.hidden = !(failed || !offline && wait === 'stuck');
  };
  const tick = () => {
    const now = Date.now(), spent = now - started;
    const quiet = spent >= WAIT.stuck && (now - answered >= WAIT.answer || spent >= WAIT.limit);
    wait = quiet ? 'stuck' : spent >= WAIT.long ? 'long' : spent >= WAIT.soon ? 'soon' : '';
    paint();
    const next = spent < WAIT.soon ? WAIT.soon - spent : spent < WAIT.long ? WAIT.long - spent : spent < WAIT.stuck ? WAIT.stuck - spent : 5000;
    if (!quiet) timer = setTimeout(tick, next);
  };
  const verified = () => {
    const role = window.RestoNotificationContext?.role;
    if (!role) return;
    ready = true;
    step = role === 'reception' ? 'Session vérifiée. Ouverture de l’espace Réception…' : 'Session vérifiée. Ouverture de l’espace Restaurant…';
    paint();
  };
  // Sans ce fichier, rien ne peut ni valider la session ni retirer l'écran : l'attente serait sans fin.
  const broken = event => {
    if (event.target?.tagName !== 'SCRIPT' || !/\/v3-connected-auth\.js(?:\?|$)/.test(event.target.src)) return;
    failed = true;
    paint();
  };
  // Compte seulement l'arrivée d'une réponse ; ni adresse ni contenu ne sont lus.
  let answers = null;
  try { answers = new PerformanceObserver(() => { answered = Date.now(); }); answers.observe({ type: 'resource' }); } catch { answers = null; }
  window.addEventListener('restomanager:notification-context', verified);
  window.addEventListener('offline', paint);
  window.addEventListener('online', paint);
  window.addEventListener('error', broken, true);
  tick();

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mo = new MutationObserver(() => {
    if (el.isConnected) return;
    mo.disconnect();
    clearTimeout(timer);
    answers?.disconnect();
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
