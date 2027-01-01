/**
 * Card Generator Engine (Hybrid-Ready: Local Rich Engine + Optional Text-Tag-Only AI)
 * - NEVER transmits images to any AI backend.
 * - Uses only extracted text tags & visual statistics to build stats, quirky abilities,
 *   titles, names, and drinking-party flavor text.
 */

const ELEMENT_META = {
  fire: { label: "🔥情熱", color: "#ef4444" },
  cool: { label: "❄️冷静", color: "#38bdf8" },
  spark: { label: "⚡カオス", color: "#f59e0b" },
  heal: { label: "🌿癒やし", color: "#22c55e" },
  night: { label: "🌙夜行", color: "#a855f7" },
  light: { label: "✨光輝", color: "#ec4899" },
};

const ABILITIES = {
  kanpai_counter: {
    name: "乾杯カウンター",
    short: "後攻+3",
    desc: "後攻なら ATK+3",
    tags: ["ボトル・お酒", "グラス・ジョッキ", "黄金の輝き", "人物"],
  },
  warikan_curse: {
    name: "割り勘の呪い",
    short: "HP平均",
    desc: "互いのHPを平均化",
    tags: ["スマホ", "ノートPC", "クール空間", "本・メニュー"],
  },
  nijikai_drag: {
    name: "二次会連行",
    short: "全体3",
    desc: "敵全員3ダメ＆次SPD+3",
    tags: ["グループ集合", "夜のムード", "テーブル", "リモコン"],
  },
  drunk_step: {
    name: "酔いステップ",
    short: "軽減-3",
    desc: "被ダメ-3＆自HP+2",
    tags: ["ネコ", "トリ", "人物・ポートレート", "ぬいぐるみ"],
  },
  last_train_dash: {
    name: "終電ダッシュ",
    short: "最速",
    desc: "最速先制＆自HP-2",
    tags: ["電車・終電", "クルマ", "チャリ", "イヌ", "情熱エネルギー"],
  },
  flash_blind: {
    name: "映えフラッシュ",
    short: "敵ATK-3",
    desc: "相手のATKを-3",
    tags: ["まぶしい光", "スイーツ", "スマホ", "ワイングラス"],
  },
  endless_otoshi: {
    name: "無限お通し",
    short: "回復3",
    desc: "自HP+3＆追加1ダメ",
    tags: ["自然・癒やし", "観葉植物", "イス", "ソファ"],
  },
  ikki_gamble: {
    name: "一気コール",
    short: "博打+4",
    desc: "表ATK+4 / 裏自ダメ3",
    tags: ["カオス密度", "ボトル・お酒", "ピザ", "情熱エネルギー"],
  },
  bill_reflect: {
    name: "お会計返し",
    short: "反撃3",
    desc: "被弾時に3ダメ反撃",
    tags: ["時計", "バッグ", "カバン", "傘", "ネクタイ"],
  },
  memory_wipe: {
    name: "記憶喪失",
    short: "無効+2",
    desc: "敵能力無効＆+2ダメ",
    tags: ["夜のムード", "モニター", "キーボード", "妖艶"],
  },
  sns_buzz: {
    name: "SNSバズ",
    short: "人数+1",
    desc: "生存人数ぶんATK+1",
    tags: ["グループ集合", "スマホ", "まぶしい光", "人物"],
  },
  shime_ramen: {
    name: "締めラーメン",
    short: "瀕死回復",
    desc: "HP10以下で回復5＆+2",
    tags: ["ラーメン・丼", "サンドイッチ", "屋台グルメ", "フルーツ"],
  },
};

