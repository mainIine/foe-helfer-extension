// Manual check of the phone mirror in background.js (Push IIFE) against a push API
// (api.foe-rechner.de, Push/*) that runs locally with an empty test database.
// Usage: PUSH_API=http://localhost:18555/Push/ PUSH_DB="mysql -h127.0.0.1 -P3399 -uroot foepush" node tools/push/phone-e2e.mjs background.js
// PUSH_DB is the mysql command line of that test database, used to look at push_schedule.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const api = process.env.PUSH_API || 'http://localhost:18555/Push/';
const src = readFileSync(process.argv[2], 'utf8').split('\n');
const start = src.findIndex(l => l.includes('const Push = (() => {'));
const end = src.findIndex((l, i) => i > start && l === '\t})();');
const iife = src.slice(start, end + 1).join('\n').replace("'https://api.foe-rechner.de/Push/'", JSON.stringify(api));

const records = new Map();
const alertsDB = {
	alerts: {
		get: async id => records.has(id) ? structuredClone(records.get(id)) : undefined,
		update: async (id, changes) => { if (!records.has(id)) return 0; Object.assign(records.get(id), changes); return 1; },
		toArray: async () => [...records.values()].map(r => structuredClone(r)),
		where: f => ({ toArray: async () => [...records.values()].filter(r => r.server === f.server && r.playerId === f.playerId).map(r => structuredClone(r)) }),
	},
};
const store = {};
const browser = {
	storage: { local: { get: async k => ({ [k]: store[k] }), set: async o => Object.assign(store, o) } },
	alarms: { get: async () => null, create: () => {}, onAlarm: { addListener: () => {} } },
	runtime: { onStartup: { addListener: () => {} } },
};
const trimPrefix = (s, p) => s.startsWith(p) ? s.slice(p.length) : s;
const Push = new Function('browser', 'alertsDB', 'trimPrefix', `${iife}\nreturn Push;`)(browser, alertsDB, trimPrefix);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sql = q => execSync(`${process.env.PUSH_DB || 'mysql -h127.0.0.1 -P3399 -uroot foepush'} -N -e "${q}"`, { encoding: 'utf8' }).trim();
let failures = 0;
const check = (name, ok, detail = '') => {
	console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${ok || !detail ? '' : ' -> ' + detail}`);
	if (!ok) failures++;
};

const de12 = 'https://de12.forgeofempires.com', de11 = 'https://de11.forgeofempires.com';
let nextId = 1;
const add = (server, title, body, inMs, tag) => {
	const id = nextId++;
	records.set(id, { id, server, playerId: 1, data: { title, body, expires: Date.now() + inMs, category: 'reminders', tag }, triggered: false, delete: false });
	return id;
};

const code = await Push.phoneCode();
check('pairing code: 16 characters Crockford base32, stable', /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) && code === await Push.phoneCode(), code);
let install = '';
const rows = () => sql(`SELECT item_key, due_at, title, body FROM push_schedule WHERE item_key LIKE '${install = store.pushInstallId}-%' ORDER BY item_key`)
	.split('\n').filter(Boolean).map(l => l.split('\t'));

const a = add(de12, 'Arena', 'A v1', 20 * 60000, 'arena'),
	b = add(de12, 'GEX', 'B', 30 * 60000, 'gex'),
	g = add(de11, 'GG', 'G', 40 * 60000, 'gbg'),
	f = add(de12, 'Arena', 'F far', 40 * 86400000, 'arena'),
	r = add(de12, 'Arena', 'R again', 25 * 60000, 'arena:again');

await Push.setConfig(de12, 1, { phone: { code }, keys: ['arena'] });
await Push.setConfig(de11, 1, { phone: { code }, keys: ['gbg'] });
await sleep(1500);

let list = rows();
check('both worlds mirrored, unwanted kind and > 30 days left out', list.length === 3 && [a, g].every(id => list.some(row => row[0] === `${install}-${id}`)), JSON.stringify(list));
check('additional reminder ("arena:again") follows its kind', list.some(row => row[0] === `${install}-${r}`), JSON.stringify(list));
check('title carries the world', list.find(r => r[0] === `${install}-${a}`)?.[2] === 'Arena (de12)');
check('state remembers what the server holds', Object.keys(store.pushPhone.synced).sort().join() === [a, g, r].map(String).sort().join(), JSON.stringify(store.pushPhone));

// a change is mirrored after the debounce
records.get(a).data.body = 'A v2';
Push.schedule(a);
await sleep(2500);
check('changed alert updated on the server', rows().find(r => r[0] === `${install}-${a}`)?.[3] === 'A v2');

// deleting removes it right away
await Push.unschedule(g);
records.delete(g);
check('deleted alert removed at once', !rows().some(r => r[0] === `${install}-${g}`));

// an alert too close to mirror goes out when it fires
const s = add(de12, 'Arena', 'S soon', 2000, 'arena');
Push.schedule(s);
await sleep(2000);
check('alert 2 s ahead is not mirrored', !rows().some(r => r[0] === `${install}-${s}`));
await Push.alert(records.get(s));
await sleep(500);
check('...and handed over when it fires', rows().some(r => r[0] === `${install}-${s}`));

// a mirrored alert that fires is not sent a second time
const dueA = rows().find(r => r[0] === `${install}-${a}`)?.[1];
await Push.alert(records.get(a));
await sleep(500);
check('mirrored alert firing does not reschedule it', rows().find(r => r[0] === `${install}-${a}`)?.[1] === dueA);

// test button without a paired phone
const result = await Push.send({ phone: { code }, keys: [] }, 'Test', 'body', de12);
check('test without phone reports "no device"', result.phone === 'no device', JSON.stringify(result));

// switching the phone off in both worlds empties this browser's part once
sql(`DELETE FROM push_schedule WHERE item_key = '${install}-${s}'`);
await Push.setConfig(de12, 1, { discord: { url: 'https://discord.com/api/webhooks/1/x', mention: '' }, keys: ['arena'] });
await Push.setConfig(de11, 1, null);
await sleep(1500);
check('no world uses the phone: its reminders are removed', rows().length === 0, JSON.stringify(rows()));
check('code no longer synced, but kept for a later pairing', store.pushPhone.codes.length === 0 && store.pushPhone.code === code, JSON.stringify(store.pushPhone));

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
