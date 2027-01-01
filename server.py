#!/usr/bin/env python3
"""
NOMI-CARD BATTLE - Cloud-Ready Ephemeral Real-Time Multiplayer Server
- Pure Python 3.12 standard library (zero pip dependencies)
- HTTP static file server + RFC 6455 WebSocket server on a single port

Official Game Rules:
- Player HP: 20
- Initial Hand: 3 cards dealt randomly from the shared room card pool
  (remaining cards form a shared draw deck; used cards draw replacements)
- 4 Stats (each 1..10 integers):
  * power   (ATK): base attack damage
  * defense (DEF): damage reduction = defense // 2 (min 1 damage guaranteed)
  * speed   (SPD): turn order (highest acts first)
  * drunk   (DRK): tie-breaker on equal speed; >= 8 triggers "ベロベロ判定"
                   (coin flip: heads +2 bonus damage, tails -1 self recoil)
- Simultaneous card selection with target picking & flat-value simple abilities

Privacy & Cloud Security Hardening:
- All room data & card thumbnails stay strictly in RAM (never written to disk).
- Idle rooms auto-purge after 30 minutes; empty rooms purge immediately.
- 6-character room codes + Host Room Lock + optional APP_PASSCODE gate.
- Per-IP connection limits, message rate limiting, room/card caps.
- Automatic HTTPS / reverse-proxy public URL detection (Render, Fly.io, Railway).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import math
import mimetypes
import os
import random
import secrets
import socket
import struct
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
APP_PASSCODE = os.environ.get("APP_PASSCODE", "").strip()
PUBLIC_DIR = Path(__file__).parent / "public"
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

# Game constants
MAX_HP = 20
INITIAL_HAND_SIZE = 3
MAX_PLAYERS = 12

# Cloud safety caps
MAX_ROOMS = 60
MAX_POOL_CARDS = 120
MAX_CONNS_PER_IP = 16  # Allows up to 16 friends sharing the same izakaya Wi-Fi NAT
ROOM_IDLE_TTL_SECONDS = 30 * 60  # 30 minutes
RATE_BURST = 40.0
RATE_REFILL_PER_SEC = 12.0

# --- Ultra-concise, flat-value quirky abilities (<= 16 chars, NO percentages!) ---
ABILITY_DEFS: dict[str, dict[str, Any]] = {
    "kanpai_counter": {
        "name": "乾杯カウンター",
        "short": "後攻+3",
        "desc": "後攻なら ATK+3",
    },
    "warikan_curse": {
        "name": "割り勘の呪い",
        "short": "HP平均",
        "desc": "互いのHPを平均化",
    },
    "nijikai_drag": {
        "name": "二次会連行",
        "short": "全体3",
        "desc": "敵全員3ダメ＆次SPD+3",
    },
    "drunk_step": {
        "name": "酔いステップ",
        "short": "軽減-3",
        "desc": "被ダメ-3＆自HP+2",
    },
    "last_train_dash": {
        "name": "終電ダッシュ",
        "short": "最速",
        "desc": "最速先制＆自HP-2",
    },
    "flash_blind": {
        "name": "映えフラッシュ",
        "short": "敵ATK-3",
        "desc": "相手のATKを-3",
    },
    "endless_otoshi": {
        "name": "無限お通し",
        "short": "回復3",
        "desc": "自HP+3＆追加1ダメ",
    },
    "ikki_gamble": {
        "name": "一気コール",
        "short": "博打+4",
        "desc": "表ATK+4 / 裏自ダメ3",
    },
    "bill_reflect": {
        "name": "お会計返し",
        "short": "反撃3",
        "desc": "被弾時に3ダメ反撃",
    },
    "memory_wipe": {
        "name": "記憶喪失",
        "short": "無効+2",
        "desc": "敵能力無効＆+2ダメ",
    },
    "sns_buzz": {
        "name": "SNSバズ",
        "short": "人数+1",
        "desc": "生存人数ぶんATK+1",
    },
    "shime_ramen": {
        "name": "締めラーメン",
        "short": "瀕死回復",
        "desc": "HP10以下で回復5＆+2",
    },
}

BOT_PRESETS = [
    {
        "name": "AI幹事・タナカ",
        "cards": [
            {
                "name": "キンキン生中",
                "title": "【とりあえずの覇者】",
                "element": "spark",
                "elementLabel": "⚡カオス",
                "rarity": "SR",
                "power": 7,
                "defense": 4,
                "speed": 4,
                "drunk": 7,
                "abilityId": "kanpai_counter",
                "flavor": "席について30秒で召喚される黄金の液体。",
                "tags": ["ビール", "泡"],
                "accentColor": "#f59e0b",
                "imageData": "",
            },
            {
                "name": "深夜2時の塩ラーメン",
                "title": "【背徳の救世主】",
                "element": "heal",
                "elementLabel": "🌿癒やし",
                "rarity": "SSR",
                "power": 5,
                "defense": 7,
                "speed": 4,
                "drunk": 6,
                "abilityId": "shime_ramen",
                "flavor": "限界のHPを劇的に回復させる禁断の麺。",
                "tags": ["ラーメン", "深夜"],
                "accentColor": "#10b981",
                "imageData": "",
            },
            {
                "name": "無慈悲な割り勘電卓",
                "title": "【1円単位の審判】",
                "element": "cool",
                "elementLabel": "❄️冷静",
                "rarity": "R",
                "power": 5,
                "defense": 6,
                "speed": 8,
                "drunk": 2,
                "abilityId": "warikan_curse",
                "flavor": "全員を平等な現実へ引き戻すシラフの電卓。",
                "tags": ["スマホ", "電卓"],
                "accentColor": "#38bdf8",
                "imageData": "",
            },
        ],
    },
    {
        "name": "酔拳・サトウ",
        "cards": [
            {
                "name": "終電3分前の猛ダッシュ",
                "title": "【ホームの風】",
                "element": "fire",
                "elementLabel": "🔥情熱",
                "rarity": "SR",
                "power": 7,
                "defense": 3,
                "speed": 10,
                "drunk": 5,
                "abilityId": "last_train_dash",
                "flavor": "改札の閉まる音に反応して音速を超える。",
                "tags": ["夜景", "駅"],
                "accentColor": "#ef4444",
                "imageData": "",
            },
            {
                "name": "謎のテキーラ観覧車",
                "title": "【理性の破壊神】",
                "element": "night",
                "elementLabel": "🌙夜行",
                "rarity": "UR",
                "power": 8,
                "defense": 2,
                "speed": 5,
                "drunk": 10,
                "abilityId": "ikki_gamble",
                "flavor": "光りながらテーブルに降臨する恐怖の回転装置。",
                "tags": ["グラス", "ネオン"],
                "accentColor": "#a855f7",
                "imageData": "",
            },
            {
                "name": "千鳥足の達人",
                "title": "【予測不能の軌道】",
                "element": "light",
                "elementLabel": "✨光輝",
                "rarity": "SR",
                "power": 4,
                "defense": 8,
                "speed": 6,
                "drunk": 9,
                "abilityId": "drunk_step",
                "flavor": "本人にも軌道が読めないためダメージが通りにくい。",
                "tags": ["笑顔", "人物"],
                "accentColor": "#f472b6",
                "imageData": "",
            },
        ],
    },
    {
        "name": "二次会番長・スズキ",
        "cards": [
            {
                "name": "カラオケオール招待状",
                "title": "【帰さない意思】",
                "element": "night",
                "elementLabel": "🌙夜行",
                "rarity": "SSR",
                "power": 6,
                "defense": 5,
                "speed": 6,
                "drunk": 8,
                "abilityId": "nijikai_drag",
                "flavor": "『もう1軒だけ！』で全員の体力をじわじわ削る。",
                "tags": ["マイク", "夜"],
                "accentColor": "#c084fc",
                "imageData": "",
            },
            {
                "name": "高級お通しキャベツ",
                "title": "【500円の貫禄】",
                "element": "heal",
                "elementLabel": "🌿癒やし",
                "rarity": "R",
                "power": 4,
                "defense": 9,
                "speed": 3,
                "drunk": 3,
                "abilityId": "endless_otoshi",
                "flavor": "頼んでいないのに無限に出てくる居酒屋の守護神。",
                "tags": ["皿", "緑"],
                "accentColor": "#22c55e",
                "imageData": "",
            },
            {
                "name": "お会計スルーの達人",
                "title": "【お手洗い緊急離脱】",
                "element": "cool",
                "elementLabel": "❄️冷静",
                "rarity": "SR",
                "power": 5,
                "defense": 7,
                "speed": 7,
                "drunk": 4,
                "abilityId": "bill_reflect",
                "flavor": "伝票が届いた瞬間に気配を消し、ダメージを押し付ける。",
                "tags": ["伝票", "影"],
                "accentColor": "#60a5fa",
                "imageData": "",
            },
        ],
    },
]


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        try:
            return socket.gethostbyname(socket.gethostname())
        except OSError:
            return "127.0.0.1"


def generate_room_code(existing: set[str]) -> str:
    """Generate a 6-character code (~1B combinations) to prevent random room guessing."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(100):
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        if code not in existing:
            return code
    return secrets.token_hex(3).upper()


