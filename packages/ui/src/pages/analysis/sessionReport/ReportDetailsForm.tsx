import React, { FC } from 'react';

import Field from '~@ui/Field/Field';

import useTranslation from '~@engines/translations/useTranslation';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import {
	MAX_DETAIL_LENGTH,
	reportDetails,
	TReportDetails,
	useReportDetails,
} from 'src/modules/sessionReport/reportDetails';

import classes from './sessionReport.module.scss';

const FIELDS: {
	key: keyof TReportDetails;
	label: TTranslationKey;
	placeholder: TTranslationKey;
}[] = [
	{ key: 'driver', label: 'report.details.driver', placeholder: 'report.details.driverHint' },
	{ key: 'car', label: 'report.details.car', placeholder: 'report.details.carHint' },
	{ key: 'track', label: 'report.details.track', placeholder: 'report.details.trackHint' },
];

/** Driver, car and track for the report header: the client sees their own names on the PDF. */
const ReportDetailsForm: FC = () => {
	const t = useTranslation();
	const { session } = useTelemetryMeta();
	const details = useReportDetails(session);

	if (!session) return null;

	return (
		<div className={classes.details}>
			{FIELDS.map(field => (
				<Field
					key={field.key}
					label={t(field.label)}
				>
					<input
						type="text"
						value={details[field.key]}
						maxLength={MAX_DETAIL_LENGTH}
						placeholder={t(field.placeholder)}
						onChange={event =>
							reportDetails.set(session.sessionId, {
								[field.key]: event.target.value,
							})
						}
					/>
				</Field>
			))}
		</div>
	);
};

export default ReportDetailsForm;
