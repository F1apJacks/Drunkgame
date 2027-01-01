/**
 * On-Device Image Analyzer & Privacy Filter Engine
 * - Runs 100% inside the user's smartphone/PC browser.
 * - Raw images are NEVER sent to any external AI server.
 * - Re-encoding through <canvas> automatically strips EXIF / GPS metadata.
 */

const COCO_TO_JA = {
  person: { tag: "人物", vibe: "人間パワー" },
  bottle: { tag: "ボトル・お酒", vibe: "酒場ムード" },
  "wine glass": { tag: "ワイングラス", vibe: "おしゃれ酔い" },
  cup: { tag: "グラス・ジョッキ", vibe: "乾杯バイブス" },
  bowl: { tag: "ラーメン・丼", vibe: "締めメシ" },
  pizza: { tag: "ピザ", vibe: "パリピ飯" },
  cake: { tag: "スイーツ", vibe: "甘党オーラ" },
  donut: { tag: "ドーナツ", vibe: "糖分チャージ" },
  sandwich: { tag: "サンドイッチ", vibe: "軽食スピード" },
  "hot dog": { tag: "屋台グルメ", vibe: "お祭り感" },
  banana: { tag: "フルーツ", vibe: "南国テンション" },
  apple: { tag: "リンゴ", vibe: "フレッシュ" },
  orange: { tag: "柑橘系", vibe: "サワー感" },
  cat: { tag: "ネコ", vibe: "気まぐれ神" },
  dog: { tag: "イヌ", vibe: "忠誠ダッシュ" },
  bird: { tag: "トリ", vibe: "空中機動" },
  "cell phone": { tag: "スマホ", vibe: "SNS映え" },
  laptop: { tag: "ノートPC", vibe: "残業明け" },
  keyboard: { tag: "キーボード", vibe: "エンジニア魂" },
  tv: { tag: "モニター", vibe: "深夜テンション" },
  remote: { tag: "リモコン", vibe: "カラオケ選曲" },
  car: { tag: "クルマ", vibe: "爆速ドライブ" },
  bicycle: { tag: "チャリ", vibe: "爆走帰宅" },
  train: { tag: "電車・終電", vibe: "終電チャレンジ" },
  bus: { tag: "バス", vibe: "深夜移動" },
  chair: { tag: "イス", vibe: "居酒屋の席" },
  "dining table": { tag: "テーブル", vibe: "宴会卓" },
  couch: { tag: "ソファ", vibe: "宅飲みモード" },
  "potted plant": { tag: "観葉植物", vibe: "マイナスイオン" },
  book: { tag: "本・メニュー", vibe: "頭脳派" },
  clock: { tag: "時計", vibe: "深夜の気配" },
  "teddy bear": { tag: "ぬいぐるみ", vibe: "癒やし系" },
  umbrella: { tag: "傘", vibe: "雨の帰り道" },
  backpack: { tag: "バッグ", vibe: "旅人スタイル" },
  handbag: { tag: "カバン", vibe: "お出かけ" },
  tie: { tag: "ネクタイ", vibe: "仕事帰りサラリーマン" },
  fork: { tag: "カトラリー", vibe: "ディナー感" },
  knife: { tag: "ナイフ", vibe: "切れ味抜群" },
  spoon: { tag: "スプーン", vibe: "まろやか" },
};

const COLOR_BUCKETS = [
  { key: "red", name: "情熱レッド", element: "fire", hex: "#ef4444" },
  { key: "orange", name: "乾杯アンバー", element: "spark", hex: "#f59e0b" },
  { key: "yellow", name: "ネオンゴールド", element: "light", hex: "#eab308" },
  { key: "green", name: "癒やしグリーン", element: "heal", hex: "#22c55e" },
  { key: "cyan", name: "クールシアン", element: "cool", hex: "#06b6d4" },
  { key: "blue", name: "深夜ブルー", element: "cool", hex: "#3b82f6" },
  { key: "purple", name: "妖艶パープル", element: "night", hex: "#a855f7" },
  { key: "pink", name: "パリピピンク", element: "light", hex: "#ec4899" },
  { key: "dark", name: "漆黒ミッドナイト", element: "night", hex: "#8b5cf6" },
  { key: "mono", name: "モノクロシック", element: "cool", hex: "#94a3b8" },
];

class OnDeviceAnalyzer {
  constructor() {
    this.cocoModel = null;
    this.modelState = "idle"; // idle | loading | ready | fallback
    this.loadPromise = null;
  }

