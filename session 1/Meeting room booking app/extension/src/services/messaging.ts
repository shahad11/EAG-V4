/**
 * Asks the background service worker to rebuild its reminder alarms
 * (after a booking is created, cancelled or released in this window).
 * Failures are ignored: the worker also re-syncs on browser startup and install.
 */
export function requestAlarmSync(): void {
  try {
    chrome.runtime
      .sendMessage({ type: 'SYNC_ALARMS' })
      .catch(() => undefined);
  } catch {
    // Not running inside the extension (for example during a plain web preview).
  }
}
