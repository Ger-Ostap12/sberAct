// Настройки распознавания скана. Названия, описания и значения по умолчанию
// совпадают с родным фронтом конвертера (ScanConverter.tsx): пользователь
// должен получать одинаковый результат в обеих программах.
import type { ConvertScanFlags } from '@shared/api';

/** Критично: no_highlight=false включает подсветку сомнительных слов и их
 *  доочистку нейросетью. Без явных флагов API-дефолт no_highlight=true
 *  ОТКЛЮЧАЛ доочистку, и качество распознавания падало. */
export const SCAN_DEFAULT_FLAGS: ConvertScanFlags = {
  no_highlight: false,
  word_order: false,
  iim: true,
  ink_bold: false,
  ocr_preprocess: false,
};

export interface ScanFlagDef {
  key: keyof ConvertScanFlags;
  title: string;
  desc: string;
  /** Галочка показывает обратное значение флага: «галочка = включено». */
  invert?: boolean;
}

export const SCAN_FLAG_DEFS: ScanFlagDef[] = [
  {
    key: 'no_highlight',
    invert: true,
    title: 'Подсвечивать сомнительные слова',
    desc: 'Выделяет жёлтым слова, в распознавании которых программа не уверена. Включено по умолчанию.',
  },
  {
    key: 'iim',
    title: 'Улучшать текст нейросетью (ИИ)',
    desc: 'Локальная нейросеть исправляет ошибки распознавания. Работает чуть дольше. Включено по умолчанию.',
  },
  {
    key: 'ocr_preprocess',
    title: 'Улучшать качество плохих сканов',
    desc: 'Выравнивает наклон и повышает контраст. Помогает тёмным и перекошенным сканам, но может ухудшить чёткие.',
  },
  {
    key: 'word_order',
    title: 'Восстанавливать порядок строк на сложных сканах',
    desc: 'Помогает, когда колонки или строки распознаются вперемешку. Обычно не требуется.',
  },
  {
    key: 'ink_bold',
    title: 'Определять жирный шрифт по толщине букв',
    desc: 'Экспериментальная функция, может ошибаться. По умолчанию выключено.',
  },
];

/** Состояние галочки для флага: у части флагов смысл обратный названию. */
export const flagChecked = (flags: ConvertScanFlags, def: ScanFlagDef): boolean => {
  const значение = Boolean(flags[def.key]);
  return def.invert ? !значение : значение;
};

/** Значение флага по состоянию галочки. */
export const flagFromCheckbox = (def: ScanFlagDef, checked: boolean): boolean =>
  def.invert ? !checked : checked;
