/*
 * *************************************************************************************
 *
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * *************************************************************************************
 */

'use strict';

try {
	importScripts('vendor/browser-polyfill/browser-polyfill.min.js','vendor/dexie/dexie.min.js')
}
catch {
}

// @ts-ignore
let alertsDB = new Dexie("Alerts");

// Define Database Schema
alertsDB.version(1).stores({
	alerts: "++id,[server+playerId],data.expires"
});

// separate code from global scope
{

	/**
	 * removes an prefix from a string if present
	 * @param {string} str the string to remove the prefix from
	 * @param {string} prefix the prefix to remove
	 * @returns the string without the prefix
	*/
	function trimPrefix(str, prefix) {
		if (str.startsWith(prefix)) {
			return str.slice(prefix.length);
		} else {
			return str;
		}
	}


	/**
	 * @typedef FoEAlertData
	 * @type {object}
	 * @property {string} title
	 * @property {string} body
	 * @property {number} expires
	 * @property {number} repeat
	 * @property {any[]|null} actions
	 * @property {string} category
	 * @property {boolean} persistent
	 * @property {string} tag
	 * @property {boolean} vibrate
	 */
	/**
	 * @typedef FoEAlert
	 * @type {object}
	 * @property {number} [id]
	 * @property {string} server
	 * @property {number} playerId
	 * @property {FoEAlertData} data
	 * @property {boolean} triggered
	 * @property {boolean} handled
	 * @property {boolean} hasNotification
	 * @property {boolean} delete
	 * @property {NtfyMark|null} [ntfy] message scheduled at ntfy for this alert
	 */

	/**
	 * @typedef PushConfig
	 * @type {object}
	 * @property {{url: string, mention: string}|null} discord webhook and the Discord user id to mention
	 * @property {{url: string}|null} ntfy server and topic, e.g. https://ntfy.sh/my-secret-topic
	 * @property {{code: string}|null} phone pairing code of the phone page foe-helper.com/push/ (Web Push)
	 * @property {string[]} keys kinds of alerts to push, see Push.keyOf
	 */

	/**
	 * @typedef PhoneState
	 * @type {object}
	 * @property {string|null} code pairing code of this browser profile, shown as QR code
	 * @property {string[]} codes codes whose reminders are on the server, emptied when no world uses them
	 * @property {Object<number, string>} synced alert id -> code and state the server holds
	 */

	/**
	 * @typedef NtfyMark
	 * @type {object}
	 * @property {string} url ntfy server and topic the message was scheduled at
	 * @property {string} seq sequence id, new for every version of the message, cancels it
	 * @property {number} expires delivery time (ms)
	 * @property {string} text title and body, to notice changes
	 * @property {number} at time of the publish (ms)
	 */

	/**
	 * Push messages to the phone: alerts that fire are also sent to Discord, ntfy and/or
	 * the paired phones. ntfy messages are scheduled at ntfy itself and the phone
	 * reminders at api.foe-rechner.de (Web Push) as soon as the alert exists, so they
	 * arrive even while the browser is closed; Discord gets them when the alert fires.
	 * The reminders module of the game page sets the targets per world and player.
	 */
	const Push = (() => {
		"use strict";
		const storageKey = 'pushConfig';
		const keys = ['gex', 'arena', 'guild_raids', 'cultural_outpost', 'gbg', 'stock', 'other'];
		// only ntfy.sh is known to cancel scheduled messages (server 2.16+); own servers get the message when it fires
		const ntfyScheduler = 'https://ntfy.sh/';
		// ntfy.sh keeps scheduled messages up to 3 days and delivers no earlier than 10 s ahead
		const ntfyWindow = (3 * 24 * 60 - 10) * 60 * 1000;
		const ntfyMinLead = 15 * 1000;
		// a cancel right after the publish misses the message on ntfy.sh (batched cache writes)
		const ntfySettle = 5000;
		const sweepAlarm = 'foe-push-sweep';
		const discordPattern = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+(?:\?[\w=&]*)?$/;
		const ntfyPattern = /^https:\/\/[\w.-]+(?::\d+)?\/[\w-]{1,64}$/;
		// helper logo: Discord avatar and the picture of ntfy messages (the ntfy apps load PNG/JPEG only)
		const helperLogo = 'https://foe-helper.com/theme/img/favicon/apple-touch-icon.png';
		// phone page and Web Push of foe-helper.com: the server keeps the schedule (31 days ahead at most)
		const phoneApi = 'https://api.foe-rechner.de/Push/';
		const phonePattern = /^[0-9A-HJKMNP-TV-Z]{16}$/;
		const phoneWindow = 30 * 24 * 3600 * 1000;
		const phoneMinLead = 5000;
		const phoneKey = 'pushPhone';

		/**
		 * checks and limits a push configuration
		 * @param {any} config
		 * @returns {PushConfig|null} null if no target is set
		 */
		function getValidConfig(config) {
			if (config == null) return null;
			if (typeof config !== 'object') throw 'Push: "config" needs to be an object';

			const discord = config.discord?.url ? config.discord : null,
				ntfy = config.ntfy?.url ? config.ntfy : null,
				phone = config.phone?.code ? config.phone : null,
				mention = String(discord?.mention || '');

			if (discord && !discordPattern.test(discord.url)) throw 'Push: invalid Discord webhook';
			if (mention && !/^\d{15,22}$/.test(mention)) throw 'Push: invalid Discord user id';
			if (ntfy && !ntfyPattern.test(ntfy.url)) throw 'Push: invalid ntfy topic';
			if (phone && !phonePattern.test(phone.code)) throw 'Push: invalid pairing code';
			if (!discord && !ntfy && !phone) return null;

			return {
				discord: discord ? { url: discord.url, mention } : null,
				ntfy: ntfy ? { url: ntfy.url } : null,
				phone: phone ? { code: phone.code } : null,
				keys: Array.isArray(config.keys) ? keys.filter(k => config.keys.includes(k)) : [],
			};
		}

		/**
		 * @param {string} server origin of the world
		 * @param {number} playerId
		 * @returns {string} storage key of the configuration of a player
		 */
		const configKey = (server, playerId) => `${server}|${playerId}`;

		/**
		 * @returns {Promise<Object<string, PushConfig>>} configurations by world and player
		 */
		async function getAll() {
			return (await browser.storage.local.get(storageKey))[storageKey] || {};
		}

		/**
		 * stores or removes the configuration of a player
		 * @param {string} server
		 * @param {number} playerId
		 * @param {PushConfig|null} config
		 */
		async function setConfig(server, playerId, config) {
			const all = await getAll();

			if (config) all[configKey(server, playerId)] = config;
			else delete all[configKey(server, playerId)];

			await browser.storage.local.set({ [storageKey]: all });
		}

		/**
		 * The kind of an alert: reminders carry it in their tag (an additional reminder as
		 * "kind:again"), the map and battleground alerts in their category, everything else
		 * (own alerts, events) is "other"
		 * @param {FoEAlert} alert
		 * @returns {string}
		 */
		function keyOf(alert) {
			const {category, tag} = alert.data;
			if (category === 'reminders') return tag.split(':')[0];
			return keys.includes(category) ? category : 'other';
		}

		/**
		 * @param {string} server origin of the world
		 * @returns {string} short name of the world, e.g. "de12"
		 */
		const worldOf = (server) => trimPrefix(server, 'https://').split('.')[0];

		/**
		 * publishes a message to an ntfy topic
		 * @param {string} ntfyUrl server and topic
		 * @param {string} title
		 * @param {string} body
		 * @param {string} server origin of the world, opened by a tap on the message
		 * @param {{delay?: string, sequence_id?: string}} [extra] scheduling fields
		 * @returns {Promise<Response>}
		 */
		function ntfyPublish(ntfyUrl, title, body, server, extra = {}) {
			const url = new URL(ntfyUrl);

			// JSON to the root keeps umlauts and emoji out of the headers and needs no preflight
			return fetch(url.origin + '/', {
				method: 'POST',
				body: JSON.stringify({
					topic: url.pathname.slice(1),
					title: `${title} (${worldOf(server)})`,
					message: body || title,
					// Android shows the icon, the iPhone app only an image attachment (as thumbnail)
					icon: helperLogo,
					attach: helperLogo,
					filename: 'foe-helper.png',
					click: server + '/game/index',
					...extra,
				}),
			});
		}

		/**
		 * sends a message to all targets of a configuration
		 * @param {PushConfig} config
		 * @param {string} title
		 * @param {string} body
		 * @param {string} server origin of the world, opened by a tap on the ntfy message
		 * @returns {Promise<{discord?: string, ntfy?: string, phone?: string}>} "ok" or the error per target
		 */
		async function send(config, title, body, server) {
			const world = worldOf(server),
				jobs = {},
				status = response => response.ok ? 'ok' : `HTTP ${response.status}`;

			if (config.discord) {
				const mention = config.discord.mention;

				jobs.discord = fetch(config.discord.url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						username: 'FoE Helper',
						avatar_url: helperLogo,
						content: `${mention ? `<@${mention}> ` : ''}**${title}** (${world})\n${body}`.slice(0, 2000),
						allowed_mentions: { users: mention ? [mention] : [] },
					}),
				}).then(status);
			}

			if (config.ntfy) jobs.ntfy = ntfyPublish(config.ntfy.url, title, body, server).then(status);

			// a test right after the pairing may find the push service not ready yet ("later")
			if (config.phone) jobs.phone = phoneCall('test', { channel: config.phone.code, title: `${title} (${world})`, body })
				.then(r => r.sent > 0 ? 'ok' : (r.transient > 0 ? 'later' : 'no device'));

			const names = Object.keys(jobs),
				results = await Promise.allSettled(Object.values(jobs));

			return Object.fromEntries(names.map((name, i) => {
				const r = results[i];
				return [name, r.status === 'rejected' ? String(r.reason?.message || r.reason) : r.value];
			}));
		}

		/**
		 * pushes a fired alert if its player wants this kind on the phone
		 * @param {FoEAlert} alert
		 */
		async function pushAlert(alert) {
			const config = (await getAll())[configKey(alert.server, alert.playerId)];
			if (!config || !config.keys.includes(keyOf(alert))) return;

			// the server pushes the phone reminder by itself; one it does not hold yet goes out now
			if (config.phone && (await phoneState()).synced[alert.id] !== phoneSignature(alert, config.phone.code)) {
				phoneCall('schedule', { channel: config.phone.code, items: [await phoneItem(alert, Date.now() + 1000)] })
					.catch(err => console.warn('phone push failed', err));
			}

			// ntfy delivers a message scheduled for exactly this alert by itself
			const targets = isScheduled(alert, config) ? { ...config, ntfy: null, phone: null } : { ...config, phone: null };
			if (!targets.discord && !targets.ntfy) return;

			const result = await send(targets, alert.data.title, alert.data.body, alert.server);
			if (Object.values(result).some(r => r !== 'ok')) console.warn('push failed', result);
		}

		/**
		 * @param {FoEAlert} alert
		 * @param {PushConfig|undefined} config
		 * @returns {boolean} true if ntfy holds a message for the current state of the alert
		 */
		function isScheduled(alert, config) {
			const mark = alert.ntfy;
			return !!mark && mark.url === config?.ntfy?.url && mark.expires === alert.data.expires
				&& mark.text === `${alert.data.title}\n${alert.data.body}`;
		}

		/**
		 * @returns {Promise<string>} random id of this browser profile, keeps the sequence ids
		 * of several browsers that share one topic apart
		 */
		async function installId() {
			const stored = (await browser.storage.local.get('pushInstallId')).pushInstallId;
			if (stored) return stored;

			const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
			await browser.storage.local.set({ pushInstallId: id });
			return id;
		}

		// ntfy jobs run one after another, so a cancel never overtakes its publish
		let queue = Promise.resolve();

		/**
		 * @param {() => Promise<void>} job
		 * @returns {Promise<void>} settles when the job is done, never rejects
		 */
		function enqueue(job) {
			queue = queue.then(job).catch(err => console.warn('ntfy scheduling failed', err));
			return queue;
		}

		/**
		 * stores the ntfy mark of an alert, if the alert still exists
		 * @param {number} id
		 * @param {NtfyMark|null} mark
		 */
		const saveMark = (id, mark) => alertsDB.alerts.update(id, { ntfy: mark });

		/**
		 * cancels the scheduled message of an alert if ntfy has not delivered it yet
		 * @param {FoEAlert} alert
		 */
		async function cancel(alert) {
			const mark = alert.ntfy;
			if (!mark) return;

			if (mark.expires > Date.now()) {
				const wait = mark.at + ntfySettle - Date.now();
				if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));

				// GET needs no CORS preflight, unlike DELETE
				const response = await fetch(`${mark.url}/${mark.seq}/delete`);
				if (!response.ok) console.warn('ntfy cancel failed', response.status);
			}

			await saveMark(alert.id, null);
		}

		/**
		 * Hands an alert to ntfy for delivery at its time, replaces a changed message
		 * and cancels one that is no longer wanted. Alerts beyond the 3-day window of
		 * ntfy.sh are picked up later by the sweep.
		 * @param {number} id id of the alert, read when the job runs so it sees the marks of earlier jobs
		 * @param {PushConfig} [config] configuration of the player, read if not given
		 */
		function schedule(id, config) {
			return enqueue(async () => {
				const alert = await alertsDB.alerts.get(id);
				// a fired alert is done: its message is out or was sent when it fired
				if (!alert || alert.triggered) return;

				config ??= (await getAll())[configKey(alert.server, alert.playerId)];

				const lead = alert.data.expires - Date.now(),
					wanted = !!config?.ntfy?.url.startsWith(ntfyScheduler) && config.keys.includes(keyOf(alert)) && !alert.delete,
					inWindow = lead >= ntfyMinLead && lead <= ntfyWindow;

				// a held message stays only while its kind is still pushed (the push box may have been unticked)
				if (wanted && isScheduled(alert, config)) return;

				// a new message with the same sequence id does not reliably replace a scheduled one,
				// so every change cancels the old message and schedules a new one
				if (alert.ntfy) await cancel(alert);
				if (!wanted || !inWindow) return;

				const seq = `fh-${await installId()}-${id}-${Date.now().toString(36)}`,
					response = await ntfyPublish(config.ntfy.url, alert.data.title, alert.data.body, alert.server, {
						delay: String(Math.floor(alert.data.expires / 1000)),
						sequence_id: seq,
					});

				// without a mark the alert pushes when it fires, e.g. after HTTP 429 (250 messages a day)
				if (!response.ok) return console.warn('ntfy scheduling failed', response.status);

				await saveMark(id, { url: config.ntfy.url, seq, expires: alert.data.expires, text: `${alert.data.title}\n${alert.data.body}`, at: Date.now() });
			});
		}

		/**
		 * cancels the scheduled message of an alert before it is deleted; waits for the
		 * jobs before it, so a message published a moment ago is cancelled as well
		 * @param {number} id
		 */
		function unschedule(id) {
			return enqueue(async () => {
				const alert = await alertsDB.alerts.get(id);
				if (alert) await cancel(alert);
			});
		}

		/**
		 * POST to the push API of foe-helper.com
		 * @param {string} route e.g. "schedule"
		 * @param {Object} body JSON body with the pairing code as "channel"
		 * @returns {Promise<Object>} answer with status OK
		 */
		async function phoneCall(route, body) {
			const response = await fetch(phoneApi + route, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
			});
			const json = await response.json().catch(() => ({}));

			if (json.status !== 'OK') throw new Error(json.msg || `HTTP ${response.status}`);
			return json;
		}

		/**
		 * @returns {Promise<PhoneState>}
		 */
		async function phoneState() {
			return { code: null, codes: [], synced: {}, ...(await browser.storage.local.get(phoneKey))[phoneKey] };
		}

		/**
		 * @param {PhoneState} state
		 */
		const savePhoneState = state => browser.storage.local.set({ [phoneKey]: state });

		/**
		 * @param {FoEAlert} alert
		 * @param {string} code
		 * @returns {string} what the server has to hold for the alert
		 */
		const phoneSignature = (alert, code) => `${code}|${alert.data.expires}|${alert.data.title}\n${alert.data.body}`;

		/**
		 * @param {FoEAlert} alert
		 * @param {number} [due] delivery time (ms), the expiry of the alert by default
		 * @returns {Promise<{key: string, due: number, title: string, body: string, url: string}>} reminder for the server
		 */
		async function phoneItem(alert, due = alert.data.expires) {
			return {
				key: `${await installId()}-${alert.id}`,
				due: Math.floor(due / 1000),
				title: `${alert.data.title} (${worldOf(alert.server)})`.slice(0, 150),
				body: (alert.data.body || '').slice(0, 400),
				url: alert.server + '/game/index',
			};
		}

		/**
		 * @returns {Promise<string>} pairing code of this browser profile, created on first use;
		 * every world that pairs a phone uses it, so one scan covers all of them
		 */
		async function phoneCode() {
			const state = await phoneState();
			if (state.code) return state.code;

			const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
			state.code = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => alphabet[b & 31]).join('');
			await savePhoneState(state);
			return state.code;
		}

		/**
		 * Mirrors all pending alerts that go to a phone to the server: one full sync per
		 * pairing code, keyed by the install id (other browsers on the same code keep theirs).
		 * Codes no world uses any more are emptied once.
		 */
		async function syncPhones() {
			const all = await getAll(),
				state = await phoneState(),
				now = Date.now(),
				items = {},
				synced = {},
				prefix = `${await installId()}-`;

			for (const config of Object.values(all)) if (config.phone) items[config.phone.code] ??= [];
			for (const code of state.codes) items[code] ??= [];
			if (Object.keys(items).length === 0) return;

			const alerts = (await alertsDB.alerts.toArray()).sort((a, b) => a.data.expires - b.data.expires);

			for (const alert of alerts) {
				const config = all[configKey(alert.server, alert.playerId)],
					lead = alert.data.expires - now;

				if (!config?.phone || alert.triggered || alert.delete || !config.keys.includes(keyOf(alert))) continue;
				if (lead < phoneMinLead || lead > phoneWindow || items[config.phone.code].length >= 100) continue;

				items[config.phone.code].push(await phoneItem(alert));
				synced[alert.id] = phoneSignature(alert, config.phone.code);
			}

			const codes = [];

			for (const [code, list] of Object.entries(items)) {
				const used = Object.values(all).some(config => config.phone?.code === code);

				try {
					await phoneCall('schedule', { channel: code, prefix, items: list });
					if (used) codes.push(code);
				} catch (err) {
					console.warn('phone sync failed', err);
					// keep the code for the next try; its alerts are pushed when they fire
					codes.push(code);
					for (const id of Object.keys(synced)) if (synced[id].startsWith(code)) delete synced[id];
				}
			}

			await savePhoneState({ ...(await phoneState()), codes, synced });
		}

		// changes come in bursts (a new list of the maps): one sync after a short pause
		let phoneQueue = Promise.resolve(),
			phoneTimer = null;

		/**
		 * @param {number} [delay] ms to wait for further changes
		 */
		function phoneSync(delay = 1500) {
			clearTimeout(phoneTimer);
			phoneTimer = setTimeout(() => {
				phoneQueue = phoneQueue.then(syncPhones).catch(err => console.warn('phone sync failed', err));
			}, delay);
		}

		/**
		 * removes the reminder of a deleted alert from the server right away
		 * @param {number} id
		 */
		async function phoneRemove(id) {
			const state = await phoneState(),
				signature = state.synced[id];
			if (!signature) return;

			delete state.synced[id];
			await savePhoneState(state);
			await phoneCall('schedule', { channel: signature.split('|')[0], remove: [`${await installId()}-${id}`] })
				.catch(err => console.warn('phone remove failed', err));
		}

		/**
		 * brings the scheduled messages of all pending alerts in line with the configurations,
		 * e.g. after a new topic or when alerts reach the 3-day window
		 * @param {{server: string, playerId: number}} [filter] only the alerts of this player
		 */
		async function resync(filter) {
			const all = await getAll(),
				now = Date.now(),
				alerts = filter ? await alertsDB.alerts.where(filter).toArray() : await alertsDB.alerts.toArray();

			phoneSync(0);

			await Promise.all(alerts
				.filter(alert => alert.data.expires > now && !alert.triggered)
				.map(alert => schedule(alert.id, all[configKey(alert.server, alert.playerId)])));
		}

		// guild channel of the push hub: calls of the game tab, which CORS keeps from the API
		const guildRoutes = { create: 'guildCreate', sync: 'guildSync', status: 'status', rotate: 'guildRotate', delete: 'guildDelete', race: 'guildRace' };

		/**
		 * Forwards a guild channel call to the push API; the world is that of the calling tab
		 * @param {string} name create | sync | status | rotate | delete | race
		 * @param {Object} body fields of the call, the guild code as "channel" (not for create)
		 * @param {string} server origin of the world
		 * @returns {Promise<Object>} answer with status OK
		 */
		function guild(name, body, server) {
			const route = guildRoutes[name];

			if (!route) throw new Error('unknown guild call');
			if (route !== 'guildCreate' && !phonePattern.test(body?.channel)) throw new Error('invalid guild code');

			return phoneCall(route, { ...body, world: worldOf(server) });
		}

		// alerts further ahead than ntfy keeps them (e.g. the end of the expedition) follow later
		browser.alarms.get(sweepAlarm).then(alarm => {
			if (!alarm) browser.alarms.create(sweepAlarm, { periodInMinutes: 6 * 60 });
		});
		browser.alarms.onAlarm.addListener(alarm => {
			if (alarm.name === sweepAlarm) return resync();
		});
		browser.runtime.onStartup.addListener(() => resync());

		return {
			getValidConfig,
			setConfig: async (server, playerId, config) => {
				await setConfig(server, playerId, config);
				await resync({ server, playerId });
			},
			send,
			alert: pushAlert,
			schedule: (id, config) => {
				phoneSync();
				return schedule(id, config);
			},
			unschedule: async (id) => {
				await phoneRemove(id);
				return unschedule(id);
			},
			phoneCode,
			phoneStatus: code => phoneCall('status', { channel: code }),
			guild,
		};
	})();


	const Alerts = (() => {
		"use strict";
		const db = alertsDB;
		const prefix = 'foe-alert:';
		const previevId = 'foe-alert-preview';

		/**
		 * checks and limits the data for an alert
		 * @param {any} data
		 * @returns {FoEAlertData} a valid data object for alerts
		 */
		function getValidateAlertData(data) {
			if (typeof data !== 'object') throw 'Alert: "data" needs to be an object';

			// convert if possible
			if (typeof data.expires === 'string') data.expires = Number.parseInt(data.expires);
			if (data.expires === undefined && typeof data.datetime === 'string') data.expires = new Date(data.datetime).getTime();
			if (typeof data.repeat  === 'string') data.repeat  = Number.parseInt(data.repeat);
			// game timestamps may carry fractional milliseconds (e.g. lockedUntil floats)
			if (typeof data.expires === 'number') data.expires = Math.round(data.expires);
			if (typeof data.repeat  === 'number') data.repeat  = Math.round(data.repeat);
			if (data.category === undefined) data.category = '';
			if (data.tag === undefined) data.tag = '';
			if (data.vibrate === undefined) data.vibrate = false;

			// todo: add string-length check
			// check attribute types
			if (typeof data.title !== 'string')       throw 'Alert: "data.title" needs to be a string';
			if (typeof data.body  !== 'string')       throw 'Alert: "data.body" needs to be a string';
			if (!Number.isInteger(data.expires))      throw 'Alert: "data.expires" needs to be a integer';
			if (!Number.isInteger(data.repeat))       throw 'Alert: "data.repeat" needs to be a integer';
			if (data.actions != null && !(data.actions instanceof Array))        throw 'Alert: "data.actions" needs to be an array';
			if (typeof data.category   !== 'string')  throw 'Alert: "data.category" needs to be a string';
			if (typeof data.persistent !== 'boolean') throw 'Alert: "data.persistent" needs to be a boolean';
			if (typeof data.tag        !== 'string')  throw 'Alert: "data.tag" needs to be a string';
			if (typeof data.vibrate    !== 'boolean') throw 'Alert: "data.vibrate" needs to be a boolean';

			// copy attributes to prevent additional attributes
			return {
				title:   data.title,
				body:    data.body,
				expires: data.expires,
				repeat:  data.repeat,

				actions:    data.actions,
				category:   data.category,
				persistent: data.persistent,
				tag:        data.tag,
				vibrate:    data.vibrate,
			};
		}

		/**
		 * get alert by id
		 * @param {!number} id the id of the requested alert
		 * @returns {Promise<undefined|FoEAlert>}
		 */
		function getAlert(id) {
			return db.alerts.get(id);
		}
		/**
		 * returns a Promise with all Alerts matching server and playerId if provided
		 * @param {{server: !string, playerId: !number}|null} filter the server and playerId to filter on
		 * @returns {Promise<FoEAlert[]>}
		 */
		function getAllAlerts(filter) {
			if (filter == null) {
				return db.alerts.toArray();
			} else {
				const {server, playerId} = filter;
				return db.alerts.where({
					server: server,
					playerId: playerId
				}).toArray();
			}
		}
		/**
		 * creates a new alert dataset with no db entry and no triggering browser-alert
		 * @param {FoEAlertData} data the associated data
		 * @param {!string} server the associated origin
		 * @param {!number} playerId the associated playerId
		 * @returns {FoEAlert} the resulting alert dataset
		 */
		function createAlertData(data, server, playerId) {
			return {
				server: server,
				playerId: playerId,
				data: data,
				triggered: false,
				handled: false,
				hasNotification: false,
				delete: false,
			};
		}
		/**
		 * creates a new alert
		 * @param {FoEAlertData} data the associated data
		 * @param {!string} server the associated origin
		 * @param {!number} playerId the associated playerId
		 * @returns {Promise<number>} the id number of the new alert
		 */
		async function createAlert(data, server, playerId) {
			/** @type {FoEAlert} */
			const alert = createAlertData(data, server, playerId);
			return db.alerts
				.add(alert)
				.then((/** @type {!number} */id) => {
					browser.alarms.create(
						`foe-alert:${id}`,
						{
							when: data.expires
						}
					);
					Push.schedule(id);
					return id;
				})
			;
		}
		/**
		 * set alarm-data and reset alarm
		 * @param {number} id the id of the alarm to update
		 * @param {FoEAlertData} data the new associated data
		 */
		async function setAlertData(id, data) {
			const tagId = prefix + id;
			await Promise.all([
				db.alerts.update(id, { data: data, triggered: false, handled: false }),
				browser.alarms.clear(tagId),
			]);
			browser.alarms.create(
				`foe-alert:${id}`,
				{
					when: data.expires
				}
			);
			Push.schedule(id);
			return id;
		}
		/**
		 * Displayed notifications by id. `notifications.getAll()` throws "Unknown error."
		 * in some Chrome versions on Windows (native notifications, #3585); then no
		 * notification is assumed so the alert can still be deleted.
		 * @returns {Promise<Object<string, boolean>>}
		 */
		async function getNotifications() {
			try {
				return await browser.notifications.getAll() || {};
			} catch (err) {
				console.warn('notifications.getAll() failed', err);
				return {};
			}
		}

		/**
		 * Removes alerts that expired more than a day ago: they fired (or were missed)
		 * long ago and only pile up in the database (#3585: >1000 stale entries).
		 * @returns {Promise<number>} number of removed alerts
		 */
		function cleanupExpiredAlerts() {
			return db.alerts.where('data.expires').below(Date.now() - 24 * 60 * 60 * 1000).delete();
		}

		/**
		 * delets an alert
		 * @param {!number} id Alert-ID which should be deleted
		 * @returns {Promise<void>} Alarm removed
		 */
		async function deleteAlert(id) {
			const tagId = prefix + id;
			// delete alarm-trigger
			const alarmClearP = browser.alarms.clear(tagId);
			// the scheduled ntfy message needs the record to be found
			await Push.unschedule(id);
			// don't actually delete an alarm with notification since the user can still interact with the notification
			const notifications = await getNotifications();
			if (notifications[tagId]) {
				// mark this alarm for deletion so it is deletet from the API point of view
				await db.alerts.update(id, {delete: true});
			} else {
				await db.alerts.delete(id);
			}
			// make sure the alarm got cleared before finishing
			await alarmClearP;
		}

		/**
		 * deletes all Alerts marked for deletion which don't have a notification displayed. // does not seem to work properly as future alerts are beeing deleted as well
		 */
		async function cleanupAlerts() {
			const alerts = await getAllAlerts();
			// don't actually delete an alarm with notification since the user can still interact with the notification
			const notifications = await getNotifications();
			alerts.forEach(alert => {
				const tagId = prefix + alert.id;
				if (!notifications[tagId]) {
					db.alerts.delete(alert.id);
				}
			});
		}

		/**
		 * triggers the notification for the given alert
		 * @param {FoEAlert} alert
		 * @returns {Promise<string>} the id of the new notification
		 */
		function triggerAlert(alert) {
			return browser.notifications.create(
				alert.id != null ? (prefix + alert.id) : previevId,
				Object.assign(navigator.userAgent.indexOf("Firefox") > -1 ? {}:
					{
						requireInteraction: alert.data.persistent||false,
						buttons: alert.data.actions
					}, {
						type: 'basic',
						title: alert.data.title,
						message: alert.data.body,
						iconUrl: '/images/app128.png',
						eventTime: alert.data.expires,
						contextMessage: 'FoE-Helper − '+trimPrefix(alert.server, "https://")

					}
				)
			);
		}

		/**
		 * shows the notification of an alert exactly once, no matter whether the
		 * browser alarm or a precise page side timer got there first
		 * @param {!number} alertId the id of the alert to fire
		 * @returns {Promise<FoEAlert|null>} the alert if this call fired the notification
		 */
		async function fireAlert(alertId) {
			const alertData = await db.transaction('rw', db.alerts, async () => {
				const alertData = await Alerts.get(alertId);
				// already fired => this is the slower of the two paths, ignore it
				if (alertData == null || alertData.triggered) return null;
				alertData.triggered = true;
				await db.alerts.put(alertData);
				return alertData;
			});
			if (alertData == null) return null;

			triggerAlert(alertData);
			return alertData;
		}

		/**
		 * fires an alert ahead of its browser alarm and drops the now obsolete alarm
		 * @param {!number} alertId the id of the alert to fire
		 * @returns {Promise<boolean>} true if this call fired the notification
		 */
		async function fireAlertNow(alertId) {
			const alert = await fireAlert(alertId);
			// the alarm would only produce a duplicate now
			await browser.alarms.clear(prefix + alertId);
			// the game tab waits for the answer to play its sound, the push runs on
			if (alert) Push.alert(alert).catch(err => console.warn('push failed', err));
			return alert != null;
		}

		// Alarm triggered => show Notification
		browser.alarms.onAlarm.addListener(async (alarm) => {
			if (!alarm.name.startsWith(prefix)) return;

			const alertId = Number.parseInt(alarm.name.substring(prefix.length));
			if (!Number.isInteger(alertId) || alertId > Number.MAX_SAFE_INTEGER || alertId < 0) return;

			const alert = await fireAlert(alertId);
			// awaited so the service worker stays awake until the message is out
			if (alert) await Push.alert(alert).catch(err => console.warn('push failed', err));
		});


		// Notification clicked => search and open Webseite
		browser.notifications.onClicked.addListener(async (notificationId) => {
			if (!notificationId.startsWith(prefix)) return;

			const alertId = Number.parseInt(notificationId.substring(prefix.length));
			if (!Number.isInteger(alertId) || alertId > Number.MAX_SAFE_INTEGER || alertId < 0) return;

			const alertData = await db.transaction('rw', db.alerts, async () => {
				const alertData = await Alerts.get(alertId);
				if (alertData == null) return null;
				alertData.handled = true;
				await db.alerts.put(alertData);
				return alertData;
			});
			if (alertData == null) return;

			const list = await browser.tabs.query({url: alertData.server+'/*'});

			if (list.length > 0) {
				const tab = list[0];
				browser.tabs.update(tab.id, {active: true});
				browser.windows.update(tab.windowId, {focused: true});
			} else {
				browser.tabs.create({url: alertData.server+'/game/index'});
			}
		});


		browser.notifications.onClosed.addListener(async (notificationId) => {
			if (!notificationId.startsWith(prefix)) return;

			const alertId = Number.parseInt(notificationId.substring(prefix.length));
			const alert = await getAlert(alertId);
			if (alert) {
				if (alert.delete) {
					db.alerts.delete(alertId);
				} else {
					db.alerts.update(alertId, {handled: true});
				}
			}
		});

		// upon start cleanup alerts which didn't get removed properly.
		//cleanupAlerts(); // deactivated - is triggered too often and deletes correct/active alarms (it seems the background.js is unloaded/reloaded regularly and this is triggered then unintentionally)
		cleanupExpiredAlerts().catch(err => console.warn('alert cleanup failed', err));

		return {
			getValidData: getValidateAlertData,
			/**
			 * get Alert by id
			 * @param {!number} id the id of the requested alert
			 * @returns {Promise<undefined|FoEAlert>}
			 */
			get: async (id) => {
				const alert = await getAlert(id);
				return alert && !alert.delete ? alert : undefined;
			},
			/**
			 * returns a Promise with all Alerts matching server and playerId if provided
			 * @param {{server: !string, playerId: !number}|null} filter the server and playerId to filter on
			 * @returns {Promise<FoEAlert[]>}
			 */
			getAll: async (filter) => {
				const alerts = await getAllAlerts(filter);
				return alerts.filter(a => !a.delete);
			},
			delete: deleteAlert,
			create: createAlert,
			createTemp: createAlertData,
			setData: setAlertData,
			trigger: triggerAlert,
			triggerNow: fireAlertNow
		};
	})();


	browser.runtime.onInstalled.addListener(() => {
		"use strict";
		//const version = browser.runtime.getManifest().version;
		let lng = browser.i18n.getUILanguage();

		// Fallback to "en"
		if(lng !== 'de' && lng !== 'en'){
			lng = 'en';
		}

		// @ts-ignore
		//const askText = ask[lng];

		/*if(!isDevMode() ) browser.tabs.create({
			url: `https://foe-helper.com/extension/update?lang=${lng}`
		});*/
	});


	/**
	 * Are we in DevMode?
	 *
	 * @returns {boolean}
	 */
	function isDevMode() {
		return !('update_url' in browser.runtime.getManifest());
	}


	const defaultInnoCDN = 'https://foede.innogamescdn.com/';


	/**
	 * creates the return value for a successfull api-call
	 * @param {any} data the data to send as an response
	 * @returns {{ok: true, data: any}}
	 */
	function APIsuccess(data) {
		return {ok: true, data: data};
	}


	/**
	 * creates the return value for an error
	 * @param {string} message the error message
	 * @returns {{ok: false, error: string}}
	 */
	function APIerror(message) {
		return {ok: false, error: message};
	}


	/**
	 * handles internal and external extension communication
	 * @param {any} request
	 * @param {browser.runtime.MessageSender} sender
	 * @returns {Promise<{ok: true, data: any} | {ok: false, error: string}>}
	 */
	async function handleWebpageRequests(request, sender) {
		"use strict";
		if (!sender.origin) sender.origin = sender.url;
		// remove sender.id if it was just a forwarded message, so it can't run into private API's
		if (typeof request === 'object' && request.type === 'packed') {
			delete sender.id;
			request = request.data;
		}
		if (typeof request !== 'object') return APIerror('expecting an object as message');
		if (typeof request.type !== 'string') return APIerror('expecting an "type": string');

		/** @type {string} */
		const type = request.type;

		switch (type) {
			case 'test': { // type
				return APIsuccess({type: 'testresponse', data: request});
			}

			case 'alerts': { // type
				// extended alerts-API for internal use
				if (sender.id === browser.runtime.id) {
					if (typeof request.action !== 'string') return APIerror('expecting an "action": string');
					const action = request.action;

					switch (action) {
						case 'getAll': { // action
							const alerts = await Alerts.getAll(null);
							const strippedAlerts = alerts.map(a => ({
								id: a.id,
								data: a.data,
								triggered: a.triggered,
								handled: a.handled,
								hasNotification: a.hasNotification,
							}));
							return APIsuccess(strippedAlerts);
						}

						case 'getAllRaw': { // action
							const alerts = await Alerts.getAll(null);
							return APIsuccess(alerts);
						}

						case 'setData': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('expecting an "id": integer');
							const data = Alerts.getValidData(request.data);
							const retId = await Alerts.setData(id, data);
							return APIsuccess(retId);
						}

						case 'previewId': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('expecting an "id": integer');

							const alert = await Alerts.get(id);
							if (alert == null) return APIerror(`alert #${id} not found`);

							// Deaktiviere die standard behandlung durch die entfernung der id
							delete alert.id;
							await Alerts.trigger(alert)
							return APIsuccess(true);
						}

						case 'delete': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('expecting an "id": integer');

							await Alerts.delete(id);
							return APIsuccess(true);
						}

					} // end of switch action

				} else { // limited alerts-API for external use
					if (!Number.isInteger(request.playerId)) return APIerror('malformed request: expected "playerId": integer');
					if (typeof request.action !== 'string') return APIerror('malformed request: expected "action": string');

					const playerId = request.playerId;
					const action = request.action;
					// @ts-ignore
					const server = sender.origin;

					switch (action) {
						case 'getAll': { // action
							const alerts = await Alerts.getAll({server, playerId});
							const strippedAlerts = alerts.map(a => (
								{
									id: a.id,
									data: a.data,
									triggered: a.triggered,
									handled: a.handled,
									hasNotification: a.hasNotification,
								}
							));
							return APIsuccess(strippedAlerts);
						}

						case 'get': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('malformed request: expected "id": integer');

							const alert = await Alerts.get(id);
							if (alert == null || alert.server !== server || alert.playerId !== playerId) return APIsuccess(undefined);
							const strippedAlert = {
								id: alert.id,
								data: alert.data,
								triggered: alert.triggered,
								handled: alert.handled,
								hasNotification: alert.hasNotification,
							};
							return APIsuccess(strippedAlert);
						}

						case 'create': { // action
							let data = null;
							try {
								data = Alerts.getValidData(request.data);
							} catch (e) {
								return APIerror(e);
							}
							const alertId = await  Alerts.create(data, server, playerId);
							return APIsuccess(alertId);
						}

						case 'setData': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('malformed request: expected "id": integer');

							let data = null;
							try {
								data = Alerts.getValidData(request.data);
							} catch (e) {
								return APIerror(e);
							}

							const alert = await Alerts.get(id);
							if (!alert || alert.server !== server || alert.playerId !== playerId) return APIsuccess(false);

							await Alerts.setData(id, data);
							return APIsuccess(true);
						}

						case 'preview': { // action
							let data = null;
							try {
								data = Alerts.getValidData(request.data);
							} catch (e) {
								return APIerror(e);
							}

							const alert = Alerts.createTemp(data, server, playerId);
							const id = await Alerts.trigger(alert);
							setTimeout(() => {
								browser.notifications.clear(id);
							}, 5000);

							return APIsuccess(true);
						}

						case 'triggerNow': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('malformed request: expected "id": integer');

							const alert = await Alerts.get(id);
							if (!alert || alert.server !== server || alert.playerId !== playerId) return APIsuccess(false);

							// browser alarms are only accurate to roughly a minute, so an open
							// game tab fires the alert on time and cancels the pending alarm
							const fired = await Alerts.triggerNow(id);
							if (fired) return APIsuccess(true);

							// the alarm usually wins the race by a few ms; report its recent
							// trigger anyway so the tab still plays the sound
							const current = await Alerts.get(id);
							return APIsuccess(!!current?.triggered && Math.abs(Date.now() - current.data.expires) < 60000);
						}

						case 'delete': { // action
							const id = request.id;
							if (!Number.isInteger(id)) return APIerror('malformed request: expected "id": integer');

							const alert = await Alerts.get(id);
							if (!alert || alert.server !== server || alert.playerId !== playerId) return APIsuccess(false);
							await Alerts.delete(id);
							return APIsuccess(true);
						}

					} // end of switch action

				} // end of limited alerts-API

				return APIerror(`unknown alerts action: ${request.action}`);
			} // end of alerts-API

			case 'push': { // type
				// targets per world and player, like the limited alerts-API
				if (!Number.isInteger(request.playerId)) return APIerror('malformed request: expected "playerId": integer');

				// @ts-ignore
				const server = sender.origin;
				let config = null;
				try {
					config = Push.getValidConfig(request.config);
				} catch (e) {
					return APIerror(e);
				}

				switch (request.action) {
					case 'setConfig': { // action
						await Push.setConfig(server, request.playerId, config);
						return APIsuccess(true);
					}

					case 'test': { // action
						if (!config) return APIerror('no push target set');
						const result = await Push.send(config, request.title || 'FoE Helper', request.body || '', server);
						return APIsuccess(result);
					}

					case 'phoneCode': { // action
						return APIsuccess(await Push.phoneCode());
					}

					case 'phoneStatus': { // action
						if (!config?.phone) return APIerror('no phone paired');
						try {
							return APIsuccess(await Push.phoneStatus(config.phone.code));
						} catch (e) {
							return APIerror(String(e.message || e));
						}
					}

					case 'guild': { // action
						// the error goes back as data: the box shows it (e.g. a guild channel with a new code)
						try {
							return APIsuccess(await Push.guild(request.call, request.body && typeof request.body === 'object' ? request.body : {}, server));
						} catch (e) {
							return APIsuccess({ error: String(e.message || e) });
						}
					}
				}
				return APIerror('malformed request: unknown "action"');
			}

			case 'message': { // type
				let t = request.time;
				const opt = {
					type: "basic",
					title: request.title,
					message: request.msg,
					iconUrl: "images/app48.png"
				};

				// Compose desktop message
				// @ts-ignore
				await browser.notifications.create(null, opt).then(id => {
					// Remove automatically after a defined timeout
					setTimeout(()=> {browser.notifications.clear(id)}, t);
				});
				return APIsuccess(true);
			}

			case 'storeData': { // type
				await browser.storage.local.set({ [request.key] : request.data });
				return APIsuccess(true);
			}

			case 'send2Api': { // type
				fetch(request.url, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json'
					},
					body: request.data
				});
				return APIsuccess(true);
			}

			case 'showNotification': { // type
				try {
					const title = request.title;
					const options = request.options;
					new Notification( title, {
						actions: options.actions,
						body: options.body,
						dir: 'ltr',
						icon: options.icon,
						renotify: !!(options.tag),
						requireInteraction: options.persistent,
						vibrate: options.vibrate,
						tag: options.tag,
					});
				}
				catch( error ){
					console.error('NotificationManager.notify: ', error );
					console.log(request);
					return APIsuccess(false);
				}
				return APIsuccess(true);
			}

		} // end of switch type

		return APIerror(`unknown request type: ${type}`);
	}


	browser.runtime.onMessage.addListener(handleWebpageRequests);
	browser.runtime.onMessageExternal.addListener(handleWebpageRequests);

	// End of the separation from the global scope
}
