export const PARTICIPANTS = [
  { id: 'ana', name: 'Ana' }, { id: 'luis', name: 'Luis' },
  { id: 'sofia', name: 'Sofía' }, { id: 'diego', name: 'Diego' },
  { id: 'carmen', name: 'Carmen' }, { id: 'mateo', name: 'Mateo' },
  { id: 'nellvis', name: 'Nellvis' }, { id: 'pedro', name: 'Pedro' },
];

// A draw already saved for six people stays immutable. Extend it with
// the two newcomers only when neither was assigned in that saved draw.
export function recipientInDraw(assignments, id) {
  if (!assignments) return null;
  if (Object.hasOwn(assignments, id)) return assignments[id];
  if (id !== 'nellvis' && id !== 'pedro') return null;
  const used = Object.values(assignments);
  if (Object.hasOwn(assignments, 'nellvis') || Object.hasOwn(assignments, 'pedro') ||
      used.includes('nellvis') || used.includes('pedro')) return null;
  return id === 'nellvis' ? 'pedro' : 'nellvis';
}
