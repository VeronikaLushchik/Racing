export type TColorScheme = Record<string, string>;

/*
 * Colours of the Mercedes F1 team: Petronas teal as the accent, silver for secondary text and
 * the ghost lap, carbon black surfaces. Throttle stays green and brake red, as on every
 * telemetry screen; sector purple keeps its timing-screen meaning.
 */
const TEAL = '#00d2be';
const TEAL_DEEP = '#00a19c';
const SILVER = '#a7a9ac';

/** Dark scheme. Each key becomes a CSS variable on <html> (see RootThemeProvider). */
export const darkTheme: TColorScheme = {
	'--surface-primary': '#15171a',
	'--surface-secondary': '#0b0c0e',
	'--surface-raised': '#1e2124',

	'--stroke-primary': '#2b2f33',
	'--stroke-active': TEAL,

	'--text-primary': '#eceff1',
	'--text-secondary': SILVER,
	'--text-disabled': '#62676c',
	'--text-active': TEAL,

	'--button-primary': TEAL,
	'--button-stroke': '#2b2f33',
	'--button-system': '#1e2124',
	'--button-hovered': '#3fe0cf',
	'--button-disabled': '#262a2e',
	'--button-label-primary': '#000000',

	'--input-bg': '#0b0c0e',

	'--system-dangerous': '#ef3e42',
	'--system-warning': '#e6c229',
	'--system-success': '#6cc24a',

	'--chart-grid': '#262a2e',
	'--chart-speed': TEAL,
	'--chart-throttle': '#6cc24a',
	'--chart-brake': '#ef3e42',
	'--chart-gear': '#c7a4ff',
	'--chart-rpm': '#f2a93b',
	'--chart-ghost': SILVER,
	'--chart-delta': '#f2a93b',

	'--sector-purple': '#a55cff',
	'--sector-green': '#6cc24a',
	'--sector-yellow': '#e6c229',

	'--temperature-cold': '#4a90e2',
	'--temperature-optimal': '#6cc24a',
	'--temperature-hot': '#ef3e42',
};

/** Light scheme for the printed report: dark ink on white paper. */
export const printTheme: TColorScheme = {
	...darkTheme,
	'--surface-primary': '#ffffff',
	'--surface-secondary': '#f4f6f8',
	'--surface-raised': '#ffffff',

	'--stroke-primary': '#d5dbe1',
	'--stroke-active': TEAL_DEEP,

	'--text-primary': '#14181d',
	'--text-secondary': '#55606c',
	'--text-disabled': '#8a949e',
	'--text-active': '#00857f',

	'--system-dangerous': '#d12f2f',
	'--system-warning': '#b58900',
	'--system-success': '#3f8f2a',

	'--chart-grid': '#e3e7eb',
	'--chart-speed': TEAL_DEEP,
	'--chart-throttle': '#3f8f2a',
	'--chart-brake': '#d12f2f',
	'--chart-gear': '#7d4fd1',
	'--chart-rpm': '#d9822b',
	'--chart-ghost': '#8a8d90',
	'--chart-delta': '#d9822b',

	'--sector-purple': '#7d3cd8',
};
