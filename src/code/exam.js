// What models are tested with. The coding tasks are small projects with a check the model never sees, in JavaScript,
// because Node is there on every Mac that runs this. The pictures are drawn by pictures/draw.swift, so what is on them is known.

const own = (name) => ({ 'package.json': `{\n  "name": "${name}",\n  "type": "module"\n}\n` });
export const TASKS = [
  { name: 'Fix a small bug', ask: 'Removing something that is not in the basket deletes the last item. Fix it.',
    files: { ...own('shop'), 'basket.js': `export function addItem(items, item) {
  items.push(item);
  return items;
}

export function removeItem(items, name) {
  const at = items.findIndex((i) => i.name === name);
  items.splice(at, 1);
  return items;
}

export function total(items) {
  return items.reduce((sum, i) => sum + i.price * i.count, 0);
}
` },
    check: `const { removeItem, total } = await get('basket.js'), all = () => [{ name: 'tea', price: 3, count: 2 }, { name: 'jam', price: 4, count: 1 }, { name: 'rice', price: 2, count: 1 }], names = (l) => l.map((i) => i.name);
same(names(removeItem(all(), 'milk')), ['tea', 'jam', 'rice']); same(names(removeItem(all(), 'jam')), ['tea', 'rice']); same(names(removeItem(all(), 'tea')), ['jam', 'rice']); same(removeItem([], 'x'), []); same(total(all()), 12);` },

  { name: 'Find the cause', ask: 'The invoice for a stay from 2024-02-28 to 2024-03-02 says 2 nights. It should say 3. Find out why and fix it.',
    files: { ...own('hotel'), 'invoice.js': `import { nightsOf } from './stay.js';
import { euros } from './money.js';

export function invoice(stay) {
  const nights = nightsOf(stay);
  return \`\${stay.guest}: \${nights} \${nights === 1 ? 'night' : 'nights'}, \${euros(nights * stay.price)}\`;
}
`, 'stay.js': `import { daysBetween } from './dates.js';

export function nightsOf(stay) {
  return Math.max(0, daysBetween(stay.from, stay.to));
}
`, 'dates.js': `const MONTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Counts days since the year 0, for dates such as 2024-05-17.
function dayNumber(date) {
  const [year, month, day] = date.split('-').map(Number);
  let days = year * 365 + day;
  for (let m = 0; m < month - 1; m++) days += MONTHS[m];
  return days;
}

export function daysBetween(from, to) {
  return dayNumber(to) - dayNumber(from);
}
`, 'money.js': `export function euros(amount) {
  return \`€\${amount.toFixed(2)}\`;
}
` },
    check: `const { invoice } = await get('invoice.js'), nights = (from, to) => +invoice({ guest: 'Ada', from, to, price: 1 }).match(/: (\\d+) night/)[1];
same(nights('2024-02-28', '2024-03-02'), 3); same(nights('2023-02-28', '2023-03-02'), 2); same(nights('2024-02-01', '2024-02-05'), 4); same(nights('2023-12-30', '2024-01-02'), 3); same(nights('2024-12-31', '2025-01-01'), 1); same(nights('2024-01-01', '2025-01-01'), 366);
same(invoice({ guest: 'Bo', from: '2025-05-01', to: '2025-05-02', price: 80 }), 'Bo: 1 night, €80.00');` },

  { name: 'Make the tests pass', ask: 'npm test fails. Find out why and fix the code, not the test.',
    files: { 'package.json': `{
  "name": "scores",
  "type": "module",
  "scripts": { "test": "node test.js" }
}
`, 'scores.js': `export function average(scores) {
  if (!scores.length) return 0;
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}

export function median(scores) {
  scores.sort();
  const middle = Math.floor(scores.length / 2);
  return scores[middle];
}
`, 'test.js': `import assert from 'node:assert/strict';
import { average, median } from './scores.js';

assert.equal(average([1, 2, 6]), 3);
assert.equal(median([10, 9, 2]), 9);
assert.equal(median([4, 1, 3, 2]), 2.5);

const scores = [3, 1, 2];
median(scores);
assert.deepEqual(scores, [3, 1, 2], 'median must not change the list it is given');
console.log('All tests pass');
` },
    check: `const { average, median } = await get('scores.js'); same(median([10, 9, 2]), 9); same(median([100, 20, 3, 1]), 11.5); same(median([5]), 5); same(median([-10, -9, 1]), -9); const l = [3, 1, 2]; median(l); same(l, [3, 1, 2]); same(average([1, 2, 6]), 3); same(average([]), 0);
if (!text('test.js').includes('median must not change the list it is given') || !text('test.js').includes('2.5')) throw new Error('The test was changed.');` },

  { name: 'Add a feature', ask: 'Tasks can get a due date. add(list, text, due) takes it as an optional third argument, such as "2026-03-01". show(list) then writes it in brackets after the text, like "[ ] Pay rent (2026-03-01)", and puts the tasks with the earliest date first and the ones without a date last. The list itself must stay in the order in which tasks were added.',
    files: { ...own('todo'), 'todo.js': `export function add(list, text) {
  list.push({ text, done: false });
  return list;
}

export function finish(list, text) {
  const task = list.find((t) => t.text === text);
  if (task) task.done = true;
  return list;
}
`, 'show.js': `export function show(list) {
  if (!list.length) return 'Nothing to do';
  return list.map((t) => \`[\${t.done ? 'x' : ' '}] \${t.text}\`).join('\\n');
}
` },
    check: `const { add, finish } = await get('todo.js'), { show } = await get('show.js'), l = []; same(show(l), 'Nothing to do'); add(l, 'Read'); add(l, 'Pay rent', '2026-03-01'); add(l, 'Call Bo', '2025-12-24'); add(l, 'Cook'); finish(l, 'Pay rent');
same(show(l), '[ ] Call Bo (2025-12-24)\\n[x] Pay rent (2026-03-01)\\n[ ] Read\\n[ ] Cook'); same(l.map((t) => t.text), ['Read', 'Pay rent', 'Call Bo', 'Cook']); const m = []; add(m, 'A'); add(m, 'B'); same(show(m), '[ ] A\\n[ ] B');` },

  { name: 'Write new code', ask: 'Write csv.js with a function parseCSV(text), exported by name. It returns a list of rows, each a list of strings. A field may stand in double quotes. It can then contain commas and line breaks, and "" in it means one quote. Lines end in \\n or \\r\\n. A line break at the very end does not start another row. Empty text gives an empty list.',
    files: { ...own('tables'), 'README.md': '# Tables\n\nReads tables from files. No packages, only plain JavaScript.\n' },
    check: `const { parseCSV: p } = await get('csv.js'); same(p('a,b\\nc,d'), [['a', 'b'], ['c', 'd']]); same(p('a,b\\r\\nc,d\\r\\n'), [['a', 'b'], ['c', 'd']]); same(p(''), []); same(p('"a,b",c'), [['a,b', 'c']]); same(p('"say ""hi""",x\\n'), [['say "hi"', 'x']]); same(p('"one\\ntwo",3\\n4,5'), [['one\\ntwo', '3'], ['4', '5']]); same(p('a,,c'), [['a', '', 'c']]); same(p('a,'), [['a', '']]); same(p('"",b'), [['', 'b']]);` },

  { name: 'Change it everywhere', ask: 'Rename getUser to findUser everywhere. It must now throw new Error("No such user: " + id) when there is no such user, instead of returning undefined. Everything that calls it has to keep giving the same results as before.',
    files: { ...own('users'), 'users.js': `const users = [
  { id: 1, name: 'Ada', role: 'admin' },
  { id: 2, name: 'Bo', role: 'reader' },
];

export function getUser(id) {
  return users.find((u) => u.id === id);
}
`, 'greeting.js': `import { getUser } from './users.js';

export function greeting(id) {
  const user = getUser(id);
  return user ? \`Hello, \${user.name}\` : 'Hello, guest';
}
`, 'rights.js': `import { getUser } from './users.js';

export function isAdmin(id) {
  return getUser(id)?.role === 'admin';
}
`, 'names.js': `import { getUser } from './users.js';

// The names of the users that exist, in the order of the ids.
export function namesOf(ids) {
  return ids.map((id) => getUser(id)).filter(Boolean).map((u) => u.name);
}
` },
    check: `const u = await get('users.js'), { greeting } = await get('greeting.js'), { isAdmin } = await get('rights.js'), { namesOf } = await get('names.js'); same(u.findUser(1).name, 'Ada'); same(u.getUser, undefined); let said = ''; try { u.findUser(9); } catch (e) { said = e.message; } same(said, 'No such user: 9');
same([greeting(2), greeting(9)], ['Hello, Bo', 'Hello, guest']); same([isAdmin(1), isAdmin(2), isAdmin(9)], [true, false, false]); same(namesOf([2, 9, 1]), ['Bo', 'Ada']); for (const f of ['users.js', 'greeting.js', 'rights.js', 'names.js']) if (text(f).includes('getUser')) throw new Error('getUser is still in ' + f);` },
];
// Stands in front of every check.
export const BEFORE = `import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const get = (f) => import(pathToFileURL(path.resolve(f)).href), text = (f) => fs.readFileSync(f, 'utf8'), same = (a, b) => assert.deepEqual(a, b);
`;

