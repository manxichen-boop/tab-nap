// Chrome 层面的快捷键（可在 chrome://extensions/shortcuts 里修改），不会被网页或系统菜单抢走
chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  const type = command === 'sleep-now' ? 'sleep' : command === 'open-settings' ? 'settings' : null;
  if (!type) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { tabNap: type });
  } catch (_) {
    // 这个页面没有 Tab Nap（比如 chrome:// 页面，或者装扩展前就打开的页面，刷新一下即可）
  }
});

