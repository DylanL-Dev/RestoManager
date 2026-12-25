// RM-DESIGN-01-ROOMS-RACCORD — fallback flag. The new Gestion → Salles cards are
// mounted by default (inside the already approved #384 DEV gate). The historical
// separate « Salles du service » category stays available as a fallback until the
// equivalence recette is approved: append ?salles=historique to the URL, or set
// localStorage 'restomanager.rooms.board' = 'historique' on a DEV post. Neither
// switch grants any right: the fb_admin gate and the #395 contract are unchanged.
export const RM_ROOMS_BOARD_DEFAULT = true;
const LEGACY = 'historique';

export function roomsBoardEnabled(source = globalThis) {
 if (RM_ROOMS_BOARD_DEFAULT !== true) return false;
 try { if (new URL(source.location?.href ?? '').searchParams.get('salles') === LEGACY) return false; } catch { /* no URL: default */ }
 try { if (source.localStorage?.getItem('restomanager.rooms.board') === LEGACY) return false; } catch { /* storage refused: default */ }
 return true;
}
