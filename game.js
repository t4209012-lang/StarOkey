(() => {
    const COLORS = ["red", "blue", "black", "yellow"];
    const RACK_SIZE = 28;
    const ADMIN_SECRET = "T12345ABC";
    const PROFILE_KEY = "okey_profile_v2";
    const RANDOM_PREFIXES = ["نجم", "صقر", "ذيب", "فهد", "راعي", "بطل"];

    function generateRandomName() {
        const prefix = RANDOM_PREFIXES[Math.floor(Math.random() * RANDOM_PREFIXES.length)];
        return `${prefix}_${Math.floor(1000 + Math.random() * 9000)}`;
    }

    function loadProfile() {
        try {
            const p = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
            if (p && p.username) return p;
        } catch (_) { }
        const fallback = {
            username: generateRandomName(),
            email: "",
            soundEnabled: true,
            playerCount: 4,
            friends: [],
            messages: []
        };
        saveProfile(fallback);
        return fallback;
    }

    function saveProfile(p) {
        try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch (_) { }
    }

    const profile = loadProfile();

    const state = {
        user: profile.username,
        email: profile.email || "",
        myIndex: 0,
        matchId: null,
        playerCount: [2, 3, 4].includes(Number(profile.playerCount)) ? Number(profile.playerCount) : 4,
        drawPickerOpen: false,
        soundEnabled: profile.soundEnabled !== false,
        friends: Array.isArray(profile.friends) ? [...profile.friends] : [],
        invites: [],
        messages: Array.isArray(profile.messages) ? [...profile.messages] : [],
        seats: ["", "", ""],
        players: [],
        pool: [],
        discardStack: [],
        indicator: null,
        okeySpec: { color: "red", number: 1 },
        currentTurn: 0,
        phase: "draft",
        targetDraftCount: 14,
        rack: Array(RACK_SIZE).fill(null),
        selectedSlot: null,
        draggedSlot: null,
        hub: null,
        audioCtx: null
    };

    function $(id) { return document.getElementById(id); }
    function on(id, ev, fn) {
        const el = $(id);
        if (!el) return null;
        el.addEventListener(ev, fn);
        return el;
    }
    function setText(id, v) {
        const el = $(id);
        if (el) el.textContent = v;
    }

    function persistProfile() {
        saveProfile({
            username: state.user,
            email: state.email,
            soundEnabled: state.soundEnabled,
            playerCount: state.playerCount,
            friends: state.friends,
            messages: state.messages.slice(-100)
        });
    }

    function applyDeviceLayout() {
        const w = window.innerWidth;
        const device = w <= 640 ? "mobile" : (w <= 1024 ? "tablet" : "desktop");
        document.body.dataset.device = device;
    }

    function updateSeatVisibility() {
        const count = Number(state.playerCount) || 4;
        const box3 = $("seat3Box");
        const box4 = $("seat4Box");
        if (box3) box3.classList.toggle("hidden", count < 3);
        if (box4) box4.classList.toggle("hidden", count < 4);
        if (count < 3) state.seats[1] = "";
        if (count < 4) state.seats[2] = "";
    }

    function playWoodSound(pitch = 190, duration = 0.07) {
        if (!state.soundEnabled) return;
        try {
            if (!state.audioCtx) {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return;
                state.audioCtx = new AudioCtx();
            }
            if (state.audioCtx.state === "suspended") state.audioCtx.resume();
            const ctx = state.audioCtx;
            const now = ctx.currentTime;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "triangle";
            osc.frequency.setValueAtTime(pitch, now);
            osc.frequency.exponentialRampToValueAtTime(Math.max(50, pitch * 0.48), now + duration);
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(0.24, now + 0.008);
            gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + duration + 0.01);
        } catch (_) { }
    }

    function setConnBadge(online) {
        const el = $("connStatus");
        if (!el) return;
        el.textContent = online ? "متصل" : "محلي";
        el.classList.toggle("online", Boolean(online));
    }

    function beginGameImmediate(participants, matchId = null, deckPayload = null) {
        state.matchId = matchId || state.matchId || `match_${Date.now()}`;
        setupPlayers(participants);
        switchTab("gameTab");
        if (deckPayload?.pool && deckPayload?.indicator) {
            applySharedRound(deckPayload, 0);
        } else {
            startDraftRound(0);
        }
    }

    function renderWinnerBoard(tiles) {
        const board = $("winnerTilesBoard");
        if (!board) return;
        board.innerHTML = "";
        const list = Array.isArray(tiles) && tiles.length ? tiles : getHandTiles().map((x) => x.tile);
        list.forEach((tile) => {
            if (!tile) return;
            board.appendChild(createTileElement(tile));
        });
    }

    function showWinnerModal(winnerName, tiles, title = "مبروك! Okey", message = "") {
        setText("resultWinnerName", winnerName || "لاعب");
        setText("resultTitle", title);
        setText("resultMessage", message || `قلب ${winnerName} طاولته وأعلن الفوز.`);
        renderWinnerBoard(tiles);
        $("resultModal")?.classList.remove("hidden");
    }

    async function declareRoundWin(source = "OKEY") {
        const tiles = getHandTiles().map((x) => x.tile);
        const title = source === "ADMIN" ? "Admin Announce" : "مبروك! Okey";
        const message = source === "ADMIN"
            ? `تم إعلان ${state.user} كفائز بواسطة Admin وقلب طاولته.`
            : `أنهى ${state.user} الجولة بالشروط الكاملة وقلب طاولته.`;

        showWinnerModal(state.user, tiles, title, message);

        if (state.hub && state.matchId) {
            await state.hub.invoke("BroadcastTileAction", state.matchId, {
                type: "ROUND_WON",
                winner: state.user,
                tiles,
                source,
                pitch: 340
            }).catch(() => { });
        }
    }

    async function connectHub() {
        if (!window.signalR || !window.signalR.HubConnectionBuilder) return;
        try {
            const conn = new signalR.HubConnectionBuilder()
                .withUrl("/okeyHub")
                .withAutomaticReconnect()
                .build();

            conn.on("FriendSearchResult", (name, exists, message) => {
                if (!exists) return setText("friendFeedback", message || "اللاعب مو موجود");
                if (!state.friends.includes(name)) {
                    state.friends.push(name);
                    persistProfile();
                    renderFriends();
                    renderSeatSelects();
                }
                setText("friendFeedback", `تمت إضافة ${name}`);
            });

            conn.on("ReceiveInvite", (fromUser, invitedUsers = null, matchId = null) => {
                state.invites.push({
                    id: `${fromUser}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    from: fromUser,
                    expected: Array.isArray(invitedUsers) && invitedUsers.length ? invitedUsers : [fromUser, state.user],
                    matchId: matchId || null
                });
                renderInvites();
                playWoodSound(270, 0.08);
            });

            conn.on("InviteStatus", (_to, _ok, msg) => setText("friendFeedback", msg || ""));

            conn.on("ChatReceived", (fromUser, text) => {
                state.messages.push({ from: fromUser, text });
                persistProfile();
                renderMessages();
            });

            conn.on("MatchStarted", (matchId, participants, deckPayload) => {
                beginGameImmediate(participants || [state.user], matchId, deckPayload);
            });

            conn.on("TileActionReceived", (payload) => {
                if (!payload) return;
                playWoodSound(payload.pitch || 180, 0.08);
                if (payload.type === "PICK_POOL") {
                    state.pool = state.pool.filter((t) => t.id !== payload.tileId);
                    if (state.players[payload.fromIndex]) state.players[payload.fromIndex].tileCount += 1;
                    renderAll();
                } else if (payload.type === "DISCARD" && payload.tile) {
                    state.discardStack.forEach((d) => { d.covered = true; d.canBeTakenBy = null; });
                    const nextIdx = getNextRecipient(payload.fromIndex);
                    state.discardStack.push({ tile: payload.tile, fromIndex: payload.fromIndex, covered: false, canBeTakenBy: nextIdx });
                    if (state.players[payload.fromIndex]) {
                        state.players[payload.fromIndex].tileCount = Math.max(0, state.players[payload.fromIndex].tileCount - 1);
                    }
                    state.currentTurn = nextIdx;
                    state.phase = "draw";
                    state.drawPickerOpen = false;
                    renderAll();
                } else if (payload.type === "TAKE_DISCARD") {
                    state.discardStack.pop();
                    if (state.players[payload.fromIndex]) state.players[payload.fromIndex].tileCount += 1;
                    state.currentTurn = payload.fromIndex;
                    state.phase = "discard";
                    state.drawPickerOpen = false;
                    renderAll();
                } else if (payload.type === "DRAW_POOL") {
                    state.pool = state.pool.filter((t) => t.id !== payload.tileId);
                    if (state.players[payload.fromIndex]) state.players[payload.fromIndex].tileCount += 1;
                    state.currentTurn = payload.fromIndex;
                    state.phase = "discard";
                    state.drawPickerOpen = false;
                    renderAll();
                } else if (payload.type === "ROUND_WON") {
                    showWinnerModal(
                        payload.winner || "لاعب",
                        payload.tiles || [],
                        payload.source === "ADMIN" ? "Admin Announce" : "مبروك! Okey",
                        payload.source === "ADMIN"
                            ? `تم إعلان ${payload.winner} كفائز بواسطة Admin وقلب طاولته.`
                            : `أنهى ${payload.winner} الجولة وقلب طاولته.`
                    );
                }
            });

            conn.onreconnected(() => setConnBadge(true));
            conn.onclose(() => setConnBadge(false));

            await conn.start();
            await conn.invoke("RegisterUser", state.user);
            state.hub = conn;
            setConnBadge(true);
        } catch (_) {
            setConnBadge(false);
        }
    }

    function isMyTurn() { return state.currentTurn === state.myIndex; }

    function getNextRecipient(fromIdx = state.myIndex) {
        const n = Math.max(2, state.players.length);
        if (n === 2) return fromIdx === 0 ? 1 : 0;
        return (fromIdx - 1 + n) % n;
    }

    function canTakeTopDiscard() {
        const top = state.discardStack[state.discardStack.length - 1];
        if (!top || top.covered) return false;
        if (state.players.length === 2) return top.fromIndex !== state.myIndex;
        return top.canBeTakenBy === null || top.canBeTakenBy === state.myIndex;
    }

    function switchTab(tabId) {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === tabId));
    }

    function renderFriends() {
        const box = $("friendsList");
        if (!box) return;
        box.innerHTML = "";
        if (!state.friends.length) {
            box.innerHTML = `<p class="subtitle start">قائمة الأصدقاء فارغة. اضغط «إضافة».</p>`;
            return;
        }
        state.friends.forEach((name) => {
            const row = document.createElement("div");
            row.className = "friend-row";
            row.innerHTML = `<span>${name}</span>`;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn btn-ghost btn-sm";
            btn.textContent = "دعوة";
            btn.addEventListener("click", async () => {
                const matchId = `match_${Date.now()}`;
                if (state.hub) {
                    await state.hub.invoke("SendInvite", state.user, name, [state.user, name], matchId).catch(() => { });
                }
                setText("friendFeedback", `تم إرسال دعوة إلى ${name}`);
            });
            row.appendChild(btn);
            box.appendChild(row);
        });
    }

    function renderInvites() {
        const list = $("invitesList");
        if (!list) return;
        list.innerHTML = "";
        state.invites.forEach((inv) => {
            const card = document.createElement("div");
            card.className = "invite-card";
            const text = document.createElement("span");
            text.textContent = `${inv.from} دعاك، تريد الانضمام؟`;
            const actions = document.createElement("div");
            actions.className = "inline-field";
            const yes = document.createElement("button");
            yes.type = "button";
            yes.className = "btn btn-emerald btn-sm";
            yes.textContent = "إي";
            yes.addEventListener("click", async () => {
                state.invites = state.invites.filter((x) => x.id !== inv.id);
                renderInvites();
                const participants = [...new Set([...(inv.expected || [inv.from, state.user]), state.user])];
                const deck = createDeckNoFake();
                if (state.hub) {
                    await state.hub.invoke("RespondInvite", inv.from, state.user, true, inv.matchId, participants, deck).catch(() => { });
                }
                beginGameImmediate(participants, inv.matchId, deck);
            });
            const no = document.createElement("button");
            no.type = "button";
            no.className = "btn btn-ghost btn-sm";
            no.textContent = "لا";
            no.addEventListener("click", async () => {
                state.invites = state.invites.filter((x) => x.id !== inv.id);
                renderInvites();
                if (state.hub) await state.hub.invoke("RespondInvite", inv.from, state.user, false, inv.matchId, null, null).catch(() => { });
            });
            actions.append(yes, no);
            card.append(text, actions);
            list.appendChild(card);
        });
    }

    function renderMessages() {
        const box = $("chatMessages");
        if (!box) return;
        box.innerHTML = "";
        state.messages.forEach((m) => {
            const div = document.createElement("div");
            div.className = "msg";
            div.innerHTML = `<strong>${m.from}:</strong><span>${m.text}</span>`;
            box.appendChild(div);
        });
        box.scrollTop = box.scrollHeight;
    }

    function renderSeatSelects() {
        const countSel = $("playerCountSelect");
        if (countSel) countSel.value = String(state.playerCount);
        updateSeatVisibility();

        const s1 = $("seat1Input");
        if (s1) s1.value = state.user;
        ["seat2Select", "seat3Select", "seat4Select"].forEach((id, idx) => {
            const sel = $(id);
            if (!sel) return;
            sel.innerHTML = `<option value="">بدون لاعب</option>`;
            state.friends.forEach((f) => {
                const opt = document.createElement("option");
                opt.value = f;
                opt.textContent = f;
                if (state.seats[idx] === f) opt.selected = true;
                sel.appendChild(opt);
            });
            sel.onchange = () => { state.seats[idx] = sel.value; };
        });
    }

    function syncSettingsInputs() {
        const u = $("settingsUsername");
        const e = $("settingsEmail");
        const s = $("settingsSoundToggle");
        const st = $("soundToggle");
        if (u) u.value = state.user;
        if (e) e.value = state.email;
        if (s) s.checked = state.soundEnabled;
        if (st) st.checked = state.soundEnabled;
    }

    function createDeckNoFake() {
        const tiles = [];
        let id = 1;
        for (let copy = 0; copy < 2; copy++) {
            for (const color of COLORS) {
                for (let number = 1; number <= 13; number++) {
                    tiles.push({ id: id++, color, number, isOkey: false });
                }
            }
        }
        for (let i = tiles.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
        }
        const indicator = tiles.pop();
        const okeyNumber = indicator.number === 13 ? 1 : indicator.number + 1;
        const okeySpec = { color: indicator.color, number: okeyNumber };
        tiles.forEach((t) => {
            if (t.color === okeySpec.color && t.number === okeySpec.number) t.isOkey = true;
        });
        const pool = tiles.map((t, idx) => ({
            ...t,
            scatterX: ((idx * 41 + (t.id % 17)) % 88) + 3,
            scatterY: ((idx * 59 + ((idx * 7) % 13)) % 74) + 5,
            rot: ((idx * 37) % 56) - 28
        }));
        return { pool, indicator, okeySpec };
    }

    function createTileElement(tile, options = {}) {
        const el = document.createElement("div");
        el.className = `tile color-${tile.color}`;
        if (tile.isOkey) el.classList.add("is-okey");
        el.innerHTML = tile.isOkey
            ? `<div class="okey-rings"><div class="okey-inner-ring">★</div></div><div class="tile-star">★</div>`
            : `<div class="tile-num">${tile.number}</div><div class="tile-star">★</div>`;
        if (options.draggable && typeof options.slotIndex === "number") {
            el.draggable = true;
            el.addEventListener("dragstart", (e) => {
                state.draggedSlot = options.slotIndex;
                if (e.dataTransfer) e.dataTransfer.setData("text/plain", String(options.slotIndex));
                playWoodSound(240, 0.04);
            });
            el.addEventListener("click", () => {
                state.selectedSlot = state.selectedSlot === options.slotIndex ? null : options.slotIndex;
                renderRack();
            });
        }
        return el;
    }

    function setupPlayers(participants) {
        const unique = [...new Set((participants || []).filter(Boolean))];
        if (!unique.length) unique.push(state.user);
        const idx = unique.findIndex((u) => u.toLowerCase() === state.user.toLowerCase());
        state.myIndex = idx >= 0 ? idx : 0;
        state.players = unique.map((name) => ({ name, tileCount: 0, score: 20 }));
    }

    function applySharedRound(deckPayload, starterIndex = 0) {
        state.drawPickerOpen = false;
        state.indicator = deckPayload.indicator;
        state.okeySpec = deckPayload.okeySpec;
        state.pool = deckPayload.pool.map((t) => ({ ...t }));
        state.discardStack = [];
        state.rack = Array(RACK_SIZE).fill(null);
        state.selectedSlot = null;
        state.currentTurn = starterIndex;
        state.phase = "draft";
        state.targetDraftCount = state.myIndex === starterIndex ? 15 : 14;
        setText("roundValidationMsg", "");
        renderAll();
    }

    function startDraftRound(starterIndex = 0) {
        applySharedRound(createDeckNoFake(), starterIndex);
    }

    function placeScatteredInRack(tile) {
        const free = state.rack.map((v, i) => (v === null ? i : -1)).filter((i) => i !== -1);
        if (!free.length) return;
        state.rack[free[Math.floor(Math.random() * free.length)]] = tile;
    }

    function getHandTiles() {
        return state.rack.map((tile, slotIndex) => ({ tile, slotIndex })).filter((x) => x.tile);
    }

    function validateWinHand() {
        const tiles = getHandTiles().map((x) => x.tile);
        if (tiles.length < 14) {
            return { ok: false, errors: ["أحجارك غير مكتملة لإنهاء الجولة"] };
        }

        const jokers = tiles.filter((t) => t.isOkey);
        const normals = tiles.filter((t) => !t.isOkey);
        const usedNormal = new Array(normals.length).fill(false);
        let jokerBudget = jokers.length;

        const groups = [];

        // 1) استخراج الرباعيات (نفس الرقم بألوان مختلفة، مع دعم الجوكر)
        const byNum = new Map();
        normals.forEach((t, idx) => {
            if (!byNum.has(t.number)) byNum.set(t.number, []);
            byNum.get(t.number).push(idx);
        });

        for (const [, idxs] of byNum.entries()) {
            const seenColors = new Set();
            const chosen = [];
            for (const idx of idxs) {
                const c = normals[idx].color;
                if (!seenColors.has(c)) {
                    seenColors.add(c);
                    chosen.push(idx);
                    if (chosen.length === 4) break;
                }
            }
            if (chosen.length === 4) {
                chosen.forEach((i) => { usedNormal[i] = true; });
                groups.push({ type: "quad", size: 4 });
            } else if (chosen.length === 3 && jokerBudget >= 1) {
                chosen.forEach((i) => { usedNormal[i] = true; });
                jokerBudget -= 1;
                groups.push({ type: "quad", size: 4 });
            }
        }

        // 2) استخراج المتتاليات (نفس اللون وأرقام متتالية، 3 أو 4 أحجار + جوكر)
        const byColor = new Map();
        normals.forEach((t, idx) => {
            if (usedNormal[idx]) return;
            if (!byColor.has(t.color)) byColor.set(t.color, []);
            byColor.get(t.color).push(idx);
        });

        for (const [, idxs] of byColor.entries()) {
            const sorted = idxs
                .map((idx) => ({ idx, num: normals[idx].number }))
                .sort((a, b) => a.num - b.num);

            let run = [];
            for (const item of sorted) {
                if (!run.length) {
                    run.push(item);
                    continue;
                }
                const prev = run[run.length - 1];
                const gap = item.num - prev.num - 1;
                if (gap === 0) {
                    run.push(item);
                } else if (gap > 0 && gap <= jokerBudget && run.length + 1 + gap <= 4) {
                    jokerBudget -= gap;
                    run.push(item);
                } else {
                    if (run.length >= 3) {
                        run.forEach((r) => { usedNormal[r.idx] = true; });
                        groups.push({ type: "run", size: run.length });
                    }
                    run = [item];
                }
            }
            if (run.length >= 3) {
                run.forEach((r) => { usedNormal[r.idx] = true; });
                groups.push({ type: "run", size: run.length });
            }
        }

        const runsCount = groups.filter((g) => g.type === "run").length;
        const quadsCount = groups.filter((g) => g.type === "quad" && g.size === 4).length;
        const validGroupsCount = groups.filter((g) => g.size === 3 || g.size === 4).length;

        const extraGroupsCount = Math.max(
            0,
            validGroupsCount - Math.min(1, runsCount) - Math.min(2, quadsCount)
        );

        const errors = [];
        if (runsCount < 1) errors.push("أنت ما جبت 1 متتالي على الأقل");
        if (quadsCount < 2) errors.push(`ناقصك مجموعات 4 أحجار (${quadsCount}/2)`);
        if (extraGroupsCount < 2) errors.push(`ناقصك مجموعات اختيارية 3 أو 4 أحجار (${extraGroupsCount}/2)`);

        return { ok: errors.length === 0, errors };
    }

    function findJokerOnFloor() {
        const topDiscard = state.discardStack[state.discardStack.length - 1];
        if (topDiscard?.tile?.isOkey) {
            return { source: "discard", tile: topDiscard.tile };
        }
        const poolJokerIdx = state.pool.findIndex((t) => t.isOkey);
        if (poolJokerIdx !== -1) {
            return { source: "pool", index: poolJokerIdx, tile: state.pool[poolJokerIdx] };
        }
        return null;
    }

    async function grabJokerFromFloor() {
        const found = findJokerOnFloor();
        if (!found) return setText("roundValidationMsg", "لا يوجد جوكر ظاهر على الأرض حالياً.");

        let jokerTile = null;
        if (found.source === "discard") {
            jokerTile = state.discardStack.pop().tile;
        } else {
            jokerTile = state.pool.splice(found.index, 1)[0];
        }

        placeScatteredInRack(jokerTile);
        if (state.phase === "draw" && isMyTurn()) state.phase = "discard";
        state.drawPickerOpen = false;
        playWoodSound(280, 0.08);
        setText("roundValidationMsg", "تم سحب الجوكر من الأرض إلى مسطرتك.");
        if (state.hub && state.matchId) {
            await state.hub.invoke("BroadcastTileAction", state.matchId, {
                type: found.source === "discard" ? "TAKE_DISCARD" : "DRAW_POOL",
                fromIndex: state.myIndex,
                tileId: jokerTile.id,
                pitch: 280
            }).catch(() => { });
        }
        renderAll();
    }

    function arrangeWinningHand() {
        const okeyColor = state.okeySpec?.color || "red";
        const okeyNum = state.okeySpec?.number || 1;
        const mk = (id, color, number, isOkey = false) => ({ id, color, number, isOkey });

        // الصف الأول (14 خانة): متتالي (4) + رباعية 7 (4) + رباعية 9 (4) + فراغ/متتالي
        // الصف الثاني (14 خانة): اختياري 1 (3) + اختياري 2 (3) + جوكران (2)
        const row0Tiles = [
            mk(9001, "red", 3), mk(9002, "red", 4), mk(9003, "red", 5), mk(9004, "red", 6),
            mk(9005, "red", 7), mk(9006, "blue", 7), mk(9007, "black", 7), mk(9008, "yellow", 7),
            mk(9009, "red", 9), mk(9010, "blue", 9), mk(9011, "black", 9), mk(9012, "yellow", 9)
        ];
        const row1Tiles = [
            mk(9013, "blue", 2), mk(9014, "blue", 3), mk(9015, "blue", 4),
            mk(9016, "black", 10), mk(9017, "black", 11), mk(9018, "black", 12),
            mk(9019, okeyColor, okeyNum, true), mk(9020, okeyColor, okeyNum, true)
        ];

        state.rack = Array(RACK_SIZE).fill(null);
        row0Tiles.forEach((t, i) => { state.rack[i] = t; });
        row1Tiles.forEach((t, i) => { state.rack[14 + i] = t; });
        state.phase = "discard";
        state.selectedSlot = null;
        playWoodSound(310, 0.09);
        setText("roundValidationMsg", "تم ترتيب يدك بشروط الفوز الكاملة؛ يمكنك الآن الضغط على إنهاء الجولة.");
        renderAll();
    }

    function renderJokerButton() {
        const btn = $("adminGrabJokerBtn");
        if (!btn) return;
        const hasJoker = Boolean(findJokerOnFloor());
        btn.disabled = !hasJoker;
        btn.title = hasJoker ? "سحب الجوكر الظاهر على الأرض" : "لا يوجد جوكر ظاهر على الأرض حالياً";
    }

    async function pickFromScatteredPool(tileId) {
        const idx = state.pool.findIndex((t) => t.id === tileId);
        if (idx === -1) return;

        if (state.phase === "draft") {
            const picked = state.rack.filter(Boolean).length;
            if (picked >= state.targetDraftCount) return;
            const [tile] = state.pool.splice(idx, 1);
            placeScatteredInRack(tile);
            if (state.players[state.myIndex]) state.players[state.myIndex].tileCount = state.rack.filter(Boolean).length;
            playWoodSound(250, 0.05);
            if (state.hub && state.matchId) {
                await state.hub.invoke("BroadcastTileAction", state.matchId, { type: "PICK_POOL", fromIndex: state.myIndex, tileId, pitch: 250 }).catch(() => { });
            }
            if (state.rack.filter(Boolean).length >= state.targetDraftCount) {
                state.phase = state.targetDraftCount === 15 ? "discard" : "draw";
            }
            renderAll();
            return;
        }

        if (isMyTurn() && state.phase === "draw" && state.drawPickerOpen) {
            const [tile] = state.pool.splice(idx, 1);
            placeScatteredInRack(tile);
            state.phase = "discard";
            state.drawPickerOpen = false;
            if (state.players[state.myIndex]) state.players[state.myIndex].tileCount += 1;
            playWoodSound(220, 0.07);
            if (state.hub && state.matchId) {
                await state.hub.invoke("BroadcastTileAction", state.matchId, { type: "DRAW_POOL", fromIndex: state.myIndex, tileId, pitch: 220 }).catch(() => { });
            }
            renderAll();
        }
    }

    function openDrawFromPool() {
        if (!isMyTurn() || state.phase !== "draw" || !state.pool.length) return;
        state.drawPickerOpen = true;
        playWoodSound(210, 0.05);
        renderDraftPool();
        renderTurnStatus();
    }

    async function takeFromNeighbor() {
        if (!isMyTurn() || state.phase !== "draw") return;
        if (!canTakeTopDiscard()) return alert("ما تقدر تاخذ؛ إما حجر محجوب أو ليس دورك.");
        placeScatteredInRack(state.discardStack.pop().tile);
        state.phase = "discard";
        state.drawPickerOpen = false;
        if (state.players[state.myIndex]) state.players[state.myIndex].tileCount += 1;
        playWoodSound(235, 0.07);
        if (state.hub && state.matchId) {
            await state.hub.invoke("BroadcastTileAction", state.matchId, { type: "TAKE_DISCARD", fromIndex: state.myIndex, pitch: 235 }).catch(() => { });
        }
        renderAll();
    }

    async function discardTile(slotIndex) {
        if (!isMyTurn() || state.phase !== "discard") return;
        const tile = state.rack[slotIndex];
        if (!tile) return;
        state.discardStack.forEach((d) => { d.covered = true; d.canBeTakenBy = null; });
        const nextIdx = getNextRecipient(state.myIndex);
        state.discardStack.push({ tile, fromIndex: state.myIndex, covered: false, canBeTakenBy: nextIdx });
        state.rack[slotIndex] = null;
        state.selectedSlot = null;
        state.currentTurn = nextIdx;
        state.phase = "draw";
        state.drawPickerOpen = false;
        if (state.players[state.myIndex]) {
            state.players[state.myIndex].tileCount = Math.max(0, state.players[state.myIndex].tileCount - 1);
        }
        playWoodSound(165, 0.09);
        if (state.hub && state.matchId) {
            await state.hub.invoke("BroadcastTileAction", state.matchId, { type: "DISCARD", fromIndex: state.myIndex, tile, pitch: 165 }).catch(() => { });
        }
        renderAll();
    }

    function renderAll() {
        setText("displayUserName", state.user || "لاعب");
        const me = state.players[state.myIndex];
        setText("myDisplayName", `${me?.name || state.user || "أنت"} (${me?.score ?? 20})`);
        setText("deckCount", String(state.pool.length));
        renderPlayersStrip();
        renderIndicatorAndDiscard();
        renderJokerButton();
        renderDraftPool();
        renderRack();
        renderTurnStatus();
    }

    function renderPlayersStrip() {
        const strip = $("playersStrip");
        if (!strip) return;
        strip.innerHTML = "";
        state.players.forEach((p, idx) => {
            const el = document.createElement("span");
            el.className = `player-chip ${idx === state.currentTurn ? "active" : ""}`;
            el.textContent = `${p.name} (${p.score})`;
            strip.appendChild(el);
        });
    }

    function renderIndicatorAndDiscard() {
        const ind = $("indicatorTile");
        if (ind) {
            ind.innerHTML = "";
            if (state.indicator) ind.appendChild(createTileElement(state.indicator));
        }
        const dis = $("lastDiscardedTile");
        const lbl = $("discardLabel");
        if (!dis || !lbl) return;
        dis.innerHTML = "";
        const top = state.discardStack[state.discardStack.length - 1];
        if (!top) { lbl.textContent = "الرمي"; return; }
        dis.appendChild(createTileElement(top.tile));
        lbl.textContent = top.covered ? "مغطّى" : (state.players.length === 2 ? "متبادل" : "لليمين");
    }

    function renderDraftPool() {
        const sec = $("draftPoolSection");
        const poolEl = $("scatteredPool");
        const counter = $("draftCounter");
        if (!sec || !poolEl || !counter) return;

        const showPool = state.phase === "draft" || (isMyTurn() && state.phase === "draw" && state.drawPickerOpen);
        if (!showPool) { sec.classList.add("hidden"); return; }

        sec.classList.remove("hidden");
        const picked = state.rack.filter(Boolean).length;
        counter.textContent = state.phase === "draft"
            ? `اختر أحجارك المقلوبة (${picked} / ${state.targetDraftCount})`
            : "اختر حجراً مقلوباً من الأحجار المتبعثرة";

        poolEl.innerHTML = "";
        state.pool.forEach((tile) => {
            const back = document.createElement("div");
            back.className = "tile-back";
            back.style.position = "absolute";
            back.style.left = `${tile.scatterX}%`;
            back.style.top = `${tile.scatterY}%`;
            back.style.transform = `rotate(${tile.rot}deg)`;
            back.style.cursor = "pointer";
            back.addEventListener("click", () => pickFromScatteredPool(tile.id));
            poolEl.appendChild(back);
        });
    }

    function renderRack() {
        const r0 = $("rackRow0");
        const r1 = $("rackRow1");
        if (!r0 || !r1) return;
        r0.innerHTML = ""; r1.innerHTML = "";
        for (let i = 0; i < RACK_SIZE; i++) {
            const slot = document.createElement("div");
            slot.className = "rack-slot";
            slot.addEventListener("dragover", (e) => e.preventDefault());
            slot.addEventListener("drop", (e) => {
                e.preventDefault();
                const from = state.draggedSlot ?? Number(e.dataTransfer?.getData("text/plain"));
                if (Number.isNaN(from) || from === i || from < 0 || from >= RACK_SIZE) return;
                [state.rack[i], state.rack[from]] = [state.rack[from], state.rack[i]];
                state.selectedSlot = null; state.draggedSlot = null;
                playWoodSound(260, 0.05);
                renderRack();
            });
            const tile = state.rack[i];
            if (tile) {
                const el = createTileElement(tile, { draggable: true, slotIndex: i });
                if (state.selectedSlot === i) el.classList.add("selected");
                slot.appendChild(el);
            }
            if (i < 14) r0.appendChild(slot); else r1.appendChild(slot);
        }
    }

    function renderTurnStatus() {
        const el = $("turnStatus");
        if (!el) return;
        if (state.phase === "draft") el.textContent = `اختر ${state.targetDraftCount} حجراً مقلوباً`;
        else if (!isMyTurn()) el.textContent = `دور ${state.players[state.currentTurn]?.name || "الخصم"}`;
        else if (state.phase === "draw") el.textContent = state.drawPickerOpen ? "اختر حجراً من المتبعثرة" : "دورك: خذ من خويك أو من قدام";
        else el.textContent = "دورك: اقط حجراً";
    }

    document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

    on("openAddFriendBtn", "click", () => {
        $("addFriendBox")?.classList.remove("hidden");
        $("addFriendInput")?.focus();
    });

    on("confirmAddFriendBtn", "click", async () => {
        const input = $("addFriendInput");
        const name = (input?.value || "").trim();
        if (!name) return;
        if (state.hub) {
            await state.hub.invoke("SearchAndAddFriend", name).catch(() => { });
        } else {
            if (!state.friends.includes(name)) {
                state.friends.push(name);
                persistProfile();
                renderFriends();
                renderSeatSelects();
            }
            setText("friendFeedback", `تمت إضافة ${name}`);
        }
        if (input) input.value = "";
    });

    on("sendChatBtn", "click", async () => {
        const input = $("chatInput");
        const text = (input?.value || "").trim();
        if (!text) return;
        state.messages.push({ from: state.user, text });
        persistProfile();
        renderMessages();
        if (state.hub) {
            for (const f of state.friends) await state.hub.invoke("SendChat", state.user, f, text).catch(() => { });
        }
        if (input) input.value = "";
    });

    on("playerCountSelect", "change", (e) => {
        const val = Number(e.target?.value) || 4;
        state.playerCount = [2, 3, 4].includes(val) ? val : 4;
        persistProfile();
        updateSeatVisibility();
        renderSeatSelects();
    });

    const buildParticipants = () => {
        const maxExtra = Math.max(0, (Number(state.playerCount) || 4) - 1);
        return [state.user, ...state.seats.slice(0, maxExtra).filter(Boolean)];
    };

    async function inviteAndStartImmediate() {
        const participants = buildParticipants();
        const invited = participants.slice(1);
        const matchId = `match_${Date.now()}`;
        const deck = createDeckNoFake();

        if (state.hub) {
            for (const f of invited) {
                await state.hub.invoke("SendInvite", state.user, f, participants, matchId).catch(() => { });
            }
            await state.hub.invoke("StartDirectMatch", matchId, participants, deck).catch(() => { });
        }
        beginGameImmediate(participants, matchId, deck);
    }

    on("inviteAndContinueBtn", "click", inviteAndStartImmediate);
    on("enterTableBtn", "click", () => {
        beginGameImmediate(buildParticipants());
    });

    on("soundToggle", "change", (e) => {
        state.soundEnabled = Boolean(e.target?.checked);
        syncSettingsInputs();
        persistProfile();
    });

    on("saveSettingsBtn", "click", async () => {
        const newName = ($("settingsUsername")?.value || "").trim();
        const newEmail = ($("settingsEmail")?.value || "").trim();
        const sound = Boolean($("settingsSoundToggle")?.checked);
        if (!newName) return setText("settingsFeedback", "اكتب اسم اللاعب.");

        state.user = newName;
        state.email = newEmail;
        state.soundEnabled = sound;
        persistProfile();
        renderSeatSelects();
        renderAll();

        if (state.hub) {
            await state.hub.invoke("RegisterUser", state.user).catch(() => { });
        }
        setText("settingsFeedback", newEmail ? "تم حفظ الاسم وربط البريد الإلكتروني." : "تم حفظ الاسم.");
    });

    on("resetProfileBtn", "click", () => {
        try { localStorage.removeItem(PROFILE_KEY); } catch (_) { }
        location.reload();
    });

    on("drawPile", "click", openDrawFromPool);
    on("discardPile", "click", () => {
        if (state.phase === "draw") takeFromNeighbor();
        else if (state.phase === "discard" && state.selectedSlot !== null) discardTile(state.selectedSlot);
    });

    on("finishRoundBtn", "click", () => {
        const check = validateWinHand();
        if (!check.ok) {
            const msg = check.errors.join(" — ");
            setText("roundValidationMsg", msg);
            alert(msg);
            return;
        }
        setText("roundValidationMsg", "");
        declareRoundWin("OKEY");
    });

    on("resultBackBtn", "click", () => {
        $("resultModal")?.classList.add("hidden");
        switchTab("friendsTab");
    });

    function openAdminAuth() {
        const inp = $("adminCodeInput");
        if (inp) inp.value = "";
        $("adminAuthModal")?.classList.remove("hidden");
        inp?.focus();
    }

    on("userNameAdminBtn", "click", openAdminAuth);
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.shiftKey && String(e.key || "").toLowerCase() === "a") openAdminAuth();
    });
    let pressTimer = null;
    on("headerBrandLogo", "pointerdown", () => { pressTimer = setTimeout(openAdminAuth, 700); });
    ["pointerup", "pointerleave"].forEach((ev) => on("headerBrandLogo", ev, () => clearTimeout(pressTimer)));

    on("adminCancelBtn", "click", () => $("adminAuthModal")?.classList.add("hidden"));
    on("adminSubmitBtn", "click", () => {
        if (($("adminCodeInput")?.value || "").trim() === ADMIN_SECRET) {
            $("adminAuthModal")?.classList.add("hidden");
            renderJokerButton();
            $("adminPanelModal")?.classList.remove("hidden");
        } else alert("الرقم السري غير صحيح");
    });
    on("adminCloseBtn", "click", () => $("adminPanelModal")?.classList.add("hidden"));

    on("adminAnnounceBtn", "click", async () => {
        $("adminPanelModal")?.classList.add("hidden");
        if (state.hub) {
            for (const f of state.friends) {
                await state.hub.invoke("SendChat", "ADMIN", f, `إعلان: ${state.user} أعلن الجولة!`).catch(() => { });
            }
        }
        await declareRoundWin("ADMIN");
    });

    on("adminTwoJokersBtn", "click", () => {
        const okeyColor = state.okeySpec?.color || "red";
        const okeyNum = state.okeySpec?.number || 1;
        placeScatteredInRack({ id: Date.now() + 1, color: okeyColor, number: okeyNum, isOkey: true });
        placeScatteredInRack({ id: Date.now() + 2, color: okeyColor, number: okeyNum, isOkey: true });
        playWoodSound(330, 0.08);
        setText("roundValidationMsg", "تمت إضافة جوكرين (2 صح) إلى مسطرتك.");
        $("adminPanelModal")?.classList.add("hidden");
        renderAll();
    });

    on("adminGrabJokerBtn", "click", async () => {
        await grabJokerFromFloor();
        $("adminPanelModal")?.classList.add("hidden");
    });

    on("adminArrangeWinBtn", "click", () => {
        arrangeWinningHand();
        $("adminPanelModal")?.classList.add("hidden");
    });

    on("adminReshuffleBtn", "click", () => {
        startDraftRound(state.myIndex);
        $("adminPanelModal")?.classList.add("hidden");
    });

    on("adminGive15Btn", "click", () => {
        if (state.pool.length) {
            placeScatteredInRack(state.pool.pop());
            state.phase = "discard";
            renderAll();
        }
    });

    window.addEventListener("resize", applyDeviceLayout);
    window.addEventListener("orientationchange", applyDeviceLayout);

    applyDeviceLayout();
    updateSeatVisibility();
    syncSettingsInputs();
    renderFriends();
    renderInvites();
    renderMessages();
    renderSeatSelects();
    beginGameImmediate([state.user]);
    switchTab("friendsTab");
    connectHub();
})();