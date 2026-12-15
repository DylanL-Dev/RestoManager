export function rankAddress(frame) {
  return ['lunch','dinner'].includes(frame?.key) && /^\d{4}-\d{2}-\d{2}$/.test(frame.day)
    ? [frame.day,frame.key] : null;
}
export function editableServiceRanks(row, defaults, tables) {
  const valid = new Set(tables.map(t => t.id));
  return (row?.sections ?? defaults ?? []).map(section => ({
    ...section, tables:section.tables.filter(id => valid.has(id))
  }));
}
export function assignServiceTable(sections, table, rank) {
  return sections.map(section => ({...section, tables:[
    ...section.tables.filter(id => id !== table), ...(section.id === rank ? [table] : [])
  ]}));
}
