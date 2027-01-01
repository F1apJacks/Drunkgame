/**
 * NOMI-CARD BATTLE - Tabletop TCG UI & Real-Time WebSocket Controller
 * - Authentic parchment & gold-bordered TCG cards (with 3D hover tilt & foil sheen)
 * - Fanned playing-card hand held at the bottom of the screen (tap to lift, swipe-up or button to slam!)
 */

const state = {
  ws: null,
  playerId: null,
  roomCode: null,
  joinUrl: "",
  room: null,
  quickSoloPending: false,

  // Card Forge state
  currentImgEl: null,
  currentAnalysis: null,
  privacyFilter: "pixel",
  previewCardDraft: null,

  // Battle state
  selectedCardId: null,
  selectedTargetId: null,
  animatingRound: false,
};

const RARITY_LABELS = {
  R: "RARE",
  SR: "SUPER RARE",
  SSR: "ULTRA",
  UR: "LEGENDARY",
};

const ELEMENT_COLORS = {
  fire: "#8e2b2b",
  cool: "#2b4c6f",
  spark: "#b06c18",
  heal: "#2f5d46",
  night: "#563570",
  light: "#a64b6f",
};

const $ = (id) => document.getElementById(id);

function showToast(msg, isError = false) {
  const el = document.createElement("div");
  el.className = `toast ${isError ? "error" : ""}`;
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function showScreen(name) {
  ["home", "lobby", "battle"].forEach((s) => {
    $(`screen-${s}`).classList.toggle("active", s === name);
  });
  document.body.classList.toggle("in-battle", name === "battle");
}

// Keep a fast lookup of cards currently visible for 🔍 detail modal inspection
const cardRegistry = new Map();

function registerCard(card) {
  if (card && card.id) cardRegistry.set(card.id, card);
}

/**
 * Render crisp, compact Mini Card for hand & battlefield slots (zero text overflow!).
 * Tap 🔍 to open the full detailed Alchemy Card modal anytime.
 */
function renderMiniCardHtml(card, opts = {}) {
  const { cooldown = 0 } = opts;
  registerCard(card);
  const accent = ELEMENT_COLORS[card.element] || "#8e2b2b";
  const elIcon = (card.elementLabel || "⚡").slice(0, 2);
  const artHtml = card.imageData
    ? `<img src="${card.imageData}" alt="${escapeHtml(card.name)}" />`
    : `<span>${escapeHtml(elIcon)}</span>`;
  const shortAb =
    card.abilityShort ||
    window.ABILITY_CATALOG?.[card.abilityId]?.short ||
    (card.abilityName || "").slice(0, 5);

  const drunkVal = card.drunk ?? card.chaos ?? 5;
  const defVal = card.defense ?? 5;
  const isBero = drunkVal >= 8;

  return `
    <div class="mini-card rarity-${escapeHtml(card.rarity || "R")}" style="--card-accent:${escapeHtml(accent)}">
      ${cooldown > 0 ? `<div class="cd-overlay">休${cooldown}</div>` : ""}
      <div class="mini-card-inner">
        <div class="mini-card-head">
          <span class="mini-chaos ${isBero ? "is-berobero" : ""}" title="酔いどれ（8以上でベロベロ）">${drunkVal}</span>
          <span class="mini-name">${escapeHtml(card.name)}</span>
        </div>
        <div class="mini-art">
          ${artHtml}
          <button class="mini-inspect-btn" type="button" data-inspect-id="${escapeHtml(card.id)}" title="詳細を見る">🔍</button>
          <span class="mini-art-tag">${escapeHtml(shortAb)}</span>
        </div>
        <div class="mini-card-foot">
          <span class="mini-stat atk" title="パワー">⚔${card.power}</span>
          <span class="mini-stat def" title="硬さ">🛡${defVal}</span>
          <span class="mini-stat spd" title="スピード">⚡${card.speed}</span>
        </div>
      </div>
    </div>
  `;
}

function openCardInspect(cardId) {
  const card = cardRegistry.get(cardId);
  if (!card) return;
  $("inspect-card-host").innerHTML = renderCardHtml(card);
  $("card-inspect-modal").classList.remove("hidden");
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render an authentic parchment & metallic-framed TCG card (2.5:3.5 aspect ratio).
 */
function renderCardHtml(card, opts = {}) {
  const { showDelete = false, cooldown = 0, compact = false } = opts;
  const accent = ELEMENT_COLORS[card.element] || "#8e2b2b";
  const elIcon = (card.elementLabel || "⚡").slice(0, 2);
  const rarityWord = RARITY_LABELS[card.rarity] || card.rarity || "RARE";
  const artHtml = card.imageData
    ? `<img src="${card.imageData}" alt="${escapeHtml(card.name)}" />`
    : `<span>${escapeHtml(elIcon)}</span>`;
  const subtype = `${card.title || "【宴会】"} ${card.elementLabel || ""}`.trim();

  const drunkVal = card.drunk ?? card.chaos ?? 5;
  const defVal = card.defense ?? 5;
  const isBero = drunkVal >= 8;

  return `
    <div class="tcg-card rarity-${escapeHtml(card.rarity || "R")}" style="--card-accent:${escapeHtml(accent)}">
      <div class="tcg-foil"></div>
      ${showDelete ? `<button class="card-del-btn" data-del-card="${escapeHtml(card.id)}" title="削除">✕</button>` : ""}
      ${cooldown > 0 ? `<div class="cd-overlay">休憩中 (${cooldown})</div>` : ""}
      <div class="tcg-inner">
        <div class="tcg-header">
          <div class="chaos-diamond ${isBero ? "is-berobero" : ""}" title="酔いどれ（8以上でベロベロ）"><span>${drunkVal}</span></div>
          <div class="tcg-title-bar">
            <span class="tcg-name">${escapeHtml(card.name)}</span>
            <span class="tcg-el-icon">${escapeHtml(elIcon)}</span>
          </div>
        </div>
        <div class="tcg-art-frame">${artHtml}</div>
        <div class="tcg-type-bar">
          <span class="tcg-subtype">${escapeHtml(subtype)}${isBero ? " 🍺ベロ" : ""}</span>
          <span class="tcg-rarity-label">${escapeHtml(rarityWord)}</span>
        </div>
        <div class="tcg-text-box">
          <div class="tcg-ability-name">【${escapeHtml(card.abilityName)}】</div>
          <div class="tcg-ability-desc">${escapeHtml(card.abilityDesc)}</div>
          ${!compact && card.flavor ? `<div class="tcg-ornament-line"><span>◇</span></div><div class="tcg-flavor">「${escapeHtml(card.flavor)}」</div>` : ""}
        </div>
        <div class="tcg-footer">
          <div class="tcg-credit">${card.creatorName ? `作：${escapeHtml(card.creatorName)}` : "NOMI-TCG"}</div>
          <div class="tcg-shields">
            <div class="stat-shield atk" title="パワー"><small>ATK</small><strong>${card.power}</strong></div>
            <div class="stat-shield def" title="硬さ"><small>DEF</small><strong>${defVal}</strong></div>
            <div class="stat-shield spd" title="スピード"><small>SPD</small><strong>${card.speed}</strong></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ---------- WebSocket Connection ---------- */

function connectWs(onOpenAction) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    if (onOpenAction) onOpenAction();
    return;
  }

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  state.ws = ws;

  $("conn-badge").textContent = "接続中…";
  $("conn-badge").className = "pill pill-gold";

  ws.onopen = () => {
    $("conn-badge").textContent = "着席中";
    $("conn-badge").className = "pill pill-ok";
    if (onOpenAction) onOpenAction();
  };

  ws.onclose = () => {
    $("conn-badge").textContent = "切断";
    $("conn-badge").className = "pill pill-muted";
    state.ws = null;
  };

  ws.onerror = () => {
    showToast("サーバーとの接続に失敗しました", true);
  };

  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (_e) {
      return;
    }
    handleServerMessage(msg);
  };
}

function sendWs(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    showToast("サーバーに再接続しています…", true);
    return;
  }
  state.ws.send(JSON.stringify(payload));
}

function handleServerMessage(msg) {
  if (msg.type === "error") {
    showToast(msg.message || "エラーが発生しました", true);
    return;
  }

  if (msg.type === "joined") {
    state.playerId = msg.playerId;
    state.roomCode = msg.roomCode;
    state.joinUrl = msg.joinUrl;
    state.room = msg.state;
    $("lobby-room-code").textContent = msg.roomCode;
    $("lobby-join-url").textContent = msg.joinUrl;
    window.renderLobbyQr($("lobby-qr-box"), msg.joinUrl);
    showScreen("lobby");
    renderLobby();

    // Check server AI mode once & warm up TF.js silently in background (never blocks card creation!)
    window.cardEngine.initMode();
    window.onDeviceAnalyzer.ensureOnDeviceModel((statusText) => {
      $("ai-status-badge").textContent = statusText;
    });

    if (state.quickSoloPending) {
      state.quickSoloPending = false;
      sendWs({ type: "add_bot" });
      sendWs({ type: "add_bot" });
      showToast("🤖 CPU2体を着席させました！写真をまとめて選んで即バトル！");
    }
    return;
  }

  if (msg.type === "state") {
    state.room = msg.state;
    if (state.room.phase === "lobby") {
      $("result-modal").classList.add("hidden");
      showScreen("lobby");
      renderLobby();
    } else if (state.room.phase === "battle" && !state.animatingRound) {
      showScreen("battle");
      renderBattle();
    }
    return;
  }

  if (msg.type === "battle_started") {
    state.room = msg.state;
    state.selectedCardId = null;
    state.selectedTargetId = null;
    $("result-modal").classList.add("hidden");
    $("battle-log-drawer").classList.add("hidden");
    $("battle-log").innerHTML = `<div class="log-entry">🎲 みんなのカードをシャッフル配布！全員 HP 20 で開戦！</div>`;
    $("stage-banner").textContent = "手札から選ぼう";
    showScreen("battle");
    renderBattle();
    return;
  }

  if (msg.type === "round_resolved") {
    playRoundResolution(msg);
    return;
  }

  if (msg.type === "reaction") {
    spawnFloatingReaction(msg.emoji, msg.fromName);
  }
}

/* ---------- Card Alchemy Forge (Instant Batch & Optional Detail Mode) ---------- */

function isDetailMode() {
  return Boolean($("chk-detail-mode")?.checked);
}

/**
 * Super-fast batch card creation from multiple File objects or DataURLs.
 * Runs completely on-device without blocking on TF.js CDN downloads and sends
 * all cards in ONE single WebSocket packet (add_cards).
 */
async function forgeBatchItems(items, fromFiles = true) {
  const list = Array.from(items || []).slice(0, 30);
  if (list.length === 0) return;

  const t0 = performance.now();
  const prog = $("batch-progress");
  const progText = $("batch-progress-text");
  const progFill = $("batch-progress-fill");
  prog.classList.remove("hidden");
  progText.textContent = `⚡ ${list.length}枚を一括錬成中… (0 / ${list.length})`;
  progFill.style.width = "6%";

  const builtCards = [];
  for (let i = 0; i < list.length; i++) {
    try {
      const img = fromFiles
        ? await window.onDeviceAnalyzer.loadImageFromFile(list[i])
        : await window.onDeviceAnalyzer.loadImageElement(list[i]);
      const analysis = await window.onDeviceAnalyzer.analyze(img);
      const filteredUrl = window.onDeviceAnalyzer.renderFilteredCardImage(
        img,
        state.privacyFilter
      );
      const card = await window.cardEngine.generateCard(
        analysis,
        filteredUrl,
        state.privacyFilter,
        ""
      );
      builtCards.push(card);
    } catch (_err) {
      // Skip unreadable file without aborting the rest of the batch
    }

    const done = i + 1;
    progText.textContent = `⚡ ${list.length}枚を一括錬成中… (${done} / ${list.length})`;
    progFill.style.width = `${Math.round((done / list.length) * 100)}%`;
    // Yield 1 frame every 4 images so progress bar stays buttery smooth on phones
    if (done % 4 === 0) await sleep(0);
  }

  prog.classList.add("hidden");

  if (builtCards.length > 0) {
    sendWs({ type: "add_cards", cards: builtCards });
    const sec = ((performance.now() - t0) / 1000).toFixed(2);
    if (builtCards.length === 1) {
      const c = builtCards[0];
      showToast(`⚡ ${RARITY_LABELS[c.rarity] || c.rarity}「${c.name}」を即追加！（${sec}秒）`);
    } else {
      showToast(`⚡ ${builtCards.length}枚を一気にカード化して追加！（${sec}秒）`);
    }
  } else {
    showToast("画像の読み込みに失敗しました", true);
  }
}

async function loadImageIntoForge(srcOrFile, isFile = false) {
  try {
    const img = isFile
      ? await window.onDeviceAnalyzer.loadImageFromFile(srcOrFile)
      : await window.onDeviceAnalyzer.loadImageElement(srcOrFile);
    state.currentImgEl = img;
    $("forge-editor").classList.remove("hidden");

    const analysis = await window.onDeviceAnalyzer.analyze(img, (statusText) => {
      $("ai-status-badge").textContent = statusText;
    });
    state.currentAnalysis = analysis;

    $("analysis-tags").innerHTML = analysis.tags
      .map((t) => `<span class="tag-badge">#${escapeHtml(t)}</span>`)
      .join("");
    $("analysis-meters").innerHTML = `色味：<strong>${escapeHtml(analysis.colorName)}</strong>（${escapeHtml(analysis.vibe)}）`;

    await refreshLiveCardPreview();
  } catch (err) {
    showToast(err.message || "画像の解析に失敗しました", true);
  }
}

async function refreshLiveCardPreview() {
  if (!state.currentImgEl || !state.currentAnalysis) return;
  const filteredUrl = window.onDeviceAnalyzer.renderFilteredCardImage(
    state.currentImgEl,
    state.privacyFilter
  );
  const hint = $("input-card-hint").value;
  const me = getMe();
  const draft = await window.cardEngine.generateCard(
    state.currentAnalysis,
    filteredUrl,
    state.privacyFilter,
    hint
  );
  draft.creatorName = me ? me.name : "あなた";
  state.previewCardDraft = draft;

  const stage = $("live-card-stage");
  stage.innerHTML = renderCardHtml(draft);
  attach3DTilt(stage.querySelector(".tcg-card"));
}

function attach3DTilt(cardEl) {
  if (!cardEl) return;
  cardEl.addEventListener("pointermove", (e) => {
    const rect = cardEl.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    cardEl.style.transform = `rotateY(${px * 18}deg) rotateX(${-py * 18}deg) scale(1.02)`;
  });
  cardEl.addEventListener("pointerleave", () => {
    cardEl.style.transform = "";
  });
}

async function handleAddCardToPool() {
  if (!state.currentImgEl || !state.currentAnalysis) {
    showToast("先に画像を選んでください！", true);
    return;
  }
  const btn = $("btn-generate-card");
  btn.disabled = true;
  btn.textContent = "✦ 錬成中…";
  try {
    const filteredUrl = window.onDeviceAnalyzer.renderFilteredCardImage(
      state.currentImgEl,
      state.privacyFilter
    );
    const hint = $("input-card-hint").value.trim();
    let card = state.previewCardDraft;
    if (!card || hint) {
      card = await window.cardEngine.generateCard(
        state.currentAnalysis,
        filteredUrl,
        state.privacyFilter,
        hint
      );
    } else {
      card.imageData = filteredUrl;
    }
    sendWs({ type: "add_card", card });
    $("input-card-hint").value = "";
    showToast(`✦ ${RARITY_LABELS[card.rarity] || card.rarity}「${card.name}」をプールに追加！`);
    // Roll fresh stats preview for next possible card
    await refreshLiveCardPreview();
  } finally {
    btn.disabled = false;
    btn.textContent = "✦ プールに追加！";
  }
}

/* ---------- Lobby Rendering ---------- */

function getMe() {
  if (!state.room || !state.playerId) return null;
  return state.room.players.find((p) => p.id === state.playerId) || null;
}

function renderLobby() {
  if (!state.room) return;
  const me = getMe();
  const isHost = state.room.hostId === state.playerId;

  const pool = state.room.cardPool || [];
  const myCreated = me ? me.createdCount : 0;
  $("my-card-count").textContent = `自分 ${myCreated}枚`;
  $("pool-total-pill").textContent = `合計 ${pool.length}枚`;
  $("player-count-pill").textContent = `${state.room.players.length} / 12`;

  if (pool.length === 0) {
    $("my-deck-grid").innerHTML = `<div class="empty-hint">まだカードがありません。好きな写真をどんどん錬成しよう！</div>`;
  } else {
    $("my-deck-grid").innerHTML = [...pool]
      .reverse()
      .map((c) =>
        renderCardHtml(c, {
          showDelete: c.creatorId === state.playerId || isHost,
          compact: true,
        })
      )
      .join("");
  }

  $("lobby-players-list").innerHTML = state.room.players
    .map((p) => {
      const badge = p.ready
        ? `<span class="pill pill-ok">準備OK (作${p.createdCount}枚)</span>`
        : `<span class="pill pill-muted">錬成中 (作${p.createdCount}枚)</span>`;
      const removeBtn =
        isHost && p.isBot
          ? `<button class="btn btn-sm btn-ghost" data-remove-bot="${escapeHtml(p.id)}">✕</button>`
          : "";
      return `
        <div class="player-row">
          <div class="player-meta">
            <span>${p.isBot ? "🤖" : p.isHost ? "👑" : "🍻"}</span>
            <span class="player-name">${escapeHtml(p.name)}${p.id === state.playerId ? "（あなた）" : ""}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            ${badge}
            ${removeBtn}
          </div>
        </div>
      `;
    })
    .join("");

  $("btn-add-bot").classList.toggle("hidden", !isHost);
  $("btn-start-battle").classList.toggle("hidden", !isHost);
  const lockBtn = $("btn-toggle-lock");
  lockBtn.classList.toggle("hidden", !isHost);
  lockBtn.textContent = state.room.locked ? "🔒 締切中" : "🔓 開放中";

  if (me) {
    $("btn-toggle-ready").textContent = me.ready ? "✅ 準備OK！（タップで解除）" : "🙌 準備OKにする";
    $("btn-toggle-ready").disabled = false;
  }
}

/* ---------- Tabletop Battle Rendering & Fanned Hand ---------- */

function getAliveEnemies() {
  if (!state.room) return [];
  return state.room.players.filter((p) => p.id !== state.playerId && p.alive);
}

function ensureValidTarget() {
  const enemies = getAliveEnemies();
  if (enemies.length === 0) {
    state.selectedTargetId = null;
    return;
  }
  if (!enemies.some((e) => e.id === state.selectedTargetId)) {
    state.selectedTargetId = enemies[0].id;
  }
}

function renderBattle(displayRoom = state.room) {
  if (!displayRoom) return;
  $("battle-round-num").textContent = displayRoom.round;
  $("battle-deck-num").textContent = displayRoom.deckRemaining || 0;

  ensureValidTarget();

  const me = displayRoom.players.find((p) => p.id === state.playerId);
  const opponents = displayRoom.players.filter((p) => p.id !== state.playerId);

  // 1. Ultra-compact Opponent Strip (supports 2..12 players cleanly on 1 horizontal row!)
  $("arena-opponents").innerHTML = opponents
    .map((p) => {
      const isTarget = p.id === state.selectedTargetId && p.alive;
      const dotClass = !p.alive ? "ko" : p.hasSelected ? "ready" : "";
      const subText = !p.alive ? "K.O." : p.hasSelected ? "伏せ済" : "選択中";
      return `
        <div class="opp-chip ${isTarget ? "is-target" : ""} ${!p.alive ? "is-ko" : ""}" data-fighter-id="${escapeHtml(p.id)}">
          <div class="hp-medallion ${p.hp <= 6 ? "low" : ""}">${p.hp}</div>
          <div class="opp-chip-info">
            <span class="opp-chip-name">${isTarget ? "🎯" : ""}${escapeHtml(p.name)}</span>
            <span class="opp-chip-sub"><span class="status-dot ${dotClass}"></span>${subText}</span>
          </div>
        </div>
      `;
    })
    .join("");

  // 2. Upper Field: Compact Opponent Played Slots (face-down backs while choosing)
  if (!state.animatingRound) {
    renderWaitingOpponentSlots(opponents);
  }

  // 3. My Seat HUD Capsule
  if (me) {
    $("my-seat-bar").setAttribute("data-fighter-id", me.id);
    $("my-seat-bar").innerHTML = `
      <div class="hp-medallion me ${me.hp <= 6 ? "low" : ""}">${me.hp}</div>
      <div class="hud-text-stack">
        <span class="hud-player-name">${escapeHtml(me.name)}</span>
        <span class="hud-player-meta">HP ${me.hp}/20 ・ 手札 ${me.hand?.length || 0}枚${me.speedBonus > 0 ? " ⚡+3" : ""}</span>
      </div>
    `;
  }

  // 4. My Play Slot & 1-Line Effect Callout
  renderMyPlaySlotAndHand(me);
}

function renderWaitingOpponentSlots(opponents) {
  const aliveOpps = opponents.filter((p) => p.alive);
  const readyCount = aliveOpps.filter((p) => p.hasSelected).length;
  const container = $("opp-field-slots");

  // Condensed display for large groups (5+ opponents) vs individual dashed slots (1..4 opponents)
  if (aliveOpps.length > 4) {
    container.innerHTML = `
      <div class="field-slot-dashed" style="width:140px;aspect-ratio:auto;padding:12px 10px;">
        <div class="card-back-tile" style="width:44px;margin-bottom:2px;">${readyCount}</div>
        <div>相手 <strong>${readyCount} / ${aliveOpps.length}人</strong> 伏せ済み</div>
      </div>
    `;
    return;
  }

  container.innerHTML = aliveOpps
    .map((p) => {
      if (p.hasSelected) {
        return `
          <div class="field-slot-card">
            <div class="card-back-tile">伏</div>
            <span class="slot-owner-tag">${escapeHtml(p.name)}</span>
          </div>
        `;
      }
      return `
        <div class="field-slot-card">
          <div class="field-slot-dashed">思案中</div>
          <span class="slot-owner-tag">${escapeHtml(p.name)}</span>
        </div>
      `;
    })
    .join("");
}

function renderMyPlaySlotAndHand(me) {
  const handEl = $("battle-hand");
  const playBtn = $("btn-play-card");
  const mySlot = $("my-play-slot");
  const effectText = $("selected-effect-text");
  const targetInd = $("target-indicator");

  const targetObj = state.room?.players.find((p) => p.id === state.selectedTargetId);
  targetInd.textContent = targetObj
    ? `🎯 狙う：${targetObj.name}`
    : "🎯 狙う：自動";

  if (!me || !me.alive) {
    handEl.innerHTML = `<div class="empty-hint">K.O. — 🍻スタンプで観戦しよう！</div>`;
    playBtn.classList.add("hidden");
    mySlot.classList.remove("slot-ready");
    mySlot.innerHTML = `<span class="slot-placeholder">観戦中</span>`;
    effectText.textContent = "次の対戦をお待ちください";
    return;
  }

  const myHand = me.hand || [];
  const lockedIn = me.hasSelected || state.animatingRound;
  const count = myHand.length;
  const isNarrow = window.innerWidth <= 400;

  // Spacious 3-card fanned hand arc (bigger, ultra-readable cards on phone!)
  const maxSpreadDeg = count <= 1 ? 0 : Math.min(24, (count - 1) * 9);
  const stepX = count <= 1 ? 0 : Math.min(isNarrow ? 76 : 92, (isNarrow ? 210 : 270) / Math.max(1, count - 1));

  handEl.innerHTML = myHand
    .map((card, idx) => {
      const centerOffset = idx - (count - 1) / 2;
      const rot = count <= 1 ? 0 : (centerOffset / Math.max(1, (count - 1) / 2)) * (maxSpreadDeg / 2);
      const tx = centerOffset * stepX;
      const ty = Math.pow(centerOffset, 2) * 6;
      const cd = myHand.length > 1 ? me.cooldowns?.[card.id] || 0 : 0;
      const isLifted = !lockedIn && state.selectedCardId === card.id;
      const dimmed = !lockedIn && state.selectedCardId && !isLifted;

      return `
        <div class="hand-fan-card ${isLifted ? "is-lifted" : ""} ${dimmed ? "dimmed" : ""} ${cd > 0 ? "on-cooldown" : ""}"
             style="--fan-x:${tx.toFixed(1)}px; --fan-y:${ty.toFixed(1)}px; --fan-rot:${rot.toFixed(1)}deg; --fan-z:${idx + 2};"
             data-fan-card-id="${escapeHtml(card.id)}"
             data-cd="${cd}">
          ${renderMiniCardHtml(card, { cooldown: cd })}
        </div>
      `;
    })
    .join("");

  // Swipe-up on lifted card to slam it onto the board
  const liftedEl = handEl.querySelector(".hand-fan-card.is-lifted");
  if (liftedEl && !lockedIn) {
    let startY = 0;
    liftedEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-inspect-id]")) return;
      startY = e.clientY;
    });
    liftedEl.addEventListener("pointerup", (e) => {
      if (startY && startY - e.clientY > 42) {
        submitSelectedCard();
      }
      startY = 0;
    });
  }

  // Update Center Action Pill + My Play Slot + 1-Line Effect Box
  const liftedCard = myHand.find((c) => c.id === state.selectedCardId);
  if (!state.animatingRound) {
    if (me.hasSelected) {
      playBtn.classList.add("hidden");
      mySlot.classList.remove("slot-ready");
      mySlot.innerHTML = `<div class="card-back-tile" style="width:100%;">伏済</div>`;
      effectText.textContent = "✅ カードを伏せました！全員の選択待ち…";
      $("stage-banner").textContent = "全員の選択待ち…";
    } else if (liftedCard) {
      playBtn.classList.remove("hidden");
      mySlot.classList.add("slot-ready");
      mySlot.innerHTML = `<span class="slot-placeholder" style="color:#fff2b8;">タップで<br>場に出す！</span>`;
      effectText.innerHTML = `<strong style="color:#f3de8a;">【${escapeHtml(liftedCard.abilityName)}】</strong><br>${escapeHtml(liftedCard.abilityDesc)}`;
      $("stage-banner").textContent = `${liftedCard.name} 選択中`;
    } else {
      playBtn.classList.add("hidden");
      mySlot.classList.remove("slot-ready");
      mySlot.innerHTML = `<span class="slot-placeholder">ここに<br>カードを出す</span>`;
      effectText.textContent = "手札をタップして選択（🔍で詳細拡大）";
      $("stage-banner").textContent = "手札から選ぼう";
    }
  }
}

