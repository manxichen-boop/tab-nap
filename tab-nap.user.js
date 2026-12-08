// ==UserScript==
// @name         Tab Nap 网页休眠
// @namespace    https://github.com/manxichen-boop/tab-nap
// @version      2.1.0
// @description  网页没人操作就进入休眠，整个画面和标签页图标、标题都会被替换，按唤醒键才恢复，不让别人看到你在浏览什么。休眠时间、休眠条件、图标、画面、唤醒键、手动休眠快捷键都能自己设置。
// @match        https://gemini.google.com/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// @license      MIT
// @homepageURL  https://github.com/manxichen-boop/tab-nap
// @supportURL   https://github.com/manxichen-boop/tab-nap/issues
// @updateURL    https://raw.githubusercontent.com/manxichen-boop/tab-nap/main/tab-nap.user.js
// @downloadURL  https://raw.githubusercontent.com/manxichen-boop/tab-nap/main/tab-nap.user.js
// ==/UserScript==

(function () {
  'use strict';

  const VERSION = '2.1.0';

  // =====================================================================
  // 默认设置（在设置面板里改的都会保存，不用改这里）
  // =====================================================================
  const DEFAULTS = {
    // --- 休眠条件 ---
    autoSleep: true,                        // 自动休眠；关掉就只能用快捷键手动休眠
    idleSeconds: 5,                         // 多少秒没操作后自动休眠
    pauseWhileBusy: false,                  // AI 生成回答时暂停自动休眠（默认不暂停）
    sleepOnBlur: false,                     // 切到别的标签页/窗口时立刻休眠

    // --- 唤醒与快捷键 ---
    wakeMode: 'key',                        // key：只有按唤醒键才醒；any：动一下就醒
    wakeKey: { code: 'KeyA' },              // 唤醒键：A
    sleepKey: { code: 'Slash', meta: true, shift: true },     // 手动休眠：⌘ + ?（⌘⇧/）
    settingsKey: { code: 'Comma', meta: true, shift: true },  // 打开设置：⌘⇧,

    // --- 文字 ---
    title: '💤 休息中',                      // 休眠时的标签页标题（{site} = 网站名）
    mainText: '休息中',
    hintText: '',                           // 底部提示（{wakeKey} = 唤醒键），默认不显示
    showDuration: true,

    // --- 标签页图标 ---
    iconType: 'moon',                       // moon | emoji | image
    iconEmoji: '😴',
    iconImage: '',

    // --- 画面 ---
    hidePage: true,                         // 完全遮住网页；关掉则只是模糊
    theme: 'night',                         // night | minimal | sunset | forest | custom
    bgImage: '',
    bgDim: 0.2,
    blur: 8,
    grayscale: true,
    centerType: 'moon',                     // moon | emoji | image | none
    centerEmoji: '😴',
    centerImage: '',
    accent: '#ffd77a',
    textColor: '#dfe4ff',
    stars: true,
    floatingZ: true,
  };

  const THEMES = {
    night:   'radial-gradient(ellipse at 50% 45%, rgba(28,34,70,.55) 0%, rgba(6,8,20,.88) 70%)',
    minimal: 'rgba(0,0,0,.92)',
    sunset:  'linear-gradient(160deg, rgba(60,30,90,.82) 0%, rgba(200,90,60,.72) 100%)',
    forest:  'linear-gradient(180deg, rgba(12,44,32,.85) 0%, rgba(4,18,12,.93) 100%)',
  };
  const SOLID_BASE = '#05060f';
  const GRACE_MS = 800;

  const clone = (o) => JSON.parse(JSON.stringify(o));
  let cfg = loadConfig();

  function loadConfig() {
    return Object.assign(clone(DEFAULTS), GM_getValue('config', null) || {});
  }

  function saveConfig(c) {
    GM_setValue('config', c);
    cfg = Object.assign(clone(DEFAULTS), c);
  }

  // =====================================================================
  // 小工具
  // =====================================================================
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function el(tag, cls, text) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  }

  function siteName() {
    const host = location.hostname.replace(/^www\./, '');
    const known = {
      'gemini.google.com': 'Gemini', 'chatgpt.com': 'ChatGPT', 'claude.ai': 'Claude',
      'github.com': 'GitHub', 'youtube.com': 'YouTube', 'bilibili.com': 'B站',
    };
    if (known[host]) return known[host];
    const og = document.querySelector('meta[property="og:site_name"]');
    if (og && og.content) return og.content.trim();
    const parts = host.split('.');
    const name = parts.length >= 2 ? parts[parts.length - 2] : host;
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  // ---------- 快捷键（用 e.code，开着中文输入法也能识别） ----------
  const MODIFIER_CODES = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'CapsLock', 'Fn'];

  function matchKey(e, k) {
    if (!k || !k.code) return false;
    return e.code === k.code &&
      !!e.metaKey === !!k.meta && !!e.ctrlKey === !!k.ctrl &&
      !!e.altKey === !!k.alt && !!e.shiftKey === !!k.shift;
  }

  const sameKey = (a, b) => !!(a && b && a.code && a.code === b.code &&
    !!a.meta === !!b.meta && !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.shift === !!b.shift);

  function codeName(c) {
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit\d$/.test(c)) return c.slice(5);
    const map = {
      Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[',
      BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
      Space: 'Space', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Backspace: '⌫',
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    };
    return map[c] || c;
  }

  function keyLabel(k) {
    if (!k || !k.code) return '未设置';
    const p = [];
    if (k.ctrl) p.push(IS_MAC ? '⌃' : 'Ctrl');
    if (k.alt) p.push(IS_MAC ? '⌥' : 'Alt');
    if (k.shift) p.push(IS_MAC ? '⇧' : 'Shift');
    if (k.meta) p.push(IS_MAC ? '⌘' : 'Win');
    p.push(codeName(k.code));
    return p.join(IS_MAC ? ' ' : ' + ');
  }

  const fmt = (s, c = cfg) => String(s || '')
    .replace(/\{site\}/g, siteName())
    .replace(/\{wakeKey\}/g, keyLabel(c.wakeKey));

  function readImage(file, maxSize, mime) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = reject;
      fr.onload = () => {
        if (file.type === 'image/gif' && file.size < 2 * 1024 * 1024) { resolve(fr.result); return; }
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const s = Math.min(1, maxSize / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * s));
          c.height = Math.max(1, Math.round(img.height * s));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL(mime, 0.85));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // =====================================================================
  // 样式
  // =====================================================================
  const css = `
    .gsleep-ov{
      position:fixed;inset:0;z-index:2147483646;
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      opacity:0;transition:opacity .35s ease;background-size:cover;background-position:center;
      font-family:"Google Sans",system-ui,-apple-system,"PingFang SC",sans-serif;
      user-select:none;overflow:hidden;
    }
    .gsleep-ov.on{opacity:1}
    .gsleep-ov.waking{opacity:0}
    .gsleep-ov.preview{position:absolute;opacity:1;transition:none;z-index:1}
    .gsleep-dim{position:absolute;inset:0;background:#000;pointer-events:none}
    .gsleep-content{position:relative;display:flex;flex-direction:column;align-items:center;gap:14px}
    .gsleep-ov.preview .gsleep-content{transform:scale(.42)}
    .gsleep-star{position:absolute;border-radius:50%;background:#fff;animation:gsleep-twinkle 3s ease-in-out infinite}
    @keyframes gsleep-twinkle{0%,100%{opacity:.15}50%{opacity:.9}}
    .gsleep-centerwrap{position:relative;min-width:130px;min-height:130px;display:flex;align-items:center;justify-content:center}
    .gsleep-breathe{animation:gsleep-breathe 4.5s ease-in-out infinite}
    @keyframes gsleep-breathe{0%,100%{transform:scale(1) rotate(-4deg)}50%{transform:scale(1.06) rotate(2deg)}}
    .gsleep-moon{width:130px;height:130px}
    .gsleep-emoji{font-size:110px;line-height:1}
    .gsleep-img{max-width:220px;max-height:220px;border-radius:18px;object-fit:contain}
    .gsleep-z{position:absolute;right:-6px;top:14px;font-weight:700;opacity:0;animation:gsleep-float 3.6s ease-in infinite}
    @keyframes gsleep-float{
      0%{opacity:0;transform:translate(0,0) scale(.6)}
      20%{opacity:1}
      100%{opacity:0;transform:translate(34px,-70px) scale(1.25)}
    }
    .gsleep-title{font-size:24px;letter-spacing:.12em;margin-top:6px;text-align:center}
    .gsleep-duration{font-size:14px;opacity:.75}
    .gsleep-hint{font-size:12px;opacity:.5;margin-top:6px}

    /* ---------- 设置面板 ---------- */
    .gsp-mask{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);
      display:flex;align-items:center;justify-content:center;
      font-family:system-ui,-apple-system,"PingFang SC",sans-serif}
    .gsp{width:min(820px,94vw);height:min(620px,90vh);display:flex;flex-direction:column;
      background:#fff;color:#1f1f1f;border-radius:18px;box-shadow:0 24px 70px rgba(0,0,0,.35);
      font-size:14px;overflow:hidden}
    .gsp-head{display:flex;align-items:center;gap:10px;padding:16px 22px 0}
    .gsp-head h2{margin:0;font-size:18px;flex:1}
    .gsp-status{font-size:12px;color:#2e7d32;background:#e8f5e9;padding:3px 9px;border-radius:99px}
    .gsp-tabs{display:flex;gap:4px;padding:12px 22px 0;border-bottom:1px solid #ececf2}
    .gsp button.gsp-tab{padding:8px 14px;border:none;border-radius:0;background:none;cursor:pointer;font-size:14px;color:#666;
      border-bottom:2px solid transparent;margin-bottom:-1px}
    .gsp button.gsp-tab:hover{color:#333}
    .gsp button.gsp-tab.on{color:#5b5bd6;border-bottom-color:#5b5bd6;font-weight:600}
    .gsp-body{flex:1;display:flex;min-height:0}
    .gsp-form{flex:1;overflow:auto;padding:16px 22px}
    .gsp-page{display:none}
    .gsp-page.on{display:block}
    .gsp-side{width:300px;flex-shrink:0;padding:16px 22px 16px 0;display:flex;flex-direction:column;gap:8px}
    .gsp-side-label{font-size:12px;color:#888}
    .gsp-pv{border:1px solid #e2e2ea;border-radius:12px;overflow:hidden;background:#dee1e6}
    .gsp-pv-tab{display:flex;align-items:center;gap:6px;margin:6px 0 0 8px;padding:6px 10px;width:170px;
      background:#fff;border-radius:8px 8px 0 0;font-size:12px;white-space:nowrap;overflow:hidden}
    .gsp-pv-tab img{width:14px;height:14px;flex-shrink:0}
    .gsp-pv-tab span{overflow:hidden;text-overflow:ellipsis}
    .gsp-pv-screen{position:relative;height:190px;background:#fff;overflow:hidden}
    .gsp-pv-fake{position:absolute;inset:0;padding:14px;display:flex;flex-direction:column;gap:8px}
    .gsp-pv-fake i{display:block;height:12px;border-radius:6px;background:#c9d4f5}
    .gsp-pv-fake i:nth-child(2n){background:#f2c4c4;width:70%}
    .gsp-pv-fake i:nth-child(3n){width:50%}
    .gsp-side-note{font-size:12px;color:#888;line-height:1.5}
    .gsp-row{display:flex;flex-direction:column;gap:5px;margin-bottom:12px}
    .gsp-line{display:flex;align-items:center;justify-content:space-between;gap:12px}
    .gsp-row label{font-weight:500}
    .gsp-note{font-size:12px;color:#888;line-height:1.4}
    .gsp input[type=text],.gsp input[type=number],.gsp select{
      padding:7px 9px;border:1px solid #d0d0d8;border-radius:8px;font-size:14px;background:#fff;color:#1f1f1f}
    .gsp input[type=color]{width:44px;height:28px;border:none;background:none;padding:0}
    .gsp-range{display:flex;align-items:center;gap:10px}
    .gsp-range input{flex:1}
    .gsp-img,.gsp-key{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .gsp-img input[type=text]{flex:1;min-width:120px}
    .gsp-img img{width:36px;height:36px;object-fit:cover;border-radius:6px;border:1px solid #ddd}
    .gsp-keycap{min-width:90px;padding:6px 10px;border:1px solid #d0d0d8;border-radius:8px;
      background:#fafafe;font-family:ui-monospace,Menlo,monospace;text-align:center}
    .gsp-keycap.rec{border-color:#5b5bd6;color:#5b5bd6}
    .gsp button{padding:7px 12px;border-radius:8px;border:1px solid #d0d0d8;background:#f5f5f8;color:#1f1f1f;
      cursor:pointer;font-size:13px}
    .gsp button.primary{background:#5b5bd6;border-color:#5b5bd6;color:#fff}
    .gsp-foot{display:flex;gap:8px;align-items:center;padding:12px 22px;border-top:1px solid #ececf2}
    .gsp-msg{flex:1;color:#c0392b;font-size:12px}
    .gsp label.gsp-switch{position:relative;width:38px;height:22px;flex-shrink:0;font-weight:normal}
    .gsp-switch input{opacity:0;width:0;height:0}
    .gsp-switch span{position:absolute;inset:0;background:#cfcfd8;border-radius:99px;transition:.2s;cursor:pointer}
    .gsp-switch span::before{content:"";position:absolute;width:16px;height:16px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.2s}
    .gsp-switch input:checked + span{background:#5b5bd6}
    .gsp-switch input:checked + span::before{transform:translateX(16px)}
    @media (max-width:700px){.gsp-body{flex-direction:column}.gsp-side{width:auto;padding:0 22px 12px}}
  `;
  if (typeof GM_addStyle === 'function') GM_addStyle(css);
  else { const s = el('style'); s.textContent = css; document.head.appendChild(s); }

  // =====================================================================
  // 标签页图标
  // =====================================================================
  function moonIconURL(color) {
    return 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
      '<circle cx="32" cy="32" r="31" fill="#1b2140"/>' +
      `<path d="M36 12 A21 21 0 1 0 52 46 A17 17 0 1 1 36 12 Z" fill="${color}"/>` +
      '<text x="38" y="27" font-family="Arial" font-weight="700" font-size="15" fill="#cfd7ff">z</text>' +
      '<text x="47" y="17" font-family="Arial" font-weight="700" font-size="11" fill="#cfd7ff">z</text>' +
      '</svg>'
    );
  }

  function emojiIconURL(emoji) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = '52px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    x.fillText(emoji || '😴', 32, 36);
    return c.toDataURL('image/png');
  }

  function sleepIconURL(c = cfg) {
    if (c.iconType === 'emoji') return emojiIconURL(c.iconEmoji);
    if (c.iconType === 'image' && c.iconImage) return c.iconImage;
    return moonIconURL(c.accent);
  }

  let savedIcons = [];

  function setSleepIcon() {
    const url = sleepIconURL();
    const links = Array.from(document.querySelectorAll('link[rel~="icon"]'));
    savedIcons = links.map(l => ({ el: l, href: l.getAttribute('href'), type: l.getAttribute('type'), created: false }));
    if (savedIcons.length === 0) {
      const l = el('link');
      l.rel = 'icon';
      document.head.appendChild(l);
      savedIcons.push({ el: l, href: null, type: null, created: true });
    }
    savedIcons.forEach(({ el: l }) => { l.removeAttribute('type'); l.setAttribute('href', url); });
  }

  function restoreIcon() {
    savedIcons.forEach(({ el: l, href, type, created }) => {
      if (created) { l.remove(); return; }
      if (type) l.setAttribute('type', type); else l.removeAttribute('type');
      if (href) l.setAttribute('href', href);
    });
    savedIcons = [];
  }

  // =====================================================================
  // 休眠画面（真正休眠和设置面板里的预览共用）
  // =====================================================================
  function buildCenter(c) {
    const wrap = el('div', 'gsleep-centerwrap');

    const moon = () => {
      const svg = svgEl('svg', { viewBox: '0 0 64 64', class: 'gsleep-moon gsleep-breathe' });
      svg.style.filter = `drop-shadow(0 0 28px ${c.accent}73)`;
      svg.appendChild(svgEl('path', { d: 'M30 6 A26 26 0 1 0 58 44 A21 21 0 1 1 30 6 Z', fill: c.accent }));
      svg.appendChild(svgEl('path', { d: 'M17 36 q3 3 6 0', stroke: 'rgba(0,0,0,.45)', 'stroke-width': '1.6', fill: 'none', 'stroke-linecap': 'round' }));
      svg.appendChild(svgEl('path', { d: 'M20 45 q2.5 1.8 5 0', stroke: 'rgba(0,0,0,.45)', 'stroke-width': '1.4', fill: 'none', 'stroke-linecap': 'round' }));
      return svg;
    };

    if (c.centerType === 'emoji') {
      wrap.appendChild(el('div', 'gsleep-emoji gsleep-breathe', c.centerEmoji || '😴'));
    } else if (c.centerType === 'image' && c.centerImage) {
      const img = el('img', 'gsleep-img gsleep-breathe');
      img.alt = '';
      img.addEventListener('error', () => img.replaceWith(moon()));
      img.src = c.centerImage;
      wrap.appendChild(img);
    } else if (c.centerType === 'none') {
      wrap.style.minHeight = '0';
    } else {
      wrap.appendChild(moon());
    }

    if (c.floatingZ && c.centerType !== 'none') {
      [[14, 0], [18, 1.2], [23, 2.4]].forEach(([size, delay]) => {
        const z = el('div', 'gsleep-z', 'Z');
        z.style.fontSize = size + 'px';
        z.style.animationDelay = delay + 's';
        z.style.color = c.textColor;
        wrap.appendChild(z);
      });
    }
    return wrap;
  }

  // 返回 { node, durationEl }
  function buildOverlay(c, preview) {
    const ov = el('div', 'gsleep-ov' + (preview ? ' preview' : ''));
    if (!preview) ov.id = 'gsleep-overlay';
    ov.style.color = c.textColor;
    ov.style.cursor = c.wakeMode === 'any' ? 'pointer' : 'default';

    if (c.theme === 'custom' && c.bgImage) {
      ov.style.backgroundImage = `url("${c.bgImage.replace(/"/g, '%22')}")`;
    } else {
      ov.style.background = THEMES[c.theme] || THEMES.night;
    }

    if (c.hidePage) {
      ov.style.backgroundColor = SOLID_BASE;
    } else {
      const filter = `blur(${Number(c.blur) || 0}px)${c.grayscale ? ' grayscale(.75)' : ''} brightness(.8)`;
      ov.style.backdropFilter = filter;
      ov.style.webkitBackdropFilter = filter;
    }

    const dim = el('div', 'gsleep-dim');
    dim.style.opacity = String(Math.min(0.9, Math.max(0, Number(c.bgDim) || 0)));
    ov.appendChild(dim);

    if (c.stars) {
      for (let i = 0; i < (preview ? 25 : 45); i++) {
        const s = el('div', 'gsleep-star');
        const size = Math.random() < 0.2 ? 3 : 2;
        s.style.width = s.style.height = size + 'px';
        s.style.left = (Math.random() * 100) + '%';
        s.style.top = (Math.random() * 100) + '%';
        s.style.animationDelay = (Math.random() * 3) + 's';
        ov.appendChild(s);
      }
    }

    const content = el('div', 'gsleep-content');
    content.appendChild(buildCenter(c));
    if (c.mainText) content.appendChild(el('div', 'gsleep-title', fmt(c.mainText, c)));
    let durationEl = null;
    if (c.showDuration) {
      durationEl = el('div', 'gsleep-duration', '刚刚睡着');
      content.appendChild(durationEl);
    }
    if (c.hintText) content.appendChild(el('div', 'gsleep-hint', fmt(c.hintText, c)));
    ov.appendChild(content);
    return { node: ov, durationEl };
  }

  // =====================================================================
  // 休眠 / 唤醒
  // =====================================================================
  let lastActive = Date.now();
  let sleeping = false;
  let sleepStart = 0;
  let originalTitle = '';
  let overlay = null;
  let durationEl = null;
  let durationTimer = null;
  let panelOpen = false;
  let recordKey = null;

  const titleObserver = new MutationObserver(() => {
    const t = fmt(cfg.title);
    if (sleeping && t && document.title !== t) {
      originalTitle = document.title;
      document.title = t;
    }
  });

  function isBusy() {
    // 只认看得见的「停止」按钮，隐藏起来的不算
    return Array.from(document.querySelectorAll('button[aria-label*="Stop" i], button[aria-label*="停止"]'))
      .some(b => b.getClientRects().length > 0);
  }

  function updateDuration() {
    if (!durationEl) return;
    const min = Math.floor((Date.now() - sleepStart) / 60000);
    if (min < 1) durationEl.textContent = '刚刚睡着';
    else if (min < 60) durationEl.textContent = `已经睡了 ${min} 分钟`;
    else durationEl.textContent = `已经睡了 ${Math.floor(min / 60)} 小时 ${min % 60} 分钟`;
  }

  function sleep() {
    if (sleeping || panelOpen) return;
    sleeping = true;
    sleepStart = Date.now();

    if (document.activeElement && document.activeElement !== document.body) {
      try { document.activeElement.blur(); } catch (_) { /* ignore */ }
    }

    originalTitle = document.title;
    const t = fmt(cfg.title);
    if (t) {
      document.title = t;
      const titleEl = document.querySelector('title');
      if (titleEl) titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
    }

    setSleepIcon();

    const built = buildOverlay(cfg, false);
    overlay = built.node;
    durationEl = built.durationEl;
    overlay.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (cfg.wakeMode === 'any' && Date.now() - sleepStart > GRACE_MS) wake();
    });
    document.body.appendChild(overlay);
    requestAnimationFrame(() => requestAnimationFrame(() => overlay && overlay.classList.add('on')));
    updateDuration();
    durationTimer = setInterval(updateDuration, 20000);
  }

  function wake() {
    if (!sleeping) return;
    sleeping = false;
    lastActive = Date.now();

    titleObserver.disconnect();
    if (originalTitle) document.title = originalTitle;
    restoreIcon();

    clearInterval(durationTimer);
    durationTimer = null;
    const ov = overlay;
    overlay = null;
    durationEl = null;
    if (ov) {
      ov.classList.add('waking');
      setTimeout(() => ov.remove(), 400);
    }
  }

  function block(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  // ---------- 键盘 ----------
  window.addEventListener('keydown', (e) => {
    if (recordKey) {
      block(e);
      if (MODIFIER_CODES.includes(e.code)) return;
      const cb = recordKey;
      recordKey = null;
      cb({ code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
      return;
    }

    if (sleeping) {
      block(e);
      if (e.repeat) return;
      if (cfg.wakeMode === 'any') {
        if (Date.now() - sleepStart > GRACE_MS) wake();
      } else if (matchKey(e, cfg.wakeKey)) {
        wake();
      }
      return;
    }

    if (matchKey(e, cfg.settingsKey)) { block(e); panelOpen ? closePanel() : openPanel(); return; }
    if (!panelOpen && matchKey(e, cfg.sleepKey)) { block(e); sleep(); return; }
    if (e.isTrusted) lastActive = Date.now();
  }, true);

  ['keyup', 'keypress', 'beforeinput'].forEach(type => {
    window.addEventListener(type, (e) => { if (sleeping) block(e); }, true);
  });

  // ---------- 鼠标 / 触摸 / 滚轮 ----------
  // 页面内容变化时浏览器会发出「鼠标没动的 mousemove」，网页脚本也可能自己发假事件，
  // 这些都不算用户操作，否则会一直重置计时、永远睡不着。
  let lastX = null;
  let lastY = null;
  function isRealUserInput(e) {
    if (!e.isTrusted) return false;
    if (e.type === 'mousemove') {
      if (e.screenX === lastX && e.screenY === lastY) return false;
      lastX = e.screenX;
      lastY = e.screenY;
    }
    return true;
  }

  ['mousemove', 'mousedown', 'wheel', 'touchstart'].forEach(type => {
    window.addEventListener(type, (e) => {
      const real = isRealUserInput(e);
      if (!sleeping) { if (real) lastActive = Date.now(); return; }
      if (type === 'wheel' || type === 'touchstart') e.preventDefault();
      if (real && cfg.wakeMode === 'any' && Date.now() - sleepStart > GRACE_MS) wake();
    }, { capture: true, passive: false });
  });

  // ---------- 切走就休眠 ----------
  const onLeave = () => { if (cfg.sleepOnBlur && !sleeping && !panelOpen) sleep(); };
  window.addEventListener('blur', onLeave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) onLeave(); });

  // ---------- 自动休眠计时 ----------
  setInterval(() => {
    if (!cfg.autoSleep || sleeping || panelOpen) return;
    if (cfg.pauseWhileBusy && isBusy()) { lastActive = Date.now(); return; }
    if (Date.now() - lastActive >= Number(cfg.idleSeconds) * 1000) sleep();
  }, 250);

  // =====================================================================
  // 设置面板
  // =====================================================================
  const TABS = [
    { id: 'sleep', name: '休眠' },
    { id: 'keys', name: '唤醒与快捷键' },
    { id: 'look', name: '文字与图标' },
    { id: 'screen', name: '画面' },
  ];

  const FIELDS = [
    // 休眠
    { tab: 'sleep', key: 'autoSleep', label: '自动休眠', type: 'switch', note: '关掉后只能用快捷键手动休眠' },
    { tab: 'sleep', key: 'idleSeconds', label: '多少秒没操作后自动休眠', type: 'number', min: 1, step: 1,
      show: d => d.autoSleep },
    { tab: 'sleep', key: 'pauseWhileBusy', label: 'AI 正在生成回答时不自动休眠', type: 'switch',
      show: d => d.autoSleep },
    { tab: 'sleep', key: 'sleepOnBlur', label: '切到别的标签页或窗口时立刻休眠', type: 'switch' },

    // 唤醒与快捷键
    { tab: 'keys', key: 'wakeMode', label: '唤醒方式', type: 'select',
      options: [['key', '🔑 只有按唤醒键才醒'], ['any', '🖱 动一下鼠标或按任意键就醒']] },
    { tab: 'keys', key: 'wakeKey', label: '唤醒键', type: 'hotkey', show: d => d.wakeMode === 'key',
      note: '可以设成组合键（比如 ⌥ A），更不容易被别人碰巧按开' },
    { tab: 'keys', key: 'sleepKey', label: '手动休眠快捷键', type: 'hotkey', clearable: true,
      note: '按了没反应的话，可能被系统或浏览器占用了（Mac 上 ⌘? 有时会打开「帮助」菜单），换一个即可' },
    { tab: 'keys', key: 'settingsKey', label: '打开这个设置面板', type: 'hotkey', clearable: true },

    // 文字与图标
    { tab: 'look', key: 'title', label: '休眠时的标签页标题', type: 'text',
      note: '写 {site} 会显示网站名；不想被看出是什么网站就别写' },
    { tab: 'look', key: 'iconType', label: '标签页图标', type: 'select',
      options: [['moon', '🌙 月亮'], ['emoji', '😴 Emoji'], ['image', '🖼 自己的图片']] },
    { tab: 'look', key: 'iconEmoji', label: '图标 Emoji', type: 'text', show: d => d.iconType === 'emoji' },
    { tab: 'look', key: 'iconImage', label: '图标图片（上传或填链接）', type: 'image', max: 128, mime: 'image/png',
      show: d => d.iconType === 'image' },
    { tab: 'look', key: 'mainText', label: '画面主标题（留空则不显示）', type: 'text' },
    { tab: 'look', key: 'hintText', label: '画面底部提示（留空则不显示）', type: 'text',
      note: '写 {wakeKey} 会显示唤醒键，但别人也会看到' },
    { tab: 'look', key: 'showDuration', label: '显示「已经睡了 X 分钟」', type: 'switch' },

    // 画面
    { tab: 'screen', key: 'hidePage', label: '完全遮住网页', type: 'switch', note: '关掉则只是模糊，隐约还能看到后面' },
    { tab: 'screen', key: 'blur', label: '后面网页的模糊度', type: 'range', min: 0, max: 30, step: 1, unit: 'px',
      show: d => !d.hidePage },
    { tab: 'screen', key: 'grayscale', label: '后面网页褪色', type: 'switch', show: d => !d.hidePage },
    { tab: 'screen', key: 'theme', label: '背景', type: 'select',
      options: [['night', '🌌 夜空'], ['minimal', '⬛ 极简黑'], ['sunset', '🌇 黄昏'], ['forest', '🌲 森林'], ['custom', '🖼 自己的背景图']] },
    { tab: 'screen', key: 'bgImage', label: '背景图片（上传或填链接）', type: 'image', max: 1920, mime: 'image/jpeg',
      show: d => d.theme === 'custom' },
    { tab: 'screen', key: 'bgDim', label: '压暗程度', type: 'range', min: 0, max: 0.9, step: 0.05 },
    { tab: 'screen', key: 'centerType', label: '中间的图案', type: 'select',
      options: [['moon', '🌙 睡觉的月亮'], ['emoji', '😴 Emoji'], ['image', '🖼 自己的图片 / GIF'], ['none', '不显示']] },
    { tab: 'screen', key: 'centerEmoji', label: '图案 Emoji', type: 'text', show: d => d.centerType === 'emoji' },
    { tab: 'screen', key: 'centerImage', label: '图案图片（小于 2MB 的 GIF 保留动画）', type: 'image', max: 360, mime: 'image/png',
      show: d => d.centerType === 'image' },
    { tab: 'screen', key: 'floatingZ', label: '飘起来的 Z', type: 'switch' },
    { tab: 'screen', key: 'stars', label: '闪烁的星星', type: 'switch' },
    { tab: 'screen', key: 'accent', label: '月亮 / 强调色', type: 'color' },
    { tab: 'screen', key: 'textColor', label: '文字颜色', type: 'color' },
  ];

  let panelMask = null;

  function closePanel() {
    recordKey = null;
    if (panelMask) panelMask.remove();
    panelMask = null;
    panelOpen = false;
    lastActive = Date.now();
  }

  function openPanel(startTab) {
    if (panelOpen) return;
    if (sleeping) wake();
    panelOpen = true;

    const draft = clone(cfg);
    const mask = el('div', 'gsp-mask');
    panelMask = mask;
    const card = el('div', 'gsp');
    mask.appendChild(card);

    // 头部
    const head = el('div', 'gsp-head');
    head.appendChild(el('h2', null, '💤 Tab Nap 设置'));
    head.appendChild(el('span', 'gsp-status', `运行中 · v${VERSION}`));
    card.appendChild(head);

    // 标签页
    const tabBar = el('div', 'gsp-tabs');
    card.appendChild(tabBar);
    const body = el('div', 'gsp-body');
    const form = el('div', 'gsp-form');
    const side = el('div', 'gsp-side');
    body.appendChild(form);
    body.appendChild(side);
    card.appendChild(body);

    const pages = {};
    const tabBtns = {};
    const showTab = (id) => {
      for (const k in pages) {
        pages[k].classList.toggle('on', k === id);
        tabBtns[k].classList.toggle('on', k === id);
      }
    };
    TABS.forEach(t => {
      const b = el('button', 'gsp-tab', t.name);
      b.type = 'button';
      b.dataset.tab = t.id;
      b.addEventListener('click', () => showTab(t.id));
      tabBar.appendChild(b);
      tabBtns[t.id] = b;
      const p = el('div', 'gsp-page');
      p.dataset.tab = t.id;
      form.appendChild(p);
      pages[t.id] = p;
    });

    // 预览
    side.appendChild(el('div', 'gsp-side-label', '实时预览'));
    const pv = el('div', 'gsp-pv');
    const pvTab = el('div', 'gsp-pv-tab');
    const pvIcon = el('img'); pvIcon.alt = '';
    const pvTitle = el('span');
    pvTab.appendChild(pvIcon); pvTab.appendChild(pvTitle);
    const pvScreen = el('div', 'gsp-pv-screen');
    const fake = el('div', 'gsp-pv-fake');
    for (let i = 0; i < 9; i++) fake.appendChild(el('i'));
    pvScreen.appendChild(fake);
    pv.appendChild(pvTab); pv.appendChild(pvScreen);
    side.appendChild(pv);
    const sideNote = el('div', 'gsp-side-note');
    side.appendChild(sideNote);

    let pvOverlay = null;
    const renderPreview = () => {
      pvIcon.src = sleepIconURL(draft);
      pvTitle.textContent = fmt(draft.title, draft) || '（标题不变）';
      if (pvOverlay) pvOverlay.remove();
      pvOverlay = buildOverlay(draft, true).node;
      pvScreen.appendChild(pvOverlay);
      const parts = [];
      parts.push(draft.autoSleep ? `${draft.idleSeconds} 秒没操作自动休眠` : '只能手动休眠');
      if (draft.sleepKey && draft.sleepKey.code) parts.push(`${keyLabel(draft.sleepKey)} 手动休眠`);
      parts.push(draft.wakeMode === 'key' ? `只有按 ${keyLabel(draft.wakeKey)} 才能唤醒` : '动一下就醒');
      if (draft.sleepOnBlur) parts.push('切走立刻休眠');
      sideNote.textContent = parts.join(' · ');
    };

    // 表单
    const rows = [];
    const msg = el('div', 'gsp-msg');
    const changed = () => { refresh(); renderPreview(); };
    function refresh() {
      rows.forEach(({ f, row }) => { row.style.display = (!f.show || f.show(draft)) ? '' : 'none'; });
    }

    FIELDS.forEach(f => {
      const row = el('div', 'gsp-row');
      row.dataset.key = f.key;
      const label = el('label', null, f.label);

      if (f.type === 'switch' || f.type === 'color') {
        const line = el('div', 'gsp-line');
        line.appendChild(label);
        if (f.type === 'switch') {
          const sw = el('label', 'gsp-switch');
          const i = el('input'); i.type = 'checkbox'; i.checked = !!draft[f.key];
          i.addEventListener('change', () => { draft[f.key] = i.checked; changed(); });
          sw.appendChild(i); sw.appendChild(el('span'));
          line.appendChild(sw);
        } else {
          const i = el('input'); i.type = 'color'; i.value = draft[f.key];
          i.addEventListener('input', () => { draft[f.key] = i.value; changed(); });
          line.appendChild(i);
        }
        row.appendChild(line);
      } else {
        row.appendChild(label);
      }

      if (f.type === 'text') {
        const i = el('input'); i.type = 'text'; i.value = draft[f.key] || '';
        i.addEventListener('input', () => { draft[f.key] = i.value; changed(); });
        row.appendChild(i);
      } else if (f.type === 'number') {
        const i = el('input'); i.type = 'number'; i.min = f.min; i.step = f.step; i.value = draft[f.key];
        i.addEventListener('input', () => { draft[f.key] = parseFloat(i.value); changed(); });
        row.appendChild(i);
      } else if (f.type === 'select') {
        const s = el('select');
        f.options.forEach(([v, t]) => { const o = el('option', null, t); o.value = v; s.appendChild(o); });
        s.value = draft[f.key];
        s.addEventListener('change', () => { draft[f.key] = s.value; changed(); });
        row.appendChild(s);
      } else if (f.type === 'range') {
        const box = el('div', 'gsp-range');
        const i = el('input'); i.type = 'range'; i.min = f.min; i.max = f.max; i.step = f.step; i.value = draft[f.key];
        const v = el('span', null, draft[f.key] + (f.unit || ''));
        i.addEventListener('input', () => { draft[f.key] = parseFloat(i.value); v.textContent = i.value + (f.unit || ''); changed(); });
        box.appendChild(i); box.appendChild(v);
        row.appendChild(box);
      } else if (f.type === 'hotkey') {
        const box = el('div', 'gsp-key');
        const cap = el('div', 'gsp-keycap', keyLabel(draft[f.key]));
        const rec = el('button', null, '录制新按键'); rec.type = 'button';
        rec.addEventListener('click', () => {
          cap.textContent = '请按下按键…';
          cap.classList.add('rec');
          recordKey = (k) => {
            draft[f.key] = k;
            cap.textContent = keyLabel(k);
            cap.classList.remove('rec');
            changed();
          };
        });
        box.appendChild(cap); box.appendChild(rec);
        if (f.clearable) {
          const clr = el('button', null, '不使用'); clr.type = 'button';
          clr.addEventListener('click', () => {
            recordKey = null; draft[f.key] = null; cap.textContent = keyLabel(null); cap.classList.remove('rec'); changed();
          });
          box.appendChild(clr);
        }
        row.appendChild(box);
      } else if (f.type === 'image') {
        const box = el('div', 'gsp-img');
        const preview = el('img'); preview.alt = '';
        const setPreview = () => {
          preview.style.display = draft[f.key] ? '' : 'none';
          if (draft[f.key]) preview.src = draft[f.key];
        };
        const url = el('input'); url.type = 'text'; url.placeholder = 'https://… 图片链接';
        url.value = (draft[f.key] || '').startsWith('data:') ? '（已上传图片）' : (draft[f.key] || '');
        url.addEventListener('change', () => {
          if (url.value === '（已上传图片）') return;
          draft[f.key] = url.value.trim(); setPreview(); changed();
        });
        const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.style.display = 'none';
        const up = el('button', null, '上传'); up.type = 'button';
        up.addEventListener('click', () => file.click());
        file.addEventListener('change', async () => {
          const fl = file.files && file.files[0];
          if (!fl) return;
          try {
            draft[f.key] = await readImage(fl, f.max, f.mime);
            url.value = '（已上传图片）';
            setPreview(); changed();
            msg.textContent = '';
          } catch (err) {
            msg.textContent = '图片读取失败：' + err;
          }
        });
        const clear = el('button', null, '清除'); clear.type = 'button';
        clear.addEventListener('click', () => { draft[f.key] = ''; url.value = ''; setPreview(); changed(); });
        box.appendChild(url); box.appendChild(up); box.appendChild(clear); box.appendChild(preview); box.appendChild(file);
        setPreview();
        row.appendChild(box);
      }

      if (f.note) row.appendChild(el('div', 'gsp-note', f.note));
      pages[f.tab].appendChild(row);
      rows.push({ f, row });
    });
    refresh();
    renderPreview();
    showTab(startTab || 'sleep');

    // 底部按钮
    const validate = () => {
      if (draft.autoSleep && !(Number(draft.idleSeconds) >= 1)) { msg.textContent = '自动休眠时间至少 1 秒'; showTab('sleep'); return false; }
      if (draft.wakeMode === 'key' && !(draft.wakeKey && draft.wakeKey.code)) { msg.textContent = '请设置唤醒键，不然睡着就醒不过来了'; showTab('keys'); return false; }
      if (!draft.autoSleep && !(draft.sleepKey && draft.sleepKey.code) && !draft.sleepOnBlur) {
        msg.textContent = '自动休眠关掉了，至少要设一个手动休眠快捷键'; showTab('keys'); return false;
      }
      const keys = [['唤醒键', draft.wakeMode === 'key' ? draft.wakeKey : null], ['休眠键', draft.sleepKey], ['设置键', draft.settingsKey]];
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          if (sameKey(keys[i][1], keys[j][1])) { msg.textContent = `${keys[i][0]}和${keys[j][0]}不能一样`; showTab('keys'); return false; }
        }
      }
      return true;
    };
    const persist = () => {
      try { saveConfig(draft); return true; }
      catch (err) { msg.textContent = '保存失败（图片可能太大）：' + err; return false; }
    };

    const foot = el('div', 'gsp-foot');
    foot.appendChild(msg);
    const btn = (text, cls, fn) => {
      const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); foot.appendChild(b); return b;
    };
    btn('恢复默认', null, () => {
      if (!confirm('把所有设置恢复成默认？')) return;
      saveConfig(clone(DEFAULTS));
      closePanel(); openPanel();
    });
    btn('取消', null, closePanel);
    btn('试一下', null, () => { if (!validate() || !persist()) return; closePanel(); sleep(); }).title = '保存并立刻休眠';
    btn('保存', 'primary', () => { if (!validate() || !persist()) return; closePanel(); });
    card.appendChild(foot);

    mask.addEventListener('mousedown', (e) => { if (e.target === mask) closePanel(); });
    document.body.appendChild(mask);
  }

  // =====================================================================
  // 油猴菜单
  // =====================================================================
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('⚙️ 休眠设置', () => openPanel());
    GM_registerMenuCommand('💤 立即休眠', () => sleep());
    GM_registerMenuCommand('🔓 唤醒（忘了唤醒键时用）', () => wake());
  }

  console.info(`[Tab Nap] v${VERSION} 已加载：${cfg.autoSleep ? cfg.idleSeconds + ' 秒无操作自动休眠' : '自动休眠已关闭'}，设置快捷键 ${keyLabel(cfg.settingsKey)}`);
})();
