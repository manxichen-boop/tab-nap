const $ = (id) => document.getElementById(id);
$('version').textContent = 'v' + chrome.runtime.getManifest().version;

const normSite = (s) => String(s || '').trim().toLowerCase()
  .replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');

function keyText(k) {
  if (!k || !k.code) return '';
  const p = [];
  if (k.ctrl) p.push('⌃'); if (k.alt) p.push('⌥'); if (k.shift) p.push('⇧'); if (k.meta) p.push('⌘');
  const c = k.code;
  p.push(/^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) :
    ({ Slash: '/', Comma: ',', Period: '.', Space: 'Space' })[c] || c);
  return p.join(' ');
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let status = null;
  try { status = await chrome.tabs.sendMessage(tab.id, { tabNap: 'status' }); } catch (_) { /* 没有内容脚本 */ }

  if (!status) {
    $('unavailable').hidden = false;
    const url = tab && tab.url || '';
    $('why').textContent = /^(chrome|edge|about|chrome-extension):/.test(url) || url.startsWith('https://chromewebstore.google.com')
      ? '浏览器自带的页面不能使用 Tab Nap。'
      : '这个页面是在安装扩展之前打开的，刷新一下就能用了。';
    return;
  }

  $('main').hidden = false;
  $('host').textContent = status.host;
  $('enabled').checked = status.enabled;

  const { config = {} } = await chrome.storage.local.get('config');
  const render = (enabled, c) => {
    $('sleep').disabled = false;
    const auto = c.autoSleep === false ? '只能手动休眠' : `${c.idleSeconds ?? 5} 秒没操作自动休眠`;
    const wake = c.wakeMode === 'any' ? '动一下就醒' : `按 ${keyText(c.wakeKey || { code: 'KeyA' })} 唤醒`;
    $('summary').textContent = enabled ? `${auto} · ${wake}` : '这个网站不会自动休眠，但仍可以手动休眠。';
  };
  render(status.enabled, config);

  $('enabled').addEventListener('change', async () => {
    const { config: c = {} } = await chrome.storage.local.get('config');
    const sites = (c.sites || ['gemini.google.com']).map(normSite).filter(Boolean);
    const host = normSite(status.host);
    let next;
    if ($('enabled').checked) {
      next = sites.includes(host) ? sites : [...sites, host];
    } else {
      // 去掉能匹配到当前网站的所有条目（包括上级域名）
      next = sites.filter(d => !(host === d || host.endsWith('.' + d)));
    }
    const newConfig = Object.assign({}, c, { sites: next });
    await chrome.storage.local.set({ config: newConfig });
    render($('enabled').checked, newConfig);
  });

  $('sleep').addEventListener('click', async () => {
    await chrome.tabs.sendMessage(tab.id, { tabNap: 'sleep' });
    window.close();
  });
  $('settings').addEventListener('click', async () => {
    await chrome.tabs.sendMessage(tab.id, { tabNap: 'settings' });
    window.close();
  });
}

$('shortcuts').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

init();
