// Pure Housie rules: no sockets, no timers.
import { randomInt } from 'node:crypto';

export const PRIZES = [
  { id: 'early5', label: 'Early Five', share: 10 },
  { id: 'corners', label: 'Four Corners', share: 10 },
  { id: 'top', label: 'Top Line', share: 10 },
  { id: 'middle', label: 'Middle Line', share: 10 },
  { id: 'bottom', label: 'Bottom Line', share: 10 },
  { id: 'full', label: '1st Full House', share: 30 },
  { id: 'full2', label: '2nd Full House', share: 20 },
];

// Whole coins only. 1st Full House takes whatever rounding leaves, so the total always equals the pool.
export function prizeAmounts(pool) {
  const amounts = Object.fromEntries(PRIZES.map((p) => [p.id, Math.floor((pool * p.share) / 100)]));
  const used = Object.values(amounts).reduce((a, b) => a + b, 0);
  amounts.full += pool - used;
  return amounts;
}

// Equal shares; leftover coins go one each to the earliest in the list.
export function splitEvenly(amount, ids) {
  const base = Math.floor(amount / ids.length);
  const extra = amount % ids.length;
  return ids.map((id, i) => [id, base + (i < extra ? 1 : 0)]);
}

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newDraw = () => shuffle(Array.from({ length: 90 }, (_, i) => i + 1));

// A ticket is 3 rows x 9 columns with 15 numbers: 5 per row, 1 to 3 per column.
// Any number from 1 to 90 can land in any cell; nothing is sorted.
export function makeTicket() {
  const counts = Array(9).fill(1);
  for (let extra = 6; extra > 0; ) {
    const c = randomInt(9);
    if (counts[c] < 3) {
      counts[c]++;
      extra--;
    }
  }

  const ticket = Array.from({ length: 3 }, () => Array(9).fill(null));
  const numbers = newDraw().slice(0, 15);
  const space = [5, 5, 5];
  // Fullest columns first, always into the emptiest rows, so every row ends at 5.
  const columns = shuffle([...Array(9).keys()]).sort((a, b) => counts[b] - counts[a]);
  for (const c of columns) {
    const rows = shuffle([0, 1, 2])
      .sort((a, b) => space[b] - space[a])
      .slice(0, counts[c]);
    for (const r of rows) {
      ticket[r][c] = numbers.pop();
      space[r]--;
    }
  }
  return ticket;
}

const rowNumbers = (ticket, r) => ticket[r].filter((n) => n !== null);

// `marks` is a Set holding only numbers that were really called.
export function ticketWins(ticket, prizeId, marks) {
  const all = (nums) => nums.every((n) => marks.has(n));
  const top = rowNumbers(ticket, 0);
  const middle = rowNumbers(ticket, 1);
  const bottom = rowNumbers(ticket, 2);
  switch (prizeId) {
    case 'early5':
      return [...top, ...middle, ...bottom].filter((n) => marks.has(n)).length >= 5;
    case 'corners':
      return all([top[0], top[4], bottom[0], bottom[4]]);
    case 'top':
      return all(top);
    case 'middle':
      return all(middle);
    case 'bottom':
      return all(bottom);
    case 'full':
    case 'full2':
      return all([...top, ...middle, ...bottom]);
    default:
      return false;
  }
}
