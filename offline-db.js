/* =========================================================================
   ÉCOLEPRO — offline-db.js
   Fonctionnement SANS CONNEXION de toute l'application.

   Principe :
     - Une copie locale des données de l'école est gardée sur l'appareil
       (IndexedDB) et rafraîchie automatiquement quand Internet est là.
     - Le client Supabase est « enveloppé » (supabase-client.js appelle
       EcoleProOffline.wrap) : les pages n'ont rien à changer.
         · En ligne  : la requête part vers Supabase, comme avant ; la copie
                       locale est tenue à jour.
         · Hors ligne (ou serveur injoignable) : les lectures répondent depuis
                       la copie locale ; les ajouts / modifications /
                       suppressions sont appliqués localement ET mis en file
                       d'attente.
     - Au retour de la connexion, la file est envoyée dans l'ordre, puis la
       copie locale est rafraîchie (matricules, numéros de reçu... générés
       par le serveur).
     - Un voyant en bas de l'écran indique l'état (hors ligne, en attente,
       synchronisation, erreurs).

   Limites assumées :
     - Il faut avoir ouvert l'application une première fois AVEC Internet sur
       l'appareil (connexion + téléchargement des données).
     - Conflits : la dernière modification envoyée l'emporte.
     - Hors ligne, les numéros générés par le serveur (matricule, n° de reçu)
       sont provisoires jusqu'à la synchronisation.
     - Photos, connexion / inscription, espace parent : Internet obligatoire.

   Doit être chargé AVANT supabase-client.js.
========================================================================= */

