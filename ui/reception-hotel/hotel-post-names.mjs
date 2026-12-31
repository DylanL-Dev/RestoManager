// LF366 — homonymes : même nom à la casse, aux accents et à la ponctuation près. Partagé par le poste et la gestion.
export const nameKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
/** Libellé affiché par identifiant. Un homonyme porte un repère court, identique sur le poste et chez le Responsable. */
export function distinctLabels(people) {
  return new Map(people.map(person => {
    const twins = people.filter(other => other.id !== person.id && nameKey(other.label) === nameKey(person.label));
    const mark = twins.some(other => other.id.slice(-4) === person.id.slice(-4)) ? person.id : person.id.slice(-4);
    return [person.id, twins.length ? `${person.label} (repère ${mark.toUpperCase()})` : person.label];
  }));
}
