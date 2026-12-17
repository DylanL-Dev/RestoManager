// RM-RELEASE-05-EMPLOYEE-UX — fixtures entièrement fictives (aucune donnée réelle, aucun réseau).
// Les objets `rights.*` imitent la forme d'une réponse serveur ; ils ne sont pas un contrat
// validé (voir docs/ui-library/employee-ux.md, « Contrat attendu »).
export const profiles = [
  {id: 'emp-lea', displayName: 'Léa Exemple', roleLabel: 'Serveur·se', rankName: 'Léa', rankColor: '#e9b872'},
  {id: 'emp-hugo', displayName: 'Hugo Démo', roleLabel: 'Serveur·se', rankName: 'Hugo', rankColor: '#9cc8b6'},
  {id: 'emp-resp', displayName: 'Sam Fictif', roleLabel: 'Responsable de salle', rankName: '', rankColor: '#c4dfcf'},
  {id: 'emp-acc', displayName: 'Noa Test', roleLabel: 'Accueil restaurant', rankName: '', rankColor: '#a4e3bf'},
  {id: 'emp-rec', displayName: 'Réception', roleLabel: 'Réception hôtel', rankName: '', rankColor: '#cdd6f4'}
];

export const rights = {
  server: {employeeId: 'emp-lea', displayName: 'Léa', roleLabel: 'Serveur·se', rank: {id: 'rank-l', name: 'Léa', color: '#e9b872'},
    scopes: ['mine', 'all'], defaultScope: 'mine', can: {accompany: true, install: true, walkIn: true, editLayout: false}},
  manager: {employeeId: 'emp-resp', displayName: 'Sam', roleLabel: 'Responsable de salle', rank: null,
    scopes: ['all'], can: {accompany: true, install: true, walkIn: true, editLayout: true}},
  host: {employeeId: 'emp-acc', displayName: 'Noa', roleLabel: 'Accueil restaurant', scopes: ['all'],
    can: {accompany: true, install: true, walkIn: true}},
  reception: {employeeId: 'emp-rec', displayName: 'Réception', roleLabel: 'Réception hôtel', scopes: ['all'], can: {}}
};

export const arrivals = [
  {id: 'a1', name: 'Famille Exemple', pax: 4, time: '20:00', origin: 'ext', state: 'arrived', rankIds: ['rank-l'], note: 'Chaise haute',
    proposals: [{tableId: 't9', label: 'T9', detail: '4 places · Salle Jardin'}, {tableId: 't14', label: 'T14', detail: '4 places · Véranda'}]},
  {id: 'a2', name: 'Client test', room: '501', pax: 2, time: '20:15', origin: 'hotel', state: 'arrived', rankIds: ['rank-l'], allergy: 'Fruits à coque',
    proposals: [{tableId: 't3', label: 'T3', detail: '2 places'}, {tableId: 't5', label: 'T5', detail: '2 places'}]},
  {id: 'a3', name: 'Client démo', room: '312', pax: 2, time: '20:15', origin: 'hotel', state: 'arrived', rankIds: ['rank-h'],
    claimedBy: 'Hugo', claimPost: 'Accueil · tablette 2', proposals: [{tableId: 't13', label: 'T13'}]},
  {id: 'a4', name: 'M. Démo', pax: 3, time: '20:30', origin: 'ext', state: 'expected', rankIds: ['rank-h'],
    proposals: [{tableId: 't7', label: 'T7', detail: '4 places'}, {tableId: 't13', label: 'T13', detail: '2+1 places'}]},
  {id: 'a5', name: 'Groupe Fictif', pax: 8, time: '20:30', origin: 'ext', state: 'arrived', rankIds: [], proposals: [], next: 'T10 + T11 vers 21:10'}
];
