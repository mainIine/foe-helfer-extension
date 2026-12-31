/*
 * **************************************************************************************
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * **************************************************************************************
 */

// the game only answers in the tab that is really played: a tab whose session moved to
// another device goes silent, so it can neither look newest nor overwrite anything
FoEproxy.addHandler('TimeService', 'updateTime', () => Sync.MarkActive());

// all databases are opened by the startup, wait for the main one
IndexDB.getDB().then(() => Sync.Start());


/**
 * @typedef SyncState
 * @property {string} device id of this device the state belongs to
 * @property {number} activeAt last answer of the game on this device (ms)
 * @property {number} syncedAt last complete sync (ms)
 * @property {Object<string, string>} uploaded part => signature of the uploaded content
 * @property {Object<string, string>} seen file id => hash of the content merged last
 */

/**
 * @typedef SyncTable
 * @property {() => Dexie} db database of the table
 * @property {(row: Object) => (string|number|undefined)} key identity of a row on every device (auto increment ids differ); undefined = the row is not synced
 * @property {(local: Object, remote: Object, newer: boolean) => Object} [pick] row to keep when both devices have it, the local one by default; `newer`: the other device was active later
 * @property {(row: Object, newer: boolean) => boolean} [adopt] whether a row only the other device has is taken over, always by default
 * @property {boolean} [guild] only synced between devices in the same guild
 */

/**
 * Device sync: keeps the collected data of a player (statistics, events, guild data) the
 * same on all devices, stored in the cloud storage of the player (see "Cloud" in background.js).
 *
 * Every device only writes its own files and merges the files of the others into its
 * databases, so no device can overwrite what another one collected. Rows are merged one by
 * one with the rules in Sync.Tables.
 * @namespace
 */