function submitSelectedCard() {
  if (!state.selectedCardId || state.animatingRound) return;
  const me = getMe();
  if (!me || me.hasSelected) return;
  ensureValidTarget();
  sendWs({
    type: "play_card",
    cardId: state.selectedCardId,
    targetId: state.selectedTargetId || "",
  });
}

function appendBattleLog(text, cls = "") {
  const el = document.createElement("div");
  el.className = `log-entry ${cls}`;
  el.textContent = text;
  $("battle-log").prepend(el);
}

async function playRoundResolution(msg) {
  state.animatingRound = true;
  state.selectedCardId = null;
  $("btn-play-card").classList.add("hidden");
  $("my-play-slot").classList.remove("slot-ready");

  // Place opponent played cards into upper field & my played card into my play slot!
  const oppRevealed = msg.revealed.filter((r) => r.actorId !== state.playerId);
  const myRevealed = msg.revealed.find((r) => r.actorId === state.playerId);

  $("opp-field-slots").innerHTML = oppRevealed
    .map(
      (r) => `
      <div class="field-slot-card" data-slot-actor="${escapeHtml(r.actorId)}">
        ${renderMiniCardHtml(r.card)}
        <span class="slot-owner-tag">${escapeHtml(r.actorName)} ⚡${r.effectiveSpeed}</span>
      </div>
    `
    )
    .join("");

  if (myRevealed) {
    $("my-play-slot").innerHTML = renderMiniCardHtml(myRevealed.card);
    $("selected-effect-text").innerHTML = `<strong style="color:#f3de8a;">【${escapeHtml(myRevealed.card.abilityName)}】</strong><br>${escapeHtml(myRevealed.card.abilityDesc)}`;
  }

  $("stage-banner").textContent = `💥 R${msg.round} オープン！`;
  await sleep(650);

  for (const ev of msg.events) {
    document.querySelectorAll(".field-slot-card.acting").forEach((el) => el.classList.remove("acting"));
    const activeSlot = document.querySelector(`[data-slot-actor="${ev.actorId}"]`);
    if (activeSlot) activeSlot.classList.add("acting");

    $("stage-banner").textContent = `⚡ ${ev.actorName}「${ev.cardName}」`;
    if (ev.abilityNote) {
      appendBattleLog(ev.abilityNote, "ability");
      $("selected-effect-text").textContent = ev.abilityNote;
    }

    for (const hit of ev.hits) {
      const seatEl = document.querySelector(`[data-fighter-id="${hit.targetId}"]`);
      if (seatEl) {
        seatEl.classList.remove("hit-shake");
        void seatEl.offsetWidth;
        seatEl.classList.add("hit-shake");
      }

      let line = `💥 ${ev.actorName} → ${hit.targetName} に ${hit.damage}ダメ（残HP ${hit.targetHpAfter}）`;
      if (hit.defGuard > 0) line += ` 🛡硬さ-${hit.defGuard}`;
      if (hit.reduced > 0) line += ` 🕺-${hit.reduced}`;
      if (hit.reflected > 0) line += ` 🧾反撃${hit.reflected}`;
      appendBattleLog(line, hit.ko ? "ko" : "");
      $("stage-banner").textContent = `${ev.actorName}→${hit.targetName} -${hit.damage}HP`;
      if (hit.ko) {
        appendBattleLog(`💀 ${hit.targetName} がダウン！！`, "ko");
      }
    }
    await sleep(820);
  }

  state.room = msg.state;
  state.animatingRound = false;
  renderBattle();

  if (state.room.phase === "finished") {
    showResultModal();
  }
}

