// ==UserScript==
// @name         Tab Nap 网页休眠
// @namespace    https://github.com/manxichen-boop/tab-nap
// @version      2.0.0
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

  // =====================================================================
  // 默认设置（在「⚙️ 休眠设置」面板里改的都会保存，不用改这里）
  // =====================================================================
  const DEFAULTS = {
    // --- 休眠条件 ---
    autoSleep: true,                        // 自动休眠；关掉就只能用快捷键手动休眠
    idleSeconds: 5,                         // 多少秒没操作后自动休眠
    pauseWhileBusy: false,                  // AI 生成回答时暂停自动休眠（默认不暂停）
    sleepOnBlur: false,                     // 切到别的标签页/窗口时立刻休眠
    sleepKey: { code: 'Slash', meta: true, shift: true },   // 手动休眠快捷键：⌘ + ?（即 ⌘⇧/）

    // --- 唤醒 ---
    wakeMode: 'key',                        // key：只有按唤醒键才醒；any：动一下就醒
    wakeKey: { code: 'KeyA' },              // 唤醒键：A

    // --- 文字 ---
    title: '💤 休息中',                      // 休眠时的标签页标题（{site} = 网站名）
    mainText: '休息中',                      // 画面主标题
    hintText: '',                           // 画面底部提示（{wakeKey} = 唤醒键），默认不显示，免得别人看到
    showDuration: true,                     // 显示「已经睡了 X 分钟」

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
  const SOLID_BASE = '#05060f';   // 「完全遮住网页」时垫在最底下的颜色
  const GRACE_MS = 800;           // 「动一下就醒」模式下，刚睡着的一小会儿忽略操作

  let cfg = loadConfig();

  function loadConfig() {
    return Object.assign({}, DEFAULTS, GM_getValue('config', null) || {});
  }

  function saveConfig(c) {
    GM_setValue('config', c);
    cfg = Object.assign({}, DEFAULTS, c);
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

  const fmt = (s) => String(s || '')
    .replace(/\{site\}/g, siteName())
    .replace(/\{wakeKey\}/g, keyLabel(cfg.wakeKey));

  // 上传的图片压缩一下再存（小 GIF 保留动图）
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
    #gsleep-overlay{
      position:fixed;inset:0;z-index:2147483646;
      display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
      opacity:0;transition:opacity .35s ease;background-size:cover;background-position:center;
      font-family:"Google Sans",system-ui,-apple-system,"PingFang SC",sans-serif;
      user-select:none;overflow:hidden;
    }
    #gsleep-overlay.on{opacity:1}
    #gsleep-overlay.waking{opacity:0;transition:opacity .35s ease}
    .gsleep-dim{position:absolute;inset:0;background:#000;pointer-events:none}
    .gsleep-content{position:relative;display:flex;flex-direction:column;align-items:center;gap:14px}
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
    .gsp{width:min(480px,92vw);max-height:86vh;overflow:auto;background:#fff;color:#1f1f1f;
      border-radius:16px;padding:20px 22px;box-shadow:0 20px 60px rgba(0,0,0,.35);font-size:14px}
    .gsp h2{margin:0 0 4px;font-size:18px}
    .gsp .gsp-sub{margin:0 0 14px;color:#666;font-size:12px;line-height:1.5}
    .gsp h3{margin:18px 0 8px;font-size:13px;color:#5b5bd6;letter-spacing:.05em}
    .gsp-row{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
    .gsp-row.inline{flex-direction:row;align-items:center;justify-content:space-between;gap:12px}
    .gsp-row label{font-weight:500}
    .gsp-note{font-size:12px;color:#888;line-height:1.4}
    .gsp input[type=text],.gsp input[type=number],.gsp select{
      padding:7px 9px;border:1px solid #d0d0d8;border-radius:8px;font-size:14px;background:#fff;color:#1f1f1f}
    .gsp input[type=color]{width:44px;height:28px;border:none;background:none;padding:0}
    .gsp-range{display:flex;align-items:center;gap:10px}
    .gsp-range input{flex:1}
    .gsp-img,.gsp-key{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .gsp-img input[type=text]{flex:1;min-width:140px}
    .gsp-img img{width:36px;height:36px;object-fit:cover;border-radius:6px;border:1px solid #ddd}
    .gsp-keycap{min-width:90px;padding:6px 10px;border:1px solid #d0d0d8;border-radius:8px;
      background:#fafafe;font-family:ui-monospace,Menlo,monospace;text-align:center}
    .gsp-keycap.rec{border-color:#5b5bd6;color:#5b5bd6}
    .gsp button{padding:7px 12px;border-radius:8px;border:1px solid #d0d0d8;background:#f5f5f8;color:#1f1f1f;
      cursor:pointer;font-size:13px}
    .gsp button.primary{background:#5b5bd6;border-color:#5b5bd6;color:#fff}
    .gsp-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px;
      position:sticky;bottom:-20px;background:#fff;padding:12px 0 4px}
    .gsp-msg{color:#c0392b;font-size:12px}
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

  function sleepIconURL() {
    if (cfg.iconType === 'emoji') return emojiIconURL(cfg.iconEmoji);
    if (cfg.iconType === 'image' && cfg.iconImage) return cfg.iconImage;
    return moonIconURL(cfg.accent);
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
  // 休眠画面
  // =====================================================================
  let durationEl = null;

  function buildCenter() {
    const wrap = el('div', 'gsleep-centerwrap');

    const moon = () => {
      const svg = svgEl('svg', { viewBox: '0 0 64 64', class: 'gsleep-moon gsleep-breathe' });
      svg.style.filter = `drop-shadow(0 0 28px ${cfg.accent}73)`;
      svg.appendChild(svgEl('path', { d: 'M30 6 A26 26 0 1 0 58 44 A21 21 0 1 1 30 6 Z', fill: cfg.accent }));
      svg.appendChild(svgEl('path', { d: 'M17 36 q3 3 6 0', stroke: 'rgba(0,0,0,.45)', 'stroke-width': '1.6', fill: 'none', 'stroke-linecap': 'round' }));
      svg.appendChild(svgEl('path', { d: 'M20 45 q2.5 1.8 5 0', stroke: 'rgba(0,0,0,.45)', 'stroke-width': '1.4', fill: 'none', 'stroke-linecap': 'round' }));
      return svg;
    };

    if (cfg.centerType === 'emoji') {
      wrap.appendChild(el('div', 'gsleep-emoji gsleep-breathe', cfg.centerEmoji || '😴'));
    } else if (cfg.centerType === 'image' && cfg.centerImage) {
      const img = el('img', 'gsleep-img gsleep-breathe');
      img.alt = '';
      img.addEventListener('error', () => img.replaceWith(moon()));   // 网站不允许加载图片时退回月亮
      img.src = cfg.centerImage;
      wrap.appendChild(img);
    } else if (cfg.centerType === 'none') {
      wrap.style.minHeight = '0';
    } else {
      wrap.appendChild(moon());
    }

    if (cfg.floatingZ && cfg.centerType !== 'none') {
      [[14, 0], [18, 1.2], [23, 2.4]].forEach(([size, delay]) => {
        const z = el('div', 'gsleep-z', 'Z');
        z.style.fontSize = size + 'px';
        z.style.animationDelay = delay + 's';
        z.style.color = cfg.textColor;
        wrap.appendChild(z);
      });
    }
    return wrap;
  }

  function buildOverlay() {
    const ov = el('div');
    ov.id = 'gsleep-overlay';
    ov.style.color = cfg.textColor;
    ov.style.cursor = cfg.wakeMode === 'any' ? 'pointer' : 'default';

    if (cfg.theme === 'custom' && cfg.bgImage) {
      ov.style.backgroundImage = `url("${cfg.bgImage.replace(/"/g, '%22')}")`;
    } else {
      ov.style.background = THEMES[cfg.theme] || THEMES.night;
    }

    if (cfg.hidePage) {
      ov.style.backgroundColor = SOLID_BASE;          // 不透明，完全看不到后面的网页
    } else {
      const filter = `blur(${Number(cfg.blur) || 0}px)${cfg.grayscale ? ' grayscale(.75)' : ''} brightness(.8)`;
      ov.style.backdropFilter = filter;
      ov.style.webkitBackdropFilter = filter;
    }

    const dim = el('div', 'gsleep-dim');
    dim.style.opacity = String(Math.min(0.9, Math.max(0, Number(cfg.bgDim) || 0)));
    ov.appendChild(dim);

    if (cfg.stars) {
      for (let i = 0; i < 45; i++) {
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
    content.appendChild(buildCenter());
    if (cfg.mainText) content.appendChild(el('div', 'gsleep-title', fmt(cfg.mainText)));
    durationEl = null;
    if (cfg.showDuration) {
      durationEl = el('div', 'gsleep-duration', '刚刚睡着');
      content.appendChild(durationEl);
    }
    if (cfg.hintText) content.appendChild(el('div', 'gsleep-hint', fmt(cfg.hintText)));
    ov.appendChild(content);

    // 鼠标点画面：「动一下就醒」模式才唤醒，否则什么都不做
    ov.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (cfg.wakeMode === 'any' && Date.now() - sleepStart > GRACE_MS) wake();
    });
    return ov;
  }

  function updateDuration() {
    if (!durationEl) return;
    const min = Math.floor((Date.now() - sleepStart) / 60000);
    if (min < 1) durationEl.textContent = '刚刚睡着';
    else if (min < 60) durationEl.textContent = `已经睡了 ${min} 分钟`;
    else durationEl.textContent = `已经睡了 ${Math.floor(min / 60)} 小时 ${min % 60} 分钟`;
  }

  // =====================================================================
  // 休眠 / 唤醒
  // =====================================================================
  let lastActive = Date.now();
  let sleeping = false;
  let sleepStart = 0;
  let originalTitle = '';
  let overlay = null;
  let durationTimer = null;
  let panelOpen = false;
  let recordKey = null;        // 设置面板录快捷键时的回调

  // 网站切换页面时会改标题，休眠时守住
  const titleObserver = new MutationObserver(() => {
    const t = fmt(cfg.title);
    if (sleeping && t && document.title !== t) {
      originalTitle = document.title;
      document.title = t;
    }
  });

  // AI 是否在生成回答（找「停止」按钮）
  function isBusy() {
    return !!document.querySelector('button[aria-label*="Stop" i], button[aria-label*="停止"]');
  }

  function sleep() {
    if (sleeping || panelOpen) return;
    sleeping = true;
    sleepStart = Date.now();

    // 让输入框失去焦点，睡着时按键不会打进去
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

    overlay = buildOverlay();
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
    // 设置面板正在录快捷键
    if (recordKey) {
      block(e);
      if (MODIFIER_CODES.includes(e.code)) return;
      const cb = recordKey;
      recordKey = null;
      cb({ code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
      return;
    }

    if (sleeping) {
      block(e);                                  // 睡着时所有按键都拦下，不传给网页
      if (e.repeat) return;
      if (cfg.wakeMode === 'any') {
        if (Date.now() - sleepStart > GRACE_MS) wake();
      } else if (matchKey(e, cfg.wakeKey)) {
        wake();
      }
      return;
    }

    if (!panelOpen && matchKey(e, cfg.sleepKey)) {
      block(e);
      sleep();
      return;
    }
    lastActive = Date.now();
  }, true);

  ['keyup', 'keypress', 'beforeinput'].forEach(type => {
    window.addEventListener(type, (e) => { if (sleeping) block(e); }, true);
  });

  // ---------- 鼠标 / 触摸 / 滚轮 ----------
  ['mousemove', 'mousedown', 'wheel', 'touchstart'].forEach(type => {
    window.addEventListener(type, (e) => {
      if (!sleeping) { lastActive = Date.now(); return; }
      if (type === 'wheel' || type === 'touchstart') e.preventDefault();   // 睡着时不让后面网页滚动
      if (cfg.wakeMode === 'any' && Date.now() - sleepStart > GRACE_MS) wake();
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
  const FIELDS = [
    { section: '休眠条件' },
    { key: 'autoSleep', label: '自动休眠', type: 'checkbox',
      note: '关掉后只能用快捷键手动休眠' },
    { key: 'idleSeconds', label: '多少秒没操作后自动休眠', type: 'number', min: 1, step: 1,
      show: d => d.autoSleep },
    { key: 'pauseWhileBusy', label: 'AI 正在生成回答时不自动休眠', type: 'checkbox',
      show: d => d.autoSleep },
    { key: 'sleepOnBlur', label: '切到别的标签页或窗口时立刻休眠', type: 'checkbox' },
    { key: 'sleepKey', label: '手动休眠快捷键', type: 'hotkey', clearable: true,
      note: '如果按了没反应，可能被系统或浏览器占用了（Mac 上 ⌘? 有时会打开「帮助」菜单），换一个即可' },

    { section: '唤醒' },
    { key: 'wakeMode', label: '唤醒方式', type: 'select',
      options: [['key', '🔑 只有按唤醒键才醒（默认）'], ['any', '🖱 动一下鼠标或按任意键就醒']] },
    { key: 'wakeKey', label: '唤醒键', type: 'hotkey', show: d => d.wakeMode === 'key',
      note: '可以设成组合键（比如 ⌥ A），更不容易被别人碰巧按开' },

    { section: '文字' },
    { key: 'title', label: '休眠时的标签页标题', type: 'text',
      note: '写 {site} 会显示网站名；不想被看出是什么网站就别写' },
    { key: 'mainText', label: '画面主标题（留空则不显示）', type: 'text' },
    { key: 'hintText', label: '画面底部提示（留空则不显示）', type: 'text',
      note: '写 {wakeKey} 会显示唤醒键，但别人也会看到' },
    { key: 'showDuration', label: '显示「已经睡了 X 分钟」', type: 'checkbox' },

    { section: '标签页图标' },
    { key: 'iconType', label: '图标样式', type: 'select',
      options: [['moon', '🌙 月亮（默认）'], ['emoji', '😴 Emoji'], ['image', '🖼 自己的图片']] },
    { key: 'iconEmoji', label: '图标 Emoji', type: 'text', show: d => d.iconType === 'emoji' },
    { key: 'iconImage', label: '图标图片（上传或填图片链接）', type: 'image', max: 128, mime: 'image/png',
      show: d => d.iconType === 'image' },

    { section: '画面' },
    { key: 'hidePage', label: '完全遮住网页', type: 'checkbox', note: '关掉则只是模糊，隐约还能看到后面' },
    { key: 'blur', label: '后面网页的模糊度', type: 'range', min: 0, max: 30, step: 1, unit: 'px',
      show: d => !d.hidePage },
    { key: 'grayscale', label: '后面网页褪色', type: 'checkbox', show: d => !d.hidePage },
    { key: 'theme', label: '背景', type: 'select',
      options: [['night', '🌌 夜空'], ['minimal', '⬛ 极简黑'], ['sunset', '🌇 黄昏'], ['forest', '🌲 森林'], ['custom', '🖼 自己的背景图']] },
    { key: 'bgImage', label: '背景图片（上传或填图片链接）', type: 'image', max: 1920, mime: 'image/jpeg',
      show: d => d.theme === 'custom' },
    { key: 'bgDim', label: '压暗程度', type: 'range', min: 0, max: 0.9, step: 0.05 },
    { key: 'centerType', label: '中间的图案', type: 'select',
      options: [['moon', '🌙 睡觉的月亮'], ['emoji', '😴 Emoji'], ['image', '🖼 自己的图片 / GIF'], ['none', '不显示']] },
    { key: 'centerEmoji', label: '图案 Emoji', type: 'text', show: d => d.centerType === 'emoji' },
    { key: 'centerImage', label: '图案图片（小于 2MB 的 GIF 保留动画）', type: 'image', max: 360, mime: 'image/png',
      show: d => d.centerType === 'image' },
    { key: 'floatingZ', label: '飘起来的 Z', type: 'checkbox' },
    { key: 'stars', label: '闪烁的星星', type: 'checkbox' },
    { key: 'accent', label: '月亮 / 强调色', type: 'color' },
    { key: 'textColor', label: '文字颜色', type: 'color' },
  ];

  function openPanel() {
    if (panelOpen) return;
    if (sleeping) wake();
    panelOpen = true;

    const draft = JSON.parse(JSON.stringify(cfg));
    const mask = el('div', 'gsp-mask');
    const card = el('div', 'gsp');
    mask.appendChild(card);
    card.appendChild(el('h2', null, '💤 休眠设置'));
    card.appendChild(el('p', 'gsp-sub',
      '改完点「保存」。点「预览」会保存并马上休眠，记得用你设置的唤醒方式解除。'));

    const rows = [];
    const msg = el('div', 'gsp-msg');
    const refresh = () => rows.forEach(({ f, row }) => {
      row.style.display = (!f.show || f.show(draft)) ? '' : 'none';
    });

    FIELDS.forEach(f => {
      if (f.section) { card.appendChild(el('h3', null, f.section)); return; }
      const row = el('div', 'gsp-row');
      const head = el('div', 'gsp-row inline');
      head.style.margin = '0';
      const label = el('label', null, f.label);

      if (f.type === 'checkbox' || f.type === 'color') {
        const i = el('input');
        i.type = f.type;
        if (f.type === 'checkbox') {
          i.checked = !!draft[f.key];
          i.addEventListener('change', () => { draft[f.key] = i.checked; refresh(); });
        } else {
          i.value = draft[f.key];
          i.addEventListener('input', () => { draft[f.key] = i.value; });
        }
        head.appendChild(label); head.appendChild(i);
        row.appendChild(head);
      } else {
        row.appendChild(label);
      }

      if (f.type === 'text') {
        const i = el('input'); i.type = 'text'; i.value = draft[f.key] || '';
        i.addEventListener('input', () => { draft[f.key] = i.value; });
        row.appendChild(i);
      } else if (f.type === 'number') {
        const i = el('input'); i.type = 'number'; i.min = f.min; i.step = f.step; i.value = draft[f.key];
        i.addEventListener('input', () => { draft[f.key] = parseFloat(i.value); });
        row.appendChild(i);
      } else if (f.type === 'select') {
        const s = el('select');
        f.options.forEach(([v, t]) => { const o = el('option', null, t); o.value = v; s.appendChild(o); });
        s.value = draft[f.key];
        s.addEventListener('change', () => { draft[f.key] = s.value; refresh(); });
        row.appendChild(s);
      } else if (f.type === 'range') {
        const box = el('div', 'gsp-range');
        const i = el('input'); i.type = 'range'; i.min = f.min; i.max = f.max; i.step = f.step; i.value = draft[f.key];
        const v = el('span', null, draft[f.key] + (f.unit || ''));
        i.addEventListener('input', () => { draft[f.key] = parseFloat(i.value); v.textContent = i.value + (f.unit || ''); });
        box.appendChild(i); box.appendChild(v);
        row.appendChild(box);
      } else if (f.type === 'hotkey') {
        const box = el('div', 'gsp-key');
        const cap = el('div', 'gsp-keycap', keyLabel(draft[f.key]));
        const rec = el('button', null, '录制新按键');
        rec.type = 'button';
        rec.addEventListener('click', () => {
          cap.textContent = '请按下按键…';
          cap.classList.add('rec');
          recordKey = (k) => {
            draft[f.key] = k;
            cap.textContent = keyLabel(k);
            cap.classList.remove('rec');
          };
        });
        box.appendChild(cap); box.appendChild(rec);
        if (f.clearable) {
          const clr = el('button', null, '不使用');
          clr.type = 'button';
          clr.addEventListener('click', () => { recordKey = null; draft[f.key] = null; cap.textContent = keyLabel(null); cap.classList.remove('rec'); });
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
          draft[f.key] = url.value.trim(); setPreview();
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
            setPreview();
            msg.textContent = '';
          } catch (err) {
            msg.textContent = '图片读取失败：' + err;
          }
        });
        const clear = el('button', null, '清除'); clear.type = 'button';
        clear.addEventListener('click', () => { draft[f.key] = ''; url.value = ''; setPreview(); });
        box.appendChild(url); box.appendChild(up); box.appendChild(clear); box.appendChild(preview); box.appendChild(file);
        setPreview();
        row.appendChild(box);
      }

      if (f.note) row.appendChild(el('div', 'gsp-note', f.note));
      card.appendChild(row);
      rows.push({ f, row });
    });
    refresh();
    card.appendChild(msg);

    const close = () => { recordKey = null; mask.remove(); panelOpen = false; lastActive = Date.now(); };
    const validate = () => {
      if (draft.autoSleep && !(Number(draft.idleSeconds) >= 1)) { msg.textContent = '自动休眠时间至少 1 秒'; return false; }
      if (draft.wakeMode === 'key' && !(draft.wakeKey && draft.wakeKey.code)) { msg.textContent = '请设置唤醒键，不然睡着就醒不过来了'; return false; }
      if (!draft.autoSleep && !(draft.sleepKey && draft.sleepKey.code) && !draft.sleepOnBlur) {
        msg.textContent = '自动休眠关掉了，至少要设一个手动休眠快捷键'; return false;
      }
      if (draft.sleepKey && draft.wakeKey && draft.wakeMode === 'key' &&
          JSON.stringify(draft.sleepKey) === JSON.stringify(draft.wakeKey)) {
        msg.textContent = '休眠键和唤醒键不能一样'; return false;
      }
      return true;
    };
    const persist = () => {
      try { saveConfig(draft); return true; }
      catch (err) { msg.textContent = '保存失败（图片可能太大）：' + err; return false; }
    };

    const actions = el('div', 'gsp-actions');
    const btn = (text, cls, fn) => {
      const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); actions.appendChild(b);
    };
    btn('恢复默认', null, () => {
      if (!confirm('把所有设置恢复成默认？')) return;
      saveConfig(JSON.parse(JSON.stringify(DEFAULTS)));
      close(); openPanel();
    });
    btn('取消', null, close);
    btn('预览', null, () => { if (!validate() || !persist()) return; close(); sleep(); });
    btn('保存', 'primary', () => { if (!validate() || !persist()) return; close(); });
    card.appendChild(actions);

    mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
    document.body.appendChild(mask);
  }

  // =====================================================================
  // 油猴菜单
  // =====================================================================
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('⚙️ 休眠设置', openPanel);
    GM_registerMenuCommand('💤 立即休眠', () => sleep());
    GM_registerMenuCommand('🔓 唤醒（忘了唤醒键时用）', () => wake());
  }
})();
