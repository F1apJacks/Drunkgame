/**
 * Lightweight QR code helper for the drinking-party lobby.
 * Loads qrcodejs from CDN when online, or falls back to a crisp shareable URL card.
 */
window.renderLobbyQr = function renderLobbyQr(containerEl, url) {
  containerEl.innerHTML = "";
  if (!url) return;

  const drawWithLib = () => {
    containerEl.innerHTML = "";
    try {
      new window.QRCode(containerEl, {
        text: url,
        width: 128,
        height: 128,
        colorDark: "#0f172a",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
    } catch (_e) {
      containerEl.innerHTML = `<div class="qr-fallback">URLを共有して参加</div>`;
    }
  };

  if (window.QRCode) {
    drawWithLib();
    return;
  }

  containerEl.innerHTML = `<div class="qr-fallback">QR生成中…</div>`;
  const script = document.createElement("script");
  script.src = "https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js";
  script.async = true;
  script.onload = drawWithLib;
  script.onerror = () => {
    containerEl.innerHTML = `<div class="qr-fallback">同じWi-Fiから<br>URLを開いて参加</div>`;
  };
  document.head.appendChild(script);
};
