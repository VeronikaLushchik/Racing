import React, { FC, useCallback, useRef, useState } from 'react';

import useTranslation from '~@engines/translations/useTranslation';
import { fileKindOf, formatBytes, TFileKind } from '../uploadFunctions';

import { UPLOAD_ACCEPT } from '../uploadConstants';

import classes from './dropZone.module.scss';

const KIND_KEYS: Record<TFileKind, TTranslationKey> = {
	session: 'upload.kind.session',
	frames: 'upload.kind.frames',
	csv: 'upload.kind.csv',
	recording: 'upload.kind.recording',
	unknown: 'upload.kind.unknown',
};

/** Short badge for the file: its last real extension (".csv.gz" → CSV). */
const badgeOf = (name: string): string => {
	const parts = name.toLowerCase().split('.').slice(1);
	const meaningful = parts.filter(part => part !== 'gz');
	return (meaningful.pop() ?? parts.pop() ?? '?').slice(0, 6).toUpperCase();
};

interface DropZoneProps {
	files: File[];
	isDisabled: boolean;
	onAdd: (files: File[]) => void;
	onRemove: (name: string) => void;
}

/**
 * Drag files onto the field or click it to pick them. The field is a label over a transparent
 * file input, so the browser's own picker and keyboard focus still work; corner marks light up
 * while files are dragged over it. Picked files show as cards with their kind and size.
 */
const DropZone: FC<DropZoneProps> = props => {
	const { files, isDisabled, onAdd, onRemove } = props;

	const t = useTranslation();
	const [isDragging, setIsDragging] = useState(false);
	// Dragging over child elements fires leave/enter pairs; count them to know when it is over.
	const depth = useRef(0);

	const handleDragEnter = useCallback(
		(event: React.DragEvent) => {
			event.preventDefault();
			if (isDisabled) return;
			depth.current += 1;
			setIsDragging(true);
		},
		[isDisabled],
	);

	const handleDragLeave = useCallback((event: React.DragEvent) => {
		event.preventDefault();
		depth.current = Math.max(0, depth.current - 1);
		if (depth.current === 0) setIsDragging(false);
	}, []);

	const handleDrop = useCallback(
		(event: React.DragEvent) => {
			event.preventDefault();
			depth.current = 0;
			setIsDragging(false);
			if (isDisabled) return;
			const dropped = Array.from(event.dataTransfer.files ?? []);
			if (dropped.length) onAdd(dropped);
		},
		[isDisabled, onAdd],
	);

	return (
		<div className={classes.drop_zone_wrap}>
			<label
				className={classes.drop_zone}
				data-is-dragging={isDragging}
				data-is-disabled={isDisabled}
				onDragEnter={handleDragEnter}
				onDragOver={event => event.preventDefault()}
				onDragLeave={handleDragLeave}
				onDrop={handleDrop}
			>
				<span
					className={classes.corners}
					aria-hidden="true"
				>
					<span />
				</span>
				<input
					className={classes.input}
					type="file"
					multiple
					title=""
					accept={UPLOAD_ACCEPT}
					disabled={isDisabled}
					onChange={event => {
						const picked = Array.from(event.target.files ?? []);
						if (picked.length) onAdd(picked);
						event.target.value = '';
					}}
				/>
				<span
					className={classes.drop_icon}
					aria-hidden="true"
				>
					<svg
						viewBox="0 0 24 24"
						width="28"
						height="28"
					>
						<path
							d="M12 16V4m0 0-5 5m5-5 5 5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.8"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</span>
				<span className={classes.drop_text}>
					<span className={classes.drop_title}>{t('upload.dropTitle')}</span>
					<span className={classes.drop_release}>{t('upload.dropRelease')}</span>
				</span>
				<span className={classes.drop_hint}>{t('upload.dropHint')}</span>
			</label>

			{files.length > 0 && (
				<ul className={classes.file_list}>
					{files.map(file => {
						const kind = fileKindOf(file.name);
						return (
							<li
								key={file.name}
								className={classes.file_card}
								data-is-unknown={kind === 'unknown'}
							>
								<span className={classes.file_badge}>{badgeOf(file.name)}</span>
								<span className={classes.file_description}>
									<span
										className={classes.file_name}
										title={file.name}
									>
										{file.name}
									</span>
									<span className={classes.file_meta}>
										{t(KIND_KEYS[kind])} · {formatBytes(file.size)}
									</span>
								</span>
								<button
									type="button"
									className={classes.remove_button}
									disabled={isDisabled}
									aria-label={t('upload.removeFile', file.name)}
									title={t('upload.remove')}
									onClick={() => onRemove(file.name)}
								>
									<svg
										viewBox="0 0 16 16"
										width="14"
										height="14"
										aria-hidden="true"
									>
										<path
											d="M4 4l8 8M12 4l-8 8"
											stroke="currentColor"
											strokeWidth="1.8"
											strokeLinecap="round"
										/>
									</svg>
								</button>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
};

export default DropZone;