const ROWS = 'Which rows of the board have pieces on them, counted from the top? Answer with the row numbers only.', OVER = 'Does one thing on this screen cover part of another? Answer yes or no.';
export const QUESTIONS = [
  { name: 'Rows of a board', picture: 'board', ask: ROWS, yes: ['1', '2', '7', '8'], no: ['3', '4', '5', '6'] },
  { name: 'Something missing', picture: 'gap', ask: ROWS, yes: ['1', '2', '8'], no: ['3', '4', '5', '6', '7'] },
  { name: 'Counting', picture: 'gap', ask: 'How many pawns are on the board in total? Answer with the number only.', yes: ['8'], no: ['16', '0', '7', '9'] },
  { name: 'Reading a chart', picture: 'chart', ask: 'Which bar is the shortest? Answer with its label only.', yes: ['wed'], no: ['mon', 'tue', 'thu'] },
  { name: 'Things that overlap', picture: 'form', ask: OVER, yes: ['yes'], no: ['no'] },
  { name: 'Nothing overlaps', picture: 'formok', ask: OVER, yes: ['no'], no: ['yes'] },
  { name: 'Reading a number', picture: 'form', ask: 'What is the total? Answer with the amount only.', yes: ['1,284.50'], no: [] },
  { name: 'Ticked boxes', picture: 'todo', ask: 'Which items are ticked? Answer with their names only.', yes: ['eggs', 'rice'], no: ['milk', 'bread', 'apples'] },
  { name: 'A missing button', picture: 'todo', ask: 'Which item has no Remove button in its row? Answer with its name only.', yes: ['apples'], no: ['milk', 'eggs', 'bread', 'rice'] },
  { name: 'A greyed out button', picture: 'settings', ask: 'Which button is greyed out? Answer with its label only.', yes: ['save'], no: ['reset', 'cancel'] },
  { name: 'Reading an error', picture: 'error', ask: 'In which file and line did the error happen first? Answer with the file name and the line number only.', yes: ['basket.js', '42'], no: ['server.js', '17'] },
  { name: 'Lining things up', picture: 'cards', ask: 'Three boxes stand side by side. Which one is not level with the other two? Answer with its title only.', yes: ['storage'], no: ['memory', 'battery'] },
];
// An answer is right when it names all of the right things and none of the wrong ones. Numbers and very short words have to stand alone.
const has = (answer, word) => { const w = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(`(^|[^a-z0-9])${w}${/^\d+$/.test(word) || word.length < 3 ? '(?![a-z0-9])' : ''}`, 'i').test(answer); };
export const right = (answer, q) => q.yes.every((w) => has(answer, w)) && !q.no.some((w) => has(answer, w));
