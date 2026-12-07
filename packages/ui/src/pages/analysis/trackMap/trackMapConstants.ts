export const TRACK_CHANNELS = ['speed', 'throttle', 'brake', 'gLat', 'delta'] as const;

export type TTrackChannel = (typeof TRACK_CHANNELS)[number];

export const TRACK_CHANNEL_KEYS: Record<TTrackChannel, TTranslationKey> = {
	speed: 'driver.speed',
	throttle: 'driver.throttle',
	brake: 'driver.brake',
	gLat: 'trackMap.gLat',
	delta: 'trackMap.timeLost',
};

export const LIVE_CAR_HZ = 10;
export const MAP_MARGIN_PX = 16;
/** Height reserved under the map for the colour scale. */
export const LEGEND_HEIGHT_PX = 44;

export const LINE_MODES = ['lap', 'best', 'all'] as const;

export type TLineMode = (typeof LINE_MODES)[number];

export const LINE_MODE_KEYS: Record<TLineMode, TTranslationKey> = {
	lap: 'trackMap.lines.lap',
	best: 'trackMap.lines.best',
	all: 'trackMap.lines.all',
};

/** Apexes in this share of the map's width on the right get their label on the left. */
export const RIGHT_EDGE_SHARE = 0.2;
