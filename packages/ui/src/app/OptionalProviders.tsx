import React, { FC, ReactNode } from 'react';

import TelemetryProvider from 'src/modules/telemetry/TelemetryProvider';
import TrackLibrarySync from 'src/modules/trackLibrary/TrackLibrarySync';
import CarSetupSync from 'src/modules/carSetup/CarSetupSync';

interface OptionalProvidersProps {
	children: ReactNode;
}

const OptionalProviders: FC<OptionalProvidersProps> = props => {
	const { children } = props;

	return (
		<TelemetryProvider>
			<TrackLibrarySync />
			<CarSetupSync />
			{children}
		</TelemetryProvider>
	);
};

export default OptionalProviders;
