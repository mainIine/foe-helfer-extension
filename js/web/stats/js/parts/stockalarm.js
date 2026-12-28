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

// own goods and currencies: the game sends the whole stock with every change
FoEproxy.addFoeHelperHandler('ResourcesUpdated', () => StockAlarm.Check('R', 'C'));


/**
 * @typedef StockAlarmEntry
 * @property {string} type kind of stock, see StockAlarm.Types
 * @property {string} id resource or unit; "era:<era>" stands for all goods of an era, "*" for all currencies with a limit
 * @property {string} name name when the alarm was created, shown while the game data is missing
 * @property {number} value reports below this amount; currencies: from this percentage of their limit on
 * @property {string[]} hit reported ids whose stock has not recovered yet
 */

/**
 * Stock alarm: reports goods, treasury goods and units that run low and currencies that
 * are nearly full. Every stock is reported once when it crosses its threshold and again
 * only after it has recovered; what is still low is repeated once per session in the game.
 * The switch and the push to the phone belong to the push hub (Reminders, kind "stock").
 */
let StockAlarm = {

	/** Kinds of stock: own goods, guild treasury, units, own currencies with a limit */
	Types: {
		R: { label: () => i18n('General.Goods'), stock: () => (Object.keys(ResourceStock || {}).length ? ResourceStock : null) },
		T: { label: () => i18n('Boxes.LowStock.Treasury'), stock: () => StockAlarm.Loaded.T },
		A: { label: () => i18n('General.Units'), stock: () => StockAlarm.Loaded.A },
		C: { label: () => i18n('Boxes.LowStock.Currencies'), stock: () => StockAlarm.Types.R.stock() },
	},

	/** @type {StockAlarmEntry[]} kept in localStorage */
	Alarms: JSON.parse(localStorage.getItem('StockAlarms') || '[]')
		.map(({ type, id, name, value, hit }) => ({ type, id: String(id), name, value: Number(value), hit: hit || [] })),

	/** @type {{T: ?Object<string, number>, A: ?Object<string, number>}} stocks the game only sends when their window opens */
	Loaded: { T: null, A: null },

	/** @type {Set<string>} what was reported in this session */
	Shown: new Set(),

	/** share of the threshold a stock has to regain before it is reported again, so that it cannot flicker around it */
	Recovery: 0.05,

	/** lines of a message at most */
	MaxLines: 6,


	/**
	 * Takes over a stock that just arrived from the game and checks it.
	 *
	 * @param {string} type T or A
	 * @param {Object<string, number>} stock amounts by id
	 */
	SetStock: (type, stock) => {
		StockAlarm.Loaded[type] = stock;
		StockAlarm.Check(type);
	},


	/**
	 * Limit of a currency.
	 *
	 * @param {string} id resource id
	 * @returns {number} 0 without a limit
	 */
	Limit: (id) => (FHResourcesList || []).find(resource => resource.id === id)?.abilities?.resourceCap?.amount || 0,


	/**
	 * Name of a resource or unit.
	 *
	 * @param {string} type
	 * @param {string} id
	 * @returns {string|undefined}
	 */
	Name: (type, id) => type === 'A'
		? Unit.Types?.find(unit => unit.unitTypeId === id)?.name
		: GoodsData?.[id]?.name || (FHResourcesList || []).find(resource => resource.id === id)?.name,


	/**
	 * Name of an alarm in the list.
	 *
	 * @param {StockAlarmEntry} alarm
	 * @returns {string}
	 */
	Title: ({ type, id, name }) => {
		if (id === '*') return i18n('Boxes.LowStock.CurrencyAll');
		if (id.startsWith('era:')) return `${i18n('Eras.' + Technologies.Eras[id.slice(4)])}: ${i18n('Boxes.LowStock.EraAll')}`;

		return StockAlarm.Name(type, id) || name || id;
	},


	/**
	 * Resources or units an alarm watches.
	 *
	 * @param {StockAlarmEntry} alarm
	 * @param {Object<string, number>} stock
	 * @returns {string[]}
	 */
	Ids: ({ id }, stock) => {
		if (id === '*') return (FHResourcesList || []).map(resource => resource.id).filter(resource => stock[resource] > 0 && StockAlarm.Limit(resource) > 0);
		if (id.startsWith('era:')) return Stats.ResMap[id.slice(4)] || [];

		return [id];
	},


	/**
	 * What an alarm has to report: stocks beyond the threshold and reported ones that
	 * have not recovered yet. The game leaves out stocks of 0.
	 *
	 * @param {StockAlarmEntry} alarm
	 * @param {Object<string, number>} stock
	 * @returns {string[]} ids
	 */
	Hits: (alarm, stock) => StockAlarm.Ids(alarm, stock).filter(id => {
		const amount = stock[id] || 0,
			reported = alarm.hit.includes(id);

		if (alarm.type === 'C') {
			const limit = StockAlarm.Limit(id) * alarm.value / 100;
			return limit > 0 && amount >= limit * (reported ? 1 - StockAlarm.Recovery : 1);
		}

		return amount < alarm.value * (reported ? 1 + StockAlarm.Recovery : 1);
	}),


	/**
	 * Amount as text; a stock of 0 is a value here.
	 *
	 * @param {string} type
	 * @param {string} id
	 * @param {number} [amount]
	 * @returns {string} e.g. "120" or "930/1.000 (93 %)"
	 */
	Amount: (type, id, amount = 0) => {
		const text = amount ? HTML.Format(amount) : '0',
			limit = type === 'C' ? StockAlarm.Limit(id) : 0;

		return limit ? `${text}/${HTML.Format(limit)} (${Math.floor(amount * 100 / limit)} %)` : text;
	},


	/**
	 * Checks the alarms of the given kinds and reports what crossed its threshold.
	 *
	 * @param {...string} types
	 */
	Check: (...types) => {
		if (!Reminders.IsOn('stock')) return;

		const fresh = new Set(),
			lines = new Set();
		let changed = false;

		for (const alarm of StockAlarm.Alarms.filter(entry => types.includes(entry.type))) {
			const stock = StockAlarm.Types[alarm.type].stock();
			if (!stock) continue;

			const hits = StockAlarm.Hits(alarm, stock);

			for (const id of hits) {
				const key = `${alarm.type}|${id}`,
					isNew = !alarm.hit.includes(id),
					line = `${StockAlarm.Name(alarm.type, id) || alarm.name || id}: ${StockAlarm.Amount(alarm.type, id, stock[id])}${alarm.type === 'C' ? '' : ' < ' + HTML.Format(alarm.value)}`;

				if (isNew) fresh.add(line);
				if (isNew || !StockAlarm.Shown.has(key)) lines.add(line);
				StockAlarm.Shown.add(key);
			}

			if (hits.join() !== alarm.hit.join()) {
				alarm.hit = hits;
				changed = true;
			}
		}

		if (changed) StockAlarm.Save();
		if (lines.size > 0) StockAlarm.Report([...lines], [...fresh]);

		StockAlarm.RenderList();
	},


	/**
	 * Shows a message in the game and pushes what is new.
	 *
	 * @param {string[]} lines
	 * @param {string[]} fresh lines that were not reported before
	 */
	Report: (lines, fresh) => {
		const shorten = (list) => list.length > StockAlarm.MaxLines ? [...list.slice(0, StockAlarm.MaxLines), `+ ${list.length - StockAlarm.MaxLines}`] : list;

		HTML.ShowToastMsg({
			show: 'force',
			head: i18n('Boxes.LowStock.Title'),
			text: shorten(lines).map(HTML.escapeHtml).join('<br>'),
			type: 'warning',
			hideAfter: 20000,
		});

		if (fresh.length > 0 && Reminders.Settings.stock.push) Reminders.Fire('stock', i18n('Boxes.LowStock.Title'), shorten(fresh).join('\n'));
	},


	/**
	 * Stores the alarms.
	 */
	Save: () => {
		localStorage.setItem('StockAlarms', JSON.stringify(StockAlarm.Alarms));
		Reminders.RenderState();
	},


	/**
	 * Sets the threshold of an alarm, a missing alarm is created. What is already beyond
	 * the threshold counts as reported, the player just saw it.
	 *
	 * @param {string} type
	 * @param {string} id
	 * @param {number} value
	 * @returns {boolean} false for an invalid threshold
	 */
	Set: (type, id, value) => {
		if (!(value >= 1) || (type === 'C' && value > 100)) return false;

		let alarm = StockAlarm.Alarms.find(entry => entry.type === type && entry.id === id);
		if (!alarm) {
			alarm = { type, id, name: StockAlarm.Name(type, id) };
			StockAlarm.Alarms.push(alarm);
		}

		alarm.value = Math.round(value);
		alarm.hit = [];

		const stock = StockAlarm.Types[type].stock();
		if (stock) alarm.hit = StockAlarm.Hits(alarm, stock);
		alarm.hit.forEach(hit => StockAlarm.Shown.add(`${type}|${hit}`));

		StockAlarm.Save();
		StockAlarm.RenderList();
		return true;
	},


	/**
	 * Opens the box or closes it when open.
	 */
	Show: async () => {
		if ($('#LowStock').length > 0) {
			HTML.CloseOpenBox('LowStock');
			return;
		}

		HTML.AddCssFile('stats');
		HTML.Box({
			id: 'LowStock',
			title: i18n('Boxes.LowStock.Title'),
			auto_close: true,
			dragdrop: true,
			minimize: true,
			resize: true,
		});

		// treasury and units: the last known stock until the game sends them again
		await IndexDB.getDB();
		StockAlarm.Loaded.T ??= (await IndexDB.db.statsTreasureClanD.orderBy('date').last())?.resources || null;
		StockAlarm.Loaded.A ??= (await IndexDB.db.statsUnitsD.orderBy('date').last())?.army || null;

		$('#LowStockBody').html(`<div class="stock-form dark-bg">
				<select id="stock-type">${Object.entries(StockAlarm.Types).map(([type, { label }]) => `<option value="${type}">${label()}</option>`).join('')}</select>
				<select id="stock-id"></select>
				<label><span id="stock-unit"></span> <input type="number" id="stock-value" min="1"></label>
				<button class="btn btn-green" id="stock-add">${i18n('Boxes.LowStock.Add')}</button>
			</div>
			<div id="stock-list"></div>
			<p class="stock-hint">${i18n('Boxes.LowStock.Hint')}<br>${i18n('Boxes.LowStock.HintLoad')}</p>`);

		$('#LowStockBody')
			.on('change', '#stock-type', StockAlarm.RenderForm)
			.on('click', '#stock-add', () => {
				const done = StockAlarm.Set($('#stock-type').val(), $('#stock-id').val(), Number($('#stock-value').val()));
				$('#stock-value').toggleClass('invalid', !done);
			})
			.on('change', '.stock-limit', function () {
				const { type, id } = StockAlarm.Alarms[$(this).closest('tr').data('index')];
				$(this).toggleClass('invalid', !StockAlarm.Set(type, id, Number($(this).val())));
				setTimeout(() => $('#stock-list .invalid').length || StockAlarm.RenderList()); // once the field has lost the focus
			})
			.on('click', '.stock-remove', function () {
				StockAlarm.Alarms.splice($(this).closest('tr').data('index'), 1);
				StockAlarm.Save();
				StockAlarm.RenderList();
			});

		StockAlarm.RenderForm();
		StockAlarm.RenderList();
	},


	/**
	 * Fills the selection for the chosen kind of stock.
	 */
	RenderForm: () => {
		const type = $('#stock-type').val(),
			isCurrency = type === 'C';

		$('#stock-id').html(StockAlarm.Options(type));
		$('#stock-unit').text(i18n(isCurrency ? 'Boxes.LowStock.Full' : 'Boxes.LowStock.Below'));
		$('#stock-value').removeClass('invalid').attr('max', isCurrency ? 100 : null).val(isCurrency ? 90 : 1000);
	},


	/**
	 * Resources or units to choose from with their stock, grouped by era.
	 *
	 * @param {string} type
	 * @returns {string} HTML
	 */
	Options: (type) => {
		const stock = StockAlarm.Types[type].stock() || {},
			option = (id, name) => `<option value="${id}">${HTML.escapeHtml(name)}</option>`,
			item = (id) => option(id, `${StockAlarm.Name(type, id) || id} (${StockAlarm.Amount(type, id, stock[id])})`),
			group = (label, options) => options.length > 0 ? `<optgroup label="${HTML.escapeHtml(label)}">${options.join('')}</optgroup>` : '',
			eraName = (era) => i18n('Eras.' + Technologies.Eras[era]),
			has = (id) => stock[id] > 0;

		if (type === 'C') {
			const capped = (FHResourcesList || []).map(resource => resource.id).filter(id => StockAlarm.Limit(id) > 0);

			// currencies without a stock (past events) go last
			return option('*', i18n('Boxes.LowStock.CurrencyAll')) + [...capped.filter(has), ...capped.filter(id => !has(id))].map(item).join('');
		}

		if (type === 'A') {
			const units = (Unit.Types || []).filter(unit => has(unit.unitTypeId) || Technologies.Eras[unit.minEra] === CurrentEraID),
				eras = [...new Set(units.map(unit => unit.minEra))].sort((a, b) => Technologies.Eras[b] - Technologies.Eras[a]);

			return eras.map(era => group(eraName(era), units.filter(unit => unit.minEra === era).map(unit => item(unit.unitTypeId)))).join('');
		}

		const eras = Stats.PlayableEras.filter(era => Technologies.Eras[era] <= CurrentEraID || Stats.ResMap[era].some(has)).reverse();

		return eras.map(era => group(eraName(era), [option('era:' + era, StockAlarm.Title({ type, id: 'era:' + era })), ...Stats.ResMap[era].map(item)])).join('')
			+ group(i18n('Boxes.GBBonuses.Type.special_goods'), Stats.ResMap.special.filter(has).map(item))
			+ group(eraName('NoAge'), Stats.ResMap.NoAge.filter(has).map(item));
	},


	/**
	 * Lists the alarms with the stock closest to (or furthest beyond) their threshold.
	 */
	RenderList: () => {
		// a new list would take the field away from the player who is typing
		if ($('#LowStock').length === 0 || $('#stock-list .stock-limit:focus').length > 0) return;

		if (StockAlarm.Alarms.length === 0) {
			$('#stock-list').html(`<p class="stock-hint">${i18n('Boxes.LowStock.Empty')}</p>`);
			return;
		}

		const rows = StockAlarm.Alarms.map((alarm, index) => {
			const stock = StockAlarm.Types[alarm.type].stock(),
				ids = stock ? StockAlarm.Ids(alarm, stock) : [],
				isCurrency = alarm.type === 'C',
				rank = (id) => isCurrency ? -(stock[id] || 0) / StockAlarm.Limit(id) : stock[id] || 0,
				worst = ids.length > 0 ? ids.reduce((a, b) => rank(b) < rank(a) ? b : a) : null,
				state = worst === null ? 'unknown' : alarm.hit.length > 0 ? 'hit' : 'ok',
				amount = worst === null ? '–' : (worst === alarm.id ? '' : `${StockAlarm.Name(alarm.type, worst) || worst}: `) + StockAlarm.Amount(alarm.type, worst, stock[worst]);

			return `<tr data-index="${index}">
				<td><span class="stock-dot ${state}"></span></td>
				<td>${HTML.escapeHtml(StockAlarm.Title(alarm))}<br><small>${StockAlarm.Types[alarm.type].label()}</small></td>
				<td>${HTML.escapeHtml(amount)}</td>
				<td><input type="number" class="stock-limit" min="1"${isCurrency ? ' max="100"' : ''} value="${alarm.value}">${isCurrency ? ' %' : ''}</td>
				<td><button class="btn btn-slim btn-delete stock-remove">✕</button></td>
			</tr>`;
		});

		$('#stock-list').html(`<table class="foe-table">
			<thead><tr>
				<th></th>
				<th></th>
				<th>${i18n('Boxes.Technologies.DescInStock')}</th>
				<th>${i18n('Boxes.BattleAssistAAConfig.Threshold')}</th>
				<th></th>
			</tr></thead>
			<tbody>${rows.join('')}</tbody>
		</table>`);
	},
};
