// Manual check of the guild channel: background.js (Push.guild) and the reports of
// js/web/reminders (ReportGuild & co.) against a push API (api.foe-rechner.de, Push/*)
// that runs locally with an empty test database. Two "members" share one guild channel.
// Usage: PUSH_API=http://127.0.0.1:18555/Push/ PUSH_DB="mysql -h127.0.0.1 -P3399 -uroot foepush" node tools/push/guild-e2e.mjs
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const api = process.env.PUSH_API || 'http://127.0.0.1:18555/Push/';
const root = new URL('../../', import.meta.url).pathname;
const background = readFileSync(root + 'background.js', 'utf8').split('\n');
const start = background.findIndex(l => l.includes('const Push = (() => {'));
const end = background.findIndex((l, i) => i > start && l === '\t})();');
const iife = background.slice(start, end + 1).join('\n').replace("'https://api.foe-rechner.de/Push/'", JSON.stringify(api));

const store = {};
const browser = {
	storage: { local: { get: async k => ({ [k]: store[k] }), set: async o => Object.assign(store, o) } },
	alarms: { get: async () => null, create: () => {}, onAlarm: { addListener: () => {} } },
	runtime: { onStartup: { addListener: () => {} } },
};
const trimPrefix = (s, p) => s.startsWith(p) ? s.slice(p.length) : s;
const Push = new Function('browser', 'alertsDB', 'trimPrefix', `${iife}\nreturn Push;`)(browser, {}, trimPrefix);