let Sync = {

	/** @type {number} layout version of the files, files of a later version are left alone */
	Format: 1,

	/** @type {number} longest time between two syncs while the game is played (ms) */
	MaxWait: 10 * 60 * 1000,

	/** @type {number} a pause of the game after which the changes go out right away (ms) */
	IdleWait: 60 * 1000,

	/** @type {number} other devices silent for this long are dropped, their data is merged (ms) */
	StaleAfter: 90 * 24 * 3600 * 1000,

	/** @type {?{connected: boolean, service: string, waiting: boolean, error: ?string, device: string, deviceName: string}} answer of background.js */
	Account: null,

	/** @type {Object<string, string>} storage services: id => brand name, which is the same in every language */
	Services: {
		google: 'Google Drive',
		dropbox: 'Dropbox',
		onedrive: 'OneDrive',
		icloud: 'iCloud',
	},

	/** @type {?string[]} ids of the services on offer right now, null = not asked yet */
	Offered: null,

	/** @type {{device: string, deviceName: string, modified: number, size: number}[]} devices with files in the storage */
	Devices: [],

	/** @type {?string} error code of the last sync, see Boxes.Sync.Error.* */
	Error: null,

	/** @type {?Promise<void>} running sync */
	Running: null,

	/** @type {number} last answer of the game in this session (ms), 0 = none yet */
	ActiveAt: 0,

	/** @type {number} last answer of the game before this session (ms) */
	PreviousActiveAt: 0,

	/** @type {boolean} true once a sync of this session went through */
	Merged: false,

	/** @type {number} last failed sync (ms) */
	FailedAt: 0,

	/** @type {?number} timer that waits for the end of the login */
	LoginTimer: null,

	/** @type {string[]} localStorage keys holding the last ranking; its timestamp is under the same key plus "Timestamp" */
	Rankings: ['GuildFights.NewAction', 'QiProgress.NewAction'],


	/**
	 * Tables of the "main" file with their merge rules. The rewards have files of their
	 * own per month (see Sync.RewardMonths), the building cache is loaded from the game anyway.
	 * @type {Object<string, SyncTable>}
	 */
	Tables: (() => {
		const main = () => IndexDB.db,
			guild = () => GuildMemberStat.db,
			time = value => +new Date(value || 0),
			byDate = row => +row.date,
			later = field => (l, r) => time(r[field]) > time(l[field]) ? { ...l, ...r } : l,
			higher = value => (l, r) => value(r) > value(l) ? { ...l, ...r } : l,
			// one record per hour or day: the device active later has the final values, today's are being written right now
			record = (l, r, newer) => newer && +l.date < +moment().startOf('day') ? { ...l, ...r } : { ...r, ...l },
			union = (a = [], b = [], key = x => x) => [...new Map([...a, ...b].map(x => [key(x), x])).values()];

		return {
			statsPlayerD: { db: main, key: byDate, pick: record },
			statsUnitsD: { db: main, key: byDate, pick: record },
			statsUnitsH: { db: main, key: byDate, pick: record },
			statsTreasurePlayerD: { db: main, key: byDate, pick: record },
			statsTreasurePlayerH: { db: main, key: byDate, pick: record },
			statsTreasureClanD: { db: main, key: byDate, pick: record },
			statsTreasureClanH: { db: main, key: byDate, pick: record },
			statsRewardTypes: { db: main, key: row => row.id },
			statsGBGPlayers: { db: main, key: byDate },
			statsGBGPlayerCache: { db: main, key: row => row.id, pick: later('date') },
			gbContributions: { db: main, key: row => `${+row.date}|${row.entityId}|${row.fp}` },

			// the game overview removes finished great buildings, an older device must not bring them back
			investhistory: {
				db: main,
				key: row => `${row.playerId}|${row.entity_id}`,
				adopt: (row, newer) => newer,
				pick: (l, r, newer) => {
					if (l.level !== r.level) return r.level > l.level ? { ...l, ...r } : l;

					const history = union(JSON.parse(l.fphistory || '[]'), JSON.parse(r.fphistory || '[]'), x => x.current_progress)
							.sort((a, b) => a.current_progress - b.current_progress),
						base = r.current_progress > l.current_progress ? { ...l, ...r } : { ...l };

					base.fphistory = JSON.stringify(history);
					if (newer && r.ishidden !== undefined) base.ishidden = r.ishidden;
					return base;
				},
			},

			Events: { db: () => EventHandler.db, key: row => row.eventid, pick: (l, r) => ({ ...r, ...l }) },
			// equal entries on one day are normal, only the uid tells them apart (see Sync.MarkEntries)
			ForgePointsStats: { db: () => StrategyPoints.db, key: row => row.uid },

			ranking: { db: () => GexStat.db, key: row => row.gexweek, pick: later('lastupdate') },
			participation: { db: () => GexStat.db, key: row => row.gexweek, pick: later('lastupdate') },

			player: { db: guild, guild: true, key: row => row.player_id, pick: later('updated') },
			gex: { db: guild, guild: true, key: row => `${row.player_id}|${row.gexweek}`, pick: higher(row => row.expeditionPoints || 0) },
			gbg: { db: guild, guild: true, key: row => `${row.player_id}|${row.gbgid}`, pick: higher(row => (row.battlesWon || 0) + 2 * (row.negotiationsWon || 0)) },
			activity: {
				db: guild,
				guild: true,
				key: row => row.player_id,
				pick: (l, r) => ({
					...(time(r.lastwarn) > time(l.lastwarn) ? { ...l, ...r } : l),
					warnings: union(l.warnings, r.warnings, x => `${+x.date}|${x.activity}`)
						.filter(x => !Sync.IsForgotten('activity', `${l.player_id}|${+x.date}`))
						.sort((a, b) => a.date - b.date),
				}),
			},
			forum: {
				db: guild,
				guild: true,
				key: row => row.player_id,
				pick: (l, r) => ({ ...(time(r.lastupdate) > time(l.lastupdate) ? r : l), message_id: union(l.message_id, r.message_id) }),
			},
		};
	})(),


	/**
	 * Tables with one entry per change of a player in a ranking: the first entry of a round is
	 * the total, the following ones are differences (see Sync.MergeSeries).
	 * @type {Object<string, {db: () => Dexie, table: string, round: string, fields: string[], sum: (row: Object) => number}>}
	 */
	Series: {
		gbgRounds: {
			db: () => Guild_fights.db,
			table: 'snapshots',
			round: 'gbground',
			fields: ['battles', 'negotiations', 'attrition'],
			sum: row => (row.sumBattles || 0) + 2 * (row.sumNegotiations || 0),
		},
		qiRounds: {
			db: () => QiProgress.db,
			table: 'snapshots',
			round: 'qiround',
			fields: ['actions', 'progress'],
			sum: row => row.actions || 0,
		},
	},


	/**
	 * @returns {string} localStorage key of the state of the current player
	 */
	StateKey: () => `SyncState_${ExtPlayerID}`,


	/**
	 * @returns {SyncState}
	 */
	State: () => {
		const state = { device: '', activeAt: 0, syncedAt: 0, uploaded: {}, seen: {}, ...JSON.parse(localStorage.getItem(Sync.StateKey()) || '{}') };

		// a backup of another device brings its state along, that one says nothing about this device
		return Sync.Account && state.device !== Sync.Account.device ? { device: Sync.Account.device, activeAt: 0, syncedAt: 0, uploaded: {}, seen: {} } : state;
	},


	/**
	 * @param {Partial<SyncState>} changes
	 */
	SaveState: (changes) => localStorage.setItem(Sync.StateKey(), JSON.stringify({ ...Sync.State(), ...changes })),


	/**
	 * Sends a request to the sync part of background.js.
	 *
	 * @param {string} action
	 * @param {Object} [payload]
	 * @returns {Promise<any>} answer, throws an error with a code (see Boxes.Sync.Error.*)
	 */
	Call: async (action, payload = {}) => {
		const answer = await MainParser.sendExtMessage({ type: 'sync', action, playerId: ExtPlayerID, ...payload }, 120000);

		if (answer === undefined) throw Object.assign(new Error('no answer'), { code: 'drive' });
		if (answer?.failed) throw Object.assign(new Error(answer.detail), { code: answer.failed });
		return answer;
	},


	/**
	 * Starts the sync of the session: merges what the other devices collected, then keeps
	 * the own files up to date.
	 *
	 * @returns {Promise<void>}
	 */
	Start: async () => {
		try {
			Sync.Account = await Sync.Call('status');
		}
		catch (e) {
			// an extension without the sync part in its background, e.g. right after an update
			return;
		}

		Sync.PreviousActiveAt = Sync.State().activeAt;

		// the start of the game comes first
		setTimeout(() => Sync.Run(), 5000);
		setInterval(() => Sync.Tick(), 15000);

		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden' && Sync.HasNews()) Sync.Run();
		});
	},


	/**
	 * Notes that the game answered in this tab.
	 */
	MarkActive: () => {
		Sync.ActiveAt = Date.now();
	},


	/**
	 * @returns {boolean} true if the game was played here since the last sync
	 */
	HasNews: () => !!Sync.Account?.connected && Sync.ActiveAt > Sync.State().syncedAt,


	/**
	 * Syncs once the game pauses (the player may be on the way to another device), at the
	 * latest after Sync.MaxWait.
	 */
	Tick: () => {
		if (Sync.Running || !Sync.HasNews()) return;

		Sync.SaveState({ activeAt: Sync.ActiveAt });

		const now = Date.now(),
			pause = now - Sync.ActiveAt,
			// no hammering after an error
			since = now - Math.max(Sync.State().syncedAt, Sync.FailedAt);

		if (since > Sync.MaxWait || (pause > Sync.IdleWait && since > Sync.IdleWait)) Sync.Run();
	},


	/**
	 * Merges the files of the other devices and uploads the own changes. Runs one at a time.
	 *
	 * @returns {Promise<void>}
	 */
	Run: () => {
		if (!Sync.Account?.connected) return Promise.resolve();

		Sync.Running ??= Sync.Transfer()
			.then(() => { Sync.Error = null; })
			.catch(async e => {
				console.warn('FoE Helper: sync failed', e);
				Sync.Error = e.code || 'drive';
				Sync.FailedAt = Date.now();
				if (Sync.Error !== 'login') return;
				Sync.Account = await Sync.Call('status').catch(() => Sync.Account);
				Sync.Offered ??= await Sync.Call('services').catch(() => null);
			})
			.finally(() => {
				Sync.Running = null;
				Sync.Render();
			});

		Sync.Render();
		return Sync.Running;
	},


	/**
	 * One sync. The upload only follows a complete merge: a device that lost its data
	 * (Safari clears unused pages after a week) gets it back first.
	 *
	 * @returns {Promise<void>}
	 */
	Transfer: async () => {
		const files = await Sync.Call('list'),
			startedAt = Date.now(),
			months = Sync.RewardMonths(),
			{ device } = Sync.Account;

		await Sync.MarkEntries();

		let merged = false;

		for (const file of files) {
			const { seen, uploaded } = Sync.State();

			// the own files only matter if this device does not know them anymore
			if (seen[file.id] === file.hash || (file.device === device && uploaded[file.part] !== undefined)) continue;
			if (file.part !== 'main' && !months.includes(file.part)) continue;

			const content = await Sync.Unpack(await Sync.Call('download', { id: file.id }));

			// a later version of the helper wrote it: nothing to merge here before the update
			if (content.format > Sync.Format) continue;

			merged = await Sync.Merge(content) || merged;
			Sync.SaveState({ seen: { ...Sync.State().seen, [file.id]: file.hash } });
		}

		// merged rows may be older than what is kept
		if (merged) await IndexDB.GarbageCollector();

		Sync.Merged = true;

		const own = files.filter(f => f.device === device),
			saved = [];

		for (const part of ['main', ...months]) {
			const content = await Sync.Collect(part),
				file = own.find(f => f.part === part);

			if (!content || (file && Sync.State().uploaded[part] === content.signature)) continue;

			const { id, hash } = await Sync.Call('upload', { part, id: file?.id, data: await Sync.Pack(content.data) });

			saved.push(id);
			Sync.SaveState({
				uploaded: { ...Sync.State().uploaded, [part]: content.signature },
				seen: { ...Sync.State().seen, [id]: hash },
			});
		}

		await Sync.CleanUp(files, saved, months);

		Sync.SaveState({ syncedAt: startedAt, activeAt: Math.max(Sync.ActiveAt, Sync.State().activeAt) });
		Sync.SetDevices(files, startedAt);
	},


	/**
	 * Deletes files nobody needs anymore: rewards of months that are no longer kept, second
	 * files of one part (after an upload whose answer got lost) and devices silent for months.
	 *
	 * @param {Object[]} files files before the upload, newest first
	 * @param {string[]} saved ids of the files uploaded just now
	 * @param {string[]} months kept reward months
	 * @returns {Promise<void>}
	 */
	CleanUp: async (files, saved, months) => {
		const { device } = Sync.Account,
			{ seen } = Sync.State(),
			known = new Set(),
			ids = [];

		for (const file of files) {
			const name = `${file.device}_${file.part}`,
				double = known.has(name),
				expired = file.part !== 'main' && !months.includes(file.part),
				stale = file.device !== device && (expired || seen[file.id] === file.hash)
					&& !files.some(f => f.device === file.device && Date.now() - f.modified < Sync.StaleAfter);

			known.add(name);
			if ((file.device === device && (double || expired)) || stale) ids.push(file.id);
		}

		if (ids.length) await Sync.Call('remove', { ids });

		// forget the hashes of deleted files
		const left = new Set([...files.map(f => f.id), ...saved].filter(id => !ids.includes(id)));
		Sync.SaveState({ seen: Object.fromEntries(Object.entries(seen).filter(([id]) => left.has(id))) });
	},


	/**
	 * Sums up the files per device for the box.
	 *
	 * @param {Object[]} files
	 * @param {number} [ownTime] time of the last sync of this device
	 */
	SetDevices: (files, ownTime = Sync.State().syncedAt) => {
		const { device, deviceName } = Sync.Account,
			devices = { [device]: { device, deviceName, modified: ownTime, size: 0 } };

		for (const file of files) {
			const entry = devices[file.device] ??= { device: file.device, deviceName: file.deviceName, modified: 0, size: 0 };
			entry.size += file.size;
			if (file.device !== device) entry.modified = Math.max(entry.modified, file.modified);
		}

		Sync.Devices = Object.values(devices).sort((a, b) => (b.device === device) - (a.device === device) || b.modified - a.modified);
	},


	/**
	 * @returns {string[]} parts of the rewards, one per month kept by IndexDB.GarbageCollector, e.g. "rewards-2026-12"
	 */
	RewardMonths: () => {
		const months = [];

		// one month ahead: the time zone of the player may already be there
		for (let month = moment.utc().subtract(1, 'years').startOf('year'); month.isSameOrBefore(moment.utc().add(1, 'days')); month.add(1, 'months')) {
			months.push(`rewards-${month.format('YYYY-MM')}`);
		}

		return months;
	},


	/**
	 * @param {string} part e.g. "rewards-2026-12"
	 * @returns {Dexie.Collection} rewards of the month
	 */
	RewardsOf: (part) => {
		const start = moment.utc(part.slice(8), 'YYYY-MM');
		return IndexDB.db.statsRewards.where('date').between(start.toDate(), start.clone().add(1, 'months').toDate(), true, false);
	},


	/**
	 * Gives the FP collector entries an id that stays the same on every device. Entries from
	 * before the first sync get one from their content: a backup copied to another device
	 * holds the same entries, they must not count twice.
	 *
	 * @returns {Promise<void>}
	 */
	MarkEntries: async () => {
		const first = !Sync.State().syncedAt && !Object.keys(Sync.State().seen).length,
			{ device } = Sync.Account;

		await StrategyPoints.db.ForgePointsStats
			.filter(row => row.uid === undefined)
			.modify(row => { row.uid = first ? `${row.id}|${row.date}|${row.event}|${row.amount}` : `${device}-${row.id}-${Date.now().toString(36)}`; });
	},


	/**
	 * Collects the content of one file.
	 *
	 * @param {string} part "main" or a month of the rewards
	 * @returns {Promise<?{data: Object, signature: string}>} null if there is nothing to store
	 */
	Collect: async (part) => {
		const head = {
			format: Sync.Format,
			part,
			world: ExtWorld,
			playerId: ExtPlayerID,
			guildId: ExtGuildID,
			activeAt: Math.max(Sync.ActiveAt, Sync.State().activeAt),
		};

		if (part !== 'main') {
			// rewards are only ever added, so their number tells whether anything changed
			const count = await Sync.RewardsOf(part).count();
			return count ? { data: { ...head, tables: { statsRewards: await Sync.RewardsOf(part).toArray() } }, signature: String(count) } : null;
		}

		const content = { tables: {}, series: {}, rankings: {}, forgotten: Sync.Forgotten() };

		for (const [name, { db }] of Object.entries(Sync.Tables)) {
			const table = db().table(name),
				{ auto, keyPath } = table.schema.primKey;

			content.tables[name] = (await table.toArray()).map(row => {
				if (auto) delete row[keyPath];
				return row;
			});
		}

		for (const [name, { db, table }] of Object.entries(Sync.Series)) {
			content.series[name] = { snapshots: await db().table(table).toArray(), history: await db().history.toArray() };
		}

		for (const key of Sync.Rankings) {
			if (localStorage.getItem(key)) content.rankings[key] = { value: localStorage.getItem(key), time: Number(localStorage.getItem(`${key}Timestamp`)) || 0 };
		}

		const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(Sync.Stringify(content))));

		return { data: { ...head, ...content }, signature: Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') };
	},


	/**
	 * JSON that keeps dates (as {"$date": ms}).
	 *
	 * @param {any} data
	 * @returns {string}
	 */
	Stringify: (data) => JSON.stringify(data, function (key, value) {
		// the value was already turned into a string by Date.toJSON, the holder still has the date
		return this[key] instanceof Date ? { $date: +this[key] } : value;
	}),


	/**
	 * @param {Object} data
	 * @returns {Promise<string>} gzipped JSON as base64
	 */
	Pack: async (data) => {
		const stream = new Blob([Sync.Stringify(data)]).stream().pipeThrough(new CompressionStream('gzip')),
			blob = await new Response(stream).blob();

		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(blob);
		});
	},


	/**
	 * @param {string} text gzipped JSON as base64
	 * @returns {Promise<Object>}
	 */
	Unpack: async (text) => {
		const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0)),
			json = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

		return JSON.parse(json, (key, value) => value && typeof value === 'object' && typeof value.$date === 'number' ? new Date(value.$date) : value);
	},


	/**
	 * Merges the content of a file into the databases of this device.
	 *
	 * @param {Object} content
	 * @returns {Promise<boolean>} true if anything changed here
	 */
	Merge: async (content) => {
		if (content.world !== ExtWorld || content.playerId !== ExtPlayerID) return false;

		// the first sync comes right after the start: what counts is when this device was played before
		const newer = content.activeAt > (Sync.Merged ? Sync.ActiveAt : Sync.PreviousActiveAt);
		let changed = false;

		if (content.part !== 'main') {
			const table = IndexDB.db.statsRewards,
				known = new Set((await Sync.RewardsOf(content.part).primaryKeys()).map(Number)),
				rows = content.tables.statsRewards.filter(row => !known.has(+row.date));

			if (rows.length) await table.bulkPut(rows);
			return rows.length > 0;
		}

		await Sync.TakeForgotten(content.forgotten);

		for (const [name, rule] of Object.entries(Sync.Tables)) {
			if (rule.guild && content.guildId !== ExtGuildID) continue;
			changed = await Sync.MergeTable(name, rule, content.tables[name] || [], newer) || changed;
		}

		for (const [name, rule] of Object.entries(Sync.Series)) {
			if (content.series[name]) changed = await Sync.MergeSeries(rule, content.series[name]) || changed;
		}

		// the next ranking is compared with the last one, no matter which device saw it
		for (const [key, { value, time }] of Object.entries(content.rankings)) {
			if (!Sync.Rankings.includes(key) || time <= (Number(localStorage.getItem(`${key}Timestamp`)) || 0)) continue;
			localStorage.setItem(key, value);
			localStorage.setItem(`${key}Timestamp`, time);
			changed = true;
		}

		return changed;
	},


	/**
	 * Merges the rows of another device into a table.
	 *
	 * @param {string} name
	 * @param {SyncTable} rule
	 * @param {Object[]} remote
	 * @param {boolean} newer the other device was active later than this one
	 * @returns {Promise<boolean>} true if anything changed here
	 */
	MergeTable: async (name, { db, key, pick = l => l, adopt = () => true }, remote, newer) => {
		const table = db().table(name),
			{ auto, keyPath } = table.schema.primKey;

		return db().transaction('rw', table, async () => {
			const local = new Map((await table.toArray()).map(row => [key(row), row])),
				rows = [];

			for (const row of remote) {
				const id = key(row),
					own = local.get(id);

				if (id === undefined || Sync.IsForgotten(name, id, row)) continue;

				if (!own) {
					if (adopt(row, newer)) rows.push(row);
					continue;
				}

				const best = pick(own, row, newer);
				if (auto) best[keyPath] = own[keyPath];
				if (Sync.Stringify(Sync.Sorted(best)) !== Sync.Stringify(Sync.Sorted(own))) rows.push(best);
			}

			if (rows.length) await table.bulkPut(rows);
			return rows.length > 0;
		});
	},


	/**
	 * @param {Object} row
	 * @returns {Object} copy with its fields in alphabetical order, to compare two rows
	 */
	Sorted: (row) => Object.fromEntries(Object.keys(row).filter(k => row[k] !== undefined).sort().map(k => [k, row[k]])),


	/**
	 * Merges the entries of a ranking. The entries of a player are differences since the last
	 * look on that device, so both devices may hold the same fights in different slices.
	 * Added up they give the total at every look, these totals are true on any device: they
	 * are put in one line and turned into differences again.
	 *
	 * @param {Object} rule see Sync.Series
	 * @param {{snapshots: Object[], history: Object[]}} remote
	 * @returns {Promise<boolean>} true if anything changed here
	 */
	MergeSeries: async ({ db, table, round, fields, sum }, remote) => {
		const snapshots = db().table(table),
			history = db().history;

		return db().transaction('rw', snapshots, history, async () => {
			const local = await snapshots.toArray(),
				groups = {},
				addTotals = (rows, name) => {
					const totals = {};

					for (const row of [...rows].sort((a, b) => a.time - b.time)) {
						const group = `${row[round]}|${row.player_id}`,
							total = totals[group] ??= fields.map(() => 0),
							looks = (groups[group] ??= { local: [], remote: [], looks: new Map() }).looks;

						fields.forEach((field, i) => { total[i] += row[field] || 0; });
						groups[group][name].push(row);

						const known = looks.get(row.time);
						looks.set(row.time, { row, total: known ? known.total.map((v, i) => Math.max(v, total[i])) : [...total] });
					}
				};

			addTotals(local, 'local');
			addTotals(remote.snapshots, 'remote');

			let changed = false;

			for (const group of Object.values(groups)) {
				if (!group.remote.length) continue;

				let before = null;
				const rows = [];

				for (const { row, total } of [...group.looks.values()].sort((a, b) => a.row.time - b.row.time)) {
					const now = before ? total.map((v, i) => Math.max(v, before[i])) : total,
						gain = now.map((v, i) => v - (before ? before[i] : 0));

					if (!before || gain.some(v => v > 0)) rows.push({ ...row, ...Object.fromEntries(fields.map((field, i) => [field, gain[i]])) });
					before = now;
				}

				const flat = list => list.map(row => [row.time, ...fields.map(field => row[field] || 0)].join()).join(';');
				if (flat(rows) === flat(group.local)) continue;

				await snapshots.bulkDelete(group.local.map(row => [row.player_id, row[round], row.time]));
				await snapshots.bulkPut(rows);
				changed = true;
			}

			for (const row of remote.history) {
				const own = await history.get(row[round]);
				if (own && sum(own) >= sum(row)) continue;
				await history.put(row);
				changed = true;
			}

			return changed;
		});
	},


	/**
	 * Entries the player deleted, so another device does not bring them back.
	 *
	 * @returns {Object<string, number>} "<table>|<key>" => time of the deletion (ms)
	 */
	Forgotten: () => JSON.parse(localStorage.getItem(`SyncForgotten_${ExtPlayerID}`) || '{}'),


	/**
	 * Notes a deleted entry.
	 *
	 * @param {string} table
	 * @param {string} [key='*'] key of the entry (see Sync.Tables), "*" for everything stored so far
	 */
	Forget: (table, key = '*') => {
		if (!Sync.Account?.connected) return;
		localStorage.setItem(`SyncForgotten_${ExtPlayerID}`, JSON.stringify({ ...Sync.Forgotten(), [`${table}|${key}`]: Date.now() }));
	},


	/**
	 * @param {string} table
	 * @param {string|number} key
	 * @param {Object} [row]
	 * @returns {boolean} true if the player deleted the entry on one of the devices
	 */
	IsForgotten: (table, key, row) => {
		const list = Sync.Forgotten(),
			all = list[`${table}|*`];

		return list[`${table}|${key}`] !== undefined || (all !== undefined && +new Date(row?.lastupdate || 0) <= all);
	},


	/**
	 * Takes over the deletions of another device. They are kept for a year.
	 *
	 * @param {Object<string, number>} [remote]
	 * @returns {Promise<void>}
	 */
	TakeForgotten: async (remote = {}) => {
		const own = Sync.Forgotten(),
			fresh = Object.entries(remote).filter(([key, time]) => !(own[key] >= time));

		if (!fresh.length) return;

		const limit = Date.now() - 365 * 24 * 3600 * 1000;
		localStorage.setItem(`SyncForgotten_${ExtPlayerID}`, JSON.stringify(
			Object.fromEntries(Object.entries({ ...own, ...Object.fromEntries(fresh) }).filter(([, time]) => time > limit))
		));

		for (const name of new Set(fresh.map(([key]) => key.split('|')[0]))) {
			const rule = Sync.Tables[name];
			if (!rule) continue;

			const table = rule.db().table(name),
				gone = (await table.toArray()).filter(row => Sync.IsForgotten(name, rule.key(row), row));

			await table.bulkDelete(gone.map(row => row[table.schema.primKey.keyPath]));

			// activity warnings are deleted one by one inside the row of the player
			if (name === 'activity') await table.toCollection().modify(row => { row.warnings = rule.pick(row, row).warnings; });
		}
	},


	/**
	 * Opens the box or closes it when it is open.
	 */
	init: () => {
		if ($('#Sync').length) {
			HTML.CloseOpenBox('Sync');
			return;
		}

		HTML.Box({
			id: 'Sync',
			title: i18n('Boxes.Sync.Title'),
			auto_close: true,
			dragdrop: true,
			minimize: true,
		});
		HTML.AddCssFile('sync');

		$('#SyncBody')
			.on('click', '.sync-connect', e => Sync.Connect(e.currentTarget.dataset.service))
			.on('click', '.sync-switch', e => Sync.Switch(e.currentTarget.dataset.service))
			.on('click', '.sync-now', () => Sync.Run())
			.on('click', '.sync-code-send', () => Sync.SendCode($('#SyncBody .sync-code').val()))
			.on('click', '.sync-disconnect', () => Sync.Disconnect(false))
			.on('click', '.sync-wipe', () => {
				if (confirm(i18n('Boxes.Sync.WipeConfirm'))) Sync.Disconnect(true);
			});

		Sync.Refresh();
	},


	/**
	 * Reads the state of the account and shows it.
	 *
	 * @returns {Promise<void>}
	 */
	Refresh: async () => {
		try {
			Sync.Account = await Sync.Call('status');
			if (Sync.Account.connected && !Sync.Devices.length) Sync.SetDevices(await Sync.Call('list'));
			if (Sync.Account.waiting) Sync.WaitForLogin();
			if (!Sync.Account.connected) {
				// a login that failed or ended before the game was loaded
				Sync.Error ??= Sync.Account.error;
				Sync.Offered ??= await Sync.Call('services');
			}
		}
		catch (e) {
			Sync.Error = e.code || 'drive';
		}

		Sync.Render();

		// here they are only needed for a change of the service, the box does not wait for them
		if (Sync.Account?.connected && !Sync.Offered) {
			Sync.Offered = await Sync.Call('services').catch(() => null);
			Sync.Render();
		}
	},


	/**
	 * Opens the login of a storage service in a new tab.
	 *
	 * @param {string} service see Sync.Services
	 * @returns {Promise<void>}
	 */
	Connect: async (service) => {
		Sync.Error = null;

		try {
			await Sync.Call('connect', { service });
			Object.assign(Sync.Account, { service, waiting: true });
			Sync.WaitForLogin();
		}
		catch (e) {
			Sync.Error = e.code || 'drive';
		}

		Sync.Render();
	},


	/**
	 * Moves this device to another storage service. The files in the old one stay for the
	 * devices that still use it.
	 *
	 * @param {string} service see Sync.Services
	 * @returns {Promise<void>}
	 */
	Switch: async (service) => {
		await Sync.Disconnect(false);
		if (!Sync.Account?.connected) await Sync.Connect(service);
	},


	/**
	 * Checks every few seconds whether the login in the other tab is done.
	 */
	WaitForLogin: () => {
		clearInterval(Sync.LoginTimer);

		Sync.LoginTimer = setInterval(async () => {
			const account = await Sync.Call('status').catch(() => null);
			if (!account || account.waiting) return;

			clearInterval(Sync.LoginTimer);
			Sync.Account = account;
			Sync.Error = account.error;
			Sync.Render();
			Sync.Run();
		}, 2000);
	},


	/**
	 * Finishes the login with the code shown on foe-helper.com/sync/, for browsers that keep
	 * the extension off that page.
	 *
	 * @param {string} text "<state>.<code>"
	 * @returns {Promise<void>}
	 */
	SendCode: async (text) => {
		const [, state, code] = String(text || '').trim().match(/^([\w-]+)\.(.+)$/) || [];

		// a wrong code is told right here, a right one ends the waiting (see Sync.WaitForLogin)
		if (!code || !await Sync.Call('code', { state, code }).catch(() => false)) {
			Sync.Error = 'code';
			Sync.Render();
		}
	},


	/**
	 * Ends the sync on this device; the data collected so far stays here.
	 *
	 * @param {boolean} wipe also delete the files of all devices in the storage
	 * @returns {Promise<void>}
	 */
	Disconnect: async (wipe) => {
		try {
			await Sync.Running;
			await Sync.Call('disconnect', { wipe });
			localStorage.removeItem(Sync.StateKey());
			Sync.Devices = [];
			Sync.Error = null;
		}
		catch (e) {
			Sync.Error = e.code || 'drive';
		}

		await Sync.Refresh();
	},


	/**
	 * Fills the open box.
	 */
	Render: () => {
		if (!$('#Sync').length) return;

		const { connected, service, waiting, device } = Sync.Account || {},
			error = Sync.Error ? `<p class="sync-error">${i18n(`Boxes.Sync.Error.${Sync.Error}`)}</p>` : '',
			ago = time => time ? moment(time).fromNow() : i18n('Boxes.Sync.Never'),
			typed = $('#SyncBody .sync-code').val() || '',
			offered = Object.keys(Sync.Services).filter(id => Sync.Offered?.includes(id)),
			others = offered.filter(id => id !== service),
			buttons = (ids, css) => `<div class="sync-buttons">${ids.map(id => `<button class="btn ${css(id)}" data-service="${id}">${Sync.Services[id]}</button>`).join('')}</div>`;

		if (!connected) {
			$('#SyncBody').html(`<div class="sync-content dark-bg">
				<p>${i18n('Boxes.Sync.Intro')}</p>
				<p class="sync-hint">${i18n('Boxes.Sync.Privacy')}</p>
				${error}
				${offered.length ? `<p>${i18n('Boxes.Sync.Connect')}</p>
				${buttons(offered, id => `sync-connect${waiting && id !== service ? '' : ' btn-green'}`)}` : ''}
				${waiting ? `<p class="sync-hint">${service === 'icloud' ? `${i18n('Boxes.Sync.StaySignedIn')} ` : ''}${i18n('Boxes.Sync.Waiting')}</p>
				<div class="sync-code-row">
					<input type="text" class="sync-code" placeholder="${i18n('Boxes.Sync.CodeLabel')}" value="${HTML.escapeHtml(typed)}" autocomplete="off">
					<button class="btn sync-code-send">${i18n('Boxes.Sync.CodeSend')}</button>
				</div>` : ''}
			</div>`);
			return;
		}

		$('#SyncBody').html(`<div class="sync-content dark-bg">
			<p class="sync-hint">${Sync.Services[service]}</p>
			<p class="sync-state">${HTML.i18nReplacer(i18n('Boxes.Sync.LastSync'), { time: ago(Sync.State().syncedAt) })}</p>
			${error}
			<button class="btn btn-green sync-now"${Sync.Running ? ' disabled' : ''}>${i18n('Boxes.Sync.Now')}</button>
		</div>
		<table class="foe-table">
			<thead><tr><th>${i18n('Boxes.Sync.Device')}</th><th>${i18n('Boxes.Sync.Changed')}</th></tr></thead>
			<tbody>${Sync.Devices.map(d => `<tr>
				<td>${HTML.escapeHtml(d.deviceName)}${d.device === device ? ` <small>(${i18n('Boxes.Sync.ThisDevice')})</small>` : ''}</td>
				<td>${ago(d.modified)}</td>
			</tr>`).join('')}</tbody>
		</table>
		<div class="sync-content dark-bg">
			<p class="sync-hint">${i18n('Boxes.Sync.Privacy')}</p>
			${others.length ? `<p>${i18n('Boxes.Sync.Switch')}</p>
			${buttons(others, () => 'sync-switch')}` : ''}
			<div class="sync-buttons">
				<button class="btn sync-disconnect">${i18n('Boxes.Sync.Disconnect')}</button>
				<button class="btn btn-delete sync-wipe">${i18n('Boxes.Sync.Wipe')}</button>
			</div>
		</div>
		${Sync.Running ? `<div class="sync-overlay" role="status"><span class="sync-spinner"></span>${i18n('Boxes.Sync.Running')}</div>` : ''}`);
	},
};
