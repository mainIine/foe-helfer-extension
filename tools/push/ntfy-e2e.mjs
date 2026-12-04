// Manual end-to-end check of the ntfy scheduling in background.js (Push IIFE) against ntfy.sh.
// Usage: node tools/push/ntfy-e2e.mjs background.js   (takes about a minute, uses a random throwaway topic)
// Expected deliveries: "A v2" (scheduled, changed once) and "E soon" (too close to schedule, sent at fire time);
// never "A v1" (replaced), "C deleted" (cancelled right after scheduling) or "B" (kind not pushed).
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const src = readFileSync(process.argv[2], 'utf8').split('\n');
const start = src.findIndex(l => l.includes('const Push = (() => {'));
const end = src.findIndex((l, i) => i > start && l === '\t})();');
const iife = src.slice(start, end + 1).join('\n');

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

const topic = 'fh-probe-' + randomBytes(8).toString('hex');
const server = 'https://de12.forgeofempires.com', playerId = 4711;
console.log('topic', topic);

let nextId = 1;
const add = (title, body, inMs, tag = 'arena') => {
	const id = nextId++;
	records.set(id, { id, server, playerId, data: { title, body, expires: Date.now() + inMs, category: 'reminders', tag }, triggered: false, delete: false });
	return id;
};

// stream what ntfy really delivers
const seen = [];
const ctrl = new AbortController();
fetch(`https://ntfy.sh/${topic}/json`, { signal: ctrl.signal }).then(async res => {
	const dec = new TextDecoder();
	for await (const chunk of res.body) for (const line of dec.decode(chunk).split('\n')) {
		if (!line.trim()) continue;
		const m = JSON.parse(line);
		if (m.event === 'message' || m.event === 'message_delete') seen.push(`${m.event}:${m.sequence_id}:${m.message ?? ''}`);
	}
}).catch(() => {});

// 1) config with arena only: A (arena) gets scheduled, B (gex) not
const a = add('Arena', 'A v1', 35000), b = add('GEX', 'B', 25000, 'gex');
await Push.setConfig(server, playerId, { discord: null, ntfy: { url: `https://ntfy.sh/${topic}` }, keys: ['arena'] });
console.log('after setConfig: A mark', !!records.get(a).ntfy, '| B mark', !!records.get(b).ntfy);

// 2) A changes its text -> replaced, same sequence id
records.get(a).data.body = 'A v2'; await Push.schedule(a);
console.log('after change: A text', JSON.stringify(records.get(a).ntfy.text));

// 3) C is created and deleted at once -> must never arrive (settle wait)
const c = add('Arena', 'C deleted', 35000); Push.schedule(c); await Push.unschedule(c); records.delete(c);

// 4) D beyond the 3-day window -> no mark; E too close (5 s) -> no mark
const d = add('Arena', 'D far', 4 * 24 * 3600 * 1000), e = add('Arena', 'E soon', 5000);
await Push.schedule(d); await Push.schedule(e);
console.log('D mark', !!records.get(d).ntfy, '| E mark', !!records.get(e).ntfy);

// 5) fire-time push: A is scheduled -> pushAlert must not send ntfy again; E unscheduled -> sends now
await Push.alert(records.get(a)); await Push.alert(records.get(e));

console.log('waiting for deliveries ...');
await new Promise(r => setTimeout(r, 45000));
ctrl.abort();
console.log('delivered:', seen);
const msgs = seen.filter(s => s.startsWith('message:'));
const ok = msgs.length === 2 && msgs.some(s => s.endsWith(':E soon')) && msgs.some(s => s.endsWith(':A v2')) && !msgs.some(s => /A v1|C deleted|:B$/.test(s));
console.log(ok ? 'RESULT ok' : 'RESULT unexpected');
