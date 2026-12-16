/// <reference types="chrome" />
import { handleBookingAlarm, syncBookingAlarms } from './alarms';

/*
 * Manifest V3 service worker. It is not always running, so:
 *  - alarms are rebuilt on install, update and browser startup
 *  - listeners are registered at the top level so Chrome can wake the worker for them
 *  - setTimeout is never used for reminders
 */

async function safeSync(reason: string): Promise<void> {
  try {
    await syncBookingAlarms();
  } catch (err) {
    console.warn(`[MRT] alarm sync failed (${reason}); existing alarms kept`, err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void safeSync('install/update');
});

chrome.runtime.onStartup.addListener(() => {
  void safeSync('browser startup');
});

chrome.alarms.onAlarm.addListener((alarm) => {
  void handleBookingAlarm(alarm.name).catch((err) => console.warn('[MRT] reminder failed', err));
});

// The popup and dashboard send SYNC_ALARMS after every create, cancel or release.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'SYNC_ALARMS') return false;
  syncBookingAlarms()
    .then(() => sendResponse({ ok: true }))
    .catch((err: unknown) => sendResponse({ ok: false, error: String(err) }));
  return true; // keep the channel open for the async reply
});
