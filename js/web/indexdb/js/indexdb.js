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

/*
*  "statsGBGPlayers", Battle ground leader board
* {
*   date: Date,
*   players: {
*       id: number, // player id
*       n: number, // negotiations won
*       b: number, // battles won,
*       r: number, // rank
*   }[]
* }
* Structure of "statsGBGPlayerCache". Battle ground player cache
* {
*   id: number, // player id
*   name: string,
*   avatar: string,
*   date: Date
* }
* Structure of "statsRewards" db
* {
*   date: Date,
*   type: 'battlegrounds_conquest' | 'guildExpedition' | 'spoilsOfWar' | 'diplomaticGifts' | 'aid', // legacy names, see MainParser.NormalizeRewardSource
*   amount: number,
*   reward: string, // eg. resource#strategy_points#10, type 'aid' without the amount: resource#strategy_points
* }
* Structure "statsRewardTypes" db is same FOE "GenericReward" class
* {
*   "id": "premium_50",
*   "name": "50 Бриллиантов",
*   "description": "",
*   "iconAssetName": "diamond",
*   "isHighlighted": true,
*   "flags": ["rare"], // Note: flag is not rarity of guild expedition reward
*   "type": "resource",
*   "subType": "premium",
*   "amount": 50,
* }
* Structure of "statsUnitsD", "statsUnitsH"
* {
*   date: Date,
*   army: Object // key - id of unit, value - number of units
* }
* Structure of "statsTreasurePlayerH", "statsTreasurePlayerD" DBs
* {
*   date: Date,
*   resources: Object, // key is id of resource
* }
* Structure of "statsTreasureClanH", "statsTreasureClanD" DBs
* {
*   date: Date,
*   resources: Object,
*   clandId: number
* }
* Structure of "statsPlayerD", one record per day with the latest known values of the own player
* {
*   date: Date,
*   era: string,
*   guildId: number,
*   guildName?: string,
*   score?: number,
*   wonBattles?: number,
*   gbs?: Object, // key - city entity id of the great building, value - level
*   achievements?: Object, // key - "group#achievement", value - [level, progress]
* }
* Structure of "gbContributions", every own FP contribution to a great building
* {
*   id: number,
*   date: Date,
*   ownerId: number,
*   ownerName?: string,
*   entityId: number, // map entity id
*   cityEntityId?: string,
*   level: number, // current level of the great building, the FP go into the next one
*   fp: number, // FP of this contribution
*   total?: number, // own FP in this level after the contribution
*   rank?: number, // own rank after the contribution
* }
*/

