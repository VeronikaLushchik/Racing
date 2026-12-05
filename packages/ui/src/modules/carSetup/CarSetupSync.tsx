import { FC, useEffect } from 'react';

import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { setupSheets } from './setupSheets';

/** When the source names the car (GT7 car code), puts the setup sheet made for it on it. */
const CarSetupSync: FC = () => {
	const { session } = useTelemetryMeta();
	const carId = session?.carId ?? null;
	const track = session?.track ?? null;

	useEffect(() => {
		if (carId) setupSheets.selectForCar(carId, track);
	}, [carId, track]);

	return null;
};

export default CarSetupSync;
