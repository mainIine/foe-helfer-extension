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

/**
 * @typedef ReminderOccasion
 * @property {number} end server time (s) of the occasion (end of the expedition, moment the attempts are full)
 * @property {string} title
 * @property {function(number): string} body text for the given server time of firing
 */

/**
 * @typedef ReminderPlan
 * @property {number} key the occasion: one reminder per occasion and slot
 * @property {number} at server time (s) the reminder is due
 * @property {string} title
 * @property {function(number): string} body text for the given server time of firing
 */

/**
 * Reminders for what is easily forgotten: the guild expedition before it ends unfinished,
 * PvP arena attempts before they are full, the "all ready" bell of the Quantum Incursion
 * and the settlement, the bells of the focus targets on the battlegrounds. They are
 * browser alerts like all others; the background script pushes the kinds the player
 * wants to the phone: paired via QR code (Web Push of foe-helper.com), Discord or ntfy.
 * @namespace
 */
let Reminders = {

	/** Kinds in the order of the box; gex and arena are alerts of this module, stock reports of StockAlarm, the others bells of their modules */
	Kinds: ['gex', 'arena', 'guild_raids', 'cultural_outpost', 'gbg', 'stock', 'other'],

	/**
	 * lead: reminder in hours (gex) or minutes (arena) before the occasion; again: additional reminder in minutes
	 * before it, 0 = none; level: expedition level to finish
	 * @type {Object<string, {on?: boolean, push: boolean, lead?: number, again?: number, level?: number}>}
	 */
	Defaults: {
		gex: { on: false, push: false, lead: 24, again: 0, level: 4 },
		arena: { on: false, push: false, lead: 30, again: 0 },
		guild_raids: { on: false, push: false },
		cultural_outpost: { on: false, push: false },
		gbg: { on: false, push: false },
		stock: { on: true, push: false },
		other: { push: false },
	},

	/** @type {Object<string, Object>} settings per kind, kept in localStorage */
	Settings: {},

	/**
	 * push targets, kept in localStorage (per world); guild: code of the guild channel, its admin code
	 * when this player created it, and the admin's setting for the end of the expedition
	 * @type {{discord: {url: string, mention: string}, ntfy: {url: string}, phone: {code: string}, guild: {code: string, admin: string, gex: boolean, hours: number}}}
	 */
	Targets: { discord: { url: '', mention: '' }, ntfy: { url: '' }, phone: { code: '' }, guild: { code: '', admin: '', gex: false, hours: 3 } },

	/** @type {?{devices: Object[], pending: number, error?: string}} last status of the paired phones */
	Phone: null,

	PhoneTimer: null,

	/** @type {?{devices?: number, pending?: number, admin?: boolean, error?: string}} last status of the guild channel */
	Guild: null,

	GuildTimer: null,

	/** @type {?{key: string, seen: number, at: number}} last report to the guild channel: content, game time of its data, sent at */
	GuildLast: null,

	/** guild code the server no longer accepts (new code, other guild): no reports until it changes */
	GuildBlocked: '',

	/** Races of the guild channel (🏁): province id → unlock time the mark was set for */
	GuildRaces: {},

	/** local time (ms) the races were last asked for or came with an answer of the server */
	RacesAt: 0,

	/** seconds after which races on the screen are read anew from the guild channel (the watch looks every 5 s: half a minute at most) */
	RacesEvery: 25,

	RacesTimer: null,

	RacesBusy: false,

	/** game time of the latest expedition data from the server this session (the stored state may be old) */
	GexSeenAt: 0,

	/** Alerts of this module: the reminder at the lead time and the optional additional one ("kind:again"), also their alert tags */
	Slots: ['gex', 'gex:again', 'arena', 'arena:again'],

	/** @type {Object<string, {key: number, expires: number, id: number}>} last alert per slot: occasion, local time (ms) and id, kept in localStorage */
	State: {},

	/** PvP arena attempts: stock, last refill and time of the stock (server s), moment the stock is full */
	Arena: { count: null, last: null, stockAt: null, fullAt: null },

	/** @type {Object[]} alerts as read by the last sync */
	Stored: [],

	SyncTimer: null,
	TickTimer: null,
	Busy: false,
	Again: false,


	/**
	 * Reads settings, targets and state and hands the targets to the background script
	 *
	 * @returns {void}
	 */
	init: () => {
		const saved = JSON.parse(localStorage.getItem('RemindersSettings') || '{}'),
			targets = JSON.parse(localStorage.getItem('RemindersTargets') || '{}');

		Reminders.Settings = Object.fromEntries(Reminders.Kinds.map(kind => [kind, { ...Reminders.Defaults[kind], ...saved[kind] }]));
		Reminders.Targets = {
			discord: { url: '', mention: '', ...targets.discord },
			ntfy: { url: '', ...targets.ntfy },
			phone: { code: '', ...targets.phone },
			guild: { code: '', admin: '', gex: false, hours: 3, ...targets.guild },
		};
		Reminders.State = JSON.parse(localStorage.getItem('RemindersState') || '{}');

		Reminders.SendTargets();
		Reminders.Schedule();
		Reminders.SyncGuild();

		// the watch itself decides whether there is anything to ask for
		clearInterval(Reminders.RacesTimer);
		Reminders.RacesTimer = setInterval(Reminders.WatchRaces, 5000);
		$(document).off('visibilitychange.reminders').on('visibilitychange.reminders', Reminders.WatchRaces);
	},


	/**
	 * Is the reminder of a kind switched on?
	 *
	 * @param {string} kind
	 * @returns {boolean}
	 */
	IsOn: (kind) => !!Reminders.Settings[kind]?.on,


	/**
	 * Opens the box or closes it when open
	 *
	 * @returns {void}
	 */
	Show: () => {
		if ($('#Reminders').length > 0) {
			HTML.CloseOpenBox('Reminders');
			return;
		}

		HTML.Box({
			id: 'Reminders',
			title: i18n('Boxes.Reminders.Title'),
			auto_close: true,
			dragdrop: true,
			minimize: true,
			resize: true,
		});
		HTML.AddCssFile('reminders');

		Reminders.Build();
		Reminders.Schedule();
	},


	/**
	 * Builds the content of the box: one row per kind, the push targets below
	 *
	 * @returns {void}
	 */
	Build: () => {
		const s = Reminders.Settings,
			t = Reminders.Targets,
			number = (kind, field, min, max) => `<input type="number" class="reminders-number" data-kind="${kind}" data-field="${field}" min="${min}" max="${max}" value="${s[kind][field]}">`,
			level = `<select class="reminders-number" data-kind="gex" data-field="level">${[1, 2, 3, 4, 5].map(l => `<option value="${l}"${l === s.gex.level ? ' selected' : ''}>${l}</option>`).join('')}</select>`,
			again = (kind, max) => '<br>' + HTML.i18nReplacer(i18n('Boxes.Reminders.Again'), { minutes: number(kind, 'again', 0, max) }),
			when = {
				gex: HTML.i18nReplacer(i18n('Boxes.Reminders.Gex.Lead'), { hours: number('gex', 'lead', 1, 167), level }) + again('gex', 1440),
				arena: HTML.i18nReplacer(i18n('Boxes.Reminders.Arena.Lead'), { minutes: number('arena', 'lead', 0, 480) }) + again('arena', 480),
				guild_raids: i18n('Boxes.Reminders.Map.Lead'),
				cultural_outpost: i18n('Boxes.Reminders.Map.Lead'),
				gbg: i18n('Boxes.Reminders.Gbg.Lead'),
				stock: `${i18n('Boxes.Reminders.Stock.Lead')}<br><button class="btn btn-slim" id="reminders-stock">${i18n('Boxes.Reminders.Stock.Setup')}</button>`,
				other: i18n('Boxes.Reminders.Other.Lead'),
			},
			webhooks = (typeof Discord !== 'undefined' ? Discord.WebHooksUrls : []).filter(hook => hook?.url),
			// one framed section per push target; its title carries the help tooltip
			group = (name, title, tooltip, sub, body) => `<section class="reminders-push-group" data-group="${name}">
				<h3><label data-original-title="${HTML.i18nTooltip(i18n(tooltip))}">${title}</label><small>${sub}</small></h3>
				${body}
			</section>`,
			rows = Reminders.Kinds.map(kind => `<tr class="${s[kind].on || kind === 'other' ? '' : 'off'}" data-kind="${kind}">
				<td class="text-center">${kind === 'other' ? '' : `<input type="checkbox" class="reminders-on" data-kind="${kind}"${s[kind].on ? ' checked' : ''}>`}</td>
				<td><strong>${i18n(kind === 'stock' ? 'Boxes.LowStock.Title' : `Boxes.Reminders.${Reminders.I18nKey(kind)}.Title`)}</strong><br><small>${when[kind]}</small></td>
				<td class="reminders-state" id="reminders-state-${kind}"></td>
				<td class="text-center"><input type="checkbox" class="reminders-push" data-kind="${kind}"${s[kind].push ? ' checked' : ''}></td>
			</tr>`);

		$('#RemindersBody').html(`<table class="foe-table reminders-table">
				<thead><tr>
					<th></th>
					<th>${i18n('Boxes.Reminders.ColWhat')}</th>
					<th>${i18n('Boxes.Reminders.ColState')}</th>
					<th class="text-center" data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.ColPushTT'))}">${i18n('Boxes.Reminders.ColPush')}</th>
				</tr></thead>
				<tbody>${rows.join('')}</tbody>
			</table>
			<div class="reminders-push-targets">
				<h2>${i18n('Boxes.Reminders.Push.Title')}</h2>
				${group('phone', i18n('Boxes.Reminders.Push.Phone'), 'Boxes.Reminders.Push.PhoneTT', i18n('Boxes.Reminders.Push.PhoneSub'), '<div class="reminders-phone" id="reminders-phone"></div>')}
				${group('discord', 'Discord', 'Boxes.Reminders.Push.DiscordTT', i18n('Boxes.Reminders.Push.DiscordSub'), `<div class="reminders-push-fields">
					<label data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.DiscordTT'))}">${i18n('Boxes.Reminders.Push.Discord')}</label>
					<input type="text" class="reminders-target" data-target="discord.url" list="reminders-webhooks" spellcheck="false" placeholder="https://discord.com/api/webhooks/…" value="${t.discord.url}">
					<datalist id="reminders-webhooks">${webhooks.map(hook => `<option value="${HTML.escapeHtml(hook.url)}">${HTML.escapeHtml(hook.name || '')}</option>`).join('')}</datalist>
					<label data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.MentionTT'))}">${i18n('Boxes.Reminders.Push.Mention')}</label>
					<input type="text" class="reminders-target" data-target="discord.mention" spellcheck="false" inputmode="numeric" placeholder="123456789012345678" value="${t.discord.mention}">
				</div>`)}
				${group('ntfy', 'ntfy', 'Boxes.Reminders.Push.NtfyTT', i18n('Boxes.Reminders.Push.NtfySub'), `<div class="reminders-push-fields">
					<label data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.NtfyTT'))}">${i18n('Boxes.Reminders.Push.Ntfy')}</label>
					<span class="reminders-ntfy">
						<input type="text" class="reminders-target" data-target="ntfy.url" spellcheck="false" placeholder="foe-…" value="${Reminders.NtfyTopic(t.ntfy.url)}">
						<button class="btn btn-slim" id="reminders-ntfy-random">${i18n('Boxes.Reminders.Push.Random')}</button>
						<button class="btn btn-slim" id="reminders-ntfy-qr" data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.QrTT'))}">${i18n('Boxes.Reminders.Push.Qr')}</button>
					</span>
				</div>`)}
				<div class="reminders-push-actions"><button class="btn" id="reminders-test">${i18n('Boxes.Reminders.Push.Test')}</button></div>
				${group('guild', i18n('Boxes.Reminders.Push.Guild'), 'Boxes.Reminders.Push.GuildTT', i18n('Boxes.Reminders.Push.GuildSub'), `<div class="reminders-phone" id="reminders-guild"></div>
					<div class="reminders-guild-admin" id="reminders-guild-admin"></div>
					<small class="reminders-hint" id="reminders-guild-races">${i18n('Boxes.Reminders.Push.GuildRaces')}</small>
					<small class="reminders-hint reminders-guild-hint">${i18n('Boxes.Reminders.Push.GuildNoHelper')}</small>`)}
				<div class="reminders-qr" id="reminders-qr"></div>
			</div>`);

		$('#RemindersBody [data-original-title]').tooltip({ container: 'body', html: true });

		$('#RemindersBody')
			.on('change', '.reminders-on, .reminders-push', function () {
				const kind = $(this).data('kind');
				Reminders.Settings[kind][$(this).hasClass('reminders-on') ? 'on' : 'push'] = $(this).is(':checked');
				$(this).closest('tr').toggleClass('off', !Reminders.IsOn(kind) && kind !== 'other');
				Reminders.SaveSettings();
			})
			.on('change', '.reminders-number', function () {
				const kind = $(this).data('kind'),
					field = $(this).data('field'),
					value = Math.round(Number($(this).val())),
					min = Number($(this).attr('min') ?? 1),
					max = Number($(this).attr('max') ?? 5);

				Reminders.Settings[kind][field] = Number.isFinite(value) ? Math.min(Math.max(value, min), max) : Reminders.Defaults[kind][field];
				$(this).val(Reminders.Settings[kind][field]);
				Reminders.SaveSettings();
			})
			.on('change', '.reminders-target', () => {
				if (Reminders.SaveTargets() && Reminders.QrOpen('ntfy')) Reminders.ShowQr(true);
			})
			.on('click', '#reminders-ntfy-random', () => {
				$('[data-target="ntfy.url"]').val(Reminders.RandomTopic());
				if (Reminders.SaveTargets()) Reminders.ShowQr(true);
			})
			.on('click', '#reminders-ntfy-qr', () => Reminders.ShowQr(!Reminders.QrOpen('ntfy')))
			.on('click', '#reminders-phone-pair', () => Reminders.PairPhone())
			.on('click', '#reminders-phone-qr', () => Reminders.ShowQr(!Reminders.QrOpen('phone'), 'phone'))
			.on('click', '#reminders-phone-remove', () => Reminders.RemovePhone())
			.on('click', '#reminders-guild-create', () => Reminders.CreateGuild())
			.on('click', '#reminders-guild-join', () => Reminders.JoinGuild())
			// block body: a returned false makes jQuery cancel the key, the field would take neither typing nor Ctrl+V
			.on('keydown', '#reminders-guild-input', (e) => { if (e.key === 'Enter') Reminders.JoinGuild(); })
			.on('click', '#reminders-guild-copy', () => Reminders.CopyGuildLink(i18n('Boxes.Reminders.Push.GuildCopied')))
			.on('click', '#reminders-guild-qr', () => Reminders.ShowQr(!Reminders.QrOpen('guild'), 'guild'))
			.on('click', '#reminders-guild-rotate', () => Reminders.RotateGuild())
			.on('click', '#reminders-guild-remove', () => Reminders.RemoveGuild())
			.on('change', '#reminders-guild-gex, #reminders-guild-hours', () => Reminders.SetGuildGex())
			.on('click', '#reminders-stock', () => StockAlarm.Show())
			.on('click', '#reminders-test', () => Reminders.Test());

		Reminders.RenderPhone();
		Reminders.RenderGuild();
		Reminders.RenderState();
	},


	/**
	 * i18n group of a kind
	 *
	 * @param {string} kind
	 * @returns {string}
	 */
	I18nKey: (kind) => ({ gex: 'Gex', arena: 'Arena', guild_raids: 'Qi', cultural_outpost: 'Outpost', gbg: 'Gbg', other: 'Other' })[kind],


	/**
	 * Fills the state column: progress and the time of the next reminder or bell.
	 * Ticks every 30 s while the box is open and then also picks up bells that
	 * other modules set in the meantime
	 *
	 * @returns {void}
	 */
	RenderState: () => {
		clearTimeout(Reminders.TickTimer);
		if ($('#Reminders').length === 0) return;

		for (const kind of Reminders.Kinds) {
			$(`#reminders-state-${kind}`).html(Reminders.GetState(kind));
		}

		Reminders.TickTimer = setTimeout(async () => {
			Reminders.Stored = await Alerts.getAll().catch(() => null) || Reminders.Stored;
			Reminders.RenderState();
		}, 30000);
	},


	/**
	 * State text of a kind
	 *
	 * @param {string} kind
	 * @returns {string} markup
	 */
	GetState: (kind) => {
		const time = (serverTime) => moment.unix(Reminders.Minute(serverTime)).calendar(),
			// alarms run against the local clock, a few seconds off the server time (8:00 would show as 7:59)
			bell = (expires) => `<span class="reminders-next">${moment.unix(Reminders.Minute(expires / 1000)).calendar()}</span>`,
			now = Date.now(),
			next = (filter) => Reminders.Stored.filter(alert => alert.data.expires > now && filter(alert.data)).map(alert => alert.data.expires).sort((a, b) => a - b)[0];

		switch (kind) {
			case 'gex': {
				const state = GExAttempts.state,
					solved = Reminders.GexSolved(),
					goal = Reminders.Settings.gex.level * 16;

				if (!state.active) return state.activationTime ? HTML.i18nReplacer(i18n('Boxes.Reminders.Gex.Inactive'), { time: time(state.activationTime) }) : '–';
				if (!state.deactivationTime) return '–';

				if (solved >= goal) return `<span class="text-success">${HTML.i18nReplacer(i18n('Boxes.Reminders.Gex.Done'), { solved })}</span>`;

				const at = next(data => Reminders.IsOwn(data, 'gex'));

				return HTML.i18nReplacer(i18n('Boxes.Reminders.Gex.State'), { solved, goal, time: time(state.deactivationTime) }) + (at ? '<br>' + bell(at) : '');
			}

			case 'arena': {
				const arena = Reminders.Arena,
					refill = Reminders.ArenaRefill();

				if (!refill || arena.count === null) return '–';

				const max = refill.maxAmount,
					at = next(data => Reminders.IsOwn(data, 'arena'));

				if (!arena.fullAt) return `<span class="text-warning">${HTML.i18nReplacer(i18n('Boxes.Reminders.Arena.Full'), { max })}</span>`;

				return HTML.i18nReplacer(i18n('Boxes.Reminders.Arena.State'), { count: arena.count, max, time: time(arena.fullAt) }) + (at ? '<br>' + bell(at) : '');
			}

			case 'guild_raids':
			case 'cultural_outpost': {
				const at = next(data => data.category === kind);
				return at ? bell(at) : `<small>${i18n('Boxes.Reminders.Map.Hint')}</small>`;
			}

			case 'gbg': {
				const at = next(data => data.category === 'gbg');
				return at ? bell(at) : `<small>${i18n('Boxes.Reminders.Gbg.Hint')}</small>`;
			}

			case 'stock': {
				const alarms = StockAlarm.Alarms,
					hits = alarms.filter(alarm => alarm.hit.length > 0).length;

				if (alarms.length === 0) return '–';
				return hits > 0
					? `<span class="text-warning">${HTML.i18nReplacer(i18n('Boxes.Reminders.Stock.Hit'), { count: hits, total: alarms.length })}</span>`
					: `<span class="text-success">${i18n('Boxes.Reminders.Stock.Ok')}</span>`;
			}

			default: {
				const at = next(data => !['reminders', 'gbg', 'guild_raids', 'cultural_outpost'].includes(data.category));
				return at ? bell(at) : '–';
			}
		}
	},


	/**
	 * Time rounded to the nearest minute, so that all times shown agree (the arena is full at odd
	 * seconds, alarms run a few seconds off the server time) and a reminder 30 minutes ahead reads so
	 *
	 * @param {number} seconds
	 * @returns {number}
	 */
	Minute: (seconds) => Math.round(seconds / 60) * 60,


	/**
	 * Is the alert one of the reminders of this kind (either slot)?
	 *
	 * @param {Object} data alert data
	 * @param {string} kind
	 * @returns {boolean}
	 */
	IsOwn: (data, kind) => data.category === 'reminders' && data.tag.split(':')[0] === kind,


	/**
	 * Solved encounters of the running expedition: every encounter is followed by a chest,
	 * the current entity is the next one to do
	 *
	 * @returns {number}
	 */
	GexSolved: () => Math.ceil((GExAttempts.state.GEprogress || 0) / 2),


	/**
	 * Refill rules of the arena attempts
	 *
	 * @returns {?{interval: number, refillAmount: number, maxAmount: number}}
	 */
	ArenaRefill: () => FHResourcesList?.find?.(resource => resource.id === 'pvp_arena_attempt')?.abilities?.autoRefill || null,


	/**
	 * Works out when the arena attempts are full from the stock and the last refill
	 *
	 * @returns {void}
	 */
	UpdateArena: () => {
		const arena = Reminders.Arena,
			refill = Reminders.ArenaRefill(),
			count = ResourceStock?.pvp_arena_attempt;

		if (!refill || count === undefined) return;

		const max = refill.maxAmount;

		// a full stock does not refill, the clock starts with the first attempt used
		if (arena.count !== null && arena.count >= max && count < max) arena.last = GameTime.get();
		arena.count = count;

		if (count >= max || !arena.last) {
			arena.fullAt = null;
		}
		else {
			// the stock already holds the refills since the last known one
			const since = Math.max(0, Math.floor(((arena.stockAt || GameTime.get()) - arena.last) / refill.interval));
			arena.fullAt = arena.last + (since + Math.ceil((max - count) / (refill.refillAmount || 1))) * refill.interval;
		}

		Reminders.Schedule();
	},


	/**
	 * What the own kinds remind of, null when there is nothing to remind of
	 *
	 * @type {Object<string, function(): ?ReminderOccasion>}
	 */
	Occasions: {
		gex: () => {
			const state = GExAttempts.state,
				solved = Reminders.GexSolved(),
				goal = Reminders.Settings.gex.level * 16,
				end = state.deactivationTime;

			if (!state.active || !end || solved >= goal) return null;

			return {
				end,
				title: i18n('Boxes.Reminders.Gex.Title'),
				body: from => HTML.i18nReplacer(i18n('Boxes.Reminders.Gex.Body'), { time: moment.unix(end).from(moment.unix(from)), end: moment.unix(Reminders.Minute(end)).calendar(moment.unix(from)), solved, goal }),
			};
		},

		arena: () => {
			const end = Reminders.Arena.fullAt;
			if (!end) return null;

			return {
				end,
				title: i18n('Boxes.Reminders.Arena.Title'),
				body: from => HTML.i18nReplacer(i18n('Boxes.Reminders.Arena.Body'), { time: moment.unix(end).from(moment.unix(from)), end: moment.unix(Reminders.Minute(end)).calendar(moment.unix(from)) }),
			};
		},
	},


	/**
	 * Due reminder of a slot, null when there is nothing to remind of. Of the two reminders
	 * the earlier one is dropped once the later one is due: when the helper learns of the
	 * occasion late, only the later one fires
	 *
	 * @param {string} slot
	 * @param {number} serverNow server time (s)
	 * @returns {?ReminderPlan}
	 */
	Plan: (slot, serverNow) => {
		const [kind, isAgain] = slot.split(':'),
			occasion = Reminders.IsOn(kind) ? Reminders.Occasions[kind]() : null;

		if (!occasion) return null;

		const s = Reminders.Settings[kind],
			lead = occasion.end - s.lead * (kind === 'gex' ? 3600 : 60),
			again = s.again > 0 && occasion.end - s.again * 60 !== lead ? occasion.end - s.again * 60 : null,
			at = isAgain ? again : lead,
			other = isAgain ? lead : again;

		if (at === null || (other !== null && other > at && other <= serverNow + 60)) return null;

		return { key: occasion.end, at, title: occasion.title, body: occasion.body };
	},


	/**
	 * Requests a sync once the current batch of game responses is processed
	 *
	 * @returns {void}
	 */
	Schedule: () => {
		clearTimeout(Reminders.SyncTimer);
		Reminders.SyncTimer = setTimeout(Reminders.Sync, 500);
	},


	/**
	 * Brings the alerts of the own kinds in line with their plans and the bells of
	 * the focus targets with the battleground map
	 *
	 * @returns {Promise<void>}
	 */
	Sync: async () => {
		if (!ExtPlayerID) return;
		if (Reminders.Busy) {
			Reminders.Again = true;
			return;
		}
		Reminders.Busy = true;

		try {
			Reminders.SyncGbg();

			const stored = await Alerts.getAll().catch(() => null);

			// without an answer from the background everything stays as it is until the next round
			if (Array.isArray(stored)) {
				for (const slot of Reminders.Slots) {
					await Reminders.SyncSlot(slot, stored.filter(alert => alert.data.category === 'reminders' && alert.data.tag === slot));
				}

				Reminders.Stored = await Alerts.getAll().catch(() => null) || stored;
			}
		}
		finally {
			Reminders.Busy = false;
			Reminders.RenderState();

			if (Reminders.Again) {
				Reminders.Again = false;
				Reminders.Schedule();
			}
		}
	},


	/**
	 * Keeps one alert per slot at the time of its plan. A reminder that is due
	 * fires right away, each occasion only once; an alert the player deleted stays deleted
	 *
	 * @param {string} slot
	 * @param {Object[]} alerts stored alerts of this slot
	 * @returns {Promise<void>}
	 */
	SyncSlot: async (slot, alerts) => {
		const now = Date.now(),
			serverNow = GameTime.get(),
			plan = Reminders.Plan(slot, serverNow),
			state = Reminders.State[slot],
			pending = alerts.filter(alert => alert.data.expires > now),
			same = plan && state?.key === plan.key,
			removed = same && state.expires > now && !alerts.some(alert => alert.id === state.id);

		if (!plan || (same && state.expires <= now) || removed) {
			await Promise.all(pending.map(alert => Reminders.Send('delete', { id: alert.id })));

			// removed by the player: this occasion is done; nothing to remind of: a reminder that had not fired yet is forgotten,
			// so it comes again once there is something to remind of (switched on again, goal raised)
			if (removed) Reminders.SaveState(slot, { ...state, expires: now });
			else if (!plan && state?.expires > now) Reminders.SaveState(slot, null);
			return;
		}

		const due = plan.at <= serverNow + 60,
			fireAt = Math.max(plan.at, serverNow),
			data = {
				title: plan.title,
				body: plan.body(fireAt),
				// the plan is server time, the browser alarm fires against the local clock
				expires: Math.round((fireAt - GameTime.Offset) * 1000),
				repeat: -1,
				persistent: true,
				tag: slot,
				category: 'reminders',
				vibrate: false,
				actions: null,
			},
			[alert, ...rest] = pending;

		await Promise.all(rest.map(extra => Reminders.Send('delete', { id: extra.id })));

		let id = alert?.id;
		if (!alert) {
			id = await Reminders.Send('create', { data });
		}
		else if (!due && ['title', 'body', 'expires'].some(field => alert.data[field] !== data[field])) {
			await Reminders.Send('setData', { id, data });
		}

		if (!Number.isInteger(id)) return;
		Reminders.SaveState(slot, { key: plan.key, expires: due ? now : data.expires, id });

		if (due) {
			// desktop notifications are often silent, the game tab plays the helper sound
			const fired = await Reminders.Send('triggerNow', { id });
			if (fired) helper.sounds.play('ping');
		}
	},


	/**
	 * Sets bells for the focus targets of the own guild that have none, unless the player
	 * removed them; they use the lead time of the battlegrounds module
	 *
	 * @returns {void}
	 */
	SyncGbg: () => {
		Reminders.SyncGuild();

		if (!Reminders.IsOn('gbg') || typeof Guild_fights === 'undefined' || !Guild_fights.MapData || !Guild_fights.AlertsLoaded) return;

		const now = GameTime.get();

		for (const province of Guild_fights.GetFocusTargets()) {
			const id = province.id;

			if (!province.lockedUntil || province.lockedUntil - Guild_fights.alertLeadTime <= now) continue;
			if (Guild_fights.Alerts.some(alert => alert.provId == id) || Guild_fights.AutoAlertSkipped.has(id) || Guild_fights.AutoAlertPending.has(id)) continue;

			Guild_fights.AutoAlertPending.add(id);
			Guild_fights.SetAlert(id, true);
		}
	},


	/**
	 * Sends a request to the alerts API of the extension
	 *
	 * @param {string} action create, setData, delete or triggerNow
	 * @param {Object} payload further fields of the request (id, data)
	 * @returns {Promise<any>}
	 */
	Send: (action, payload) => MainParser.sendExtMessage({ type: 'alerts', playerId: ExtPlayerID, action, ...payload }),


	/**
	 * Fires a message right away: browser notification and the push targets of its kind
	 *
	 * @param {string} kind
	 * @param {string} title
	 * @param {string} body
	 * @returns {Promise<void>}
	 */
	Fire: async (kind, title, body) => {
		const data = { title, body, expires: Date.now(), repeat: -1, persistent: false, tag: kind, category: 'reminders', vibrate: false, actions: null },
			id = await Reminders.Send('create', { data });

		if (Number.isInteger(id)) await Reminders.Send('triggerNow', { id });
	},


	/**
	 * Stores the settings and brings alerts and push targets in line
	 *
	 * @returns {void}
	 */
	SaveSettings: () => {
		localStorage.setItem('RemindersSettings', JSON.stringify(Reminders.Settings));

		Reminders.SendTargets();
		Reminders.Schedule();

		// bells of the maps follow with the next update of their list
		if (typeof MapAlerts !== 'undefined') MapAlerts.Refresh();
	},


	/**
	 * Stores the state of a slot
	 *
	 * @param {string} slot
	 * @param {?{key: number, expires: number, id: number}} state null forgets the last alert
	 * @returns {void}
	 */
	SaveState: (slot, state) => {
		if (state) Reminders.State[slot] = state;
		else delete Reminders.State[slot];

		localStorage.setItem('RemindersState', JSON.stringify(Reminders.State));
	},


	/**
	 * Reads the push targets from the box, checks them and stores them
	 *
	 * @returns {boolean} false when an input is invalid (nothing is stored then)
	 */
	SaveTargets: () => {
		const value = (target) => String($(`[data-target="${target}"]`).val() || '').trim(),
			targets = {
				discord: { url: value('discord.url'), mention: value('discord.mention') },
				ntfy: { url: Reminders.NtfyUrl(value('ntfy.url')) },
			},
			// same rules as the background script, which refuses anything else
			invalid = {
				'discord.url': targets.discord.url && !/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+(?:\?[\w=&]*)?$/.test(targets.discord.url),
				'discord.mention': targets.discord.mention && !/^\d{15,22}$/.test(targets.discord.mention),
				'ntfy.url': value('ntfy.url') && !targets.ntfy.url,
			},
			labels = { 'discord.url': i18n('Boxes.Reminders.Push.Discord'), 'discord.mention': i18n('Boxes.Reminders.Push.Mention'), 'ntfy.url': i18n('Boxes.Reminders.Push.Ntfy') },
			wrong = Object.keys(invalid).filter(target => invalid[target]);

		$('.reminders-target').each(function () {
			$(this).toggleClass('invalid', !!invalid[$(this).data('target')]);
		});

		if (wrong.length > 0) {
			HTML.ShowToastMsg({
				show: 'force',
				head: i18n('General.Error'),
				text: HTML.i18nReplacer(i18n('Boxes.Reminders.Push.Invalid'), { fields: wrong.map(target => labels[target]).join(', ') }),
				type: 'error',
				hideAfter: 6000,
			});
			return false;
		}

		Reminders.Targets = { ...targets, phone: Reminders.Targets.phone, guild: Reminders.Targets.guild };
		localStorage.setItem('RemindersTargets', JSON.stringify(Reminders.Targets));
		Reminders.SendTargets();

		return true;
	},


	/**
	 * Push configuration for the background script
	 *
	 * @returns {{discord: ?Object, ntfy: ?Object, phone: ?Object, keys: string[]}}
	 */
	PushConfig: () => ({
		discord: Reminders.Targets.discord.url ? Reminders.Targets.discord : null,
		ntfy: Reminders.Targets.ntfy.url ? Reminders.Targets.ntfy : null,
		phone: Reminders.Targets.phone.code ? Reminders.Targets.phone : null,
		keys: Reminders.Kinds.filter(kind => Reminders.Settings[kind]?.push),
	}),


	/**
	 * Hands the push targets of this world and player to the background script, which
	 * sends the alerts that fire while the game tab is closed as well
	 *
	 * @returns {Promise<void>}
	 */
	SendTargets: async () => {
		if (!ExtPlayerID) return;
		await MainParser.sendExtMessage({ type: 'push', playerId: ExtPlayerID, action: 'setConfig', config: Reminders.PushConfig() });
	},


	/**
	 * Sends a test message to the targets in the box, even unsaved ones
	 *
	 * @returns {Promise<void>}
	 */
	Test: async () => {
		if (!Reminders.SaveTargets()) return;

		const config = Reminders.PushConfig();

		if (!config.discord && !config.ntfy && !config.phone) {
			HTML.ShowToastMsg({ show: 'force', head: i18n('Boxes.Reminders.Push.Title'), text: i18n('Boxes.Reminders.Push.None'), type: 'info', hideAfter: 5000 });
			return;
		}

		$('#reminders-test').prop('disabled', true);

		const result = await MainParser.sendExtMessage({
			type: 'push',
			playerId: ExtPlayerID,
			action: 'test',
			config,
			title: i18n('Boxes.Reminders.Push.TestTitle'),
			body: i18n('Boxes.Reminders.Push.TestBody'),
		}, 15000) || {};

		$('#reminders-test').prop('disabled', false);

		const names = { discord: 'Discord', ntfy: 'ntfy', phone: i18n('Boxes.Reminders.Push.Phone') },
			reasons = { later: i18n('Boxes.Reminders.Push.PhoneLater'), 'no device': i18n('Boxes.Reminders.Push.PhoneNone') },
			ok = Object.keys(result).filter(target => result[target] === 'ok').map(target => names[target]),
			failed = Object.keys(result).filter(target => result[target] !== 'ok').map(target => `${names[target]} (${reasons[result[target]] || result[target]})`);

		HTML.ShowToastMsg({
			show: 'force',
			head: i18n('Boxes.Reminders.Push.Title'),
			text: [
				ok.length ? HTML.i18nReplacer(i18n('Boxes.Reminders.Push.TestOk'), { targets: ok.join(', ') }) : '',
				failed.length || !ok.length ? HTML.i18nReplacer(i18n('Boxes.Reminders.Push.TestFail'), { targets: failed.join(', ') || '?' }) : '',
			].filter(Boolean).join('<br>'),
			type: failed.length || !ok.length ? 'error' : 'success',
			hideAfter: 6000,
		});
	},


	/**
	 * Full ntfy URL from the input: a topic goes to ntfy.sh, a URL (own server) stays
	 *
	 * @param {string} input
	 * @returns {string} '' when empty or invalid
	 */
	NtfyUrl: (input) => {
		if (!input) return '';

		const url = /^https:\/\//.test(input) ? input.replace(/\/+$/, '') : `https://ntfy.sh/${input}`;
		return /^https:\/\/[\w.-]+(?::\d+)?\/[\w-]{1,64}$/.test(url) ? url : '';
	},


	/**
	 * Input shown for an ntfy URL: the bare topic on ntfy.sh, the URL of an own server
	 *
	 * @param {string} url
	 * @returns {string}
	 */
	NtfyTopic: (url) => url.startsWith('https://ntfy.sh/') ? url.slice(16) : url,


	/**
	 * Is the QR code of a target open?
	 *
	 * @param {string} kind ntfy | phone
	 * @returns {boolean}
	 */
	QrOpen: (kind) => $('#reminders-qr').hasClass('open') && $('#reminders-qr').data('kind') === kind,


	/**
	 * Shows or hides a QR code. ntfy: scanned on Android it opens the subscribe dialog
	 * of the ntfy app (deep link ntfy://host/topic); the iPhone app has no such link, so
	 * the topic is shown to type it in. Phone: the camera opens the phone page with the
	 * pairing code; the status is polled while the code is open. Guild: the link of the
	 * guild channel, for the own phone.
	 *
	 * @param {boolean} open
	 * @param {string} [kind] ntfy | phone | guild
	 * @returns {void}
	 */
	ShowQr: (open, kind = 'ntfy') => {
		const $qr = $('#reminders-qr'),
			ntfy = Reminders.Targets.ntfy.url,
			code = kind === 'guild' ? Reminders.Targets.guild.code : Reminders.Targets.phone.code;

		clearInterval(Reminders.PhoneTimer);

		if (open && kind === 'ntfy' && !ntfy) {
			HTML.ShowToastMsg({ show: 'force', head: i18n('Boxes.Reminders.Push.Title'), text: i18n('Boxes.Reminders.Push.QrNone'), type: 'info', hideAfter: 5000 });
			open = false;
		}

		if (open && kind !== 'ntfy' && !code) open = false;

		// the code opens inside the section that asked for it
		if (open) $qr.appendTo(`#RemindersBody .reminders-push-group[data-group="${kind}"]`);
		$qr.toggleClass('open', open).data('kind', open ? kind : '');

		if (!open) {
			$qr.html('');
			return;
		}

		$qr.html({
			ntfy: () => `${QrCode.svg(ntfy.replace(/^https:/, 'ntfy:'), 150)}
				<p class="reminders-hint">${HTML.i18nReplacer(i18n('Boxes.Reminders.Push.QrInfo'), { topic: `<strong>${HTML.escapeHtml(Reminders.NtfyTopic(ntfy))}</strong>` })}</p>`,
			phone: () => `${QrCode.svg(Reminders.PhoneUrl(code), 150)}
				<p class="reminders-hint">${HTML.i18nReplacer(i18n('Boxes.Reminders.Push.PhoneQrInfo'), { code: `<strong class="reminders-code">${Reminders.PrettyCode(code)}</strong>` })}</p>`,
			guild: () => `${QrCode.svg(Reminders.GuildUrl(code), 150)}
				<p class="reminders-hint">${HTML.i18nReplacer(i18n('Boxes.Reminders.Push.GuildQrInfo'), { code: `<strong class="reminders-code">${Reminders.PrettyCode(code)}</strong>` })}</p>`,
		}[kind]());

		// the code sits below the push rows: bring it into view, or a second click on the button closes it unseen
		$qr[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });

		if (kind !== 'phone') return;

		// the phone page registers within a few minutes: follow it, then stop
		let polls = 0;
		Reminders.PhoneTimer = setInterval(() => {
			if (!$('#reminders-qr').length || ++polls > 75) {
				clearInterval(Reminders.PhoneTimer);
				return;
			}
			Reminders.LoadPhone(true);
		}, 4000);
	},


	/**
	 * Address of the phone page for a pairing code (the code stays in the #fragment)
	 *
	 * @param {string} code
	 * @returns {string}
	 */
	PhoneUrl: (code) => `https://foe-helper.com/push/#${code}`,


	/**
	 * Pairing code in groups of four for reading and typing
	 *
	 * @param {string} code
	 * @returns {string}
	 */
	PrettyCode: (code) => code.match(/.{4}/g).join('-'),


	/**
	 * Phone row of the push targets: pairing button, or status, QR code and removal
	 *
	 * @returns {void}
	 */
	RenderPhone: () => {
		const code = Reminders.Targets.phone.code,
			phone = Reminders.Phone;

		if (!code) {
			$('#reminders-phone').html(`<button class="btn btn-slim" id="reminders-phone-pair">${i18n('Boxes.Reminders.Push.Pair')}</button>
				<small class="reminders-hint">${i18n('Boxes.Reminders.Push.PairInfo')}</small>`);
			return;
		}

		let state = '…';

		if (phone?.error) state = `<span class="text-danger">${HTML.escapeHtml(phone.error)}</span>`;
		else if (phone && phone.devices.length === 0) state = i18n('Boxes.Reminders.Push.PhoneNone');
		else if (phone) state = HTML.i18nReplacer(i18n('Boxes.Reminders.Push.PhoneState'), {
			devices: phone.devices.map(device => HTML.escapeHtml(device.label || '?')).join(', '),
			pending: phone.pending,
		});

		$('#reminders-phone').html(`<span class="reminders-phone-state">${state}</span>
			<button class="btn btn-slim" id="reminders-phone-qr">${i18n('Boxes.Reminders.Push.Qr')}</button>
			<button class="btn btn-slim" id="reminders-phone-remove">${i18n('Boxes.Reminders.Push.Unpair')}</button>`);

		if (phone === null) Reminders.LoadPhone();
	},


	/**
	 * Reads the paired phones and the planned reminders from the server
	 *
	 * @param {boolean} [watch] called while the QR code is open: report a new phone
	 * @returns {Promise<void>}
	 */
	LoadPhone: async (watch = false) => {
		if (!Reminders.Targets.phone.code) return;

		const before = Reminders.Phone?.devices?.length ?? 0;

		try {
			Reminders.Phone = await MainParser.sendExtMessage({ type: 'push', playerId: ExtPlayerID, action: 'phoneStatus', config: Reminders.PushConfig() }, 10000);
		} catch (e) {
			Reminders.Phone = { error: String(e?.message || e), devices: [], pending: 0 };
		}

		if (watch && Reminders.Phone.devices.length > before) {
			HTML.ShowToastMsg({
				show: 'force',
				head: i18n('Boxes.Reminders.Push.Title'),
				text: HTML.i18nReplacer(i18n('Boxes.Reminders.Push.PhonePaired'), { device: HTML.escapeHtml(Reminders.Phone.devices.at(-1).label || '?') }),
				type: 'success',
				hideAfter: 6000,
			});
			Reminders.ShowQr(false);
		}

		Reminders.RenderPhone();
	},


	/**
	 * Pairs a phone: the code of this browser (the same for all worlds, so one scan
	 * covers them) becomes the target of this world and its QR code opens
	 *
	 * @returns {Promise<void>}
	 */
	PairPhone: async () => {
		const code = await MainParser.sendExtMessage({ type: 'push', playerId: ExtPlayerID, action: 'phoneCode' });
		if (!code) return;

		Reminders.Targets.phone = { code };
		Reminders.Phone = null;
		localStorage.setItem('RemindersTargets', JSON.stringify(Reminders.Targets));
		await Reminders.SendTargets();

		Reminders.RenderPhone();
		Reminders.ShowQr(true, 'phone');
	},


	/**
	 * This world no longer pushes to the phone; the pairing stays for other worlds
	 *
	 * @returns {Promise<void>}
	 */
	RemovePhone: async () => {
		if (Reminders.QrOpen('phone')) Reminders.ShowQr(false);

		Reminders.Targets.phone = { code: '' };
		Reminders.Phone = null;
		localStorage.setItem('RemindersTargets', JSON.stringify(Reminders.Targets));
		await Reminders.SendTargets();
		Reminders.RenderPhone();
	},


	/**
	 * Address of the guild channel: for the guild chat, on a computer it shows the QR code for the phone
	 *
	 * @param {string} code
	 * @returns {string}
	 */
	GuildUrl: (code) => `https://foe-helper.com/push/g/${code}`,


	/**
	 * Code from a pasted link or a typed code (upper case, no separators, Crockford aliases)
	 *
	 * @param {string} value
	 * @returns {?string} 16 characters or null
	 */
	GuildCode: (value) => {
		const link = String(value || '').match(/\/push\/g\/([0-9A-Za-z-]{16,19})/),
			code = (link ? link[1] : String(value || '')).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

		return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) ? code : null;
	},


	/**
	 * Lead of the guild messages in seconds: that of the sector alerts of the admin
	 *
	 * @returns {number}
	 */
	GuildLead: () => typeof Guild_fights !== 'undefined' ? Guild_fights.alertLeadTime : 60,


	/**
	 * Call of the guild channel API (through the background script)
	 *
	 * @param {string} call create | sync | status | rotate | delete
	 * @param {Object} body
	 * @returns {Promise<Object>} the answer; on a failure {error, gone}: gone when the server no longer takes this code
	 */
	GuildCall: async (call, body) => {
		const answer = await MainParser.sendExtMessage({ type: 'push', playerId: ExtPlayerID, action: 'guild', call, body }, 15000);

		if (!answer) return { error: i18n('Boxes.Reminders.Push.GuildOffline') };
		if (!answer.error) return answer;

		const known = {
			'unknown guild channel': 'Boxes.Reminders.Push.GuildGone',
			'guild channel of another guild': 'Boxes.Reminders.Push.GuildOther',
		}[answer.error];

		return { error: known ? i18n(known) : answer.error, gone: !!known };
	},


	/**
	 * Takes the races of the guild channel from an answer of the server and shows them in the
	 * battlegrounds module
	 *
	 * @param {{id: number, unlock: number}[]} [races]
	 * @returns {void}
	 */
	SetGuildRaces: (races) => {
		if (!Array.isArray(races)) return;

		Reminders.RacesAt = Date.now();

		const next = Object.fromEntries(races.map(race => [race.id, race.unlock]));
		if (JSON.stringify(next) === JSON.stringify(Reminders.GuildRaces)) return;

		Reminders.GuildRaces = next;
		if (typeof Guild_fights !== 'undefined') Guild_fights.RefreshRaces();
	},


	/**
	 * Whether races can be on the screen right now: the battlegrounds box or the focus panel
	 * is open, the tab is visible (a popped out box counts as well) and the own guild has a
	 * locked focus target - only those can be races
	 *
	 * @returns {boolean}
	 */
	RacesShown: () => {
		if (typeof Guild_fights === 'undefined' || !Guild_fights.MapData || !$('#LiveGildFighting, #GildFocusTargets').length) return false;
		if (document.visibilityState !== 'visible' && !Popup.IsOpen('LiveGildFighting')) return false;

		const now = GameTime.get();

		return Guild_fights.GetFocusTargets().some(province => province.lockedUntil > now);
	},


	/**
	 * Keeps the races in line with the guild channel while they are on the screen. The marks
	 * of other members only come with an answer of the server, and this helper reports only
	 * when its own data changed - so it asks for the status of the channel once the races got
	 * older than Reminders.RacesEvery. Runs on a timer, when the tab comes back and when the
	 * battlegrounds box opens; with nothing to show it asks nothing
	 *
	 * @returns {Promise<void>}
	 */
	WatchRaces: async () => {
		const code = Reminders.Targets.guild.code;

		if (Reminders.RacesBusy || !code || !ExtGuildID || Reminders.GuildBlocked === code
			|| Date.now() - Reminders.RacesAt < Reminders.RacesEvery * 1000 || !Reminders.RacesShown()) return;

		Reminders.RacesBusy = true;

		// the background script may be out of reach (extension reloaded): a failure like any other
		const answer = await Reminders.GuildCall('status', { channel: code }).catch(() => ({ error: true }));

		Reminders.RacesBusy = false;
		// a failed attempt waits for its turn as well
		Reminders.RacesAt = Date.now();

		// the code changed meanwhile: this answer belongs to the old channel
		if (answer.error || Reminders.Targets.guild.code !== code) return;

		// a code without a guild channel behind it (deleted, replaced by a new one)
		if (!answer.guild) Reminders.GuildBlocked = code;
		else Reminders.SetGuildRaces(answer.races);
	},


	/**
	 * Whether the player holds the guild right "battleground officer" - the right the game asks
	 * for to mark provinces (clan_permissions & 64)
	 *
	 * @returns {boolean}
	 */
	IsGbgOfficer: () => (ExtGuildPermission & GuildMemberStat.GuildPermission_GBGOfficer) > 0,


	/**
	 * Whether this helper can mark the sector as a race: it is in a guild channel, the player is
	 * battleground officer, the sector is a locked focus target of the own guild and another
	 * guild can reach it - with nobody to race against there is no race. A mark that is set
	 * can always be taken away
	 *
	 * @param {Object} [province] Province of the battleground map data
	 * @returns {boolean}
	 */
	CanMarkRace: (province) => !!(Reminders.Targets.guild.code && ExtGuildID && Reminders.IsGbgOfficer() && province && province.lockedUntil > GameTime.get()
		&& typeof Guild_fights !== 'undefined' && Guild_fights.GetFocusTargets().some(target => (target.id || 0) === (province.id || 0))
		&& (Reminders.IsRace(province) || Guild_fights.HasRival(province))),


	/**
	 * Whether the sector is marked as a race for its current unlock. An open sector
	 * has no unlock time and is never a race - without the check it would match
	 * every sector that carries no mark (undefined on both sides)
	 *
	 * @param {Object} [province] Province of the battleground map data
	 * @returns {boolean}
	 */
	IsRace: (province) => !!province?.lockedUntil && Reminders.GuildRaces[province.id || 0] === province.lockedUntil,


	/**
	 * Marks a focus target as a race in the guild channel or takes the mark away. Phones that
	 * chose "races only" get just these; every battleground officer with a helper in the channel
	 * may mark, the last click wins
	 *
	 * @param {number} provinceId
	 * @returns {Promise<void>}
	 */
	ToggleRace: async (provinceId) => {
		const province = Guild_fights.MapData?.map?.provinces?.[provinceId];
		if (!Reminders.CanMarkRace(province)) return;

		const answer = await Reminders.GuildCall('race', {
			channel: Reminders.Targets.guild.code,
			guild: ExtGuildID,
			province: province.id || 0,
			unlock: province.lockedUntil,
			race: !Reminders.IsRace(province),
		});

		if (answer.error) {
			Reminders.GuildToast(answer.error, 'error');
			return;
		}

		Reminders.SetGuildRaces(answer.races);
	},


	/**
	 * Toast of the push hub
	 *
	 * @param {string} text
	 * @param {string} [type] success | error | info
	 * @returns {void}
	 */
	GuildToast: (text, type = 'success') => HTML.ShowToastMsg({ show: 'force', head: i18n('Boxes.Reminders.Push.Guild'), text, type, hideAfter: 8000 }),


	/**
	 * Guild row of the push targets: join or create, or status, link, QR code, new code and removal;
	 * the admin also sets the message for the end of the expedition
	 *
	 * @returns {void}
	 */
	RenderGuild: () => {
		const target = Reminders.Targets.guild,
			state = Reminders.Guild;

		// where "races only" is chosen: only of interest once there is a channel
		$('#reminders-guild-races').toggle(!!target.code);

		if (!target.code) {
			$('#reminders-guild').html(`<input type="text" id="reminders-guild-input" spellcheck="false" placeholder="${i18n('Boxes.Reminders.Push.GuildInput')}">
				<button class="btn btn-slim" id="reminders-guild-join">${i18n('Boxes.Reminders.Push.GuildJoin')}</button>
				<button class="btn btn-slim" id="reminders-guild-create" data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.GuildCreateTT'))}">${i18n('Boxes.Reminders.Push.GuildCreate')}</button>`);
			$('#reminders-guild-admin').html('');
			$('#reminders-guild-create').tooltip({ container: 'body', html: true });
			return;
		}

		let text = '…';

		if (state?.error) text = `<span class="text-danger">${HTML.escapeHtml(state.error)}</span>`;
		else if (state) text = HTML.i18nReplacer(i18n(state.devices === 1 ? 'Boxes.Reminders.Push.GuildStateOne' : 'Boxes.Reminders.Push.GuildState'), { devices: state.devices, pending: state.pending });

		$('#reminders-guild').html(`<span class="reminders-phone-state">${text}</span>
			<button class="btn btn-slim" id="reminders-guild-copy" data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.GuildCopyTT'))}">${i18n('Boxes.Reminders.Push.GuildCopy')}</button>
			<button class="btn btn-slim" id="reminders-guild-qr">${i18n('Boxes.Reminders.Push.Qr')}</button>
			${target.admin ? `<button class="btn btn-slim" id="reminders-guild-rotate" data-original-title="${HTML.i18nTooltip(i18n('Boxes.Reminders.Push.GuildRotateTT'))}">${i18n('Boxes.Reminders.Push.GuildRotate')}</button>` : ''}
			<button class="btn btn-slim" id="reminders-guild-remove">${i18n('Boxes.Reminders.Push.Unpair')}</button>`);
		$('#reminders-guild-copy, #reminders-guild-rotate').tooltip({ container: 'body', html: true });

		$('#reminders-guild-admin').html(target.admin
			? `<label class="reminders-guild-gex"><input type="checkbox" id="reminders-guild-gex"${target.gex ? ' checked' : ''}> ${HTML.i18nReplacer(i18n('Boxes.Reminders.Push.GuildGex'), {
				// not .reminders-number: that class belongs to the settings of the reminder kinds
				hours: `<input type="number" class="reminders-guild-hours" id="reminders-guild-hours" min="1" max="72" value="${target.hours}">`,
			})}</label>`
			: '');

		if (state === null) Reminders.LoadGuild();
	},


	/**
	 * Reads devices and planned messages of the guild channel
	 *
	 * @returns {Promise<void>}
	 */
	LoadGuild: async () => {
		const target = Reminders.Targets.guild;
		if (!target.code) return;

		const answer = await Reminders.GuildCall('status', { channel: target.code, ...(target.admin ? { admin: target.admin } : {}) });

		if (answer.error) Reminders.Guild = { error: answer.error };
		else if (!answer.guild) Reminders.Guild = { error: i18n('Boxes.Reminders.Push.GuildGone') };
		else {
			Reminders.Guild = { devices: answer.devices.length, pending: answer.pending, admin: answer.admin === true };
			Reminders.SetGuildRaces(answer.races);
		}

		if (Reminders.Targets.guild.code === target.code) Reminders.RenderGuild();
	},


	/**
	 * Stores the guild target, starts its status anew and reports at once
	 *
	 * @returns {void}
	 */
	SaveGuild: () => {
		localStorage.setItem('RemindersTargets', JSON.stringify(Reminders.Targets));
		Reminders.Guild = null;
		Reminders.GuildLast = null;

		if (Reminders.QrOpen('guild')) Reminders.ShowQr(Reminders.Targets.guild.code !== '', 'guild');

		Reminders.RenderGuild();
		Reminders.SyncGuild(0);
	},


	/**
	 * Creates a guild channel; this player becomes its admin and the link goes to the clipboard
	 *
	 * @returns {Promise<void>}
	 */
	CreateGuild: async () => {
		if (!ExtGuildID) return Reminders.GuildToast(i18n('Boxes.Reminders.Push.GuildNoGuild'), 'error');

		$('#reminders-guild-create').prop('disabled', true);
		const answer = await Reminders.GuildCall('create', { guild: ExtGuildID, lang: GuiLng, lead: Reminders.GuildLead(), gexHours: 0 });
		$('#reminders-guild-create').prop('disabled', false);

		if (answer.error) return Reminders.GuildToast(answer.error, 'error');

		Reminders.Targets.guild = { code: answer.code, admin: answer.admin, gex: false, hours: 3 };
		Reminders.SaveGuild();
		Reminders.CopyGuildLink(i18n('Boxes.Reminders.Push.GuildCreated'));
	},


	/**
	 * Joins the guild channel of a pasted link or code: this helper reports along
	 *
	 * @returns {Promise<void>}
	 */
	JoinGuild: async () => {
		const code = Reminders.GuildCode($('#reminders-guild-input').val());

		if (!code) return Reminders.GuildToast(i18n('Boxes.Reminders.Push.GuildInvalid'), 'error');

		const answer = await Reminders.GuildCall('status', { channel: code });

		if (answer.error) return Reminders.GuildToast(answer.error, 'error');
		if (!answer.guild) return Reminders.GuildToast(i18n('Boxes.Reminders.Push.GuildGone'), 'error');
		if (answer.guild.world !== ExtWorld) return Reminders.GuildToast(i18n('Boxes.Reminders.Push.GuildOther'), 'error');

		Reminders.Targets.guild = { code, admin: '', gex: false, hours: 3 };
		Reminders.SaveGuild();
		Reminders.GuildToast(i18n('Boxes.Reminders.Push.GuildJoined'));
	},


	/**
	 * Copies the link of the guild channel for the guild chat
	 *
	 * @param {string} text message of the toast
	 * @returns {void}
	 */
	CopyGuildLink: (text) => {
		// bare link without protocol and without lead text: the game chat flags everything with a protocol as spam
		helper.str.copyToClipboard(Reminders.GuildUrl(Reminders.Targets.guild.code).replace('https://', ''));
		Reminders.GuildToast(text);
	},


	/**
	 * New code: every phone and helper with the old link drops out (e.g. members who left)
	 *
	 * @returns {Promise<void>}
	 */
	RotateGuild: async () => {
		const target = Reminders.Targets.guild;

		if (!target.admin || !confirm(i18n('Boxes.Reminders.Push.GuildRotateConfirm'))) return;

		const answer = await Reminders.GuildCall('rotate', { channel: target.code, admin: target.admin });

		if (answer.error) return Reminders.GuildToast(answer.error, 'error');

		Reminders.Targets.guild = { ...target, code: answer.code };
		Reminders.SaveGuild();
		Reminders.CopyGuildLink(i18n('Boxes.Reminders.Push.GuildRotated'));
	},


	/**
	 * Leaves the guild channel in this world; its admin dissolves it for everybody
	 *
	 * @returns {Promise<void>}
	 */
	RemoveGuild: async () => {
		const target = Reminders.Targets.guild;

		if (target.admin) {
			if (!confirm(i18n('Boxes.Reminders.Push.GuildDeleteConfirm'))) return;

			const answer = await Reminders.GuildCall('delete', { channel: target.code, admin: target.admin });
			if (answer.error && !answer.gone) return Reminders.GuildToast(answer.error, 'error');
		}

		Reminders.Targets.guild = { code: '', admin: '', gex: false, hours: target.hours };
		Reminders.SaveGuild();
	},


	/**
	 * Admin setting: message before the end of the expedition and its lead in hours
	 *
	 * @returns {void}
	 */
	SetGuildGex: () => {
		const hours = Math.round(Number($('#reminders-guild-hours').val()));

		Reminders.Targets.guild.gex = $('#reminders-guild-gex').is(':checked');
		Reminders.Targets.guild.hours = Number.isFinite(hours) ? Math.min(Math.max(hours, 1), 72) : 3;
		$('#reminders-guild-hours').val(Reminders.Targets.guild.hours);
		localStorage.setItem('RemindersTargets', JSON.stringify(Reminders.Targets));

		Reminders.SyncGuild(0);
	},


	/**
	 * Requests a report to the guild channel once the current burst of game data is processed
	 *
	 * @param {number} [delay] ms
	 * @returns {void}
	 */
	SyncGuild: (delay = 3000) => {
		clearTimeout(Reminders.GuildTimer);
		Reminders.GuildTimer = setTimeout(Reminders.ReportGuild, delay);
	},


	/**
	 * Reports what this helper knows to the guild channel: all locked focus targets of the
	 * battlegrounds and the end of the expedition, each with the game time of that knowledge
	 * (the server keeps the newest per event, so every member may report). Sent when it
	 * changed, unchanged once in ten minutes with newer data; the admin adds the settings
	 *
	 * @returns {Promise<void>}
	 */
	ReportGuild: async () => {
		const target = Reminders.Targets.guild;
		if (!target.code || !ExtGuildID || Reminders.GuildBlocked === target.code) return;

		const now = GameTime.get(),
			fights = typeof Guild_fights !== 'undefined' && Guild_fights.MapData && Guild_fights.FreshAt ? Guild_fights : null,
			report = { channel: target.code, guild: ExtGuildID };

		if (fights) {
			report.gbg = {
				seen: Math.floor(fights.FreshAt),
				targets: fights.GetFocusTargets()
					.filter(province => province.lockedUntil > now)
					.slice(0, 80)
					.map(province => ({
						id: province.id || 0,
						// the server takes plain names only
						name: String(province.title || '').replace(/[^\p{L}\p{N} .:'’()-]/gu, '').slice(0, 32) || String(province.id || 0),
						unlock: province.lockedUntil,
					})),
			};
		}

		if (Reminders.GexSeenAt && typeof GExAttempts !== 'undefined') {
			const state = GExAttempts.state;
			report.gex = { seen: Math.floor(Reminders.GexSeenAt), end: state.active && state.deactivationTime > now ? state.deactivationTime : 0 };
		}

		if (target.admin) {
			report.admin = target.admin;
			report.settings = { lang: GuiLng, lead: Reminders.GuildLead(), gexHours: target.gex ? target.hours : 0 };
		}

		if (!report.gbg && !report.gex && !report.admin) return;

		const key = JSON.stringify({ ...report, gbg: report.gbg?.targets, gex: report.gex?.end }),
			seen = Math.max(report.gbg?.seen || 0, report.gex?.seen || 0),
			last = Reminders.GuildLast;

		if (last && last.key === key && (seen <= last.seen || now - last.at < 600)) return;

		const answer = await Reminders.GuildCall('sync', report);

		if (answer.error) {
			if (answer.gone) Reminders.GuildBlocked = target.code;
			Reminders.Guild = { error: answer.error };
		}
		else {
			Reminders.GuildLast = { key, seen, at: now };
			Reminders.Guild = { devices: answer.devices, pending: answer.pending, admin: answer.admin };
			Reminders.SetGuildRaces(answer.races);
		}

		if ($('#Reminders').length) Reminders.RenderGuild();
	},


	/**
	 * Expedition data arrived from the server: plan the reminders, report the end to the guild channel
	 *
	 * @returns {void}
	 */
	GexSeen: () => {
		Reminders.GexSeenAt = GameTime.get();
		Reminders.Schedule();
		Reminders.SyncGuild();
	},


	/**
	 * A topic nobody guesses: whoever knows it can read and send messages
	 *
	 * @returns {string}
	 */
	RandomTopic: () => 'foe-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => (byte % 36).toString(36)).join(''),
};


// the player is known, the alerts and push targets can be set up
FoEproxy.addHandler('StartupService', 'getData', () => Reminders.init());

// expedition opened, started, finished or switched; getState carries the progress only, not the end
FoEproxy.addHandler('GuildExpeditionService', 'getOverview', () => Reminders.GexSeen());
FoEproxy.addHandler('GuildExpeditionService', 'getState', () => Reminders.Schedule());
FoEproxy.addHandler('GuildExpeditionService', 'changeDifficulty', () => Reminders.GexSeen());
FoEproxy.addHandler('GuildExpeditionNotificationService', 'GuildExpeditionStateNotification', () => Reminders.GexSeen());

// arena attempts: the time of the last refill and the stock
FoEproxy.addHandler('ResourceService', 'getPlayerAutoRefills', (data) => {
	const last = data.responseData?.resources?.pvp_arena_attempt;
	if (last) Reminders.Arena.last = last;
	Reminders.UpdateArena();
});

FoEproxy.addFoeHelperHandler('ResourcesUpdated', () => {
	Reminders.Arena.stockAt = GameTime.get();
	Reminders.UpdateArena();
});