  /**
   * Lazily load TensorFlow.js + COCO-SSD strictly in-browser.
   * Falls back cleanly if offline or blocked.
   */
  async ensureOnDeviceModel(onStatus) {
    if (this.modelState === "ready") return true;
    if (this.modelState === "fallback") return false;
    if (this.loadPromise) return this.loadPromise;

    this.modelState = "loading";
    if (onStatus) onStatus("端末内AI（物体認識モデル）を準備中…");

    this.loadPromise = (async () => {
      try {
        await this._loadScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js");
        await this._loadScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
        if (window.cocoSsd) {
          this.cocoModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
          this.modelState = "ready";
          if (onStatus) onStatus("🔒 端末内AI稼働中（画像は外部AIに送信されません）");
          return true;
        }
      } catch (_err) {
        // Offline or CDN unavailable -> instant local visual analyzer handles everything
      }
      this.modelState = "fallback";
      if (onStatus) onStatus("🔒 ローカル視覚解析モード（完全オフライン・外部送信ゼロ）");
      return false;
    })();

    return this.loadPromise;
  }

  _loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      const timer = setTimeout(() => reject(new Error("timeout")), 8000);
      s.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      s.onerror = () => {
        clearTimeout(timer);
        reject(new Error("load failed"));
      };
      document.head.appendChild(s);
    });
  }

  /**
   * Decode File/Blob fast via ObjectURL (avoids slow multi-MB FileReader base64 encoding).
   */
  loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error("画像の読み込みに失敗しました"));
      };
      img.src = objUrl;
    });
  }

  /**
   * Decode DataURL into an HTMLImageElement.
   */
  loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
      img.src = src;
    });
  }

  /**
   * Render privacy-filtered & EXIF-stripped thumbnail DataURL (320x240).
   */
  renderFilteredCardImage(img, mode = "pixel") {
    const W = 320;
    const H = 240;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Center-crop cover fit
    const scale = Math.max(W / img.width, H / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const dx = (W - drawW) / 2;
    const dy = (H - drawH) / 2;

    if (mode === "pixel") {
      // Retro pixel art: hides faces/personal details while looking awesome!
      const smallW = 48;
      const smallH = 36;
      const tiny = document.createElement("canvas");
      tiny.width = smallW;
      tiny.height = smallH;
      const tctx = tiny.getContext("2d");
      tctx.drawImage(img, dx * (smallW / W), dy * (smallH / H), drawW * (smallW / W), drawH * (smallH / H));

      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tiny, 0, 0, W, H);
    } else if (mode === "poster") {
      // Comic / trading card posterization filter
      ctx.drawImage(img, dx, dy, drawW, drawH);
      const imgData = ctx.getImageData(0, 0, W, H);
      const d = imgData.data;
      const levels = 5;
      const step = 255 / (levels - 1);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.round(d[i] / step) * step;
        d[i + 1] = Math.round(d[i + 1] / step) * step;
        d[i + 2] = Math.round(d[i + 2] / step) * step;
      }
      ctx.putImageData(imgData, 0, 0);
    } else if (mode === "silhouette") {
      // Maximum privacy neon silhouette filter
      ctx.drawImage(img, dx, dy, drawW, drawH);
      const imgData = ctx.getImageData(0, 0, W, H);
      const d = imgData.data;
      let sumLum = 0;
      for (let i = 0; i < d.length; i += 4) {
        sumLum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      const threshold = sumLum / (W * H);
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum < threshold * 0.92) {
          d[i] = 18;
          d[i + 1] = 14;
          d[i + 2] = 42;
        } else {
          d[i] = 245;
          d[i + 1] = 158;
          d[i + 2] = 11;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    } else {
      // "original": resized + EXIF stripped via canvas re-encode
      ctx.drawImage(img, dx, dy, drawW, drawH);
    }

    return canvas.toDataURL("image/jpeg", 0.78);
  }

  /**
   * Full on-device image analysis (Visual features + optional COCO-SSD object recognition).
   * Returns ONLY structured metadata/tags (no raw image sent anywhere).
   */
  async analyze(img, onStatus) {
    // 1. Visual feature extraction on a small offscreen canvas
    const W = 96;
    const H = 72;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, W, H);
    const pixels = ctx.getImageData(0, 0, W, H).data;

    let rSum = 0, gSum = 0, bSum = 0;
    let lumSum = 0, lumSqSum = 0, satSum = 0;
    let skinCount = 0;
    const hueBins = new Array(8).fill(0);
    let vividPixels = 0;

    const lumGrid = new Float32Array(W * H);
    for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      rSum += r;
      gSum += g;
      bSum += b;

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lumGrid[p] = lum;
      lumSum += lum;
      lumSqSum += lum * lum;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;
      const sat = max === 0 ? 0 : delta / max;
      satSum += sat;

      // Simple skin-tone heuristic for local portrait detection fallback
      if (r > 95 && g > 40 && b > 20 && r > g && r > b && Math.abs(r - g) > 15 && delta > 15) {
        skinCount++;
      }

      if (sat > 0.24 && max > 45) {
        vividPixels++;
        let hue = 0;
        if (delta > 0) {
          if (max === r) hue = ((g - b) / delta) % 6;
          else if (max === g) hue = (b - r) / delta + 2;
          else hue = (r - g) / delta + 4;
          hue = Math.round(hue * 60);
          if (hue < 0) hue += 360;
        }
        if (hue < 20 || hue >= 340) hueBins[0]++; // red
        else if (hue < 48) hueBins[1]++; // orange
        else if (hue < 75) hueBins[2]++; // yellow
        else if (hue < 160) hueBins[3]++; // green
        else if (hue < 205) hueBins[4]++; // cyan
        else if (hue < 255) hueBins[5]++; // blue
        else if (hue < 305) hueBins[6]++; // purple
        else hueBins[7]++; // pink
      }
    }

    const total = W * H;
    const avgLum = lumSum / total; // 0..255
    const variance = Math.max(0, lumSqSum / total - avgLum * avgLum);
    const contrast = Math.min(100, Math.round((Math.sqrt(variance) / 90) * 100));
    const brightness = Math.round((avgLum / 255) * 100);
    const saturation = Math.round((satSum / total) * 100);
    const skinRatio = skinCount / total;

    // Edge / detail energy (Sobel-like) -> Speed & Chaos
    let edgeSum = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const idx = y * W + x;
        const gx = Math.abs(lumGrid[idx + 1] - lumGrid[idx - 1]);
        const gy = Math.abs(lumGrid[idx + W] - lumGrid[idx - W]);
        edgeSum += gx + gy;
      }
    }
    const edgeEnergy = Math.min(100, Math.round((edgeSum / ((W - 2) * (H - 2)) / 65) * 100));

    // Deterministic perceptual seed from image content
    let hashSeed = 2166136261;
    for (let i = 0; i < lumGrid.length; i += 17) {
      hashSeed ^= Math.round(lumGrid[i]);
      hashSeed = Math.imul(hashSeed, 16777619);
    }
    hashSeed = hashSeed >>> 0;

    // Dominant color bucket
    let colorBucket;
    if (brightness < 24 && vividPixels < total * 0.25) {
      colorBucket = COLOR_BUCKETS.find((c) => c.key === "dark");
    } else if (saturation < 14) {
      colorBucket = COLOR_BUCKETS.find((c) => c.key === "mono");
    } else {
      let bestBin = 0;
      for (let i = 1; i < hueBins.length; i++) {
        if (hueBins[i] > hueBins[bestBin]) bestBin = i;
      }
      colorBucket = COLOR_BUCKETS[bestBin];
    }

    // 2. Non-blocking in-browser TensorFlow.js COCO-SSD object recognition:
    //    NEVER block card creation waiting for model download!
    //    Uses COCO-SSD immediately if already warmed up in RAM; otherwise instant visual analysis.
    const detectedTags = [];
    const detectedVibes = [];
    let rawDetections = [];
    let usedVisionAi = false;

    if (this.modelState === "ready" && this.cocoModel) {
      try {
        const detCanvas = document.createElement("canvas");
        const dw = Math.min(256, img.width);
        const dh = Math.max(1, Math.round((img.height / img.width) * dw));
        detCanvas.width = dw;
        detCanvas.height = dh;
        detCanvas.getContext("2d").drawImage(img, 0, 0, dw, dh);
        rawDetections = await this.cocoModel.detect(detCanvas, 5, 0.35);
        usedVisionAi = true;

        let personCount = 0;
        for (const det of rawDetections) {
          if (det.class === "person") personCount++;
          const mapped = COCO_TO_JA[det.class];
          if (mapped) {
            if (!detectedTags.includes(mapped.tag)) detectedTags.push(mapped.tag);
            if (!detectedVibes.includes(mapped.vibe)) detectedVibes.push(mapped.vibe);
          }
        }
        if (personCount >= 2) {
          detectedTags.unshift("グループ集合");
          detectedVibes.unshift("飲み会テンション");
        }
      } catch (_err) {
        // Instant fallback
      }
    } else if (this.modelState === "idle") {
      // Kick off silent background warmup for future photos without blocking now
      this.ensureOnDeviceModel(onStatus);
    }

    // Supplement with visual heuristics when needed
    if (detectedTags.length === 0) {
      if (skinRatio > 0.22) {
        detectedTags.push("人物・ポートレート");
        detectedVibes.push("主役オーラ");
      }
      if (brightness < 35) {
        detectedTags.push("夜のムード");
        detectedVibes.push("深夜の酒場");
      } else if (brightness > 72) {
        detectedTags.push("まぶしい光");
        detectedVibes.push("陽キャ全開");
      }
      if (edgeEnergy > 60) {
        detectedTags.push("カオス密度");
        detectedVibes.push("情報量過多");
      }
      if (colorBucket.key === "orange" || colorBucket.key === "yellow") {
        detectedTags.push("黄金の輝き");
      } else if (colorBucket.key === "green") {
        detectedTags.push("自然・癒やし");
      } else if (colorBucket.key === "red" || colorBucket.key === "pink") {
        detectedTags.push("情熱エネルギー");
      } else if (colorBucket.key === "blue" || colorBucket.key === "cyan") {
        detectedTags.push("クール空間");
      }
    }

    const vibeText =
      detectedVibes[0] ||
      (brightness < 38 ? "深夜の酒場バイブス" : edgeEnergy > 58 ? "ハイテンションカオス" : "まったりチル空間");

    return {
      usedVisionAi,
      tags: detectedTags.slice(0, 4),
      vibe: vibeText,
      colorKey: colorBucket.key,
      colorName: colorBucket.name,
      element: colorBucket.element,
      accentColor: colorBucket.hex,
      brightness,
      contrast,
      saturation,
      edgeEnergy,
      skinRatio: Math.round(skinRatio * 100),
      aspectRatio: Number((img.width / Math.max(1, img.height)).toFixed(2)),
      hashSeed,
      rawCount: rawDetections.length,
    };
  }

  /**
   * Generate fun sample images locally via <canvas> so users can test immediately
   * without hunting for files on their PC/phone.
   */
  createSampleImageDataUrl(kind) {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const ctx = c.getContext("2d");

    if (kind === "beer") {
      const g = ctx.createLinearGradient(0, 0, 0, 240);
      g.addColorStop(0, "#fef3c7");
      g.addColorStop(0.26, "#ffffff");
      g.addColorStop(0.32, "#f59e0b");
      g.addColorStop(1, "#b45309");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      for (let i = 0; i < 36; i++) {
        ctx.beginPath();
        ctx.arc(30 + (i * 47) % 260, 80 + (i * 29) % 150, 3 + (i % 6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = "bold 76px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🍺", 160, 165);
    } else if (kind === "night") {
      const g = ctx.createLinearGradient(0, 0, 320, 240);
      g.addColorStop(0, "#0f172a");
      g.addColorStop(0.6, "#312e81");
      g.addColorStop(1, "#581c87");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 320, 240);
      const colors = ["#ec4899", "#38bdf8", "#facc15", "#a855f7"];
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.fillRect(20 + (i * 31) % 280, 90 + (i * 19) % 120, 14, 14);
      }
      ctx.font = "bold 72px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🌃", 160, 150);
    } else if (kind === "cat") {
      const g = ctx.createLinearGradient(0, 0, 320, 240);
      g.addColorStop(0, "#065f46");
      g.addColorStop(1, "#10b981");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = "rgba(255,255,255,0.2)";
      ctx.beginPath();
      ctx.arc(160, 120, 82, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "bold 88px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🐱", 160, 152);
    } else {
      const g = ctx.createLinearGradient(0, 0, 320, 240);
      g.addColorStop(0, "#dc2626");
      g.addColorStop(1, "#f97316");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.arc(160, 118, 72, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "bold 84px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("😎", 160, 148);
    }
    return c.toDataURL("image/jpeg", 0.88);
  }
}

window.onDeviceAnalyzer = new OnDeviceAnalyzer();