const sql = q => execSync(`${process.env.PUSH_DB || 'mysql -h127.0.0.1 -P3399 -uroot foepush'} -N -e "${q}"`, { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = '') => {
	console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${ok || !detail ? '' : ' -> ' + detail}`);
	if (!ok) failures++;
};

/**
 * One member: the reminders module with stubs for the game, its requests go through Push.guild
 * like the background script does (errors come back as data)
 */
function member(name) {
	const source = readFileSync(root + 'js/web/reminders/js/reminders.js', 'utf8');
	const env = {
		requests: 0,
		toasts: [],
		clipboard: '',
		now: Math.floor(Date.now() / 1000),
		focus: [],
		freshAt: 0,
		gex: { active: true, deactivationTime: 0 },
	};
	const globals = {
		FoEproxy: { addHandler: () => {}, addFoeHelperHandler: () => {}, addWsHandler: () => {} },
		MainParser: {
			sendExtMessage: async (data) => {
				env.requests++;
				try {
					return await Push.guild(data.call, data.body, 'https://de12.forgeofempires.com');
				} catch (e) {
					return { error: String(e.message || e) };
				}
			},
		},
		GameTime: { get: () => env.now },
		Guild_fights: {
			get MapData() { return env.focus ? {} : null; },
			get FreshAt() { return env.freshAt; },
			alertLeadTime: 60,
			GetFocusTargets: () => env.focus,
		},
		GExAttempts: { get state() { return env.gex; } },
		HTML: { ShowToastMsg: (t) => env.toasts.push(t.text), i18nTooltip: (t) => t, i18nReplacer: (t) => t, escapeHtml: (t) => t },
		helper: { str: { copyToClipboard: (text) => { env.clipboard = text; } } },
		i18n: (key) => key,
		$: () => ({ length: 0, html: () => {}, val: () => env.input, prop: () => {}, tooltip: () => {}, hasClass: () => false, is: () => false }),
		localStorage: { getItem: () => null, setItem: () => {} },
		ExtGuildID: 4711,
		ExtPlayerID: 1,
		ExtWorld: 'de12',
		GuiLng: 'de',
	};
	const Reminders = new Function(...Object.keys(globals), `${source}\nreturn Reminders;`)(...Object.values(globals));
	// reports right away instead of after the burst pause
	Reminders.SyncGuild = () => {};
	return { name, env, Reminders };
}

const leader = member('leader'), second = member('second');
const guildRows = () => sql(`SELECT item_key, due_at, body FROM push_schedule WHERE channel = SHA2('${leader.Reminders.Targets.guild.code}', 256) ORDER BY item_key`).split('\n').filter(Boolean).map(l => l.split('\t'));

// leader creates the channel: chat text with the link copied, admin code kept
await leader.Reminders.CreateGuild();
const code = leader.Reminders.Targets.guild.code;
check('create: code and admin code stored, link copied', /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) && leader.Reminders.Targets.guild.admin.length === 16 && leader.env.clipboard === `Boxes.Reminders.Push.GuildChat https://foe-helper.com/push/g/${code}`, JSON.stringify(leader.Reminders.Targets.guild));

// second member pastes the link
second.env.input = `Kommt alle rein: https://foe-helper.com/push/g/${code} !`;
await second.Reminders.JoinGuild();
check('join: link from the chat accepted', second.Reminders.Targets.guild.code === code && second.Reminders.Targets.guild.admin === '', JSON.stringify(second.env.toasts));

second.env.input = 'https://foe-helper.com/push/g/ZZZZZZZZZZZZZZZZ';
const before = second.Reminders.Targets.guild.code;
second.Reminders.Targets.guild = { code: '', admin: '', gex: false, hours: 3 };
await second.Reminders.JoinGuild();
check('join: unknown code refused', second.Reminders.Targets.guild.code === '' && second.env.toasts.at(-1) === 'Boxes.Reminders.Push.GuildGone', JSON.stringify(second.env.toasts));
second.Reminders.Targets.guild = { code: before, admin: '', gex: false, hours: 3 };

// the second member saw the map: reports two locked targets and an open one
const now = second.env.now;
second.env.freshAt = now - 5;
second.env.focus = [
	{ id: 12, title: 'E3A', lockedUntil: now + 3600 },
	{ title: 'A1: Mati Tudokk!', lockedUntil: now + 7200 },
	{ id: 30, title: 'F2B', lockedUntil: now - 60 },
];
await second.Reminders.ReportGuild();
let rows = guildRows();
check('report: locked focus targets planned, open one left out, names cleaned', rows.length === 2 && rows[0][0] === 'gbg-0' && rows[0][2].includes('A1: Mati Tudokk') && rows[1][0] === 'gbg-12' && Number(rows[1][1]) === now + 3600 - 60, JSON.stringify(rows));

const requests = second.env.requests;
await second.Reminders.ReportGuild();
check('unchanged state is not sent again', second.env.requests === requests);

// the leader has older map data with another unlock time: no change
leader.env.freshAt = now - 600;
leader.env.focus = [{ id: 12, title: 'E3A', lockedUntil: now + 1800 }];
await leader.Reminders.ReportGuild();
rows = guildRows();
check('older knowledge of another member changes nothing', rows.length === 2 && Number(rows[1][1]) === now + 3600 - 60, JSON.stringify(rows));

// leader switches on the end of the expedition (3 h) and knows the end from the server
leader.Reminders.Targets.guild.gex = true;
leader.Reminders.GexSeenAt = now;
leader.env.gex = { active: true, deactivationTime: now + 36000 };
await leader.Reminders.ReportGuild();
rows = guildRows();
const gex = rows.find(r => r[0] === 'gex');
check('admin: end of the expedition planned 3 h ahead', gex && Number(gex[1]) === now + 36000 - 10800, JSON.stringify(rows));

// newer knowledge: a target was taken off
second.env.freshAt = now + 1;
second.env.focus = [{ id: 12, title: 'E3A', lockedUntil: now + 3600 }];
await second.Reminders.ReportGuild();
check('newer report without a target removes it', !guildRows().some(r => r[0] === 'gbg-0'), JSON.stringify(guildRows()));

// new code: the member with the old link is told and stops reporting
globalThis.confirm = () => true;
await leader.Reminders.RotateGuild();
check('new code: link with the new code copied', leader.Reminders.Targets.guild.code !== code && leader.env.clipboard.endsWith(leader.Reminders.Targets.guild.code));
second.env.freshAt = now + 2;
second.env.focus = [];
await second.Reminders.ReportGuild();
const blocked = second.env.requests;
second.env.freshAt = now + 3;
await second.Reminders.ReportGuild();
check('member with the old code sees "gone" and stops reporting', second.Reminders.Guild?.error === 'Boxes.Reminders.Push.GuildGone' && second.env.requests === blocked, JSON.stringify(second.Reminders.Guild));

// leader dissolves the channel
const last = leader.Reminders.Targets.guild.code;
globalThis.confirm = () => true;
await leader.Reminders.RemoveGuild();
check('admin dissolves the channel', leader.Reminders.Targets.guild.code === '' && sql(`SELECT COUNT(*) FROM push_guild WHERE channel = SHA2('${last}', 256)`) === '0');

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
