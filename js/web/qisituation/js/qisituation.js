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

{
	// the overview arrives when the QI map is opened in the game, afterwards the
	// server pushes progress, states, targets and newly opened nodes; the updates
	// are registered for websocket and regular responses alike (both are idempotent)
	const live = (method, handler) => {
		FoEproxy.addWsHandler('GuildRaidsMapService', method, data => handler(data.responseData));
		FoEproxy.addHandler('GuildRaidsMapService', method, data => handler(data.responseData));
	};

	FoEproxy.addHandler('GuildRaidsMapService', 'getOverview', data => QiSituation.SetMap(data.responseData));
	FoEproxy.addHandler('GuildRaidsMapService', 'move', (data, postData) => {
		const path = postData?.[0]?.requestData?.[0];
		if (Array.isArray(path) && path.length) QiSituation.SetPosition(path[path.length - 1]);
	});

	live('updateNodeCurrentProgress', d => QiSituation.UpdateProgress(d));
	live('updateState', d => QiSituation.UpdateState(d));
	live('updateNodeTarget', d => QiSituation.UpdateTarget(d));
	live('updateOpenNodes', d => QiSituation.UpdateOpenNodes(d));
}


/**
 * @typedef QiSituationNode
 * @property {string} id node id of the map, e.g. 'c4'
 * @property {string} label node id for display, e.g. 'C4'
 * @property {string} kind 'regular', 'stronghold', 'garrison', 'mini-boss', 'final-boss', 'goods', 'resources', 'units', 'start' or 'unknown'
 * @property {?string} army 'attacking' or 'defending' for fights, null for donations
 * @property {string} category filter category: 'attacking', 'defending' or 'donation'
 * @property {string} state 'open', 'finished' or another (locked) state of the server
 * @property {number} progress current progress, the required progress once finished
 * @property {number} required progress needed to finish the node
 * @property {number} percent progress in percent (0 - 100)
 * @property {number} players number of players who contributed
 * @property {string} priority priority set by the guild leaders: 'high', 'medium', 'low', 'avoid' or 'none'
 * @property {boolean} target true when the guild leaders marked the node as target
 * @property {boolean} final true for the last node of the map
 * @property {?number} distance steps from the own position on the map, null when unknown
 * @property {{type: string, value: number, when: string}[]} effects boosts of the node: when 'before' (while not finished) or 'after' (once finished)
 */

/**
 * QI situation: the nodes of the current Quantum Incursion map as a sorted, live
 * updated list - open nodes first by the priority the guild leaders set, then by
 * kind and by the progress still missing; bosses and strongholds with their state,
 * the progress of the whole map and a summary for Discord or the guild chat.
 * @namespace
 */