function showResultModal() {
  const modal = $("result-modal");
  modal.classList.remove("hidden");

  const winner = state.room.players.find((p) => p.id === state.room.winnerId);
  $("result-winner-title").textContent = winner ? `🎉 ${winner.name} の勝利！` : "🤝 引き分け！";
  $("result-subtitle").textContent = winner
    ? "最後まで卓を制した最強の宴会マスター！"
    : "全員同時にダウンする激闘でした！";

  if (state.room.mvpCard && state.room.mvpCard.card) {
    $("result-mvp-wrap").innerHTML = `
      <div style="text-align:center;font-size:11.5px;font-weight:800;color:#f3de8a;margin-bottom:6px;">
        🌟 本日のMVP（${escapeHtml(state.room.mvpCard.ownerName)} / 最大${state.room.mvpCard.damage}ダメ）
      </div>
      ${renderCardHtml(state.room.mvpCard.card)}
    `;
  } else {
    $("result-mvp-wrap").innerHTML = "";
  }

  const isHost = state.room.hostId === state.playerId;
  $("btn-rematch").classList.toggle("hidden", !isHost);
  $("result-wait-host").classList.toggle("hidden", isHost);
}

function spawnFloatingReaction(emoji, fromName) {
  const el = document.createElement("div");
  el.className = "float-react";
  el.style.left = `${12 + Math.random() * 74}%`;
  el.innerHTML = `<span class="em">${escapeHtml(emoji)}</span><span class="who">${escapeHtml(fromName)}</span>`;
  $("floating-reactions").appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ---------- Event Listeners ---------- */

document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(location.search);
  const roomFromUrl = params.get("room");
  if (roomFromUrl) {
    $("input-room-code").value = roomFromUrl.toUpperCase();
  }

  // Check if server requires optional APP_PASSCODE gate
  window.cardEngine.initMode().then((info) => {
    if (info && info.passcodeRequired) {
      $("passcode-group").classList.remove("hidden");
    }
  });

  const getPasscode = () => ($("input-passcode")?.value || "").trim();

  $("btn-create-room").addEventListener("click", () => {
    const name = $("input-name").value.trim() || "幹事";
    connectWs(() => sendWs({ type: "create_room", name, passcode: getPasscode() }));
  });

  $("btn-quick-solo").addEventListener("click", () => {
    const name = $("input-name").value.trim() || "プレイヤー1";
    state.quickSoloPending = true;
    connectWs(() => sendWs({ type: "create_room", name, passcode: getPasscode() }));
  });

  $("btn-join-room").addEventListener("click", () => {
    const name = $("input-name").value.trim() || "ゲスト";
    const roomCode = $("input-room-code").value.trim().toUpperCase();
    if (!roomCode) {
      showToast("テーブルコードを入力してください", true);
      return;
    }
    connectWs(() => sendWs({ type: "join_room", name, roomCode, passcode: getPasscode() }));
  });

  $("btn-toggle-lock").addEventListener("click", () => sendWs({ type: "toggle_lock" }));

  $("btn-toggle-qr").addEventListener("click", () => $("qr-drawer").classList.toggle("hidden"));

  $("btn-copy-url").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(state.joinUrl);
      showToast("📋 招待URLをコピーしました！");
    } catch (_e) {
      showToast("URLを手動でコピーしてください");
    }
  });

  $("btn-leave-room").addEventListener("click", () => {
    if (state.ws) state.ws.close();
    state.room = null;
    state.roomCode = null;
    showScreen("home");
  });

  $("file-photo").addEventListener("change", async (ev) => {
    const files = Array.from(ev.target.files || []);
    ev.target.value = "";
    if (files.length === 0) return;

    // If multiple photos selected OR instant mode (default), generate & add ALL immediately!
    if (files.length > 1 || !isDetailMode()) {
      await forgeBatchItems(files, true);
    } else {
      await loadImageIntoForge(files[0], true);
    }
  });

  document.querySelectorAll(".sample-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const dataUrl = window.onDeviceAnalyzer.createSampleImageDataUrl(btn.dataset.sample);
      if (!isDetailMode()) {
        await forgeBatchItems([dataUrl], false);
      } else {
        await loadImageIntoForge(dataUrl, false);
      }
    });
  });

  $("btn-sample-all").addEventListener("click", async () => {
    const urls = ["beer", "cat", "night", "person"].map((k) =>
      window.onDeviceAnalyzer.createSampleImageDataUrl(k)
    );
    await forgeBatchItems(urls, false);
  });

  $("chk-detail-mode").addEventListener("change", () => {
    if (!isDetailMode()) {
      $("forge-editor").classList.add("hidden");
    }
  });

  document.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.privacyFilter = btn.dataset.filter;
      if (isDetailMode() && state.currentImgEl) {
        refreshLiveCardPreview();
      }
    });
  });

  $("btn-generate-card").addEventListener("click", handleAddCardToPool);

  $("my-deck-grid").addEventListener("click", (ev) => {
    const delBtn = ev.target.closest("[data-del-card]");
    if (delBtn) sendWs({ type: "remove_card", cardId: delBtn.dataset.delCard });
  });

  $("lobby-players-list").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-remove-bot]");
    if (btn) sendWs({ type: "remove_bot", botId: btn.dataset.removeBot });
  });

  $("btn-add-bot").addEventListener("click", () => sendWs({ type: "add_bot" }));
  $("btn-toggle-ready").addEventListener("click", () => sendWs({ type: "toggle_ready" }));
  $("btn-start-battle").addEventListener("click", () => sendWs({ type: "start_battle" }));

  // Target selection on opponents row
  $("arena-opponents").addEventListener("click", (ev) => {
    const seat = ev.target.closest("[data-fighter-id]");
    if (!seat) return;
    const fid = seat.dataset.fighterId;
    const target = state.room?.players.find((p) => p.id === fid && p.alive);
    if (!target) return;
    state.selectedTargetId = fid;
    renderBattle();
  });

  // Fanned hand interaction: tap 🔍 to inspect, tap card to lift, tap again / tap slot / swipe up to play!
  $("battle-hand").addEventListener("click", (ev) => {
    const inspectBtn = ev.target.closest("[data-inspect-id]");
    if (inspectBtn) {
      ev.stopPropagation();
      openCardInspect(inspectBtn.dataset.inspectId);
      return;
    }

    const fanCard = ev.target.closest("[data-fan-card-id]");
    if (!fanCard || state.animatingRound) return;
    const me = getMe();
    if (!me || me.hasSelected) return;
    if (Number(fanCard.dataset.cd) > 0) return;

    const cid = fanCard.dataset.fanCardId;
    if (state.selectedCardId === cid) {
      submitSelectedCard();
    } else {
      state.selectedCardId = cid;
      renderMyPlaySlotAndHand(me);
    }
  });

  // Tap glowing play slot to play selected card
  $("my-play-slot").addEventListener("click", (ev) => {
    const inspectBtn = ev.target.closest("[data-inspect-id]");
    if (inspectBtn) {
      openCardInspect(inspectBtn.dataset.inspectId);
      return;
    }
    if (state.selectedCardId && !state.animatingRound) {
      submitSelectedCard();
    }
  });

  // Tap 🔍 on opponent played cards
  $("opp-field-slots").addEventListener("click", (ev) => {
    const inspectBtn = ev.target.closest("[data-inspect-id]");
    if (inspectBtn) openCardInspect(inspectBtn.dataset.inspectId);
  });

  $("btn-play-card").addEventListener("click", submitSelectedCard);

  // Slide-over Battle Log Drawer & Card Inspect Modal
  $("btn-open-log").addEventListener("click", () => $("battle-log-drawer").classList.toggle("hidden"));
  $("btn-close-log").addEventListener("click", () => $("battle-log-drawer").classList.add("hidden"));
  $("btn-close-inspect").addEventListener("click", () => $("card-inspect-modal").classList.add("hidden"));
  $("card-inspect-modal").addEventListener("click", (ev) => {
    if (ev.target === $("card-inspect-modal")) $("card-inspect-modal").classList.add("hidden");
  });

  document.querySelectorAll(".react-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      sendWs({ type: "reaction", emoji: btn.dataset.emoji });
    });
  });

  $("btn-rematch").addEventListener("click", () => sendWs({ type: "rematch" }));

  // Reflow fan spacing smoothly on orientation / resize
  window.addEventListener("resize", () => {
    if (state.room?.phase === "battle" && !state.animatingRound) {
      renderMyPlaySlotAndHand(getMe());
    }
  });
});