(function () {

    if (window.EcoleProOffline) return;

    /* =========================================
       CONFIGURATION
    ========================================= */

    // Tables recopiées sur l'appareil, et comment les filtrer pour l'école
    const TABLES = {
        schools: { by: "self-school" },
        profiles: { by: "self-user" },
        subscriptions: { by: "school" },
        subscription_plans: { by: "all" },
        students: { by: "school" },
        teachers: { by: "school" },
        classes: { by: "school" },
        parents: { by: "school" },
        student_parents: { by: "school" },
        fees: { by: "school" },
        school_payments: { by: "school" },
        grades: { by: "school" },
        attendance: { by: "school", sinceDays: 400 },
        report_cards: { by: "school" },
        class_subjects: { by: "school" },
        schedule_slots: { by: "school" },
        school_periods: { by: "school" },
        saas_notifications: { by: "school" }
    };

    // Relations utilisées dans les select("*, table(...)") des pages
    const RELATIONS = {
        schools: "school_id",
        students: "student_id",
        parents: "parent_id",
        subscription_plans: "plan_id",
        teachers: function (row) { return row.main_teacher_id !== undefined ? "main_teacher_id" : "teacher_id"; }
    };

    // Valeurs par défaut posées par la base (pour les lignes créées hors ligne)
    const DEFAULTS = {
        students: { status: "actif", matricule: "En attente" },
        teachers: { status: "actif", classes: "" },
        classes: { status: "active" },
        parents: { status: "actif" },
        student_parents: { relationship: "Parent", is_primary: false },
        fees: { category: "scolarite", is_active: true },
        school_payments: { status: "valide", method: "especes", receipt_number: "Provisoire (hors ligne)" },
        attendance: { status: "present", justified: false },
        grades: { max_score: 20, coefficient: 1 },
        class_subjects: { coefficient: 1 }
    };

    const SYNC_EVERY_MS = 10 * 60 * 1000;   // rafraîchissement complet au plus toutes les 10 min
    const PAGE = 1000;

    /* =========================================
       STOCKAGE (IndexedDB, repli localStorage)
    ========================================= */

    const store = (function () {
        let dbPromise = null;
        function open() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise(function (resolve) {
                try {
                    const req = indexedDB.open("ecolepro-offline", 1);
                    req.onupgradeneeded = function () { req.result.createObjectStore("kv"); };
                    req.onsuccess = function () { resolve(req.result); };
                    req.onerror = function () { resolve(null); };
                } catch (e) { resolve(null); }
            });
            return dbPromise;
        }
        return {
            get: async function (key) {
                const db = await open();
                if (!db) { try { return JSON.parse(localStorage.getItem("eo:" + key)); } catch (e) { return null; } }
                return new Promise(function (resolve) {
                    const tx = db.transaction("kv", "readonly").objectStore("kv").get(key);
                    tx.onsuccess = function () { resolve(tx.result === undefined ? null : tx.result); };
                    tx.onerror = function () { resolve(null); };
                });
            },
            set: async function (key, value) {
                const db = await open();
                if (!db) { try { localStorage.setItem("eo:" + key, JSON.stringify(value)); } catch (e) { /* plein */ } return; }
                return new Promise(function (resolve) {
                    const tx = db.transaction("kv", "readwrite");
                    tx.objectStore("kv").put(value, key);
                    tx.oncomplete = resolve;
                    tx.onerror = resolve;
                });
            }
        };
    })();

    /* =========================================
       ÉTAT
    ========================================= */

    const state = {
        real: null,               // vrai client Supabase
        replica: {},              // table -> [lignes]
        meta: { userId: null, schoolId: null, syncedAt: 0 },
        outbox: [],               // opérations en attente d'envoi
        failed: [],               // opérations refusées par le serveur
        syncing: false,
        lastNetworkFailure: 0,
        ready: null
    };

    const saveTimers = {};
    const pendingSaves = {};
    function persist(key, value, immediate) {
        clearTimeout(saveTimers[key]);
        if (immediate) { delete pendingSaves[key]; return store.set(key, value); }
        pendingSaves[key] = value;
        saveTimers[key] = setTimeout(function () { delete pendingSaves[key]; store.set(key, value); }, 250);
    }
    // Écriture locale : sauvegarde IMMÉDIATE (la page peut changer juste après, ex. vers le reçu)
    function persistTable(t, immediate) { return persist("t:" + t, state.replica[t] || [], immediate); }

    // Avant de quitter la page : on écrit tout ce qui attend encore
    window.addEventListener("pagehide", function () {
        Object.keys(pendingSaves).forEach(function (k) { clearTimeout(saveTimers[k]); store.set(k, pendingSaves[k]); delete pendingSaves[k]; });
    });
    function persistQueue() {
        renderIndicator();
        return Promise.all([store.set("outbox", state.outbox), store.set("failed", state.failed)]);
    }

    state.ready = (async function () {
        const [meta, outbox, failed] = await Promise.all([store.get("meta"), store.get("outbox"), store.get("failed")]);
        if (meta) state.meta = meta;
        state.outbox = outbox || [];
        state.failed = failed || [];
        const tables = Object.keys(TABLES);
        const values = await Promise.all(tables.map(function (t) { return store.get("t:" + t); }));
        tables.forEach(function (t, i) { state.replica[t] = values[i] || []; });
    })();

    /* =========================================
       OUTILS
    ========================================= */

    function uuid() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0;
            return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
        });
    }

    function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

    function isNetworkError(e) {
        if (!e) return false;
        const msg = String(e.message || e.details || e || "");
        return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet|err_name_not_resolved|err_connection|timeout/i.test(msg);
    }

    function isOnline() {
        if (navigator.onLine === false) return false;
        // Un échec réseau récent : on évite d'attendre un nouveau délai pendant 15 s
        return Date.now() - state.lastNetworkFailure > 15000;
    }

    function todayIso() {
        const d = new Date();
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    /* =========================================
       MOTEUR DE REQUÊTES LOCAL
       (reproduit les filtres PostgREST utilisés par les pages)
    ========================================= */

    function splitTop(str) {
        const out = [];
        let depth = 0, cur = "";
        for (const ch of str) {
            if (ch === "(") depth++;
            if (ch === ")") depth--;
            if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
        }
        if (cur.trim()) out.push(cur.trim());
        return out;
    }

    function parseSelect(sel) {
        const embeds = [];
        splitTop(sel || "*").forEach(function (part) {
            const m = part.match(/^(\w+)\((.*)\)$/);
            if (m) embeds.push({ table: m[1], select: m[2] });
        });
        return embeds;
    }

    function resolveEmbeds(rows, sel) {
        const embeds = parseSelect(sel);
        if (!embeds.length) return rows.map(clone);
        return rows.map(function (row) {
            const out = clone(row);
            embeds.forEach(function (e) {
                const rel = RELATIONS[e.table];
                const target = state.replica[e.table] || [];
                if (rel) {
                    const fk = typeof rel === "function" ? rel(row) : rel;
                    const found = target.find(function (r) { return r.id === row[fk]; });
                    out[e.table] = found ? resolveEmbeds([found], e.select)[0] : null;
                } else {
                    // relation inverse (ex. classes -> élèves) : liste des lignes qui pointent vers celle-ci
                    out[e.table] = [];
                }
            });
            return out;
        });
    }

    function same(a, b) {
        if (a === b) return true;
        if (a === null || a === undefined || b === null || b === undefined) return false;
        return String(a) === String(b);
    }

    function cmp(a, b) {
        const na = parseFloat(a), nb = parseFloat(b);
        if (!isNaN(na) && !isNaN(nb) && String(na) === String(a).trim() && String(nb) === String(b).trim()) return na - nb;
        return String(a).localeCompare(String(b));
    }

    function applyFilters(rows, chain) {
        return rows.filter(function (row) {
            return chain.every(function (step) {
                const m = step[0], a = step[1];
                switch (m) {
                    case "eq": return same(row[a[0]], a[1]);
                    case "neq": return !same(row[a[0]], a[1]);
                    case "in": return (a[1] || []).some(function (v) { return same(row[a[0]], v); });
                    case "gte": return row[a[0]] != null && cmp(row[a[0]], a[1]) >= 0;
                    case "lte": return row[a[0]] != null && cmp(row[a[0]], a[1]) <= 0;
                    case "gt": return row[a[0]] != null && cmp(row[a[0]], a[1]) > 0;
                    case "lt": return row[a[0]] != null && cmp(row[a[0]], a[1]) < 0;
                    case "is": return a[1] === null ? row[a[0]] == null : same(row[a[0]], a[1]);
                    case "match": return Object.keys(a[0] || {}).every(function (k) { return same(row[k], a[0][k]); });
                    default: return true;
                }
            });
        });
    }

    function applyOrderAndRange(rows, chain) {
        const orders = chain.filter(function (s) { return s[0] === "order"; });
        if (orders.length) {
            rows = rows.slice().sort(function (x, y) {
                for (const o of orders) {
                    const col = o[1][0], asc = !(o[1][1] && o[1][1].ascending === false);
                    const a = x[col], b = y[col];
                    if (a == null && b == null) continue;
                    if (a == null) return 1;
                    if (b == null) return -1;
                    const c = cmp(a, b);
                    if (c !== 0) return asc ? c : -c;
                }
                return 0;
            });
        }
        const range = chain.filter(function (s) { return s[0] === "range"; }).pop();
        if (range) rows = rows.slice(range[1][0], range[1][1] + 1);
        const limit = chain.filter(function (s) { return s[0] === "limit"; }).pop();
        if (limit) rows = rows.slice(0, limit[1][0]);
        return rows;
    }

    function finish(rows, chain, selectStep) {
        const sel = selectStep ? selectStep[1][0] : "*";
        const opts = selectStep ? selectStep[1][1] || {} : {};
        const count = rows.length;
        if (opts.head) return { data: null, error: null, count: count, status: 200 };
        let data = resolveEmbeds(applyOrderAndRange(rows, chain), sel);
        if (chain.some(function (s) { return s[0] === "single"; })) {
            if (data.length !== 1) return { data: null, error: { message: data.length ? "Plusieurs lignes trouvées" : "Introuvable hors connexion", code: "PGRST116" }, count: count, status: 406 };
            data = data[0];
        } else if (chain.some(function (s) { return s[0] === "maybeSingle"; })) {
            data = data.length ? data[0] : null;
        }
        return { data: data, error: null, count: opts.count ? count : null, status: 200 };
    }

    function localSelect(table, chain) {
        if (!TABLES[table]) {
            // Données non recopiées (ex. journal des actions) : vide hors connexion
            const single = chain.some(function (s) { return s[0] === "single"; });
            return single ? { data: null, error: { message: "Disponible uniquement avec Internet" } } : { data: [], error: null, count: 0 };
        }
        const selectStep = chain.find(function (s) { return s[0] === "select"; });
        return finish(applyFilters(state.replica[table] || [], chain), chain, selectStep);
    }

    /* ---- Écritures locales ---- */

    function withDefaults(table, row) {
        const now = new Date().toISOString();
        const out = Object.assign({}, DEFAULTS[table] || {}, row);
        if (!out.id) out.id = uuid();
        if (!out.created_at) out.created_at = now;
        out.updated_at = now;
        if (table === "school_payments" && !out.paid_at) out.paid_at = todayIso();
        if (table === "school_payments" && !out.recorded_by) out.recorded_by = state.meta.userId;
        return out;
    }

    /**
     * Applique une écriture à la copie locale. Renvoie { result, chain } :
     * chain = la requête à rejouer plus tard (avec les identifiants créés ici,
     * pour que les liens entre lignes restent justes : élève -> paiement...).
     */
    function localMutation(table, chain) {
        const rows = state.replica[table] = state.replica[table] || [];
        const opStep = chain.find(function (s) { return ["insert", "update", "upsert", "delete"].indexOf(s[0]) !== -1; });
        const op = opStep[0];
        const filters = chain.filter(function (s) { return s !== opStep; });
        let affected = [];
        let replayChain = clone(chain);

        if (op === "insert") {
            const values = Array.isArray(opStep[1][0]) ? opStep[1][0] : [opStep[1][0]];
            const created = values.map(function (v) { return withDefaults(table, v); });
            created.forEach(function (r) { rows.push(r); });
            affected = created;
            // On envoie au serveur le même identifiant que celui utilisé localement
            const sent = created.map(function (r, i) { return Object.assign({}, values[i], { id: r.id }); });
            replayChain = clone(chain).map(function (s) {
                return s[0] === "insert" ? ["insert", [Array.isArray(opStep[1][0]) ? sent : sent[0]].concat(s[1].slice(1))] : s;
            });
        } else if (op === "update") {
            const patch = opStep[1][0] || {};
            affected = applyFilters(rows, filters);
            affected.forEach(function (r) { Object.assign(r, patch, { updated_at: new Date().toISOString() }); });
        } else if (op === "upsert") {
            const values = Array.isArray(opStep[1][0]) ? opStep[1][0] : [opStep[1][0]];
            const keys = String((opStep[1][1] && opStep[1][1].onConflict) || "id").split(",").map(function (k) { return k.trim(); });
            values.forEach(function (v) {
                const existing = rows.find(function (r) { return keys.every(function (k) { return same(r[k], v[k]); }); });
                if (existing) { Object.assign(existing, v, { updated_at: new Date().toISOString() }); affected.push(existing); }
                else { const r = withDefaults(table, v); rows.push(r); affected.push(r); }
            });
        } else if (op === "delete") {
            affected = applyFilters(rows, filters);
            state.replica[table] = rows.filter(function (r) { return affected.indexOf(r) === -1; });
        }

        const saved = persistTable(table, true);

        const selectStep = chain.find(function (s) { return s[0] === "select"; });
        let result;
        if (!selectStep) result = { data: null, error: null, status: 201 };
        else result = finish(affected, chain.filter(function (s) { return ["single", "maybeSingle", "select"].indexOf(s[0]) !== -1; }), selectStep);
        return { result: result, chain: replayChain, saved: saved };
    }

    /* ---- Fonctions SQL (rpc) émulées hors connexion ---- */

    function localRpc(name, args) {
        args = args || {};
        if (name === "attendance_summary") {
            const by = {};
            (state.replica.attendance || []).forEach(function (a) {
                if (a.date < args.p_from || a.date > args.p_to) return;
                const s = by[a.student_id] = by[a.student_id] || { student_id: a.student_id, total: 0, present: 0, absent: 0, absent_justified: 0, late: 0 };
                s.total++;
                if (a.status === "absent") { s.absent++; if (a.justified) s.absent_justified++; }
                else if (a.status === "retard") s.late++;
                else s.present++;
            });
            return { data: Object.keys(by).map(function (k) { return by[k]; }), error: null };
        }
        if (name === "get_student_limit_status") {
            const count = (state.replica.students || []).filter(function (s) { return s.school_id === args.p_school_id; }).length;
            const sub = (state.replica.subscriptions || []).find(function (s) { return s.school_id === args.p_school_id; });
            const plan = sub && (state.replica.subscription_plans || []).find(function (p) { return p.id === sub.plan_id; });
            const max = plan ? plan.max_students : null;
            return { data: [{ current_count: count, max_allowed: max, limit_reached: max != null && count >= max }], error: null };
        }
        return { data: null, error: { message: "Cette action nécessite une connexion Internet." } };
    }

    /* =========================================
       LE CLIENT « ENVELOPPÉ »
    ========================================= */

    const CHAIN_METHODS = ["select", "insert", "update", "upsert", "delete", "eq", "neq", "in", "gte", "lte", "lt", "gt", "is",
        "like", "ilike", "match", "not", "or", "filter", "contains", "order", "range", "limit", "single", "maybeSingle", "csv", "returns", "abortSignal"];

    function OfflineBuilder(table, rpc) {
        this._table = table;
        this._rpc = rpc || null;     // { name, args }
        this._chain = [];
    }

    CHAIN_METHODS.forEach(function (m) {
        OfflineBuilder.prototype[m] = function () {
            this._chain.push([m, Array.prototype.slice.call(arguments)]);
            return this;
        };
    });

    function buildReal(table, rpc, chain) {
        let b = rpc ? state.real.rpc(rpc.name, rpc.args) : state.real.from(table);
        chain.forEach(function (s) { b = b[s[0]].apply(b, s[1]); });
        return b;
    }

    function mutationOf(chain) {
        const s = chain.find(function (x) { return ["insert", "update", "upsert", "delete"].indexOf(x[0]) !== -1; });
        return s ? s[0] : null;
    }

    OfflineBuilder.prototype._execute = async function () {
        const table = this._table, rpc = this._rpc, chain = this._chain;
        const op = rpc ? null : mutationOf(chain);

        if (isOnline()) {
            try {
                const res = await buildReal(table, rpc, chain);
                if (res && res.error && isNetworkError(res.error)) throw res.error;
                state.lastNetworkFailure = 0;
                if (res && !res.error && !rpc) afterOnline(table, chain, op, res);
                if (state.outbox.length) setTimeout(flush, 0);
                renderIndicator();
                return res;
            } catch (e) {
                if (!isNetworkError(e)) return { data: null, error: { message: String(e && e.message || e) } };
                state.lastNetworkFailure = Date.now();
                renderIndicator();
            }
        }

        await state.ready;
        if (rpc) return localRpc(rpc.name, rpc.args);
        if (!op) return localSelect(table, chain);

        if (!TABLES[table]) return { data: null, error: { message: "Cette action nécessite une connexion Internet." } };
        const m = localMutation(table, chain);
        state.outbox.push({ id: uuid(), table: table, chain: m.chain, op: op, at: new Date().toISOString() });
        // On ne rend la main qu'une fois tout écrit sur l'appareil (la page peut changer juste après)
        await Promise.all([m.saved, persistQueue()]);
        return m.result;
    };

    OfflineBuilder.prototype.then = function (onFulfilled, onRejected) {
        return this._execute().then(onFulfilled, onRejected);
    };

    /** En ligne : la copie locale suit ce que le serveur vient de renvoyer / d'enregistrer. */
    function afterOnline(table, chain, op, res) {
        if (!TABLES[table]) return;
        const rows = state.replica[table] = state.replica[table] || [];
        const selectStep = chain.find(function (s) { return s[0] === "select"; });

        if (!op) {
            // Lecture complète (*) : on fusionne les lignes reçues dans la copie locale
            if (!selectStep || !/^\s*\*/.test(selectStep[1][0] || "*") || !res.data) return;
            const list = Array.isArray(res.data) ? res.data : [res.data];
            list.forEach(function (r) {
                if (!r || !r.id) return;
                const plain = {};
                Object.keys(r).forEach(function (k) { if (r[k] === null || typeof r[k] !== "object" || Array.isArray(r[k])) plain[k] = r[k]; });
                const existing = rows.find(function (x) { return x.id === r.id; });
                if (existing) Object.assign(existing, plain); else rows.push(plain);
            });
            persistTable(table);
            return;
        }

        if (op === "update" || op === "delete") {
            localMutation(table, chain);          // identifiants connus : même effet en local
        } else {
            scheduleTableSync(table);             // insert / upsert : on relit la table depuis le serveur
        }
    }

    function wrapAuth(auth) {
        return new Proxy(auth, {
            get: function (target, prop) {
                if (prop === "getSession") {
                    return async function () {
                        let res;
                        try { res = await target.getSession(); } catch (e) { res = { data: { session: null }, error: e }; }
                        const session = res && res.data && res.data.session;
                        if (session) {
                            try { localStorage.setItem("ecolepro_offline_session", JSON.stringify({ user: { id: session.user.id, email: session.user.email } })); } catch (e) { /* ignore */ }
                            if (state.meta.userId !== session.user.id) { state.meta.userId = session.user.id; persist("meta", state.meta); }
                            return res;
                        }
                        // Hors connexion : session gardée sur l'appareil (le jeton sera renouvelé au retour du réseau)
                        if (!isOnline()) {
                            try {
                                const cached = JSON.parse(localStorage.getItem("ecolepro_offline_session") || "null");
                                if (cached) return { data: { session: cached }, error: null };
                            } catch (e) { /* ignore */ }
                        }
                        return res;
                    };
                }
                if (prop === "signOut") {
                    return function () {
                        try { localStorage.removeItem("ecolepro_offline_session"); } catch (e) { /* ignore */ }
                        return target.signOut.apply(target, arguments);
                    };
                }
                const v = target[prop];
                return typeof v === "function" ? v.bind(target) : v;
            }
        });
    }

    function wrap(realClient) {
        state.real = realClient;
        const auth = wrapAuth(realClient.auth);
        const client = {
            from: function (table) { return new OfflineBuilder(table, null); },
            rpc: function (name, args) { return new OfflineBuilder(null, { name: name, args: args }); },
            auth: auth,
            storage: realClient.storage,
            channel: realClient.channel ? realClient.channel.bind(realClient) : undefined,
            functions: realClient.functions
        };
        setTimeout(boot, 0);
        return client;
    }

    /* =========================================
       SYNCHRONISATION
    ========================================= */

    async function fetchTable(table, conf) {
        let rows = [];
        for (let from = 0; ; from += PAGE) {
            let q = state.real.from(table).select("*");
            if (conf.by === "school") q = q.eq("school_id", state.meta.schoolId);
            if (conf.by === "self-school") q = q.eq("id", state.meta.schoolId);
            if (conf.by === "self-user") q = q.eq("id", state.meta.userId);
            if (conf.sinceDays) {
                const d = new Date(Date.now() - conf.sinceDays * 86400000);
                q = q.gte("date", d.toISOString().slice(0, 10));
            }
            const { data, error } = await q.order("id").range(from, from + PAGE - 1);
            if (error) throw error;
            rows = rows.concat(data || []);
            if (!data || data.length < PAGE) return rows;
        }
    }

    async function ensureIdentity() {
        if (state.meta.userId && state.meta.schoolId) return true;
        const { data } = await state.real.auth.getSession();
        const session = data && data.session;
        if (!session) return false;
        const { data: profile, error } = await state.real.from("profiles").select("id, school_id").eq("id", session.user.id).single();
        if (error || !profile) return false;
        state.meta.userId = profile.id;
        state.meta.schoolId = profile.school_id;
        persist("meta", state.meta);
        return true;
    }

    /** Recharge toute la copie locale (ou seulement certaines tables) depuis le serveur. */
    async function syncDown(onlyTables) {
        if (!state.real || !isOnline() || state.outbox.length) return;
        if (!(await ensureIdentity())) return;
        state.syncing = true;
        renderIndicator();
        try {
            const tables = onlyTables || Object.keys(TABLES);
            for (const t of tables) {
                try {
                    state.replica[t] = await fetchTable(t, TABLES[t]);
                    persistTable(t);
                } catch (e) {
                    if (isNetworkError(e)) { state.lastNetworkFailure = Date.now(); break; }
                    // table absente (script SQL non exécuté) : on l'ignore
                }
            }
            if (!onlyTables) { state.meta.syncedAt = Date.now(); persist("meta", state.meta); }
        } finally {
            state.syncing = false;
            renderIndicator();
        }
    }

    const tableSyncTimers = {};
    function scheduleTableSync(table) {
        clearTimeout(tableSyncTimers[table]);
        tableSyncTimers[table] = setTimeout(function () { syncDown([table]); }, 1500);
    }

    /** Envoie la file d'attente, dans l'ordre. */
    let flushing = false;
    async function flush() {
        if (flushing || !state.real || !state.outbox.length || !isOnline()) return;
        flushing = true;
        state.syncing = true;
        renderIndicator();
        let sent = 0;
        const touched = {};
        try {
            while (state.outbox.length) {
                const item = state.outbox[0];
                let res;
                try { res = await buildReal(item.table, null, item.chain); } catch (e) { res = { error: e }; }
                if (res && res.error && isNetworkError(res.error)) { state.lastNetworkFailure = Date.now(); break; }
                state.outbox.shift();
                if (res && res.error) {
                    item.error = res.error.message || String(res.error);
                    state.failed.push(item);
                } else {
                    sent++;
                    touched[item.table] = true;
                }
                persistQueue();
            }
        } finally {
            flushing = false;
            state.syncing = false;
        }
        if (sent) {
            notify(sent + " enregistrement" + (sent > 1 ? "s" : "") + " synchronisé" + (sent > 1 ? "s" : "") + ".");
            await syncDown(Object.keys(touched));
            window.dispatchEvent(new CustomEvent("ecolepro:synced", { detail: { sent: sent } }));
        }
        renderIndicator();
    }

    async function boot() {
        await state.ready;
        renderIndicator();
        if (!isOnline()) return;
        await flush();
        if (!state.outbox.length && Date.now() - (state.meta.syncedAt || 0) > SYNC_EVERY_MS) syncDown();
    }

    window.addEventListener("online", function () { state.lastNetworkFailure = 0; renderIndicator(); boot(); });
    window.addEventListener("offline", renderIndicator);
    setInterval(function () { if (state.outbox.length) flush(); }, 30000);

    /* =========================================
       VOYANT D'ÉTAT
    ========================================= */

    let pill = null;
    let notifyTimer = null;
    let lastMessage = "";

    function ensurePill() {
        if (pill || !document.body) return pill;
        pill = document.createElement("button");
        pill.type = "button";
        pill.id = "offlineSyncPill";
        pill.setAttribute("data-router", "");     // conservé lors des changements de page (app-router.js)
        pill.addEventListener("click", onPillClick);
        document.body.appendChild(pill);
        return pill;
    }

    function renderIndicator() {
        if (!document.body) { document.addEventListener("DOMContentLoaded", renderIndicator, { once: true }); return; }
        ensurePill();
        const pending = state.outbox.length, failed = state.failed.length;
        let cls = "", icon = "", text = "";
        if (failed) { cls = "error"; icon = "fa-triangle-exclamation"; text = failed + " envoi" + (failed > 1 ? "s" : "") + " refusé" + (failed > 1 ? "s" : ""); }
        else if (state.syncing) { cls = "busy"; icon = "fa-rotate fa-spin"; text = "Synchronisation..."; }
        else if (!isOnline()) { cls = "offline"; icon = "fa-wifi"; text = "Hors ligne" + (pending ? " · " + pending + " en attente" : ""); }
        else if (pending) { cls = "pending"; icon = "fa-cloud-arrow-up"; text = pending + " en attente d'envoi"; }
        else if (lastMessage) { cls = "ok"; icon = "fa-circle-check"; text = lastMessage; }

        // Carte utilisateur du menu : « En ligne » / « Hors ligne » selon l'état réel
        document.querySelectorAll(".dash-user-status").forEach(function (el) {
            const online = isOnline();
            el.textContent = online ? "En ligne" : "Hors ligne";
            el.classList.toggle("is-offline", !online);
        });

        pill.className = "offline-pill " + cls + (text ? " show" : "");
        pill.innerHTML = text ? '<i class="fa-solid ' + icon + '"></i><span>' + text + '</span>' : "";
        pill.title = failed ? "Voir les envois refusés" : pending ? "Envoyer maintenant" : "État de la synchronisation";
    }

    function notify(message) {
        lastMessage = message;
        renderIndicator();
        clearTimeout(notifyTimer);
        notifyTimer = setTimeout(function () { lastMessage = ""; renderIndicator(); }, 4000);
    }

    function onPillClick() {
        if (state.failed.length) {
            const lines = state.failed.slice(0, 8).map(function (f) {
                return "• " + f.table + " (" + f.op + ") : " + (f.error || "refusé");
            }).join("\n");
            if (confirm("Ces enregistrements faits hors connexion ont été refusés par le serveur :\n\n" + lines +
                "\n\nCela arrive par exemple si l'élément a été supprimé entre-temps.\nLes retirer de la liste ?")) {
                state.failed = [];
                persistQueue();
            }
            return;
        }
        if (state.outbox.length) {
            if (!isOnline()) { alert("Pas de connexion pour l'instant : l'envoi se fera automatiquement au retour d'Internet."); return; }
            flush();
        }
    }

    /* =========================================
       SERVICE WORKER : pages disponibles hors connexion
    ========================================= */

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
        window.addEventListener("load", function () {
            navigator.serviceWorker.register("sw.js").catch(function () { /* pas de cache hors ligne : l'application marche quand même en ligne */ });
        });
    }

    /* =========================================
       API PUBLIQUE
    ========================================= */

    window.EcoleProOffline = {
        wrap: wrap,
        flush: flush,
        sync: function () { return syncDown(); },
        status: function () { return { online: isOnline(), pending: state.outbox.length, failed: state.failed.length, syncedAt: state.meta.syncedAt }; },
        _state: state,          // pour les tests
        _localSelect: localSelect
    };

})();
