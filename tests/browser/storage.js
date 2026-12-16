// Subscribe before reading so a write between the initial read and the next event is never lost.
export async function watchSnapshots(page) {
  await page.evaluate(() => {
    const update = data => { window.snapshot = data?.state; };
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes['mn:complete']) update(changes['mn:complete'].newValue);
    });
    return chrome.storage.local.get('mn:complete').then(data => update(data['mn:complete']));
  });
}
