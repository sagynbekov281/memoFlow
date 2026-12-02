export interface Language {
  code: string;
  name: string; // по-русски
  native: string;
  flag: string;
  tts: string; // локаль для озвучки
  noSpaces?: boolean; // письмо без пробелов между словами
  rtl?: boolean;
}

// Изучаемые языки — только иностранные. Базовый язык интерфейса — русский.
export const LANGUAGES: Language[] = [
  { code: 'en', name: 'Английский', native: 'English', flag: '🇬🇧', tts: 'en-US' },
  { code: 'de', name: 'Немецкий', native: 'Deutsch', flag: '🇩🇪', tts: 'de-DE' },
  { code: 'fr', name: 'Французский', native: 'Français', flag: '🇫🇷', tts: 'fr-FR' },
  { code: 'es', name: 'Испанский', native: 'Español', flag: '🇪🇸', tts: 'es-ES' },
  { code: 'it', name: 'Итальянский', native: 'Italiano', flag: '🇮🇹', tts: 'it-IT' },
  { code: 'pt', name: 'Португальский', native: 'Português', flag: '🇵🇹', tts: 'pt-PT' },
  { code: 'tr', name: 'Турецкий', native: 'Türkçe', flag: '🇹🇷', tts: 'tr-TR' },
  { code: 'zh', name: 'Китайский', native: '中文', flag: '🇨🇳', tts: 'zh-CN', noSpaces: true },
  { code: 'ja', name: 'Японский', native: '日本語', flag: '🇯🇵', tts: 'ja-JP', noSpaces: true },
  { code: 'ko', name: 'Корейский', native: '한국어', flag: '🇰🇷', tts: 'ko-KR' },
  { code: 'ar', name: 'Арабский', native: 'العربية', flag: '🇸🇦', tts: 'ar-SA', rtl: true },
  { code: 'pl', name: 'Польский', native: 'Polski', flag: '🇵🇱', tts: 'pl-PL' },
  { code: 'nl', name: 'Нидерландский', native: 'Nederlands', flag: '🇳🇱', tts: 'nl-NL' },
  { code: 'hi', name: 'Хинди', native: 'हिन्दी', flag: '🇮🇳', tts: 'hi-IN' },
];

export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as [string, ...string[]];

export function getLanguage(code: string): Language {
  const l = LANGUAGES.find((x) => x.code === code);
  if (!l) throw new Error(`Unknown language ${code}`);
  return l;
}
