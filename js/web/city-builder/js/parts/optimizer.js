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
 * Building optimization for the City Builder: swaps the weakest special
 * buildings of the city for better ones from the inventory and selection kits,
 * rated with the user's efficiency settings (Productions.Rating), and lets the
 * layout worker fill the space over several rounds.
 *
 * Fixed rules: great buildings, the town hall and era buildings stay.
 *
 * Rules the player switches in the City Builder (Optimizer.Defaults, stored by
 * setOption): buildings with an ally stay; limited buildings count with the
 * value they decay into unless a fresh copy waits in the inventory to renew
 * them, count with today's value or stay altogether; the number of buildings
 * with 5 minute productions never drops; happiness stays at least at today's
 * ratio; some free population is kept; building types picked by hand stay.
 * Further options decide what may be taken from the inventory: Quantum
 * Incursion (Neo) buildings, limited (ascended) buildings and selection kits,
 * and whether the gaps of the finished layout are plugged with small buildings.
 */
CityBuilder.Optimizer = {

    /** @type {number} minimum rating gain (x100) for a swap to pay off */
    Margin: 120,

    /** @type {number} layout rounds, each one a full worker search */
    Rounds: 6,

    /** @type {number} search time per round in ms */
    RoundBudget: 12000,

    /** @type {number} search time per round in ms when the city stays as it stands */
    KeepBudget: 5000,

    /** @type {Object[]} key figures of every round of the last run */
    Log: [],

    /** @type {number} free tiles the rounds aim for (single tiles at roads are unavoidable) */
    TargetFree: 35,

    /** @type {string} localStorage key of the options */
    StorageKey: 'CityBuilderOptimizeOptions',

    /**
     * Options of the optimization with their defaults.
     *
     * @type {{allies: boolean, fiveMinutes: boolean, happiness: boolean, population: boolean,
     * limited: string, keep: string[], useNeo: boolean, useAscended: boolean, useKits: boolean, fill: boolean}}
     */
    Defaults: {
        allies: true,
        fiveMinutes: true,
        happiness: true,
        population: true,
        limited: 'decay',
        keep: [],
        useNeo: true,
        useAscended: false,
        useKits: true,
        fill: true
    },

    /** @type {string[]} how limited buildings of the city are treated: rated with the value they decay into, rated with today's value, always kept */
    LimitedModes: ['decay', 'current', 'keep'],


    /**
     * Reads the stored options; missing or invalid entries fall back to the defaults.
     *
     * @returns {Object} Options, shaped like Defaults.
     */
    options: () => {
        const O = CityBuilder.Optimizer;
        let stored = null;
        try {
            stored = JSON.parse(localStorage.getItem(O.StorageKey) || 'null');
        } catch (e) {
            stored = null;
        }

        const options = Object.assign({}, O.Defaults);
        for (const [key, fallback] of Object.entries(O.Defaults)) {
            const value = stored?.[key];
            if (key === 'keep') options.keep = Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
            else if (key === 'limited' ? O.LimitedModes.includes(value) : typeof value === typeof fallback) options[key] = value;
        }
        return options;
    },


    /**
     * Stores one option; it applies with the next calculation.
     *
     * @param {string} key - Option name from Defaults.
     * @param {boolean|string|string[]} value - New value.
     */
    setOption: (key, value) => {
        const O = CityBuilder.Optimizer;
        if (!(key in O.Defaults)) return;
        localStorage.setItem(O.StorageKey, JSON.stringify(Object.assign(O.options(), { [key]: value })));
    },


    /**
     * Rating of a building as shown in the efficiency box (x100).
     *
     * @param {Object} building - Building from CityBuildings.
     * @returns {number} Rating.
     */
    score: (building) => Math.round(Productions.rateBuilding(building).totalScore * 100),


    /**
     * Area a building takes including its share of road, the same weighting the
     * efficiency rating uses.
     *
     * @param {number} w - Width.
     * @param {number} h - Height.
     * @param {number} street - Street connection level.
     * @returns {number} Area in tiles.
     */
    area: (w, h, street) => w * h + (street ? ((w === 1 || h === 1) ? 0.5 : 1) : 0),


    /**
     * Footprint and street requirement from the metadata, in map orientation.
     *
     * @param {string} entityId - City entity id.
     * @returns {{w: number, h: number, street: number, name: string}} Placement data.
     */
    placement: (entityId) => {
        const meta = MainParser.CityEntities[entityId];
        const size = meta.components?.AllAge?.placement?.size || { x: meta.width, y: meta.length };
        const street = meta.components?.AllAge?.streetConnectionRequirement?.requiredLevel
            ?? meta.requirements?.street_connection_level ?? 0;
        return { w: parseInt(size.x) || 1, h: parseInt(size.y) || 1, street: street, name: meta.name };
    },


    /**
     * Whether a building offers a 5 minute production option.
     *
     * @param {string} entityId - City entity id.
     * @returns {boolean} True for 5 minute producers.
     */
    hasFiveMinutes: (entityId) => {
        const meta = MainParser.CityEntities[entityId];
        return Object.values(meta?.components || {}).some(c => c?.production?.options?.some(o => o.time === 300));
    },


    /**
     * Whether the rules allow swapping a city building at all: special
     * buildings except great buildings, the town hall and hubs.
     *
     * @param {Object} building - Building from CityBuildings.
     * @returns {boolean} True for swappable buildings.
     */
    swappable: (building) => !!building.isSpecial
        && !['greatbuilding', 'main_building'].includes(building.type) && !building.type.includes('hub'),


    /**
     * Freshly rated buildings of the live city, streets left out.
     *
     * @returns {Object[]} Buildings from CityBuildings.
     */
    cityBuildings: () => {
        Productions.Rating.load();
        Productions.CalcRatingBody();
        return Productions.BuildingsAll.filter(b => b && !b.isInInventory && b.id < 2000000000 && b.type !== 'street');
    },


    /**
     * Swappable buildings of the city grouped by type, for picking the ones
     * that always stay. Weakest first, those would leave first.
     *
     * @returns {{entityId: string, name: string, count: number, w: number, h: number, score: number, kept: boolean}[]} Building types.
     */
    keepList: () => {
        const O = CityBuilder.Optimizer;
        const kept = new Set(O.options().keep);
        const groups = new Map();

        for (const b of O.cityBuildings()) {
            if (!O.swappable(b)) continue;
            if (!groups.has(b.entityId)) {
                const p = O.placement(b.entityId);
                groups.set(b.entityId, { entityId: b.entityId, name: b.name, count: 0, ids: [], w: p.w, h: p.h, score: O.score(b), kept: kept.has(b.entityId) });
            }
            const group = groups.get(b.entityId);
            group.count++;
            group.ids.push(b.id);
        }
        return [...groups.values()].sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
    },


    /**
     * Collects the city candidates, the inventory pool and the constraints.
     * Uses the efficiency rating of the productions module, so the user's
     * rating settings decide what counts as weak or strong.
     *
     * @param {Object} [options] - Options, shaped like Defaults; the stored ones by default.
     * @returns {Object} Planning context.
     */
    prepare: (options = CityBuilder.Optimizer.options()) => {
        const O = CityBuilder.Optimizer;
        const CE = MainParser.CityEntities;

        const cityBuildings = O.cityBuildings();
        const stock = Object.assign({}, Kits.InventoryStock || {});
        const kept = new Set(options.keep);

        // happiness and population of the live city
        let happiness = 0, popPlus = 0, popFree = 0;
        for (const b of cityBuildings) {
            happiness += b.happiness || 0;
            popFree += b.population || 0;
            if ((b.population || 0) > 0) popPlus += b.population;
        }

        const candidates = [];
        let fiveMinutesKept = 0;
        for (const b of cityBuildings) {
            if (CityBuilder.Excluded.has(b.id)) continue;
            const limited = CE[b.entityId]?.components?.AllAge?.limited;
            const fixed = !O.swappable(b) || kept.has(b.entityId)
                || (options.allies && Allies.buildingList?.[b.id])
                || (options.limited === 'keep' && limited);
            const five = options.fiveMinutes && O.hasFiveMinutes(b.entityId);
            if (fixed) {
                if (five) fiveMinutesKept++;
                continue;
            }

            // limited buildings count with what they decay into, unless the
            // inventory holds a fresh copy to renew them; where the pool may hand
            // out limited buildings, that copy is set aside for the renewal
            let score = O.score(b);
            const target = options.limited === 'decay' && limited?.config?.targetCityEntityId;
            if (target && CE[target]) {
                if (!(stock[b.entityId] > 0)) score = O.score(CityBuildings.createBuilding(CE[target], CurrentEra));
                else if (options.useAscended) stock[b.entityId]--;
            }

            const p = O.placement(b.entityId);
            candidates.push({
                id: b.id, entityId: b.entityId, name: b.name, score: score, five: five,
                w: p.w, h: p.h, area: O.area(p.w, p.h, p.street),
                happiness: b.happiness || 0, population: b.population || 0
            });
        }

        return {
            options: options,
            candidates: candidates,
            pool: O.pool(stock, options),
            happiness: happiness,
            popPlus: popPlus,
            popFree: popFree,
            ratio: popPlus > 0 ? happiness / popPlus : 0,
            fiveMinutes: fiveMinutesKept + candidates.filter(c => c.five).length
        };
    },


    /**
     * Buildings that can be placed from the inventory, with honest counts:
     * the stock is handed out building by building, best rated first, so a
     * selection kit offering several buildings is only counted once.
     * Upgrades of buildings standing in the city are left out, the options
     * decide about limited buildings, Quantum Incursion buildings and
     * everything that needs a selection kit.
     *
     * @param {Object} stock - Flat inventory stock (consumed while counting).
     * @param {Object} options - Options, shaped like Defaults.
     * @returns {Object[]} One entry per buildable copy, best rated first.
     */
    pool: (stock, options) => {
        const O = CityBuilder.Optimizer;
        const CE = MainParser.CityEntities;
        const rated = new Map(Productions.BuildingsAll.filter(b => b?.isInInventory).map(b => [b.entityId, b]));
        const buildable = [];

        for (const [entityId, data] of Object.entries(Productions.InventoryBuildings || {})) {
            const b = rated.get(entityId);
            const meta = CE[entityId];
            if (!b || !meta || !b.isSpecial || b.type === 'greatbuilding') continue;
            if (meta.components?.AllAge?.limited && !options.useAscended) continue;
            if (entityId.includes('_GR') && !options.useNeo) continue;
            const score = O.score(b);
            if (score <= 0) continue;
            const chains = (data.chains || []).filter(c => !c.chain.some(el => el.from === 'city'
                || (!options.useKits && (el.from === 'selectionKit' || el.type === 'selectionKit'))));
            buildable.push({ entityId: entityId, building: b, score: score, chains: chains });
        }
        buildable.sort((a, b) => b.score - a.score);

        const pool = [];
        for (const opt of buildable) {
            const p = O.placement(opt.entityId);
            for (const c of opt.chains) {
                // build as many copies as this chain's ingredients allow
                while (c.chain.every(el => (stock[el.id] || 0) >= (el.count || 1))) {
                    for (const el of c.chain) stock[el.id] -= (el.count || 1);
                    pool.push({
                        entityId: opt.entityId, name: opt.building.name, score: opt.score,
                        w: p.w, h: p.h, street: p.street, area: O.area(p.w, p.h, p.street),
                        happiness: opt.building.happiness || 0, population: opt.building.population || 0,
                        five: options.fiveMinutes && O.hasFiveMinutes(opt.entityId)
                    });
                }
            }
        }
        return pool;
    },


    /**
     * Greedy swap plan: the best pool buildings replace the weakest city
     * buildings as long as the swap gains at least the margin. extraArea are
     * free tiles of the layout that may be filled on top of the freed space.
     *
     * @param {Object} ctx - Context from prepare().
     * @param {number} extraArea - Additional tiles to fill.
     * @returns {{removed: Object[], added: Object[], gain: number}} Plan.
     */
    swap: (ctx, extraArea) => {
        const O = CityBuilder.Optimizer;
        const removed = [], added = [];
        let hap = ctx.happiness, popPlus = ctx.popPlus, popFree = ctx.popFree;
        let freed = extraArea, used = 0;
        // without the population option the plan may use up the free population, but never more
        const popFloor = ctx.options.population ? Math.max(0, ctx.popPlus * 0.05) : 0;
        const ratioFloor = ctx.options.happiness ? ctx.ratio : -Infinity;

        const take = (n) => { added.push(n); used += n.area; hap += n.happiness; popFree += n.population; if (n.population > 0) popPlus += n.population; };
        const drop = (r) => { removed.push(r); freed += r.area; hap -= r.happiness; popFree -= r.population; if (r.population > 0) popPlus -= r.population; };

        // 5 minute producers: the best ones of city and pool together keep the count
        const fiveCity = ctx.candidates.filter(c => c.five);
        const fivePool = ctx.pool.filter(p => p.five);
        const fiveAll = fiveCity.map(c => ({ c: c })).concat(fivePool.map(p => ({ p: p })))
            .sort((a, b) => (b.c || b.p).score - (a.c || a.p).score);
        const fiveKeep = fiveAll.slice(0, fiveCity.length);
        for (const f of fiveKeep) if (f.p) take(f.p);
        for (const c of fiveCity) if (!fiveKeep.some(f => f.c === c)) drop(c);

        // everything else: weakest city buildings first, best pool buildings first
        const weak = ctx.candidates.filter(c => !c.five).sort((a, b) => a.score - b.score);
        const usedPool = new Set(fiveKeep.filter(f => f.p).map(f => f.p));
        for (const n of ctx.pool) {
            if (usedPool.has(n)) continue;
            if (popFree + n.population < popFloor) continue;
            while (freed < used + n.area && weak.length) {
                const r = weak[0];
                if (r.score > n.score - O.Margin) break;
                weak.shift();
                const nextPopPlus = popPlus - Math.max(r.population, 0);
                if (nextPopPlus > 0 && (hap - r.happiness) / nextPopPlus < ratioFloor) continue;
                if (popFree - r.population + n.population < popFloor) continue;
                drop(r);
            }
            if (freed >= used + n.area) take(n);
        }

        const value = (list) => list.reduce((s, x) => s + x.score * x.area, 0);
        return { removed: removed, added: added, gain: Math.round((value(added) - value(removed)) / 100) };
    },


    /**
     * Free tiles of a layout inside the unlocked areas.
     *
     * @param {Object[]} layout - Worker layout.
     * @returns {number} Free tiles.
     */
    freeTiles: (layout) => {
        const tiles = new Set();
        for (const a of CityBuilder.liveAreas()) {
            for (let x = a.x || 0; x < (a.x || 0) + a.width; x++) {
                for (let y = a.y || 0; y < (a.y || 0) + a.length; y++) tiles.add(x + ',' + y);
            }
        }
        for (const b of layout) {
            for (let x = b.x; x < b.x + b.width; x++) {
                for (let y = b.y; y < b.y + b.height; y++) tiles.delete(x + ',' + y);
            }
        }
        return tiles.size;
    },


    /**
     * Plugs the gaps a finished layout left over with the best rated buildings
     * still in the pool: best rating first, each on the free spot where it
     * touches the most. Street buildings only go next to a road, buildings
     * that need a two-lane street are left out. Happiness and population keep
     * the limits of the swap plan. The new buildings are added to the layout.
     *
     * @param {Object} ctx - Context from prepare().
     * @param {{removed: Object[], added: Object[], gain: number}} plan - Swap plan of the layout.
     * @param {Object[]} layout - Worker layout, gets the gap fillers appended.
     * @returns {{removed: Object[], added: Object[], gain: number}} Plan including the gap fillers.
     */
    fillGaps: (ctx, plan, layout) => {
        const free = new Set(), roads = new Set();
        for (const a of CityBuilder.liveAreas()) {
            for (let x = a.x || 0; x < (a.x || 0) + a.width; x++) {
                for (let y = a.y || 0; y < (a.y || 0) + a.length; y++) free.add(x + ',' + y);
            }
        }
        for (const b of layout) {
            for (let x = b.x; x < b.x + b.width; x++) {
                for (let y = b.y; y < b.y + b.height; y++) {
                    free.delete(x + ',' + y);
                    if (b.type === 'street') roads.add(x + ',' + y);
                }
            }
        }

        // happiness and population after the swap plan
        let hap = ctx.happiness, popPlus = ctx.popPlus, popFree = ctx.popFree;
        const count = (b, sign) => {
            hap += sign * b.happiness;
            popFree += sign * b.population;
            if (b.population > 0) popPlus += sign * b.population;
        };
        plan.removed.forEach(r => count(r, -1));
        plan.added.forEach(n => count(n, 1));
        const popFloor = ctx.options.population ? Math.max(0, ctx.popPlus * 0.05) : 0;
        const ratioFloor = ctx.options.happiness ? ctx.ratio : -Infinity;

        // tiles around a footprint: [touching tiles that are not free, tiles at a road]
        const border = (x, y, w, h) => {
            let touch = 0, road = 0;
            const visit = (key) => {
                if (!free.has(key)) touch++;
                if (roads.has(key)) road++;
            };
            for (let i = x; i < x + w; i++) { visit(i + ',' + (y - 1)); visit(i + ',' + (y + h)); }
            for (let j = y; j < y + h; j++) { visit((x - 1) + ',' + j); visit((x + w) + ',' + j); }
            return [touch, road];
        };

        const taken = new Set(plan.added);
        const added = [];
        // the free space only shrinks: a footprint that found no spot never finds one later
        const hopeless = new Set();
        for (const n of ctx.pool) {
            if (!free.size) break;
            const kind = n.w + 'x' + n.h + '/' + n.street;
            if (taken.has(n) || n.street >= 2 || n.w * n.h > free.size || hopeless.has(kind)) continue;
            if (popFree + n.population < popFloor) continue;
            const nextPopPlus = popPlus + Math.max(n.population, 0);
            if (nextPopPlus > 0 && (hap + n.happiness) / nextPopPlus < ratioFloor) continue;

            let spot = null, spotTouch = -1;
            for (const key of free) {
                const [x, y] = key.split(',').map(Number);
                let fits = true;
                for (let i = x; i < x + n.w && fits; i++) {
                    for (let j = y; j < y + n.h; j++) if (!free.has(i + ',' + j)) { fits = false; break; }
                }
                if (!fits) continue;
                const [touch, road] = border(x, y, n.w, n.h);
                if ((n.street && !road) || touch <= spotTouch) continue;
                spot = [x, y];
                spotTouch = touch;
            }
            if (!spot) {
                hopeless.add(kind);
                continue;
            }

            for (let i = spot[0]; i < spot[0] + n.w; i++) {
                for (let j = spot[1]; j < spot[1] + n.h; j++) free.delete(i + ',' + j);
            }
            layout.push({
                id: 'plan_' + (plan.added.length + added.length), asset_id: n.entityId, name: '★ ' + n.name, type: 'generic_building',
                x: spot[0], y: spot[1], width: n.w, height: n.h, street_level: n.street, chain_id: null, chain_pos: -1
            });
            added.push(n);
            count(n, 1);
        }

        const value = added.reduce((sum, n) => sum + n.score * n.area, 0);
        return { removed: plan.removed, added: plan.added.concat(added), gain: plan.gain + Math.round(value / 100) };
    },


    /**
     * Runs the optimization: plan, lay out, measure the leftover space and
     * adjust the amount of new buildings until the city is filled. The best
     * complete round wins; the gaps every one of its layout variants left
     * over are plugged with small buildings afterwards (variant.planned).
     *
     * @param {Object[]} baseInput - Worker input of the current city (incl. a free space entry).
     * @returns {Promise<Object|null|undefined>} {result, plan} of the best round, null without a
     * usable round, undefined when the search was aborted.
     */
    calculate: async (baseInput) => {
        const O = CityBuilder.Optimizer;
        const ctx = O.prepare();
        // round one only swaps within the freed space and measures what is
        // left over, the following rounds fill that space
        let extra = 0;
        let best = null;
        let fits = null, overflows = null;
        O.Log = [];

        for (let round = 0; round < O.Rounds; round++) {
            const plan = O.swap(ctx, extra);
            const removedIds = new Set(plan.removed.map(r => r.id));
            const input = baseInput.filter(b => !removedIds.has(b.id));
            plan.added.forEach((n, i) => input.push({
                id: 'plan_' + i, asset_id: n.entityId, name: '★ ' + n.name, type: 'generic_building',
                x: 0, y: 0, width: n.w, height: n.h, street_level: n.street, chain_id: null, chain_pos: -1
            }));

            $('#CityBuilderBoxBody .loading-title').text(i18n('Boxes.CityBuilder.OptimizeRound').replace('__round__', round + 1).replace('__rounds__', O.Rounds));
            const budget = localStorage.getItem('CityBuilderKeepLayout') === '1' ? O.KeepBudget : O.RoundBudget;
            const result = await CityBuilder.runWorker(input, budget, (pct) => {
                const total = Math.round((round * 100 + pct) / O.Rounds);
                $('#CityBuilderBoxBody .calc-progress').text(total + '%');
                $('#CityBuilderBoxBody .loading-bar-fill').css('width', total + '%');
            });
            // aborted: undefined tells the caller to drop everything
            if (!result) return undefined;
            if (!result.success) return best;

            const v = result.variants[0];
            const free = O.freeTiles(v.layout);
            const missing = v.stats.missing;
            const missingArea = (v.unplaced || []).reduce((s, b) => s + b.width * b.height, 0);
            const rank = plan.gain - 5 * free;
            O.Log.push({ round: round + 1, extra: extra, missing: missing, free: free, gain: plan.gain, roads: v.stats.roads });
            if (!best || (missing === 0 && (best.missing > 0 || rank > best.rank)) || (best.missing > 0 && missing < best.missing)) {
                best = { result: result, plan: plan, missing: missing, rank: rank };
            }

            // bisection on the extra area: fits remembers the largest amount that
            // still fit, overflows the smallest that did not - the next round
            // tries the middle, before both are known it steps by the measured gap
            if (missing > 0) {
                overflows = overflows === null ? extra : Math.min(overflows, extra);
                extra = fits !== null ? Math.floor((fits + overflows) / 2) : extra - Math.max(4, missingArea);
            }
            else {
                if (free <= O.TargetFree) break;
                fits = fits === null ? extra : Math.max(fits, extra);
                extra = overflows !== null ? Math.floor((fits + overflows) / 2) : extra + Math.max(4, Math.floor((free - O.TargetFree) * 0.8));
            }
            if (fits !== null && overflows !== null && overflows - fits < 4) break;
        }

        // every variant leaves different gaps, so each gets its own plan
        if (best) {
            for (const v of best.result.variants) v.planned = ctx.options.fill ? O.fillGaps(ctx, best.plan, v.layout) : Object.assign({}, best.plan);
            best.plan = best.result.variants[0].planned;
        }
        return best;
    }
};
