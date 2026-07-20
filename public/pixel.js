/**
 * NerTracker Pixel v1
 *
 * Snippet leve para o cliente instalar no site/loja e capturar
 * clique + visitor ID amarrados ao pixel key configurado em
 * Configurações → API key (pixel).
 *
 * Uso:
 *   <script async src="https://nertracker.lovable.app/pixel.js"
 *           data-pixel-key="PIXEL_KEY_AQUI"></script>
 *
 * Eventos capturados automaticamente: pageview, utm_*, click em
 * links marcados com [data-nt-event]. Também expõe window.nt(name, props).
 */
(function () {
  try {
    var s = document.currentScript;
    var key = (s && s.getAttribute("data-pixel-key")) || "";
    if (!key) return;

    var API = (s && s.getAttribute("data-endpoint")) ||
      "https://nertracker.lovable.app/api/public/pixel";

    var VKEY = "nt.vid";
    var vid = null;
    try { vid = localStorage.getItem(VKEY); } catch (_) {}
    if (!vid) {
      vid = (crypto && crypto.randomUUID ? crypto.randomUUID()
        : "v-" + Date.now() + "-" + Math.random().toString(36).slice(2));
      try { localStorage.setItem(VKEY, vid); } catch (_) {}
    }

    function utms() {
      var q = new URLSearchParams(location.search);
      var o = {};
      ["utm_source","utm_medium","utm_campaign","utm_term","utm_content","gclid","fbclid"].forEach(function (k) {
        var v = q.get(k); if (v) o[k] = v;
      });
      return o;
    }

    function send(event, props) {
      var body = {
        key: key, vid: vid, event: event,
        url: location.href, ref: document.referrer || null,
        ts: Date.now(), utm: utms(), props: props || {},
      };
      try {
        var blob = new Blob([JSON.stringify(body)], { type: "application/json" });
        if (navigator.sendBeacon && navigator.sendBeacon(API, blob)) return;
      } catch (_) {}
      try {
        fetch(API, { method: "POST", body: JSON.stringify(body),
          headers: { "content-type": "application/json" }, keepalive: true });
      } catch (_) {}
    }

    window.nt = send;
    send("pageview");

    document.addEventListener("click", function (e) {
      var el = e.target && e.target.closest && e.target.closest("[data-nt-event]");
      if (!el) return;
      send(el.getAttribute("data-nt-event") || "click",
        { href: el.getAttribute("href") || null, text: (el.textContent || "").trim().slice(0, 80) });
    }, { passive: true });
  } catch (_) { /* nunca quebre a página do cliente */ }
})();
