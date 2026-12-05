export type TColorScheme = Record<string, string>;

/** Dark scheme. Each key becomes a CSS variable on <html> (see RootThemeProvider). */
export const darkTheme: TColorScheme = {
	'--surface-primary': '#161b22',
	'--surface-secondary': '#0e1116',
	'--surface-raised': '#1f2630',

	'--stroke-primary': '#2c3440',
	'--stroke-active': '#3d8bfd',

	'--text-primary': '#e6edf3',
	'--text-secondary': '#8b98a5',
	'--text-disabled': '#5b6673',
	'--text-active': '#3d8bfd',

	'--button-primary': '#3d8bfd',
	'--button-stroke': '#2c3440',
	'--button-system': '#1f2630',
	'--button-hovered': '#5d9efd',
	'--button-disabled': '#26303b',
	'--button-label-primary': '#0b0e13',

	'--input-bg': '#0e1116',

	'--system-dangerous': '#ef4b4b',
	'--system-warning': '#e6c229',
	'--system-success': '#2fbf71',

	'--chart-grid': '#26303b',
	'--chart-speed': '#3d8bfd',
	'--chart-throttle': '#2fbf71',
	'--chart-brake': '#ef4b4b',
	'--chart-gear': '#c7a4ff',
	'--chart-rpm': '#f2a93b',
	'--chart-ghost': '#8b98a5',
	'--chart-delta': '#f2a93b',

	'--sector-purple': '#a55cff',
	'--sector-green': '#2fbf71',
	'--sector-yellow': '#e6c229',

	'--temperature-cold': '#3d8bfd',
	'--temperature-optimal': '#2fbf71',
	'--temperature-hot': '#ef4b4b',
};

/** Light scheme for the printed report: dark ink on white paper. */
export const printTheme: TColorScheme = {
	...darkTheme,
	'--surface-primary': '#ffffff',
	'--surface-secondary': '#f4f6f8',
	'--surface-raised': '#ffffff',

	'--stroke-primary': '#d5dbe1',
	'--stroke-active': '#1f6feb',

	'--text-primary': '#14181d',
	'--text-secondary': '#55606c',
	'--text-disabled': '#8a949e',
	'--text-active': '#1f6feb',

	'--system-dangerous': '#d12f2f',
	'--system-warning': '#b58900',
	'--system-success': '#1e8e50',

	'--chart-grid': '#e3e7eb',
	'--chart-speed': '#1f6feb',
	'--chart-throttle': '#1e8e50',
	'--chart-brake': '#d12f2f',
	'--chart-gear': '#7d4fd1',
	'--chart-rpm': '#d9822b',
	'--chart-ghost': '#8a949e',
	'--chart-delta': '#d9822b',

	'--sector-purple': '#7d3cd8',
};
