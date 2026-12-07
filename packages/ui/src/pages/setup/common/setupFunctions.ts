import useTranslation from '~@engines/translations/useTranslation';

type TTranslate = ReturnType<typeof useTranslation>;

/** The default name a sheet gets in each language when the user leaves it blank. */
const DEFAULT_SHEET_NAMES = ['my car', 'моє авто'];

/**
 * A sheet's name in the language on screen: a sheet saved with the default name of another
 * language ("Моє авто" in an English report) shows this language's default instead.
 */
export const sheetName = (t: TTranslate, name: string): string =>
	DEFAULT_SHEET_NAMES.includes(name.trim().toLocaleLowerCase()) ? t('setup.untitled') : name;