let QiSituation = {

	/** @type {?Object} overview of the QI map (GuildRaidsMapOverview: currentNode, nodes, choiceNodeRoutes) */
	Map: null,

	/** @type {?number} time (ms) the overview arrived */
	ReceivedAt: null,

	/** @type {?number} time (ms) of the last live update of the server */
	LastUpdateAt: null,

	/** @type {Object<string, number>} node id => time (ms) of its last progress change, highlights the row */
	Changed: {},

	/** @type {{filter: string, showFinished: boolean, webhook: string, autoOpen: boolean}} remembered display options */
	Options: {
		filter: 'all',
		showFinished: false,
		webhook: '',
		autoOpen: false,
	},

	/** @type {string[]} filter categories in display order */
	Filters: ['all', 'attacking', 'defending', 'donation'],

	/** @type {string[]} priorities of the guild leaders in sort order */
	Priorities: ['high', 'medium', 'low', 'none', 'avoid'],

	/** @type {string[]} node kinds in sort order (bosses first, donations last) */
	Kinds: ['final-boss', 'mini-boss', 'stronghold', 'garrison', 'regular', 'units', 'goods', 'resources', 'unknown', 'start'],

	/** @type {string[]} kinds listed under "bosses & strongholds" */
	ImportantKinds: ['final-boss', 'mini-boss', 'stronghold', 'garrison'],

	/** @type {?number} debounce timer of the rendering */
	renderTimer: null,

	/** @type {?number} interval refreshing the "as of" time and the round countdown */
	clockTimer: null,


	/**
	 * Stores the overview of the map and opens the box when the player wants it to
	 * open with the map.
	 * @param {Object} map response of GuildRaidsMapService.getOverview
	 */
	SetMap: (map) => {
		if (!map?.nodes) return;

		QiSituation.Map = map;
		QiSituation.ReceivedAt = Date.now();
		QiSituation.Changed = {};

		if ($('#qiSituation').length) {
			QiSituation.Refresh();
		}
		else {
			QiSituation.LoadOptions();
			if (QiSituation.Options.autoOpen) QiSituation.Show();
		}
	},


	/**
	 * Moves the own position on the map.
	 * @param {string} nodeId node the player moved to
	 */
	SetPosition: (nodeId) => {
		if (!QiSituation.Map) return;

		QiSituation.Map.currentNode = String(nodeId);
		QiSituation.Refresh();
	},


	/**
	 * Node of the map by its id.
	 * @param {string} nodeId
	 * @returns {?Object} node (GuildRaidsMapNode), null when unknown
	 */
	FindNode: (nodeId) => QiSituation.Map?.nodes.find(n => n.id === String(nodeId)) || null,


	/**
	 * Live update: new progress of a node.
	 * @param {{nodeId: string, currentProgress: number, incrementContributorsCount: boolean}} d
	 */
	UpdateProgress: (d) => {
		const node = QiSituation.FindNode(d?.nodeId);
		if (!node) return;

		node.state = node.state || {};
		if (node.state.currentProgress !== d.currentProgress) QiSituation.Changed[node.id] = Date.now();
		node.state.currentProgress = d.currentProgress;
		if (d.incrementContributorsCount) node.state.playersCount = (node.state.playersCount || 0) + 1;

		QiSituation.Touch();
	},


	/**
	 * Live update: new state of a node (e.g. finished).
	 * @param {{state: Object, causingPlayerId: number, isMapFinalNode: boolean}} d
	 */
	UpdateState: (d) => {
		const node = QiSituation.FindNode(d?.state?.nodeId);
		if (!node) return;

		node.state = Object.assign(node.state || {}, d.state);
		QiSituation.Changed[node.id] = Date.now();
		QiSituation.Touch();
	},


	/**
	 * Live update: the guild leaders (un)marked a node as target.
	 * @param {{nodeId: string, hasTarget: boolean, indicator: *}} d
	 */
	UpdateTarget: (d) => {
		const node = QiSituation.FindNode(d?.nodeId);
		if (!node) return;

		node.state = Object.assign(node.state || {}, { hasTarget: d.hasTarget, indicator: d.indicator });
		QiSituation.Touch();
	},


	/**
	 * Live update: nodes that became available.
	 * @param {{openNodeIds: string[]}} d
	 */
	UpdateOpenNodes: (d) => {
		for (const id of d?.openNodeIds || []) {
			const node = QiSituation.FindNode(id);
			if (!node || node.state?.state === 'finished') continue;

			node.state = Object.assign(node.state || {}, { state: 'open' });
		}

		QiSituation.Touch();
	},


	/**
	 * Notes a live update and refreshes the open box.
	 */
	Touch: () => {
		QiSituation.LastUpdateAt = Date.now();
		QiSituation.Refresh();
	},


	/**
	 * Kind of a node.
	 * @param {Object} node GuildRaidsMapNode
	 * @returns {string} see {@link QiSituationNode}
	 */
	Kind: (node) => {
		const type = node.type || {};
		if (type.__class__ === 'GuildRaidsMapNodeStart') return 'start';

		const kind = type.fightType || type.type;
		return QiSituation.Kinds.includes(kind) ? kind : 'unknown';
	},


	/**
	 * Priority the guild leaders set for a node. The indicator comes as enum name
	 * (e.g. 'HighPriority'), as enum object or as enum index.
	 * @param {Object} state state of the node
	 * @returns {string} 'high', 'medium', 'low', 'avoid' or 'none'
	 */
	Priority: (state) => {
		const raw = state?.indicator;
		if (raw === undefined || raw === null) return 'none';

		const name = typeof raw === 'number'
			? ['avoid', 'high', 'medium', 'low', 'none'][raw]
			: String(raw._hx_name ?? raw.name ?? raw);

		return ['high', 'medium', 'low', 'avoid'].find(p => String(name).toLowerCase().startsWith(p)) || 'none';
	},


	/**
	 * Steps from the own position to every node, along the connections of the map.
	 * @returns {Object<string, number>} node id => steps
	 */
	Distances: () => {
		const map = QiSituation.Map,
			start = map?.currentNode;
		if (!start) return {};

		// connections are stored at one end only, the way back is just as possible
		const next = {};
		for (const node of map.nodes) {
			for (const c of node.connectedNodes || []) {
				(next[node.id] = next[node.id] || []).push(c.targetNodeId);
				(next[c.targetNodeId] = next[c.targetNodeId] || []).push(node.id);
			}
		}

		const steps = { [start]: 0 },
			queue = [start];

		while (queue.length) {
			const id = queue.shift();
			for (const to of next[id] || []) {
				if (steps[to] !== undefined) continue;
				steps[to] = steps[id] + 1;
				queue.push(to);
			}
		}

		return steps;
	},


	/**
	 * Display data of all nodes except the start.
	 * @returns {QiSituationNode[]}
	 */
	Nodes: () => {
		if (!QiSituation.Map) return [];

		const steps = QiSituation.Distances();

		return QiSituation.Map.nodes
			.map(node => {
				const kind = QiSituation.Kind(node),
					state = node.state || {},
					required = node.type?.requiredProgress || 0,
					finished = state.state === 'finished',
					progress = finished ? required : Math.min(state.currentProgress || 0, required || Infinity),
					army = node.type?.armyType || null,
					effects = [];

				for (const [key, when] of [['effectActiveBeforeFinish', 'before'], ['effectActiveAfterFinish', 'after']]) {
					for (const b of node.mapEffects?.[key]?.boosts || []) {
						if (b?.type && b.value) effects.push({ type: b.type, value: b.value, when });
					}
				}

				return {
					id: node.id,
					label: String(node.id).toUpperCase(),
					kind,
					army,
					category: army || 'donation',
					state: state.state || 'unknown',
					progress,
					required,
					percent: required ? Math.min(100, Math.floor(progress / required * 100)) : (finished ? 100 : 0),
					players: state.playersCount || 0,
					priority: QiSituation.Priority(state),
					target: !!state.hasTarget,
					final: !!node.isMapFinalNode,
					distance: steps[node.id] ?? null,
					effects,
				};
			})
			.filter(n => n.kind !== 'start');
	},


	/**
	 * Whether the guild leaders want a node done: marked as target or given a priority
	 * other than "avoid".
	 * @param {QiSituationNode} n
	 * @returns {boolean}
	 */
	IsGoal: (n) => n.target || ['high', 'medium', 'low'].includes(n.priority),


	/**
	 * Sort order of the node list: open before the rest, then the priority of the
	 * guild leaders, targets, kind (bosses first) and the progress still missing.
	 * @param {QiSituationNode} a
	 * @param {QiSituationNode} b
	 * @returns {number}
	 */
	Compare: (a, b) => {
		const stateRank = n => (n.state === 'open' ? 0 : n.state === 'finished' ? 2 : 1);

		return stateRank(a) - stateRank(b)
			|| QiSituation.Priorities.indexOf(a.priority) - QiSituation.Priorities.indexOf(b.priority)
			|| Number(b.target) - Number(a.target)
			|| QiSituation.Kinds.indexOf(a.kind) - QiSituation.Kinds.indexOf(b.kind)
			|| (a.required - a.progress) - (b.required - b.progress)
			|| a.label.localeCompare(b.label, undefined, { numeric: true });
	},


	/**
	 * Loads the remembered display options.
	 */
	LoadOptions: () => {
		try {
			const saved = JSON.parse(localStorage.getItem('QiSituationOptions') || '{}');
			QiSituation.Options = Object.assign({}, QiSituation.Options, saved);
		}
		catch (e) {
			// broken value: keep the defaults
		}

		if (!QiSituation.Filters.includes(QiSituation.Options.filter)) QiSituation.Options.filter = 'all';
	},


	/**
	 * Remembers the display options.
	 */
	SaveOptions: () => {
		localStorage.setItem('QiSituationOptions', JSON.stringify(QiSituation.Options));
	},


	/**
	 * Opens the box (or closes an already open one).
	 */
	Show: () => {
		if ($('#qiSituation').length) {
			HTML.CloseOpenBox('qiSituation');
			return;
		}

		HTML.AddCssFile('qisituation');
		QiSituation.LoadOptions();

		HTML.Box({
			id: 'qiSituation',
			title: i18n('Boxes.QiSituation.Title'),
			auto_close: true,
			dragdrop: true,
			minimize: true,
			resize: true,
			popout: () => MainParser.PopOut('qiSituation', 560, 640),
		});

		$('#qiSituation')
			.on('click', '.qis-filter', e => {
				QiSituation.Options.filter = e.currentTarget.dataset.filter;
				QiSituation.SaveOptions();
				QiSituation.Render();
			})
			.on('change', '#qisShowFinished', e => {
				QiSituation.Options.showFinished = e.currentTarget.checked;
				QiSituation.SaveOptions();
				QiSituation.Render();
			})
			.on('change', '#qisAutoOpen', e => {
				QiSituation.Options.autoOpen = e.currentTarget.checked;
				QiSituation.SaveOptions();
			})
			.on('change', '#qisWebhook', e => {
				QiSituation.Options.webhook = e.currentTarget.value;
				QiSituation.SaveOptions();
			})
			.on('click', '.qis-copy', e => QiSituation.Copy(e.currentTarget.dataset.message))
			.on('click', '.qis-send', e => QiSituation.SendToDiscord(e.currentTarget.dataset.message))
			.on('click', '.qis-share-toggle', () => $('#qiSituation .qis-share-menu').toggleClass('open'));

		QiSituation.Render();

		// the "as of" time, the live marker and the round countdown age without updates
		clearInterval(QiSituation.clockTimer);
		QiSituation.clockTimer = setInterval(() => {
			if (!$('#qiSituation').length) {
				clearInterval(QiSituation.clockTimer);
				return;
			}
			$('#qiSituation .qis-status').html(QiSituation.StatusHtml());
		}, 30000);
	},


	/**
	 * Renders the open box again after a short pause, so bursts of live updates
	 * end in one rendering.
	 */
	Refresh: () => {
		if (!$('#qiSituation').length) return;

		clearTimeout(QiSituation.renderTimer);
		QiSituation.renderTimer = setTimeout(QiSituation.Render, 250);
	},


	/**
	 * Builds the content of the box.
	 */
	Render: () => {
		const body = $('#qiSituationBody');
		if (!body.length) return;

		const shareOpen = $('#qiSituation .qis-share-menu').hasClass('open'),
			scroll = $('#qiSituation .qis-list').scrollTop() || 0;

		if (!QiSituation.Map) {
			body.html(`<div class="qis-empty">${i18n('Boxes.QiSituation.Empty')}</div>`);
			return;
		}

		const nodes = QiSituation.Nodes().sort(QiSituation.Compare),
			o = QiSituation.Options,
			list = nodes.filter(n => (o.filter === 'all' || n.category === o.filter)
				&& (n.state === 'open' || (o.showFinished && n.state === 'finished'))),
			h = [];

		h.push(QiSituation.SummaryHtml(nodes));
		h.push(QiSituation.ImportantHtml(nodes));

		h.push('<div class="qis-toolbar">');
		for (const f of QiSituation.Filters) {
			const count = f === 'all'
				? nodes.filter(n => n.state === 'open').length
				: nodes.filter(n => n.state === 'open' && n.category === f).length;

			h.push(`<button class="btn qis-filter qis-filter-${f}${o.filter === f ? ' btn-active' : ''}" data-filter="${f}">${i18n('Boxes.QiSituation.Filter.' + f)} <span class="qis-count">${count}</span></button>`);
		}
		h.push(`<label class="qis-check"><input type="checkbox" id="qisShowFinished"${o.showFinished ? ' checked' : ''}> ${i18n('Boxes.QiSituation.ShowFinished')}</label>`);
		h.push('</div>');

		h.push('<div class="qis-list">');
		if (list.length) {
			h.push(list.map(QiSituation.NodeHtml).join(''));
		}
		else {
			h.push(`<div class="qis-empty">${i18n('Boxes.QiSituation.NoneOpen')}</div>`);
		}
		h.push('</div>');

		h.push(QiSituation.FooterHtml());

		body.html(h.join(''));

		$('#qiSituation .qis-list').scrollTop(scroll);
		if (shareOpen) $('#qiSituation .qis-share-menu').addClass('open');
	},


	/**
	 * Head of the box: progress of the map, open nodes, targets and the final boss.
	 * @param {QiSituationNode[]} nodes
	 * @returns {string} html
	 */
	SummaryHtml: (nodes) => {
		const done = nodes.filter(n => n.state === 'finished').length,
			open = nodes.filter(n => n.state === 'open'),
			targets = open.filter(QiSituation.IsGoal).length,
			boss = nodes.find(n => n.final) || nodes.find(n => n.kind === 'final-boss'),
			percent = nodes.length ? Math.round(done / nodes.length * 100) : 0,
			tile = (value, label, cls = '') => `<div class="qis-tile ${cls}"><strong>${value}</strong><span>${label}</span></div>`;

		let bossValue = '–';
		if (boss) {
			bossValue = boss.state === 'finished' ? '✔' : boss.state === 'open' ? boss.percent + ' %' : '🔒';
		}

		return `<div class="qis-summary">
			<div class="qis-mapbar" title="${done} / ${nodes.length}">
				<div class="qis-mapbar-head"><span>${i18n('Boxes.QiSituation.MapProgress')}</span><strong>${done} / ${nodes.length}</strong></div>
				<div class="qis-bar"><span style="width:${percent}%"></span></div>
			</div>
			${tile(open.length, i18n('Boxes.QiSituation.Open'))}
			${tile(targets, i18n('Boxes.QiSituation.Targets'), targets ? 'qis-tile-hot' : '')}
			${tile(bossValue, i18n('Boxes.QiSituation.FinalBoss'))}
			<div class="qis-status">${QiSituation.StatusHtml()}</div>
		</div>`;
	},


	/**
	 * Live marker, time of the data and the countdown to the end of the round.
	 * @returns {string} html
	 */
	StatusHtml: () => {
		const last = Math.max(QiSituation.ReceivedAt || 0, QiSituation.LastUpdateAt || 0),
			isLive = QiSituation.LastUpdateAt && Date.now() - QiSituation.LastUpdateAt < 10 * 60 * 1000,
			h = [];

		h.push(isLive
			? `<span class="qis-live" title="${i18n('Boxes.QiSituation.LiveTooltip')}">${i18n('Boxes.QiSituation.Live')}</span>`
			: `<span class="qis-asof">${HTML.i18nReplacer(i18n('Boxes.QiSituation.AsOf'), { time: moment(last).fromNow() })}</span>`);

		const end = typeof QiProgress !== 'undefined' ? QiProgress.CurrentQISeason : null;
		if (end && end * 1000 > Date.now()) {
			h.push(`<span class="qis-roundend" title="${moment.unix(end).format('L LT')}">${i18n('Boxes.QiSituation.RoundEnds')} ${moment.unix(end).fromNow()}</span>`);
		}

		return h.join('');
	},


	/**
	 * Strip with the bosses and strongholds of the map and their state.
	 * @param {QiSituationNode[]} nodes
	 * @returns {string} html
	 */
	ImportantHtml: (nodes) => {
		const important = nodes
			.filter(n => QiSituation.ImportantKinds.includes(n.kind) || n.final)
			.sort((a, b) => QiSituation.Kinds.indexOf(a.kind) - QiSituation.Kinds.indexOf(b.kind)
				|| a.label.localeCompare(b.label, undefined, { numeric: true }));

		if (!important.length) return '';

		const chips = important.map(n => {
			const state = n.state === 'finished' ? 'finished' : n.state === 'open' ? 'open' : 'locked',
				value = state === 'finished' ? '✔' : state === 'open' ? n.percent + ' %' : '🔒',
				title = `${n.label} · ${QiSituation.KindName(n)} · ${i18n('Boxes.QiSituation.State.' + state)}`;

			return `<span class="qis-chip qis-${state} qis-army-${n.army || 'none'}" title="${title}">
				<span class="qis-icon qis-kind-${n.kind}"></span><b>${n.label}</b><em>${value}</em>
			</span>`;
		});

		return `<div class="qis-important"><span class="qis-important-head">${i18n('Boxes.QiSituation.Important')}</span>${chips.join('')}</div>`;
	},


	/**
	 * Translation of a key, or the fallback when the language file lacks it
	 * (the translator returns the key itself then).
	 * @param {string} key
	 * @param {string} fallback
	 * @returns {string}
	 */
	Translate: (key, fallback) => {
		const text = i18n(key);
		return text === key ? fallback : text;
	},


	/**
	 * Name of the kind of a node, for fights with the army ("Stronghold · Attack").
	 * @param {QiSituationNode} n
	 * @returns {string}
	 */
	KindName: (n) => {
		const kind = i18n('Boxes.QiSituation.Kind.' + n.kind);
		return n.army ? `${kind} · ${i18n('Boxes.QiSituation.Army.' + n.army)}` : kind;
	},


	/**
	 * Row of a node.
	 * @param {QiSituationNode} n
	 * @returns {string} html
	 */
	NodeHtml: (n) => {
		const changed = QiSituation.Changed[n.id] && Date.now() - QiSituation.Changed[n.id] < 3000,
			classes = ['qis-node', 'qis-' + (n.state === 'open' ? 'open' : n.state === 'finished' ? 'finished' : 'locked'), 'qis-army-' + (n.army || 'none'), 'qis-prio-' + n.priority];

		if (changed) classes.push('qis-changed');
		if (n.target) classes.push('qis-target');

		const badges = [];
		if (n.priority !== 'none') {
			badges.push(`<span class="qis-badge qis-badge-${n.priority}" title="${i18n('Boxes.QiSituation.Priority.' + n.priority)}">${i18n('Boxes.QiSituation.PriorityShort.' + n.priority)}</span>`);
		}
		if (n.target) {
			badges.push(`<span class="qis-badge qis-badge-target" title="${i18n('Boxes.QiSituation.Target')}">🎯</span>`);
		}
		if (n.final) {
			badges.push(`<span class="qis-badge qis-badge-final" title="${i18n('Boxes.QiSituation.FinalNode')}">👑</span>`);
		}

		const effects = n.effects.map(e => {
			const title = `${i18n('Boxes.QiSituation.Effect.' + e.when)}: ${QiSituation.Translate('Boxes.QiSituation.Boost.' + e.type, e.type)} +${e.value} %`;
			return `<span class="qis-effect qis-effect-${e.when} qis-boost-${e.type}" title="${title}">${e.when === 'before' ? '⏳' : '✔'} +${e.value} %</span>`;
		});

		const meta = [];
		if (n.players) {
			meta.push(`<span title="${HTML.i18nReplacer(i18n('Boxes.QiSituation.Players'), { count: n.players })}">👥 ${n.players}</span>`);
		}
		if (n.distance !== null) {
			meta.push(n.distance === 0
				? `<span class="qis-here">📍 ${i18n('Boxes.QiSituation.Here')}</span>`
				: `<span title="${HTML.i18nReplacer(i18n('Boxes.QiSituation.Distance'), { count: n.distance })}">↦ ${n.distance}</span>`);
		}

		return `<div class="${classes.join(' ')}" data-node="${n.id}">
			<span class="qis-icon qis-kind-${n.kind}"></span>
			<div class="qis-node-main">
				<div class="qis-node-head">
					<b class="qis-label">${n.label}</b>
					<span class="qis-kind">${QiSituation.KindName(n)}</span>
					${badges.join('')}
					<span class="qis-meta">${meta.join('')}</span>
				</div>
				<div class="qis-bar" title="${HTML.Format(n.progress)} / ${HTML.Format(n.required)}"><span style="width:${n.percent}%"></span><em>${HTML.Format(n.progress)} / ${HTML.Format(n.required)} · ${n.percent} %</em></div>
				${effects.length ? `<div class="qis-effects">${effects.join('')}</div>` : ''}
			</div>
		</div>`;
	},


	/**
	 * Footer: copy for the guild chat, Discord and the auto open option.
	 * @returns {string} html
	 */
	FooterHtml: () => {
		const o = QiSituation.Options,
			hooks = (typeof Discord !== 'undefined' && Discord.WebHooksUrls) || [],
			messages = ['open', 'priority', 'important'],
			h = [];

		h.push('<div class="qis-footer">');
		h.push(`<label class="qis-check"><input type="checkbox" id="qisAutoOpen"${o.autoOpen ? ' checked' : ''}> ${i18n('Boxes.QiSituation.AutoOpen')}</label>`);
		h.push(`<button class="btn qis-share-toggle">${i18n('Boxes.QiSituation.Share')} ▾</button>`);
		h.push('</div>');

		h.push('<div class="qis-share-menu">');
		h.push('<table class="foe-table no-hover"><tbody>');
		for (const m of messages) {
			h.push(`<tr>
				<td>${i18n('Boxes.QiSituation.Message.' + m)}</td>
				<td class="text-right">
					<button class="btn qis-copy" data-message="${m}" title="${i18n('Boxes.QiSituation.CopyTooltip')}">${i18n('Boxes.QiSituation.Copy')}</button>
					${hooks.length ? `<button class="btn qis-send" data-message="${m}">Discord</button>` : ''}
				</td>
			</tr>`);
		}
		h.push('</tbody></table>');

		if (hooks.length) {
			const selected = hooks.some(x => x.url === o.webhook) ? o.webhook : hooks[0].url;
			h.push(`<label class="qis-webhook">${i18n('Boxes.QiSituation.Webhook')} <select id="qisWebhook">${hooks.map(x => `<option value="${HTML.escapeHtml(x.url)}"${x.url === selected ? ' selected' : ''}>${HTML.escapeHtml(x.name || x.url)}</option>`).join('')}</select></label>`);
		}
		else {
			h.push(`<p class="qis-hint">${i18n('Boxes.QiSituation.DiscordNoWebhook')}</p>`);
		}
		h.push('</div>');

		return h.join('');
	},


	/**
	 * Text of a summary for Discord (markdown and emojis) or the guild chat (plain).
	 * @param {string} message 'open' (open nodes), 'priority' (targets of the guild leaders) or 'important' (bosses and strongholds)
	 * @param {boolean} plain true for the guild chat
	 * @returns {string}
	 */
	MessageText: (message, plain) => {
		const nodes = QiSituation.Nodes().sort(QiSituation.Compare),
			done = nodes.filter(n => n.state === 'finished').length,
			army = { attacking: '🔴', defending: '🔵' };

		let list;
		if (message === 'priority') {
			list = nodes.filter(n => n.state === 'open' && QiSituation.IsGoal(n));
		}
		else if (message === 'important') {
			list = nodes.filter(n => QiSituation.ImportantKinds.includes(n.kind) || n.final)
				.sort((a, b) => QiSituation.Kinds.indexOf(a.kind) - QiSituation.Kinds.indexOf(b.kind)
					|| a.label.localeCompare(b.label, undefined, { numeric: true }));
		}
		else {
			list = nodes.filter(n => n.state === 'open');
		}

		const head = HTML.i18nReplacer(i18n('Boxes.QiSituation.MessageHead'), {
			title: i18n('Boxes.QiSituation.Message.' + message),
			done,
			total: nodes.length,
		});

		const lines = list.map(n => {
			const state = n.state === 'finished'
				? (plain ? i18n('Boxes.QiSituation.State.finished') : '✅')
				: n.state === 'open'
					? `${HTML.Format(n.progress)}/${HTML.Format(n.required)} (${n.percent} %)`
					: (plain ? i18n('Boxes.QiSituation.State.locked') : '🔒');

			const prio = n.priority !== 'none' ? ` – ${i18n('Boxes.QiSituation.PriorityShort.' + n.priority)}` : '';

			return plain
				? `${n.label} ${QiSituation.KindName(n)}: ${state}${prio}`
				: `${army[n.army] || '📦'} **${n.label}** ${QiSituation.KindName(n)} — ${state}${prio}${n.target ? ' 🎯' : ''}`;
		});

		if (!lines.length) lines.push(i18n('Boxes.QiSituation.NoneOpen'));

		return plain
			? [head, ...lines].join('\n')
			: [`**${head}**`, ...lines, `-# ${ExtPlayerName}`].join('\n');
	},


	/**
	 * Copies a summary for the guild chat to the clipboard.
	 * @param {string} message see {@link QiSituation.MessageText}
	 */
	Copy: (message) => {
		helper.str.copyToClipboard(QiSituation.MessageText(message, true));

		HTML.ShowToastMsg({
			show: 'force',
			head: i18n('Boxes.QiSituation.Title'),
			text: i18n('Boxes.QiSituation.Copied'),
			type: 'success',
			hideAfter: 2500,
		});
	},


	/**
	 * Sends a summary to the selected Discord webhook.
	 * @param {string} message see {@link QiSituation.MessageText}
	 */
	SendToDiscord: (message) => {
		const hooks = (typeof Discord !== 'undefined' && Discord.WebHooksUrls) || [],
			hook = hooks.find(x => x.url === QiSituation.Options.webhook) || hooks[0];

		if (!hook) return;

		Discord.PrepareMessageForSend({
			url: hook.url,
			message: QiSituation.MessageText(message, false),
		});

		HTML.ShowToastMsg({
			show: 'force',
			head: i18n('Boxes.QiSituation.Title'),
			text: HTML.i18nReplacer(i18n('Boxes.QiSituation.DiscordSent'), { name: HTML.escapeHtml(hook.name || '') }),
			type: 'success',
			hideAfter: 2500,
		});
	},
};
