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

/**
 * Toolbar popup: lists the alerts stored by the background script with a live
 * countdown, so they stay visible while no game tab is open.
 */
const ToolbarPopup = {

	/** @type {string} BCP 47 tag used for dates, numbers and the text files */
	Locale: navigator.language || 'en',

	/** @type {Object<string, string>} loaded texts, English overlaid by the UI language */
	Texts: {},

	/** @type {FoEAlert[]} alerts as returned by the background script */
	Alerts: [],

	/** @type {string|null} fingerprint of the rendered alerts, avoids needless rebuilds */
	Signature: null,

	/** Remaining time below which a countdown is highlighted (ms) */
	SoonLimit: 5 * 60 * 1000,

	/** Interval for re-reading the alerts from the background script (ms) */
	ReloadInterval: 15 * 1000,


	/**
	 * Fills the static parts, loads texts and alerts and starts the timers.
	 *
	 * @returns {Promise<void>}
	 */
	Init: async () => {
		document.getElementById('app-name').textContent = browser.i18n.getMessage('appName') || 'FoE Helper';
		document.getElementById('version').textContent = `v${browser.runtime.getManifest().version}`;
		document.getElementById('year').textContent = String(new Date().getFullYear());

		await ToolbarPopup.LoadTexts();
		ToolbarPopup.ApplyTexts();

		await ToolbarPopup.Reload();
		setInterval(ToolbarPopup.Tick, 1000);
		setInterval(ToolbarPopup.Reload, ToolbarPopup.ReloadInterval);
	},


	/**
	 * Name of the text file matching the browser language, 'en' if there is none.
	 *
	 * @returns {string}
	 */
	LanguageFile: () => {
		const tag = ToolbarPopup.Locale.toLowerCase(),
			base = tag.split('-')[0],
			// the extension files use 'dk' for Danish
			candidates = [tag, base === 'da' ? 'dk' : base];

		return candidates.find(code => code in Languages.PossibleLanguages) || 'en';
	},


	/**
	 * Loads the English texts and overlays them with the UI language.
	 *
	 * @returns {Promise<void>}
	 */
	LoadTexts: async () => {
		const files = [...new Set(['en', ToolbarPopup.LanguageFile()])];

		const datas = await Promise.all(files.map(file =>
			fetch(browser.runtime.getURL(`js/web/_i18n/${file}.json`))
				.then(response => response.ok ? response.json() : {})
				.catch(() => ({}))
		));

		ToolbarPopup.Texts = Object.assign({}, ...datas);
		document.documentElement.lang = files[files.length - 1];
	},


	/**
	 * Returns a text, `__name__` placeholders are replaced by the given values.
	 *
	 * @param {string} key
	 * @param {Object<string, string|number>} [values]
	 * @returns {string|undefined} undefined for an unknown key
	 */
	Text: (key, values = {}) => {
		const text = ToolbarPopup.Texts[key];
		if (text === undefined) return undefined;

		return Object.entries(values).reduce((result, [name, value]) => result.replaceAll(`__${name}__`, String(value)), text);
	},


	/**
	 * Translates all elements carrying a data-i18n key; unknown keys keep the
	 * English text of the markup.
	 */
	ApplyTexts: () => {
		document.querySelectorAll('[data-i18n]').forEach(el => {
			const text = ToolbarPopup.Text(el.dataset.i18n);
			if (text !== undefined) el.textContent = text;
		});
	},


	/**
	 * Sends a request to the background script and unwraps its answer.
	 *
	 * @param {object} request
	 * @returns {Promise<any>}
	 */
	Api: async (request) => {
		const response = await browser.runtime.sendMessage(request);
		if (!response?.ok) throw new Error(`EXT-API error: ${response?.error}`);

		return response.data;
	},


	/**
	 * Reads the alerts and rebuilds the lists when something changed.
	 *
	 * @returns {Promise<void>}
	 */
	Reload: async () => {
		try {
			ToolbarPopup.Alerts = await ToolbarPopup.Api({type: 'alerts', action: 'getAllRaw'}) || [];
		} catch (err) {
			console.error('loading the alerts failed', err);
			ToolbarPopup.Alerts = [];
		}

		const signature = JSON.stringify(ToolbarPopup.Alerts.map(a => [a.id, a.data]));
		if (signature === ToolbarPopup.Signature) return;

		ToolbarPopup.Signature = signature;
		ToolbarPopup.Render();
	},


	/**
	 * Builds both lists: upcoming alerts soonest first, expired ones latest first.
	 */
	Render: () => {
		const now = Date.now(),
			upcoming = ToolbarPopup.Alerts.filter(a => a.data.expires > now).sort((a, b) => a.data.expires - b.data.expires),
			expired = ToolbarPopup.Alerts.filter(a => a.data.expires <= now).sort((a, b) => b.data.expires - a.data.expires);

		document.getElementById('alerts-upcoming').replaceChildren(...upcoming.map(a => ToolbarPopup.BuildItem(a, false)));
		document.getElementById('alerts-expired-list').replaceChildren(...expired.map(a => ToolbarPopup.BuildItem(a, true)));

		const count = document.getElementById('alert-count');
		count.textContent = String(upcoming.length);
		count.hidden = !upcoming.length;

		document.getElementById('alerts-upcoming').hidden = !upcoming.length;
		document.getElementById('alerts-empty').hidden = upcoming.length > 0;
		document.getElementById('alerts-expired').hidden = !expired.length;
		document.getElementById('expired-count').textContent = String(expired.length);

		ToolbarPopup.Tick();
	},


	/**
	 * Creates the list entry of one alert.
	 *
	 * @param {FoEAlert} alert
	 * @param {boolean} expired
	 * @returns {HTMLLIElement}
	 */
	BuildItem: (alert, expired) => {
		const {title, body, expires, repeat} = alert.data,
			world = ToolbarPopup.WorldName(alert.server);

		/**
		 * @param {string} tag
		 * @param {string} className
		 * @param {string} [text]
		 * @returns {HTMLElement}
		 */
		const el = (tag, className, text = '') => {
			const node = document.createElement(tag);
			node.className = className;
			node.textContent = text;
			return node;
		};

		const open = el('button', 'alert-open');
		open.type = 'button';
		open.title = ToolbarPopup.Text('ToolbarPopup.Alerts.OpenWorld', {world}) || world;
		open.addEventListener('click', () => ToolbarPopup.OpenWorld(alert.server));

		const countdown = el('span', 'alert-countdown');
		countdown.dataset.expires = String(expires);

		const meta = el('span', 'alert-meta');
		meta.append(el('span', 'alert-world', world), el('span', '', ToolbarPopup.FormatTime(expires)));
		if (repeat > 0) {
			const repeatEl = el('span', '', `↻ ${ToolbarPopup.FormatRepeat(repeat)}`);
			repeatEl.title = ToolbarPopup.Text('Boxes.Alerts.Form.Repeat') || '';
			meta.append(repeatEl);
		}

		open.append(el('span', 'alert-title', title), countdown);
		if (body) open.append(el('span', 'alert-body', body));
		open.append(meta);

		const remove = el('button', 'alert-delete', '×');
		remove.type = 'button';
		remove.title = ToolbarPopup.Text('Boxes.Alerts.Form.Delete') || 'Delete';
		remove.setAttribute('aria-label', remove.title);
		remove.addEventListener('click', () => ToolbarPopup.Delete(alert.id));

		const item = el('li', expired ? 'alert expired' : 'alert');
		item.append(open, remove);

		return item;
	},


	/**
	 * Updates all countdowns; an alert that just expired moves to the other list.
	 */
	Tick: () => {
		const now = Date.now();
		let moved = false;

		document.querySelectorAll('.alert-countdown').forEach(el => {
			const remaining = Number(el.dataset.expires) - now,
				expired = !!el.closest('.expired');

			if (remaining <= 0 && !expired) {
				moved = true;
				return;
			}

			el.textContent = expired ? ToolbarPopup.FormatAgo(-remaining) : ToolbarPopup.FormatCountdown(remaining);
			el.classList.toggle('soon', !expired && remaining < ToolbarPopup.SoonLimit);
		});

		if (moved) ToolbarPopup.Render();
	},


	/**
	 * Deletes an alert, the list is updated right away.
	 *
	 * @param {number} id
	 * @returns {Promise<void>}
	 */
	Delete: async (id) => {
		ToolbarPopup.Alerts = ToolbarPopup.Alerts.filter(a => a.id !== id);
		ToolbarPopup.Render();

		try {
			await ToolbarPopup.Api({type: 'alerts', action: 'delete', id});
		} catch (err) {
			console.error(`deleting alert #${id} failed`, err);
		}
		await ToolbarPopup.Reload();
	},


	/**
	 * Focuses the game tab of the world the alert belongs to, or opens the world.
	 *
	 * @param {string} server origin of the world, e.g. https://de12.forgeofempires.com
	 * @returns {Promise<void>}
	 */
	OpenWorld: async (server) => {
		let url;
		try {
			url = new URL(server);
		} catch {
			return;
		}
		if (url.protocol !== 'https:') return;

		const [tab] = await browser.tabs.query({url: `${url.origin}/*`});
		if (tab) {
			await browser.tabs.update(tab.id, {active: true});
			await browser.windows.update(tab.windowId, {focused: true});
		} else {
			await browser.tabs.create({url: `${url.origin}/game/index`});
		}
		window.close();
	},


	/**
	 * Short world name of a server origin (https://de12.forgeofempires.com => de12).
	 *
	 * @param {string} server
	 * @returns {string}
	 */
	WorldName: (server) => {
		try {
			return new URL(server).hostname.split('.')[0];
		} catch {
			return String(server);
		}
	},


	/**
	 * Formats a number with a localized short unit ("4 Std.", "2 days").
	 *
	 * @param {number} value
	 * @param {'second'|'minute'|'hour'|'day'} unit
	 * @returns {string}
	 */
	FormatUnit: (value, unit) => new Intl.NumberFormat(ToolbarPopup.Locale, {style: 'unit', unit, unitDisplay: 'short'}).format(value),


	/**
	 * Remaining time: m:ss, h:mm:ss or days and hours from one day on.
	 *
	 * @param {number} ms remaining milliseconds (> 0)
	 * @returns {string}
	 */
	FormatCountdown: (ms) => {
		const total = Math.ceil(ms / 1000),
			days = Math.floor(total / 86400),
			hours = Math.floor(total % 86400 / 3600),
			minutes = Math.floor(total % 3600 / 60),
			seconds = total % 60,
			pad = (/** @type {number} */ n) => String(n).padStart(2, '0');

		if (days > 0) return [ToolbarPopup.FormatUnit(days, 'day'), hours > 0 ? ToolbarPopup.FormatUnit(hours, 'hour') : ''].join(' ').trim();
		if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;

		return `${minutes}:${pad(seconds)}`;
	},


	/**
	 * Localized "x minutes ago" for an expired alert.
	 *
	 * @param {number} ms milliseconds since the alert expired (>= 0)
	 * @returns {string}
	 */
	FormatAgo: (ms) => {
		const seconds = Math.floor(ms / 1000),
			format = new Intl.RelativeTimeFormat(ToolbarPopup.Locale, {numeric: 'always', style: 'short'});

		if (seconds < 60) return format.format(-seconds, 'second');
		if (seconds < 3600) return format.format(-Math.floor(seconds / 60), 'minute');
		if (seconds < 86400) return format.format(-Math.floor(seconds / 3600), 'hour');

		return format.format(-Math.floor(seconds / 86400), 'day');
	},


	/**
	 * Point in time of an alert: time only for today, with weekday within a week,
	 * with date beyond that.
	 *
	 * @param {number} timestamp
	 * @returns {string}
	 */
	FormatTime: (timestamp) => {
		const date = new Date(timestamp),
			// whole calendar days between today and the date
			dayDiff = Math.abs(Math.round((new Date(timestamp).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000)),
			options = {hour: '2-digit', minute: '2-digit'};

		if (dayDiff >= 7) {
			Object.assign(options, {day: '2-digit', month: '2-digit'});
		} else if (dayDiff > 0) {
			options.weekday = 'short';
		}

		return new Intl.DateTimeFormat(ToolbarPopup.Locale, options).format(date);
	},


	/**
	 * Repeat interval in the largest unit that fits without a remainder.
	 *
	 * @param {number} seconds
	 * @returns {string}
	 */
	FormatRepeat: (seconds) => {
		if (seconds % 86400 === 0) return ToolbarPopup.FormatUnit(seconds / 86400, 'day');
		if (seconds % 3600 === 0) return ToolbarPopup.FormatUnit(seconds / 3600, 'hour');

		return ToolbarPopup.FormatUnit(Math.round(seconds / 60), 'minute');
	},
};


ToolbarPopup.Init();
