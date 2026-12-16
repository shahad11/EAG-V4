/**
 * Shows a Chrome notification. If notifications are unavailable (blocked by the OS or browser),
 * the failure is logged and the booking itself is never affected.
 */
export async function showNotification(id: string, message: string): Promise<void> {
  try {
    await chrome.notifications.create(`mrt-${id}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'Meeting Room Tracker',
      message,
      priority: 1,
    });
  } catch (err) {
    console.warn('[MRT] notification could not be shown', err);
  }
}