class WSConnection:
    """Minimal, solid RFC 6455 WebSocket wrapper with per-connection rate limiting."""

    def __init__(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        client_ip: str = "127.0.0.1",
        public_origin: str = "",
    ):
        self.reader = reader
        self.writer = writer
        self.client_ip = client_ip
        self.public_origin = public_origin
        self.closed = False
        self.player_id: str | None = None
        self.room_code: str | None = None
        self._send_lock = asyncio.Lock()
        self._tokens = RATE_BURST
        self._last_refill = time.monotonic()

    def allow_message(self) -> bool:
        now = time.monotonic()
        elapsed = max(0.0, now - self._last_refill)
        self._last_refill = now
        self._tokens = min(RATE_BURST, self._tokens + elapsed * RATE_REFILL_PER_SEC)
        if self._tokens < 1.0:
            return False
        self._tokens -= 1.0
        return True

    async def send_json(self, payload: dict[str, Any]) -> None:
        if self.closed:
            return
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        await self.send_frame(0x1, data)

    async def send_frame(self, opcode: int, payload: bytes) -> None:
        if self.closed:
            return
        header = bytearray()
        header.append(0x80 | (opcode & 0x0F))
        length = len(payload)
        if length < 126:
            header.append(length)
        elif length < 65536:
            header.append(126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(127)
            header.extend(struct.pack("!Q", length))
        async with self._send_lock:
            if self.closed:
                return
            try:
                self.writer.write(bytes(header) + payload)
                await self.writer.drain()
            except (ConnectionError, OSError):
                self.closed = True

    async def recv_message(self) -> str | None:
        fragments: list[bytes] = []
        while True:
            try:
                first_two = await self.reader.readexactly(2)
            except (asyncio.IncompleteReadError, ConnectionError, OSError):
                self.closed = True
                return None

            b1, b2 = first_two[0], first_two[1]
            fin = (b1 & 0x80) != 0
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            payload_len = b2 & 0x7F

            if payload_len == 126:
                ext = await self.reader.readexactly(2)
                payload_len = struct.unpack("!H", ext)[0]
            elif payload_len == 127:
                ext = await self.reader.readexactly(8)
                payload_len = struct.unpack("!Q", ext)[0]

            if payload_len > 4 * 1024 * 1024:
                self.closed = True
                return None

            mask_key = await self.reader.readexactly(4) if masked else b""
            payload = await self.reader.readexactly(payload_len) if payload_len else b""

            if masked and payload:
                payload = bytes(b ^ mask_key[i & 3] for i, b in enumerate(payload))

            if opcode == 0x8:
                await self.send_frame(0x8, b"")
                self.closed = True
                return None
            if opcode == 0x9:
                await self.send_frame(0xA, payload)
                continue
            if opcode == 0xA:
                continue

            if opcode in (0x0, 0x1, 0x2):
                fragments.append(payload)
                if fin:
                    return b"".join(fragments).decode("utf-8", errors="replace")

    async def close(self) -> None:
        if not self.closed:
            self.closed = True
            try:
                self.writer.close()
                await self.writer.wait_closed()
            except OSError:
                pass


class GameRoom:
    """In-memory ephemeral game room with shared card pool, 4-stat combat & host lock."""

    def __init__(self, code: str, host_id: str):
        self.code = code
        self.host_id = host_id
        self.phase = "lobby"  # lobby | battle | finished
        self.locked = False  # Host can lock the table once friends arrive
        self.round_num = 0
        self.created_at = time.time()
        self.last_activity = time.time()
        self.players: dict[str, dict[str, Any]] = {}
        self.connections: dict[str, WSConnection] = {}
        self.card_pool: list[dict[str, Any]] = []
        self.draw_deck: list[dict[str, Any]] = []
        self.discard_pile: list[dict[str, Any]] = []
        self.selections: dict[str, dict[str, Any]] = {}
        self.last_round_events: list[dict[str, Any]] = []
        self.winner_id: str | None = None
        self.mvp_card: dict[str, Any] | None = None
        self.bot_counter = 0

    def touch(self) -> None:
        self.last_activity = time.time()

    def public_state(self) -> dict[str, Any]:
        players_list = []
        for pid, p in self.players.items():
            created_count = sum(1 for c in self.card_pool if c.get("creatorId") == pid)
            players_list.append(
                {
                    "id": pid,
                    "name": p["name"],
                    "isBot": p["isBot"],
                    "isHost": pid == self.host_id,
                    "ready": p["ready"],
                    "hp": p["hp"],
                    "maxHp": p["maxHp"],
                    "alive": p["hp"] > 0,
                    "createdCount": created_count,
                    "handCount": len(p["hand"]),
                    "hand": p["hand"],
                    "cooldowns": p.get("cooldowns", {}),
                    "hasSelected": pid in self.selections,
                    "speedBonus": p.get("speedBonus", 0),
                }
            )
        return {
            "code": self.code,
            "hostId": self.host_id,
            "phase": self.phase,
            "locked": self.locked,
            "round": self.round_num,
            "players": players_list,
            "poolCount": len(self.card_pool),
            "cardPool": self.card_pool,
            "deckRemaining": len(self.draw_deck),
            "winnerId": self.winner_id,
            "mvpCard": self.mvp_card,
            "lastRoundEvents": self.last_round_events,
        }

    async def broadcast(self, payload: dict[str, Any]) -> None:
        dead: list[str] = []
        for pid, conn in list(self.connections.items()):
            if conn.closed:
                dead.append(pid)
                continue
            await conn.send_json(payload)
        for pid in dead:
            self.connections.pop(pid, None)

    def add_bot(self) -> dict[str, Any] | None:
        if len(self.players) >= MAX_PLAYERS or self.phase != "lobby":
            return None
        preset = BOT_PRESETS[self.bot_counter % len(BOT_PRESETS)]
        self.bot_counter += 1
        suffix = f"#{self.bot_counter}" if self.bot_counter > len(BOT_PRESETS) else ""
        bot_name = f"{preset['name']}{suffix}"
        bot_id = f"bot-{self.bot_counter}-{secrets.token_hex(2)}"
        self.players[bot_id] = {
            "id": bot_id,
            "name": bot_name,
            "isBot": True,
            "ready": True,
            "hp": MAX_HP,
            "maxHp": MAX_HP,
            "hand": [],
            "cooldowns": {},
            "speedBonus": 0,
        }
        for idx, c in enumerate(preset["cards"]):
            if len(self.card_pool) >= MAX_POOL_CARDS:
                break
            ab = ABILITY_DEFS.get(c["abilityId"], ABILITY_DEFS["kanpai_counter"])
            card_copy = dict(
                c,
                id=f"{bot_id}-c{idx}",
                creatorId=bot_id,
                creatorName=bot_name,
                abilityName=ab["name"],
                abilityShort=ab["short"],
                abilityDesc=ab["desc"],
            )
            self.card_pool.append(card_copy)
        self.touch()
        return self.players[bot_id]

    def remove_bot(self, bot_id: str) -> bool:
        if bot_id not in self.players or not self.players[bot_id]["isBot"]:
            return False
        self.players.pop(bot_id, None)
        self.card_pool = [c for c in self.card_pool if c.get("creatorId") != bot_id]
        self.touch()
        return True

    def can_start(self) -> tuple[bool, str]:
        num_players = len(self.players)
        if num_players < 2:
            return False, "対戦には2人以上必要です（🤖 CPUを着席させることもできます！）"
        if len(self.card_pool) < num_players:
            return (
                False,
                f"全員に配るため、みんなのカードプールに最低{num_players}枚必要です（現在{len(self.card_pool)}枚）",
            )
        for p in self.players.values():
            if not p["ready"]:
                return False, f"{p['name']} の準備完了待ちです"
        return True, ""

    def start_battle(self) -> None:
        self.phase = "battle"
        self.round_num = 1
        self.winner_id = None
        self.mvp_card = None
        self.last_round_events = []
        self.selections = {}
        self.discard_pile = []
        self.touch()

        # Shuffle the entire shared pool and deal up to INITIAL_HAND_SIZE (3) per player
        shuffled = [dict(c) for c in self.card_pool]
        random.shuffle(shuffled)

        player_ids = list(self.players.keys())
        hand_size = max(1, min(INITIAL_HAND_SIZE, len(shuffled) // len(player_ids)))

        cursor = 0
        for pid in player_ids:
            p = self.players[pid]
            p["hp"] = MAX_HP
            p["maxHp"] = MAX_HP
            p["hand"] = shuffled[cursor : cursor + hand_size]
            cursor += hand_size
            p["cooldowns"] = {}
            p["speedBonus"] = 0

        self.draw_deck = shuffled[cursor:]
        self._auto_select_bots()

    def _draw_from_shared_deck(self) -> dict[str, Any] | None:
        if not self.draw_deck and self.discard_pile:
            self.draw_deck = list(self.discard_pile)
            self.discard_pile = []
            random.shuffle(self.draw_deck)
        if self.draw_deck:
            return self.draw_deck.pop(0)
        return None

    def _auto_select_bots(self) -> None:
        alive_ids = [pid for pid, p in self.players.items() if p["hp"] > 0]
        for pid, p in self.players.items():
            if not p["isBot"] or p["hp"] <= 0 or not p["hand"]:
                continue
            available = [
                c for c in p["hand"] if p["cooldowns"].get(c["id"], 0) == 0
            ] or p["hand"]
            card = random.choice(available)
            enemies = [eid for eid in alive_ids if eid != pid]
            if not enemies:
                continue
            self.selections[pid] = {
                "cardId": card["id"],
                "targetId": random.choice(enemies),
            }

    def all_alive_selected(self) -> bool:
        alive_ids = [pid for pid, p in self.players.items() if p["hp"] > 0]
        return len(alive_ids) > 1 and all(pid in self.selections for pid in alive_ids)

    def resolve_round(self) -> dict[str, Any]:
        """
        Official 4-Stat Combat Resolution:
        - Order: Speed desc -> Drunk desc -> random tiebreak
        - Drunk >= 8 (ベロベロ判定): coin flip -> heads +2 ATK, tails -1 self HP
        - Defense mitigation: damage = max(1, raw_dmg - (target_card.defense // 2))
        """
        self.touch()
        alive_ids = [pid for pid, p in self.players.items() if p["hp"] > 0]
        actions: list[dict[str, Any]] = []

        for pid in alive_ids:
            p = self.players[pid]
            sel = self.selections.get(pid)
            if not sel or not p["hand"]:
                continue
            card = next((c for c in p["hand"] if c["id"] == sel["cardId"]), p["hand"][0])
            target_id = sel.get("targetId")
            if target_id not in self.players or target_id == pid or self.players[target_id]["hp"] <= 0:
                other_alive = [oid for oid in alive_ids if oid != pid]
                target_id = random.choice(other_alive) if other_alive else pid

            eff_speed = int(card.get("speed", 5)) + int(p.get("speedBonus", 0))
            drunk_val = max(1, min(10, int(card.get("drunk", 5))))
            def_val = max(1, min(10, int(card.get("defense", 5))))
            priority_speed = eff_speed + (100 if card.get("abilityId") == "last_train_dash" else 0)

            actions.append(
                {
                    "actorId": pid,
                    "actorName": p["name"],
                    "targetId": target_id,
                    "card": card,
                    "effectiveSpeed": eff_speed,
                    "prioritySpeed": priority_speed,
                    "drunk": drunk_val,
                    "defense": def_val,
                    "abilitySilenced": False,
                    "powerDelta": 0,
                    "reflectActive": card.get("abilityId") == "bill_reflect",
                    "drunkGuard": card.get("abilityId") == "drunk_step",
                }
            )

        # Speed desc, then Drunk desc (tie-breaker!), then random
        random.shuffle(actions)
        actions.sort(key=lambda a: (a["prioritySpeed"], a["drunk"]), reverse=True)
        action_by_actor = {a["actorId"]: a for a in actions}

        revealed = [
            {
                "actorId": a["actorId"],
                "actorName": a["actorName"],
                "targetId": a["targetId"],
                "card": a["card"],
                "effectiveSpeed": a["effectiveSpeed"],
            }
            for a in actions
        ]

        events: list[dict[str, Any]] = []
        best_hit = (-1, None)

        for act in actions:
            actor = self.players[act["actorId"]]
            if actor["hp"] <= 0:
                continue

            card = act["card"]
            ability_id = "" if act["abilitySilenced"] else card.get("abilityId", "")
            base_power = max(1, min(10, int(card.get("power", 5))))
            drunk_val = act["drunk"]
            target_id = act["targetId"]

            if target_id not in self.players or self.players[target_id]["hp"] <= 0:
                candidates = [
                    oid for oid, op in self.players.items() if oid != act["actorId"] and op["hp"] > 0
                ]
                if not candidates:
                    break
                target_id = random.choice(candidates)

            target_action = action_by_actor.get(target_id)
            notes: list[str] = []
            heal_self = 0
            self_damage = 0
            bonus_dmg = act["powerDelta"]
            fixed_aoe_dmg: int | None = None

            # Official Drunk >= 8 ("ベロベロ判定"): heads +2 ATK, tails -1 self HP
            if drunk_val >= 8:
                if random.choice([True, False]):
                    bonus_dmg += 2
                    notes.append("🍺ベロベロ大暴れ！ATK+2！")
                else:
                    self_damage += 1
                    notes.append("💫ベロベロ千鳥足…自HP-1")

            # Quirky card ability effects
            if ability_id == "last_train_dash":
                self_damage += 2
                notes.append("🚃 終電ダッシュ！最速先制（自HP-2）")
            elif ability_id == "shime_ramen" and actor["hp"] <= 10:
                heal_self += 5
                bonus_dmg += 2
                notes.append("🍜 締めラーメン！HP+5＆ATK+2！")
            elif ability_id == "endless_otoshi":
                heal_self += 3
                bonus_dmg += 1
                notes.append("🥬 無限お通し！HP+3＆追加1ダメ")
            elif ability_id == "sns_buzz":
                alive_now = sum(1 for op in self.players.values() if op["hp"] > 0)
                bonus_dmg += alive_now
                notes.append(f"📱 SNSバズ！生存{alive_now}人でATK+{alive_now}")
            elif ability_id == "kanpai_counter" and target_action:
                if act["effectiveSpeed"] < target_action["effectiveSpeed"]:
                    bonus_dmg += 3
                    notes.append("🍻 乾杯カウンター！後攻ATK+3！")
            elif ability_id == "ikki_gamble":
                if random.choice([True, False]):
                    bonus_dmg += 4
                    notes.append("🪙 一気コール表！ATK+4！")
                else:
                    self_damage += 3
                    bonus_dmg -= 2
                    notes.append("🤮 一気コール裏…自ダメ3＆ATK-2")
            elif ability_id == "memory_wipe" and target_action:
                target_action["abilitySilenced"] = True
                target_action["reflectActive"] = False
                target_action["drunkGuard"] = False
                bonus_dmg += 2
                notes.append("🌀 記憶喪失！相手能力無効＆+2ダメ")
            elif ability_id == "flash_blind" and target_action:
                target_action["powerDelta"] -= 3
                notes.append("📸 映えフラッシュ！相手のATK-3")
            elif ability_id == "bill_reflect":
                notes.append("🧾 お会計返し待機！（反撃3ダメ）")
            elif ability_id == "drunk_step":
                heal_self += 2
                notes.append("🕺 酔いステップ！HP+2＆被ダメ-3")
            elif ability_id == "nijikai_drag":
                fixed_aoe_dmg = 3
                actor["speedBonus"] = 3
                notes.append("🎤 二次会連行！全員3ダメ＆次SPD+3")

            if ability_id != "nijikai_drag":
                actor["speedBonus"] = 0

            if heal_self > 0:
                actor["hp"] = min(actor["maxHp"], actor["hp"] + heal_self)
            if self_damage > 0:
                actor["hp"] = max(1, actor["hp"] - self_damage)

            if fixed_aoe_dmg is not None:
                targets = [
                    oid for oid, op in self.players.items() if oid != act["actorId"] and op["hp"] > 0
                ]
            else:
                targets = [target_id]

            hits = []
            total_dealt = 0
            for tid in targets:
                tp = self.players[tid]
                t_act = action_by_actor.get(tid)

                if fixed_aoe_dmg is not None:
                    dmg = fixed_aoe_dmg
                    def_guard = 0
                else:
                    raw_dmg = max(1, base_power + bonus_dmg)
                    # Official Defense Rule: power - (defense // 2), min 1 damage
                    target_def = t_act["defense"] if t_act else 0
                    def_guard = target_def // 2
                    dmg = max(1, raw_dmg - def_guard)

                # Drunk step extra flat mitigation (-3, min 1)
                reduced = 0
                if t_act and t_act.get("drunkGuard") and not t_act.get("abilitySilenced"):
                    new_dmg = max(1, dmg - 3)
                    reduced = dmg - new_dmg
                    dmg = new_dmg

                tp["hp"] = max(0, tp["hp"] - dmg)
                total_dealt += dmg

                # Bill reflect: flat 3 counter damage
                reflected = 0
                if t_act and t_act.get("reflectActive") and not t_act.get("abilitySilenced"):
                    reflected = 3
                    actor["hp"] = max(0, actor["hp"] - reflected)

                # Warikan curse: equalize HP to average (rounded up)
                warikan_avg = None
                if ability_id == "warikan_curse" and tp["hp"] > 0 and actor["hp"] > 0:
                    avg = math.ceil((actor["hp"] + tp["hp"]) / 2)
                    actor["hp"] = max(1, min(actor["maxHp"], avg))
                    tp["hp"] = max(1, min(tp["maxHp"], avg))
                    warikan_avg = avg
                    notes.append(f"🧮 割り勘の呪い！お互いのHPを {avg} に平均化！")

                hits.append(
                    {
                        "targetId": tid,
                        "targetName": tp["name"],
                        "damage": dmg,
                        "defGuard": def_guard,
                        "reduced": reduced,
                        "reflected": reflected,
                        "warikanAvg": warikan_avg,
                        "targetHpAfter": tp["hp"],
                        "ko": tp["hp"] <= 0,
                    }
                )

            if total_dealt > best_hit[0]:
                best_hit = (
                    total_dealt,
                    {"card": card, "ownerName": actor["name"], "damage": total_dealt},
                )

            events.append(
                {
                    "actorId": act["actorId"],
                    "actorName": actor["name"],
                    "cardName": f"{card.get('title', '')}{card.get('name', '')}",
                    "cardId": card["id"],
                    "element": card.get("element", "spark"),
                    "abilityName": card.get("abilityName", ""),
                    "abilityNote": " / ".join(notes),
                    "healSelf": heal_self,
                    "selfDamage": self_damage,
                    "actorHpAfter": actor["hp"],
                    "hits": hits,
                }
            )

        # Rotate played cards from shared draw deck (or 1-turn cooldown when deck is empty)
        has_rotation = len(self.draw_deck) > 0 or len(self.discard_pile) > 0
        for pid, p in self.players.items():
            new_cd: dict[str, int] = {}
            for cid, turns in p.get("cooldowns", {}).items():
                if turns > 1:
                    new_cd[cid] = turns - 1

            if pid in self.selections and p["hp"] > 0:
                used_cid = self.selections[pid]["cardId"]
                used_idx = next((i for i, c in enumerate(p["hand"]) if c["id"] == used_cid), -1)
                if used_idx != -1 and has_rotation:
                    used_card = p["hand"].pop(used_idx)
                    self.discard_pile.append(used_card)
                    drawn = self._draw_from_shared_deck()
                    if drawn is not None:
                        p["hand"].append(drawn)
                elif used_idx != -1 and len(p["hand"]) > 1:
                    new_cd[used_cid] = 1
            p["cooldowns"] = new_cd

        if best_hit[1] is not None:
            if self.mvp_card is None or best_hit[1]["damage"] >= self.mvp_card.get("damage", 0):
                self.mvp_card = best_hit[1]

        self.last_round_events = events
        self.selections = {}

        survivors = [pid for pid, p in self.players.items() if p["hp"] > 0]
        if len(survivors) <= 1:
            self.phase = "finished"
            self.winner_id = survivors[0] if survivors else None
        else:
            self.round_num += 1
            self._auto_select_bots()

        return {
            "type": "round_resolved",
            "round": self.round_num - (0 if self.phase == "finished" else 1),
            "revealed": revealed,
            "events": events,
            "state": self.public_state(),
        }


class NomiServer:
    def __init__(self) -> None:
        self.rooms: dict[str, GameRoom] = {}
        self.lan_ip = get_lan_ip()
        self.ip_conns: dict[str, int] = {}

    def _compute_public_origin(self, headers: dict[str, str]) -> str:
        """Auto-detect public HTTPS URL behind Render/Fly/Railway proxy, or local LAN IP."""
        if PUBLIC_URL:
            return PUBLIC_URL
        host = headers.get("x-forwarded-host") or headers.get("host") or ""
        proto = headers.get("x-forwarded-proto") or "http"
        if host and not host.startswith(("localhost", "127.0.0.1")):
            return f"{proto}://{host}"
        return f"http://{self.lan_ip}:{PORT}"

    def _cleanup_room_if_empty(self, room_code: str) -> None:
        room = self.rooms.get(room_code)
        if not room:
            return
        human_count = sum(1 for p in room.players.values() if not p["isBot"])
        if human_count == 0:
            self.rooms.pop(room_code, None)

    async def reap_idle_rooms_once(self, now: float | None = None) -> int:
        """Privacy & memory guarantee: purge idle rooms older than ROOM_IDLE_TTL_SECONDS."""
        now_ts = now if now is not None else time.time()
        expired = [
            code
            for code, room in list(self.rooms.items())
            if (now_ts - room.last_activity) > ROOM_IDLE_TTL_SECONDS
        ]
        for code in expired:
            room = self.rooms.pop(code, None)
            if room:
                for conn in list(room.connections.values()):
                    await conn.send_json({"type": "error", "message": "30分無操作のため安全保護により卓を解散しました"})
                    await conn.close()
        return len(expired)

    async def idle_reaper_loop(self) -> None:
        while True:
            await asyncio.sleep(60)
            await self.reap_idle_rooms_once()

    async def handle_ws_message(self, conn: WSConnection, raw: str) -> None:
        if not conn.allow_message():
            await conn.send_json({"type": "error", "message": "操作が速すぎます。少し待ってください"})
            return

        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            await conn.send_json({"type": "error", "message": "不正なJSONメッセージです"})
            return

        mtype = msg.get("type")

        if mtype == "create_room":
            if APP_PASSCODE and str(msg.get("passcode", "")).strip() != APP_PASSCODE:
                await conn.send_json({"type": "error", "message": "合言葉が違います（幹事に確認してください）"})
                return
            if len(self.rooms) >= MAX_ROOMS:
                await self.reap_idle_rooms_once()
                if len(self.rooms) >= MAX_ROOMS:
                    await conn.send_json({"type": "error", "message": "現在サーバーが満員です。少し待ってから試してください"})
                    return
            name = str(msg.get("name", "")).strip()[:16] or "プレイヤー"
            code = generate_room_code(set(self.rooms.keys()))
            pid = f"p-{secrets.token_hex(4)}"
            room = GameRoom(code, pid)
            room.players[pid] = {
                "id": pid,
                "name": name,
                "isBot": False,
                "ready": False,
                "hp": MAX_HP,
                "maxHp": MAX_HP,
                "hand": [],
                "cooldowns": {},
                "speedBonus": 0,
            }
            room.connections[pid] = conn
            self.rooms[code] = room
            conn.player_id = pid
            conn.room_code = code
            origin = conn.public_origin or f"http://{self.lan_ip}:{PORT}"
            await conn.send_json(
                {
                    "type": "joined",
                    "playerId": pid,
                    "roomCode": code,
                    "joinUrl": f"{origin}/?room={code}",
                    "state": room.public_state(),
                }
            )
            return

        if mtype == "join_room":
            if APP_PASSCODE and str(msg.get("passcode", "")).strip() != APP_PASSCODE:
                await conn.send_json({"type": "error", "message": "合言葉が違います"})
                return
            code = str(msg.get("roomCode", "")).strip().upper()
            name = str(msg.get("name", "")).strip()[:16] or "プレイヤー"
            room = self.rooms.get(code)
            if not room:
                await conn.send_json({"type": "error", "message": f"卓コード {code} が見つかりません"})
                return
            if room.locked:
                await conn.send_json({"type": "error", "message": "この卓は幹事により入室ロックされています🔒"})
                return
            if room.phase != "lobby":
                await conn.send_json({"type": "error", "message": "この卓はすでに対戦中です"})
                return
            if len(room.players) >= MAX_PLAYERS:
                await conn.send_json({"type": "error", "message": f"卓が満員です（最大{MAX_PLAYERS}人）"})
                return

            pid = f"p-{secrets.token_hex(4)}"
            room.players[pid] = {
                "id": pid,
                "name": name,
                "isBot": False,
                "ready": False,
                "hp": MAX_HP,
                "maxHp": MAX_HP,
                "hand": [],
                "cooldowns": {},
                "speedBonus": 0,
            }
            room.connections[pid] = conn
            room.touch()
            conn.player_id = pid
            conn.room_code = code
            origin = conn.public_origin or f"http://{self.lan_ip}:{PORT}"
            await conn.send_json(
                {
                    "type": "joined",
                    "playerId": pid,
                    "roomCode": code,
                    "joinUrl": f"{origin}/?room={code}",
                    "state": room.public_state(),
                }
            )
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if not conn.room_code or conn.room_code not in self.rooms or not conn.player_id:
            await conn.send_json({"type": "error", "message": "卓に参加していません"})
            return

        room = self.rooms[conn.room_code]
        pid = conn.player_id
        player = room.players.get(pid)
        if not player:
            return
        room.touch()

        if mtype in ("add_card", "add_cards"):
            if room.phase != "lobby":
                return
            raw_cards = msg.get("cards") if mtype == "add_cards" else [msg.get("card") or {}]
            if not isinstance(raw_cards, list):
                return
            added_count = 0
            for card in raw_cards[:30]:
                if len(room.card_pool) >= MAX_POOL_CARDS:
                    await conn.send_json({"type": "error", "message": f"プールは最大{MAX_POOL_CARDS}枚までです"})
                    break
                if not isinstance(card, dict):
                    continue
                img_data = str(card.get("imageData", ""))
                if len(img_data) > 180_000:
                    img_data = ""
                ability_id = str(card.get("abilityId", "kanpai_counter"))
                if ability_id not in ABILITY_DEFS:
                    ability_id = "kanpai_counter"
                ab_def = ABILITY_DEFS[ability_id]
                clean_card = {
                    "id": f"c-{secrets.token_hex(4)}",
                    "creatorId": pid,
                    "creatorName": player["name"],
                    "name": str(card.get("name", "なぞのカード"))[:24],
                    "title": str(card.get("title", "【酔いどれの】"))[:18],
                    "element": str(card.get("element", "spark"))[:12],
                    "elementLabel": str(card.get("elementLabel", "⚡カオス"))[:12],
                    "rarity": str(card.get("rarity", "R"))[:4],
                    "power": max(1, min(10, int(card.get("power", 5)))),
                    "defense": max(1, min(10, int(card.get("defense", 5)))),
                    "speed": max(1, min(10, int(card.get("speed", 5)))),
                    "drunk": max(1, min(10, int(card.get("drunk", card.get("chaos", 5))))),
                    "abilityId": ability_id,
                    "abilityName": ab_def["name"],
                    "abilityShort": ab_def["short"],
                    "abilityDesc": ab_def["desc"],
                    "flavor": str(card.get("flavor", ""))[:90],
                    "tags": [str(t)[:14] for t in (card.get("tags") or [])[:5]],
                    "accentColor": str(card.get("accentColor", "#f59e0b"))[:16],
                    "privacyMode": str(card.get("privacyMode", "pixel"))[:16],
                    "imageData": img_data,
                }
                room.card_pool.append(clean_card)
                added_count += 1
            if added_count > 0:
                await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "remove_card":
            if room.phase != "lobby":
                return
            cid = str(msg.get("cardId", ""))
            room.card_pool = [
                c
                for c in room.card_pool
                if not (c["id"] == cid and (c.get("creatorId") == pid or pid == room.host_id))
            ]
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "toggle_ready":
            if room.phase != "lobby":
                return
            player["ready"] = not player["ready"]
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "toggle_lock":
            if pid != room.host_id or room.phase != "lobby":
                return
            room.locked = not room.locked
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "add_bot":
            if pid != room.host_id or room.phase != "lobby":
                return
            if not room.add_bot():
                await conn.send_json({"type": "error", "message": f"これ以上追加できません（最大{MAX_PLAYERS}人）"})
                return
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "remove_bot":
            if pid != room.host_id or room.phase != "lobby":
                return
            bot_id = str(msg.get("botId", ""))
            if room.remove_bot(bot_id):
                await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "start_battle":
            if pid != room.host_id or room.phase != "lobby":
                return
            ok, reason = room.can_start()
            if not ok:
                await conn.send_json({"type": "error", "message": reason})
                return
            room.start_battle()
            await room.broadcast({"type": "battle_started", "state": room.public_state()})
            return

        if mtype == "play_card":
            if room.phase != "battle" or player["hp"] <= 0:
                return
            card_id = str(msg.get("cardId", ""))
            target_id = str(msg.get("targetId", ""))
            card = next((c for c in player["hand"] if c["id"] == card_id), None)
            if not card:
                await conn.send_json({"type": "error", "message": "手札にそのカードがありません"})
                return
            if player["cooldowns"].get(card_id, 0) > 0 and len(player["hand"]) > 1:
                await conn.send_json({"type": "error", "message": "このカードは1ターン休憩中です"})
                return
            room.selections[pid] = {"cardId": card_id, "targetId": target_id}
            if room.all_alive_selected():
                guard = 0
                while room.phase == "battle" and room.all_alive_selected() and guard < 30:
                    result = room.resolve_round()
                    await room.broadcast(result)
                    guard += 1
            else:
                await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "rematch":
            if pid != room.host_id:
                return
            room.phase = "lobby"
            room.round_num = 0
            room.winner_id = None
            room.mvp_card = None
            room.last_round_events = []
            room.selections = {}
            room.draw_deck = []
            room.discard_pile = []
            for p in room.players.values():
                p["hp"] = MAX_HP
                p["hand"] = []
                p["cooldowns"] = {}
                p["speedBonus"] = 0
                if not p["isBot"]:
                    p["ready"] = False
            await room.broadcast({"type": "state", "state": room.public_state()})
            return

        if mtype == "reaction":
            emoji = str(msg.get("emoji", "🍻"))[:4]
            await room.broadcast(
                {
                    "type": "reaction",
                    "fromName": player["name"],
                    "emoji": emoji,
                }
            )
            return

    async def handle_disconnect(self, conn: WSConnection) -> None:
        if not conn.room_code or conn.room_code not in self.rooms:
            return
        room = self.rooms[conn.room_code]
        pid = conn.player_id
        if pid:
            room.connections.pop(pid, None)
            room.players.pop(pid, None)
            room.selections.pop(pid, None)
            if room.host_id == pid:
                next_human = next((k for k, p in room.players.items() if not p["isBot"]), None)
                if next_human:
                    room.host_id = next_human
        self._cleanup_room_if_empty(conn.room_code)
        if conn.room_code in self.rooms:
            if room.phase == "battle" and room.all_alive_selected():
                guard = 0
                while room.phase == "battle" and room.all_alive_selected() and guard < 30:
                    result = room.resolve_round()
                    await room.broadcast(result)
                    guard += 1
            else:
                await room.broadcast({"type": "state", "state": room.public_state()})

    def _call_optional_text_llm(self, body: dict[str, Any]) -> dict[str, Any] | None:
        tags = [str(t)[:20] for t in (body.get("tags") or [])[:6]]
        color_name = str(body.get("colorName", ""))[:16]
        vibe = str(body.get("vibe", ""))[:24]
        ability_keys = list(ABILITY_DEFS.keys())

        prompt = (
            "あなたは飲み会カードゲームのカード生成マスターです。\n"
            "以下の「画像から端末内で抽出されたテキストタグ」だけをもとに、面白くてクスッと笑えるカード1枚をJSONで返してください。\n"
            f"- 抽出タグ: {', '.join(tags) if tags else '謎の物体'}\n"
            f"- 色味: {color_name}\n"
            f"- 雰囲気: {vibe}\n"
            f"- abilityId は次から必ず1つ選ぶ: {', '.join(ability_keys)}\n"
            '出力は厳密なJSONのみ: {"title":"【〇〇の】","name":"カード名(14文字以内)","abilityId":"...","flavor":"一言解説(35文字以内)"}'
        )

        gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if gemini_key:
            model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
            req_payload = json.dumps(
                {
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 1.0},
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                url, data=req_payload, headers={"Content-Type": "application/json"}, method="POST"
            )
            try:
                with urllib.request.urlopen(req, timeout=8) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    text = data["candidates"][0]["content"]["parts"][0]["text"]
                    parsed = json.loads(text)
                    if parsed.get("abilityId") in ABILITY_DEFS:
                        parsed["source"] = "gemini_text_tags_only"
                        return parsed
            except Exception:
                pass

        ollama_model = os.environ.get("OLLAMA_MODEL", "").strip()
        if ollama_model:
            req_payload = json.dumps(
                {
                    "model": ollama_model,
                    "prompt": prompt,
                    "format": "json",
                    "stream": False,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                "http://127.0.0.1:11434/api/generate",
                data=req_payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    parsed = json.loads(data.get("response", "{}"))
                    if parsed.get("abilityId") in ABILITY_DEFS:
                        parsed["source"] = f"ollama_local:{ollama_model}"
                        return parsed
            except Exception:
                pass

        return None

    async def handle_client(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=15)
        except Exception:
            writer.close()
            return

        head_text = raw_head.decode("iso-8859-1", errors="replace")
        lines = head_text.split("\r\n")
        if not lines:
            writer.close()
            return

        parts = lines[0].split(" ")
        if len(parts) < 2:
            writer.close()
            return
        method, full_path = parts[0], parts[1]
        path = full_path.split("?", 1)[0]

        headers: dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        peer = writer.get_extra_info("peername") if hasattr(writer, "get_extra_info") else None
        raw_ip = peer[0] if isinstance(peer, tuple) and peer else "127.0.0.1"
        client_ip = headers.get("x-forwarded-for", "").split(",")[0].strip() or raw_ip

        # Healthcheck endpoint for Render / Fly.io / Uptime probes
        if method == "GET" and path == "/healthz":
            await self._send_http(writer, 200, "text/plain; charset=utf-8", b"ok")
            return

        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            if self.ip_conns.get(client_ip, 0) >= MAX_CONNS_PER_IP:
                await self._send_http(writer, 429, "text/plain; charset=utf-8", b"Too Many Connections")
                return
            self.ip_conns[client_ip] = self.ip_conns.get(client_ip, 0) + 1

            key = headers.get("sec-websocket-key", "")
            accept = base64.b64encode(
                hashlib.sha1((key + WS_GUID).encode("ascii")).digest()
            ).decode("ascii")
            handshake = (
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
            )
            writer.write(handshake.encode("ascii"))
            await writer.drain()

            origin = self._compute_public_origin(headers)
            ws = WSConnection(reader, writer, client_ip=client_ip, public_origin=origin)
            try:
                while True:
                    msg = await ws.recv_message()
                    if msg is None:
                        break
                    await self.handle_ws_message(ws, msg)
            finally:
                self.ip_conns[client_ip] = max(0, self.ip_conns.get(client_ip, 1) - 1)
                if self.ip_conns[client_ip] == 0:
                    self.ip_conns.pop(client_ip, None)
                await self.handle_disconnect(ws)
                await ws.close()
            return

        content_length = int(headers.get("content-length", "0") or "0")
        body_bytes = b""
        if 0 < content_length <= 512_000:
            body_bytes = await reader.readexactly(content_length)

        if method == "GET" and path == "/api/info":
            ai_mode = "local_engine"
            if os.environ.get("GEMINI_API_KEY"):
                ai_mode = "hybrid_gemini_tags_only"
            elif os.environ.get("OLLAMA_MODEL"):
                ai_mode = f"hybrid_ollama_local ({os.environ.get('OLLAMA_MODEL')})"
            payload = {
                "joinBaseUrl": self._compute_public_origin(headers),
                "aiMode": ai_mode,
                "passcodeRequired": bool(APP_PASSCODE),
                "activeRooms": len(self.rooms),
                "maxPlayers": MAX_PLAYERS,
            }
            await self._send_http(writer, 200, "application/json; charset=utf-8", json.dumps(payload).encode("utf-8"))
            return

        if method == "POST" and path == "/api/generate-card":
            try:
                req_json = json.loads(body_bytes.decode("utf-8") or "{}")
            except json.JSONDecodeError:
                req_json = {}
            if "imageData" in req_json or "image" in req_json:
                await self._send_http(
                    writer,
                    400,
                    "application/json; charset=utf-8",
                    json.dumps({"error": "画像は送信しないでください（テキストタグのみ許可）"}).encode("utf-8"),
                )
                return
            loop = asyncio.get_running_loop()
            llm_result = await loop.run_in_executor(None, self._call_optional_text_llm, req_json)
            resp_obj = {"usedLlm": llm_result is not None, "cardText": llm_result}
            await self._send_http(
                writer,
                200,
                "application/json; charset=utf-8",
                json.dumps(resp_obj, ensure_ascii=False).encode("utf-8"),
            )
            return

        if method == "GET":
            rel = "index.html" if path == "/" else path.lstrip("/")
            target = (PUBLIC_DIR / rel).resolve()
            if PUBLIC_DIR.resolve() not in target.parents and target != PUBLIC_DIR.resolve():
                await self._send_http(writer, 403, "text/plain", b"Forbidden")
                return
            if target.is_file():
                ctype, _ = mimetypes.guess_type(str(target))
                if not ctype:
                    ctype = "application/octet-stream"
                if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                    ctype += "; charset=utf-8"
                await self._send_http(writer, 200, ctype, target.read_bytes())
                return

        await self._send_http(writer, 404, "text/plain; charset=utf-8", b"Not Found")

    async def _send_http(
        self, writer: asyncio.StreamWriter, status: int, content_type: str, body: bytes
    ) -> None:
        reason = {
            200: "OK",
            400: "Bad Request",
            403: "Forbidden",
            404: "Not Found",
            429: "Too Many Requests",
        }.get(status, "OK")
        header = (
            f"HTTP/1.1 {status} {reason}\r\n"
            f"Content-Type: {content_type}\r\n"
            f"Content-Length: {len(body)}\r\n"
            "Cache-Control: no-store\r\n"
            "X-Content-Type-Options: nosniff\r\n"
            "X-Frame-Options: DENY\r\n"
            "Referrer-Policy: no-referrer\r\n"
            "Connection: close\r\n\r\n"
        )
        try:
            writer.write(header.encode("ascii") + body)
            await writer.drain()
        except OSError:
            pass
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except OSError:
                pass


async def main() -> None:
    app = NomiServer()
    server = await asyncio.start_server(app.handle_client, HOST, PORT)
    reaper_task = asyncio.create_task(app.idle_reaper_loop())
    print("=" * 60)
    print("  🍻 NOMI-CARD BATTLE (宴会フォトTCG) 起動しました！")
    print(f"  ローカル    : http://localhost:{PORT}")
    print(f"  同一Wi-Fi   : http://{app.lan_ip}:{PORT}")
    if PUBLIC_URL:
        print(f"  公開URL     : {PUBLIC_URL}")
    if APP_PASSCODE:
        print("  🔑 合言葉ゲート: ON（APP_PASSCODE設定済み）")
    print("  🔒 プライバシー＆安全設計: RAM一時保持のみ / 30分無操作自動消去 / 6桁コード")
    print("=" * 60)
    try:
        async with server:
            await server.serve_forever()
    finally:
        reaper_task.cancel()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nサーバーを終了しました。")
