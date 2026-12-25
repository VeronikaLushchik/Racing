import { RELAY_DEFAULT_PORT } from '@racing/shared';

const defaultRelay = `http://${window.location.hostname || 'localhost'}:${RELAY_DEFAULT_PORT}`;
const relaySetting: string | undefined = import.meta.env.VITE_RELAY_URL;

/**
 * VITE_RELAY_URL=browser builds the static demo (GitHub Pages): no relay, the demo race runs in
 * the tab. Any other value is the relay base URL (e.g. when it runs on the gaming PC).
 */
export const IS_BROWSER_DEMO = relaySetting === 'browser';

/** Relay base URL. */
export const API_URL: string = relaySetting && !IS_BROWSER_DEMO ? relaySetting : defaultRelay;
export const WS_URL = `${API_URL.replace(/^http/, 'ws')}/ws`;
