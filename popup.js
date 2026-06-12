document.addEventListener('DOMContentLoaded', async () => {
  const { apiKey } = await chrome.storage.sync.get('apiKey');
  if (apiKey) document.getElementById('apiKey').value = apiKey;
});

document.getElementById('save').addEventListener('click', async () => {
  const apiKey = document.getElementById('apiKey').value.trim();
  await chrome.storage.sync.set({ apiKey });
  const status = document.getElementById('status');
  status.textContent = 'Сохранено ✓';
  setTimeout(() => status.textContent = '', 1500);
});