const TAG_TEMPLATES = {
  "人物": {
    titles: ["【宴会の主役】", "【酔いどれの】", "【謎のオーラ】", "【盛り上げ隊長】"],
    names: ["伝説の飲み会マスター", "笑顔の終電キラー", "無敵の乾杯番長", "深夜2時のハイテンション"],
    flavors: [
      "目が合った瞬間、もう一杯注文させられる不思議なカリスマ性を持つ。",
      "普段は温厚だが、ジョッキを握るとステータスが謎に上昇する。",
    ],
  },
  "グループ集合": {
    titles: ["【パリピ軍団】", "【団結の】", "【二次会確定】"],
    names: ["オールナイト連合軍", "居酒屋占拠スクワッド", "爆笑テーブルの覇者"],
    flavors: ["人数が多いほど声がデカくなり、周囲のHPをじわじわ削ってくる。"],
  },
  "ボトル・お酒": {
    titles: ["【黄金の液体】", "【理性ブレイカー】", "【キンキンの】"],
    names: ["魔性のボトル・オブ・ナイト", "禁断のプレミアム一杯", "無限おかわりジョッキ"],
    flavors: ["『あと一口だけ』が命取り。飲めば飲むほどカオス度が跳ね上がる。"],
  },
  "グラス・ジョッキ": {
    titles: ["【とりあえずの】", "【泡まで完璧】", "【乾杯の】"],
    names: ["ファースト・キンキン生", "永遠のハイボール塔", "底なしのジョッキ"],
    flavors: ["着席30秒で召喚される宴会の基本装備。油断するとすぐ空になる。"],
  },
  "ワイングラス": {
    titles: ["【大人びた】", "【エレガント酔い】"],
    names: ["貴族のほろ酔いグラス", "おしゃれ居酒屋の刺客"],
    flavors: ["クルクル回しながら蘊蓄を語り出し、相手のスピードを奪う。"],
  },
  "ネコ": {
    titles: ["【気まぐれ神】", "【モフモフの】", "【絶対王者】"],
    names: ["居酒屋裏のボス猫", "すべてを許される猫様", "深夜のニャー・ストライカー"],
    flavors: ["何をやっても『かわいい』で許される理不尽な回避性能を誇る。"],
  },
  "イヌ": {
    titles: ["【忠誠の】", "【全力疾走】"],
    names: ["爆速ワンコ・ダッシュ", "お散歩番長ポチ"],
    flavors: ["圧倒的なスピードと純粋な眼差しで、酔っ払いの心を浄化する。"],
  },
  "ラーメン・丼": {
    titles: ["【深夜の背徳】", "【カロリーの暴力】"],
    names: ["午前2時の禁断ラーメン", "黄金スープの救世主"],
    flavors: ["翌朝のむくみを代償に、限界寸前のHPを劇的に立て直す。"],
  },
  "ピザ": {
    titles: ["【チーズ爆発】", "【宅飲みの神】"],
    names: ["熱々クワトロ・カオス", "最後の1枚争奪戦"],
    flavors: ["最後の1切れを誰が食べるかで毎回壮絶な心理戦が始まる。"],
  },
  "スマホ": {
    titles: ["【画面バキバキ】", "【通知まみれ】"],
    names: ["黒歴史カメラマン", "充電残り3%のスマホ"],
    flavors: ["酔った勢いのグループLINE誤爆を防ぐことは誰にもできない。"],
  },
  "夜のムード": {
    titles: ["【深夜テンション】", "【ネオン街の】", "【終電後の】"],
    names: ["ネオン迷宮のウォーカー", "午前3時の怪しい輝き", "帰れない夜の亡霊"],
    flavors: ["照明が暗いほど本領発揮。『もう1軒だけ』の魔力が宿っている。"],
  },
  "まぶしい光": {
    titles: ["【陽キャ全開】", "【映え確定】"],
    names: ["直視不能のフラッシュ星", "最強の映えスポット"],
    flavors: ["あまりの眩しさに、二日酔いの相手は目を細めることしかできない。"],
  },
  "自然・癒やし": {
    titles: ["【マイナスイオン】", "【休肝日の】"],
    names: ["ウコンの精霊", "緑茶ハイの守り神"],
    flavors: ["荒れ狂う飲み会の場に突如現れ、穏やかにHPを回復させていく。"],
  },
};

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class CardEngine {
  constructor() {
    this.llmEnabled = false;
    this.modeChecked = false;
    this.batchSeq = 0;
  }

  async initMode() {
    if (this.modeChecked) return null;
    this.modeChecked = true;
    try {
      const resp = await fetch("/api/info");
      if (resp.ok) {
        const info = await resp.json();
        this.llmEnabled = Boolean(info.aiMode && info.aiMode !== "local_engine");
        return info;
      }
    } catch (_e) {
      this.llmEnabled = false;
    }
    return null;
  }

  /**
   * Generate a full battle card instantly from on-device analysis + optional user keyword.
   * Skips HTTP round-trip completely when running in local_engine mode (0ms generation!).
   */
  async generateCard(analysis, imageDataUrl, privacyMode, customHint = "") {
    this.batchSeq = (this.batchSeq + 1) >>> 0;
    const rand = seededRand((analysis.hashSeed ^ Date.now() ^ (this.batchSeq * 2654435761)) >>> 0);
    const tags = [...analysis.tags];
    const cleanHint = customHint.trim().slice(0, 14);
    if (cleanHint && !tags.includes(cleanHint)) {
      tags.unshift(cleanHint);
    }

    // Balanced 4-stat generation (1..10 each): power, defense, speed, drunk
    const element = analysis.element || "spark";
    const elMeta = ELEMENT_META[element] || ELEMENT_META.spark;

    // Rarity roll determines total stat budget (~19..25 across 4 stats)
    const rarityRoll = rand() + (analysis.saturation > 55 ? 0.08 : 0);
    let rarity = "R";
    let budget = 20;
    if (rarityRoll > 0.92) {
      rarity = "UR";
      budget = 25;
    } else if (rarityRoll > 0.72) {
      rarity = "SSR";
      budget = 23;
    } else if (rarityRoll > 0.4) {
      rarity = "SR";
      budget = 21;
    }

    // Derive natural stat weights from image features so each photo has distinct personality
    const wPower = 0.7 + (analysis.saturation / 100) * 1.1 + (element === "fire" || element === "spark" ? 0.45 : 0) + rand() * 0.4;
    const wDefense = 0.7 + ((100 - analysis.edgeEnergy) / 100) * 0.9 + (element === "heal" || element === "cool" ? 0.45 : 0) + rand() * 0.4;
    const wSpeed = 0.7 + (analysis.edgeEnergy / 100) * 1.1 + (analysis.brightness / 100) * 0.5 + (element === "cool" || element === "light" ? 0.35 : 0) + rand() * 0.4;
    const wDrunk = 0.6 + (analysis.contrast / 100) * 0.9 + ((100 - analysis.brightness) / 100) * 0.6 + (element === "night" || element === "spark" ? 0.5 : 0) + rand() * 0.65;

    const wSum = wPower + wDefense + wSpeed + wDrunk;
    let power = Math.max(1, Math.min(10, Math.round((wPower / wSum) * budget)));
    let defense = Math.max(1, Math.min(10, Math.round((wDefense / wSum) * budget)));
    let speed = Math.max(1, Math.min(10, Math.round((wSpeed / wSum) * budget)));
    let drunk = Math.max(1, Math.min(10, Math.round((wDrunk / wSum) * budget)));

    // Pick matching quirky ability based on extracted tags
    const abilityKeys = Object.keys(ABILITIES);
    const matchedAbilities = abilityKeys.filter((aid) =>
      ABILITIES[aid].tags.some((t) => tags.some((ut) => ut.includes(t) || t.includes(ut)))
    );
    let abilityId =
      matchedAbilities.length > 0
        ? matchedAbilities[Math.floor(rand() * matchedAbilities.length)]
        : abilityKeys[Math.floor(rand() * abilityKeys.length)];

    // Pick title / name / flavor from local rich templates
    const primaryTag = tags.find((t) => TAG_TEMPLATES[t]) || Object.keys(TAG_TEMPLATES)[0];
    const tmpl = TAG_TEMPLATES[primaryTag] || TAG_TEMPLATES["人物"];
    let title = tmpl.titles[Math.floor(rand() * tmpl.titles.length)];
    let name = cleanHint
      ? `${cleanHint}の${["化身", "無双", "マスター", "暴走体", "伝説"][Math.floor(rand() * 5)]}`
      : tmpl.names[Math.floor(rand() * tmpl.names.length)];
    let flavor = tmpl.flavors[Math.floor(rand() * tmpl.flavors.length)];
    let textSource = "local_engine";

    // Optional Hybrid Text-Only AI Enhancement ONLY when server actually has an LLM configured!
    if (this.llmEnabled) {
      try {
        const resp = await fetch("/api/generate-card", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tags,
            colorName: analysis.colorName,
            vibe: analysis.vibe,
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.usedLlm && data.cardText) {
            const ct = data.cardText;
            if (ct.title) title = String(ct.title).slice(0, 18);
            if (ct.name) name = String(ct.name).slice(0, 22);
            if (ct.flavor) flavor = String(ct.flavor).slice(0, 80);
            if (ct.abilityId && ABILITIES[ct.abilityId]) abilityId = ct.abilityId;
            textSource = ct.source || "hybrid_llm";
          }
        }
      } catch (_err) {
        // Offline / local fallback works seamlessly
      }
    }

    const ab = ABILITIES[abilityId];

    return {
      name,
      title,
      element,
      elementLabel: elMeta.label,
      rarity,
      power,
      defense,
      speed,
      drunk,
      abilityId,
      abilityName: ab.name,
      abilityShort: ab.short,
      abilityDesc: ab.desc,
      flavor,
      tags: tags.slice(0, 4),
      accentColor: analysis.accentColor || elMeta.color,
      privacyMode,
      imageData: imageDataUrl,
      textSource,
      usedVisionAi: analysis.usedVisionAi,
    };
  }
}

window.cardEngine = new CardEngine();
window.ABILITY_CATALOG = ABILITIES;