let IndexDB = {
    db: null,

    /** @type {string} name prefix of the databases of the helper */
    Prefix: 'FHelper_',

    /** @type {string} name prefix the databases had before (moved over once, see MoveFrom) */
    LegacyPrefix: 'FoeHelperDB_',

    /** @type {number} rows written per transaction while a database is moved */
    MoveChunkSize: 5000,

    _dbPromise: new Promise(resolveCb => window._dbPromiseResolver = resolveCb),


    /**
     * Resolve db when ready for using.
     * SHOULD be always used in FoEproxy.addHandler.
     * In Boxes you can use IndexDB.db
     * @returns {Promise<void>}
     */
    getDB: () => {
        return IndexDB._dbPromise;
    },


    /**
     * Name of a database of the helper. Every player has own databases, so two
     * players sharing a browser on the same world keep their data apart.
     *
     * @param {number|string} playerId
     * @param {string} [part=''] module part of the name, e.g. 'GexStat' (empty for the main database)
     * @returns {string}
     */
    Name: (playerId, part = '') => IndexDB.Prefix + (part ? part + '_' : '') + playerId,


    /**
     * Current name of a database of the helper: names from before the renaming
     * (e.g. of older backups) are mapped to the current prefix.
     *
     * @param {string} name
     * @returns {string}
     */
    CurrentName: (name) => name.startsWith(IndexDB.LegacyPrefix) ? IndexDB.Prefix + name.slice(IndexDB.LegacyPrefix.length) : name,


    /**
     * Former name of a database of the helper.
     *
     * @param {string} name current name
     * @returns {string}
     */
    LegacyName: (name) => name.startsWith(IndexDB.Prefix) ? IndexDB.LegacyPrefix + name.slice(IndexDB.Prefix.length) : name,


    /**
     * Moves the data of a database from its former name into `db` once, then deletes
     * the old database. Hooks into the opening of `db`: Dexie holds back every other
     * query until the copy is done. A copy that fails or is cut off is repeated on the
     * next start (rows are put, already copied ones are just written again).
     *
     * @param {Dexie} db database under its current name with its schema, not opened yet
     * @param {string} [legacyName] former name, derived from the current one by default
     */
    MoveFrom: (db, legacyName = IndexDB.LegacyName(db.name)) => {
        const pendingKey = 'DBMovePending_' + db.name;

        // only fires when the database is created
        db.on('populate', () => localStorage.setItem(pendingKey, legacyName));

        db.on('ready', async () => {
            if (!localStorage.getItem(pendingKey)) return;

            try {
                if (await Dexie.exists(legacyName)) {
                    const legacy = new Dexie(legacyName);
                    await legacy.open();

                    for (const table of legacy.tables) {
                        const target = db.tables.find(t => t.name === table.name);

                        // tables the current schema dropped or keys differently stay behind
                        if (!target || JSON.stringify(target.schema.primKey.keyPath) !== JSON.stringify(table.schema.primKey.keyPath)) continue;

                        const rows = await table.toArray();
                        for (let i = 0; i < rows.length; i += IndexDB.MoveChunkSize) {
                            await target.bulkPut(rows.slice(i, i + IndexDB.MoveChunkSize));
                        }
                    }

                    legacy.close();

                    // not awaited: a connection elsewhere to the old database would block the deletion
                    Dexie.delete(legacyName).catch(() => {});
                }

                localStorage.removeItem(pendingKey);
            }
            catch (e) {
                console.error(`FoE Helper: moving the database "${legacyName}" failed, retrying on the next start`, e);
            }
        });
    },


    /**
     * Opens the main database. getDB() resolves even if that fails (damaged database, full
     * drive, blocked by the browser), otherwise the start of the helper would wait forever:
     * queries are rejected until one of the retries succeeds.
     *
     * @param {number|string} playerId
     * @param {number} [retryDelay=100] wait before the next try in ms, doubled with every failure
     * @returns {Promise<void>}
     */
    Init: async (playerId, retryDelay = 100) => {
        const primaryDBName = IndexDB.Name(playerId);
        let isNewDB = false;

        try {
            // a database only under its former name is moved over (see MoveFrom), it is not new
            isNewDB = !await Dexie.exists(primaryDBName) && !await Dexie.exists(IndexDB.LegacyName(primaryDBName));
        } catch (e) {
            // opening it below fails as well and is retried
        }

        const db = IndexDB.db = new Dexie(primaryDBName);
        IndexDB._applyIndexSchema(db);
        IndexDB.MoveFrom(db);

        db.open().then(() => {
            setTimeout(() => {
                IndexDB.GarbageCollector();
                IndexDB.rewardDBCleanup();
            }, 10 * 1000);
        }).catch((e) => {
            console.warn(`FoE Helper: the database cannot be opened, next try in ${retryDelay} ms`, e);
            setTimeout(() => IndexDB.Init(playerId, Math.min(retryDelay * 2, 60 * 1000)), retryDelay);
        });

        try {
            if (isNewDB) {
                await IndexDB.mergeDatabases(playerId);
            }
        } catch (e) {
            console.error(e);
        }
        window._dbPromiseResolver(db);
    },


    // DB index schema
    _applyIndexSchema(db) {
        db.version(1).stores({
            players: 'id,date',
            pvpActions: '++id,playerId,date,type',
            greatbuildings: '++id,playerId,name,&[playerId+name],level,currentFp,bestRateNettoFp,bestRateCosts,date',
            forgeStats: '++id,type,amount,date', // FP Collector
            statsGBGPlayers: 'date', // battleground
            statsGBGPlayerCache: 'id, date', // Cache of players for using in gbgPlayers
            statsRewards: 'date', // Collected rewards by Himeji, etc
            statsRewardTypes: 'id', // Human readable cache info about rewards
            statsUnitsD: 'date',
            statsUnitsH: 'date',
            statsTreasurePlayerH: 'date',
            statsTreasurePlayerD: 'date',
            statsTreasureClanH: 'date, clanId',
            statsTreasureClanD: 'date, clanId',
        });

        db.version(2).stores({
            players: 'id,date',
            pvpActions: '++id,playerId,date,type',
            greatbuildings: '++id,playerId,name,&[playerId+name],level,currentFp,bestRateNettoFp,bestRateCosts,date',
            investhistory: '++id,playerId,entity_id,&[playerId+entity_id],name,level,max_progress,current_progress,profit,currentFp,fphistory,date',
            forgeStats: '++id,type,amount,date', // FP Collector
            statsGBGPlayers: 'date', // battleground
            statsGBGPlayerCache: 'id, date', // Cache of players for using in gbgPlayers
            statsRewards: 'date', // Collected rewards by Himeji, etc
            statsRewardTypes: 'id', // Human readable cache info about rewards
            statsUnitsD: 'date',
            statsUnitsH: 'date',
            statsTreasurePlayerH: 'date',
            statsTreasurePlayerD: 'date',
            statsTreasureClanH: 'date, clanId',
            statsTreasureClanD: 'date, clanId',
        });
        db.version(3).stores({
            buildingMeta: 'id, hash, json',
        });
        db.version(4).stores({
            statsPlayerD: 'date',
            gbContributions: '++id, date, ownerId',
        });
    },

    /**
     * Database migration util function. Should be called once
     */
    mergeDatabases: async (playerId) => {
        // Skip if main db is not empty
        if (await IndexDB.db.players.count()) { return; }
        clearLog();

        //log('Looks like your db is empty, trying to populate db using old databases');

        let betaDB = null;
        let masterDB = null;
        let statsDB = null;

        // DB from beta
        const betaDBName = 'FoeHelper_' + playerId;
        if (await Dexie.exists(betaDBName)) {
            betaDB = new Dexie(betaDBName);

            betaDB.version(1).stores({
                players: 'id,date',
                actions: '++id,playerId,date,type',
                greatbuildings: '++id,playerId,name,&[playerId+name],level,currentFp,bestRateNettoFp,bestRateCosts,date',
           });

            betaDB.version(2).stores({
                players: 'id,date',
                actions: '++id,playerId,date,type',
                greatbuildings: '++id,playerId,name,&[playerId+name],level,currentFp,bestRateNettoFp,bestRateCosts,date',
                investhistory: '++id,playerId,entity_id,&[playerId+entity_id],name,level,max_progress,current_progress,profit,currentFp,fphistory,date'
            });

            betaDB.open();
            if (!(await betaDB.players.count())) {
                betaDB = null;
            }
        }

        // Database from master
        const masterDBName = 'PlayerDB';
        if (await Dexie.exists(masterDBName)) {
            masterDB = new Dexie(masterDBName);
            masterDB.version(7).stores({
                players: 'id,date',
                actions: '++id,playerId,date,type'
            });
            masterDB.version(6).stores({
                players: 'id',
                actions: '++id,playerId,date,type'
            });
            masterDB.open();
            if (!(await masterDB.players.count())) {
                masterDB = null;
            }
        }

        // Stats db, beta
        const statsDBName = 'StatsDb';
        if (await Dexie.exists(statsDBName)) {
            statsDB = new Dexie(statsDBName);
            statsDB.version(4).stores({
                // battleground
                gbgPlayers: 'date', // battleground
                playerCache: 'id, date', // Cache of players for using in gbgPlayers
                // rewards
                rewards: 'date', // Collected rewards by Himeji, etc
                rewardTypes: 'id', // Human readable cache info about rewards
                // units
                unitsDaily: 'date',
                units: 'date',
                // treasure player
                treasurePlayer: 'date',
                treasurePlayerDaily: 'date',
                // treasure clan
                treasureClan: 'date, clanId',
                treasureClanDaily: 'date, clanId',
            });
            statsDB.open();
            if (!(await  statsDB.treasurePlayer.count())) {
                statsDB = null;
            }
        }

        if (betaDB) {
            //log(`Found DB "${betaDBName}"`)
            await cloneTables(betaDB, {
                players: 'players',
                pvpActions: 'actions',
                greatbuildings: 'greatbuildings'
            });
        } else if (masterDB) {
            //log(`Found DB "${masterDBName}"`)
            await cloneTables(masterDB, {
                players: 'players',
                pvpActions: 'actions',
            });
        }
        if (statsDB) {
            log(`Found DB "${statsDBName}"`)
            await cloneTables(statsDB, {
                statsGBGPlayers: 'gbgPlayers',
                statsGBGPlayerCache: 'playerCache',
                statsRewards: 'rewards',
                statsRewardTypes: 'rewardTypes',
                statsUnitsD: 'unitsDaily',
                statsUnitsH: 'units',
                statsTreasurePlayerH: 'treasurePlayer',
                statsTreasurePlayerD: 'treasurePlayerDaily',
                statsTreasureClanH: 'treasureClan',
                statsTreasureClanD: 'treasureClanDaily',
            });
        }



        // log('Deleting old databases');
        await Dexie.delete(betaDBName);
        await Dexie.delete(masterDBName);
        await Dexie.delete(statsDBName);
        //log('Done.');

        // Copy tables.
        // Basicly this is not transaction safe to bulkAdd, but we can ignore it because
        // `await getDb()` is used before insert or update.
        async function cloneTables(source, tables) {
            const destTables = Object.keys(tables);
            for (let destTable of destTables) {
                const sourceTable = tables[destTable];
                log(`  Copy ${sourceTable} => ${destTable}...`);
                await IndexDB.db[destTable].clear();
                await IndexDB.db[destTable].bulkAdd(await source[sourceTable].toArray());
            }
        }

        function clearLog() {
            localStorage.setItem('FH_IndexDBLastMigraion', '');
        }

        function log(text) {
            //console.log('mergeDatabases: ' + text);
            let logTxt = localStorage.getItem('FH_IndexDBLastMigraion') || '';
            logTxt += text + '\n';
            localStorage.setItem('FH_IndexDBLastMigraion', logTxt);
        }
    },


    /**
     * Util function for making backup of db easier
     * @example
     *   // copy with name + _copy
     *   IndexDB.cloneDB('PlayerDB');
     *   // equals to
     *   IndexDB.cloneDB('PlayerDB', 'PlayerDB_copy');
     *   // copy and set version to 1
     *   IndexDB.cloneDB('PlayerDB', 'PlayerDB_copy', 1);
     */
    cloneDB: async (srcName, dstName, version) => {
        dstName = dstName || srcName + '_copy';
        const sdb = new Dexie(srcName),
              ddb = new Dexie(dstName);

        if (await Dexie.exists(dstName)) {
            console.error(`Aborted. Please firstly delete "${dstName}" before continue.`);
            return false;
        }

        return sdb.open().then(() => {
            // Clone scheme
            version = version || sdb.verno;
            // console.log(`Cloning DB "${srcName}" v${sdb.verno} => "${dstName}" v${version}`);

            // console.log('Dumping schema...');
            const schema = sdb.tables.reduce((result, table) => {
                // console.log(` => ${table.name}...`);
                result[table.name] = (
                    [table.schema.primKey]
                        .concat(table.schema.indexes)
                        .map(indexSpec => indexSpec.src)
                ).toString();
                return result;
            }, {});
            // console.log('Schema:', schema);
            ddb.version(version).stores(schema);

            return sdb.tables.reduce(
                (result, table) => result
                    // .then(() => console.log(`Cloning table ${table.name}...`))
                    .then(() => table.toArray())
                    .then(rows => ddb.table(table.name).bulkAdd(rows) ),
                Promise.resolve()
            ).then((x) => {
                sdb.close();
                ddb.close();
               // console.log(`Clonning DB is finished, created "${dstName}"`);
            })
        });
    },


    /**
    * Remove old records from db to avoid overflow
    *
    * @returns {Promise<void>}
    */
    GarbageCollector: async () => {
        // Daily records are kept back to the start of the previous calendar year,
        // so a whole year can still be evaluated in January of the next one
        const dailyExpiryTime = moment().subtract(1, 'years').startOf('year').toDate();

        // Expiry time for db with 1 record per hour
        const hourlyExpiryTime = moment().subtract(8, 'days').toDate();

        // Keep logs for guild battlegrounds for 2 weeks
        const gbgExpiryTime = moment().subtract(2, 'weeks').toDate();

        await IndexDB.getDB();
        await IndexDB.db.pvpActions.clear();
        await IndexDB.db.players.clear();
        await IndexDB.db.greatbuildings.clear();

        for (const table of ['statsRewards', 'statsUnitsD', 'statsTreasurePlayerD', 'statsTreasureClanD', 'statsPlayerD', 'gbContributions']) {
            await IndexDB.db[table].where('date').below(dailyExpiryTime).delete();
        }

        for (const table of ['statsUnitsH', 'statsTreasurePlayerH', 'statsTreasureClanH']) {
            await IndexDB.db[table].where('date').below(hourlyExpiryTime).delete();
        }

        for (const table of ['statsGBGPlayers', 'statsGBGPlayerCache']) {
            await IndexDB.db[table].where('date').below(gbgExpiryTime).delete();
        }
    },

    rewardDBCleanup: async () => {
        //reward type for shard, Ad chests and shards was changed around april 11 and code was amended for that on May 19 - this will switch all old entries for incidents to the new type
        if (!localStorage.getItem("HiddenRewardOverwrite")) {
            let x = await IndexDB.db.statsRewards.toArray();
            let y= [];
            x.forEach(a=>{
                if (a.type=="hidden_reward") {
                    a.type="shards"
                    y.push(a)
                }
                if (a.type=="default" || a.type=="living_city") {
                    a.type="hidden_reward"
                    y.push(a)
                }
                });
            IndexDB.db.statsRewards.bulkPut(y);
            localStorage.setItem("HiddenRewardOverwrite","done");
        }

        // prestige update (11/2026): reward sources arrive in snake_case, rename them back to the stored legacy names
        const renameFlag = 'RewardSourceRename_' + IndexDB.db.name;
        if (!localStorage.getItem(renameFlag)) {
            await IndexDB.db.statsRewards
                .filter(r => MainParser.NormalizeRewardSource(r.type) !== r.type)
                .modify(r => { r.type = MainParser.NormalizeRewardSource(r.type); });
            localStorage.setItem(renameFlag, 'done');
        }
    },


    /**
     * Calculate estimated space used in db
     * In fact db is more compact than returned value because this is not json
     */
    calculateSpace: async () => {
        let totalSize = 0;
        const db = IndexDB.db;
        for (let table of db.tables.map(it => it.name)) {
            const data = await db[table].limit(20).toArray();
            const count = await db[table].count();
            const sizePerItemBytes = (new Blob([JSON.stringify(data)]).size) / data.length;
            totalSize += count * sizePerItemBytes;
        }
        return parseInt(totalSize);
    },


    /**
     * Add user from PlayerDict if not added, without era information
     *
     * @param playerId
     * @param updateDate
     * @returns {Promise<void>}
     */
    addUserFromPlayerDictIfNotExists: async(playerId, updateDate) => {
        const playerFromDB = await IndexDB.db.players.get(playerId);
        if (!playerFromDB) {
            let player = PlayerDict[playerId];
            if (player) {
                await IndexDB.db.players.add({
                    id: playerId,
                    name: player.PlayerName,
                    clanId: player.ClanId || 0,
                    clanName: player.ClanName,
                    avatar: player.Avatar,
                    era: 'unknown', // Era can be discovered when user is visited, not now
                    date: MainParser.getCurrentDate(),
                });
            }
        }
        else if (updateDate) {
            IndexDB.db.players.update(playerId, {
                date: MainParser.getCurrentDate()
            });
        }
    }
};
