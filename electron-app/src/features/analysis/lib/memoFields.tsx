// Секция перерисовывается только из-за тех полей, которые сама читает.
//
// Секции получают весь объект правок одним пропсом, и на каждую принятую
// правку он новый — обычный React.memo здесь не отсекает ничего. Обёртка
// подставляет секции прокси над полями, запоминает прочитанные ключи и в
// следующий раз сравнивает только их. Объявлять ключи руками не нужно: чего
// секция не читала, то на её вывод не влияет.
import React from 'react';

/** Прочитан весь объект (перечисление ключей или разбор): сравнивать нечего. */
const ВСЁ = '\u0000все';

type Поля = Record<string, string | undefined>;

interface Запись {
  /** Ключи, прочитанные за последний рендер. */
  ключи: Set<string>;
  /** Самые свежие поля: чтение из обработчика после отсечённой перерисовки
   *  обязано видеть текущее значение, а не то, что было при рендере. */
  поля: Поля;
}

// Ключ — объект пропсов последнего рендера: React отдаёт его же в сравнение.
const чтения = new WeakMap<object, Запись>();

function прокси(запись: Запись): Поля {
  return new Proxy(запись.поля, {
    get(_цель, ключ) {
      if (typeof ключ !== 'string') return undefined;
      запись.ключи.add(ключ);
      return запись.поля[ключ];
    },
    has(_цель, ключ) {
      if (typeof ключ === 'string') запись.ключи.add(ключ);
      return typeof ключ === 'string' && ключ in запись.поля;
    },
    ownKeys(цель) {
      запись.ключи.add(ВСЁ);
      return Reflect.ownKeys(цель);
    },
  }) as Поля;
}

function равныПрочие(прежние: object, новые: object): boolean {
  const прошлые = прежние as Record<string, unknown>;
  const текущие = новые as Record<string, unknown>;
  const имена = Object.keys(текущие);
  if (имена.length !== Object.keys(прошлые).length) return false;
  return имена.every((имя) => имя === 'editedFields' || текущие[имя] === прошлые[имя]);
}

/**
 * Мемоизация секции по прочитанным полям. У секции без пропса `editedFields`
 * работает как обычный React.memo по ссылкам.
 */
export function memoFields<П extends object>(Секция: React.ComponentType<П>): React.FC<П> {
  const Обёртка: React.FC<П> = (пропсы) => {
    const поля = (пропсы as { editedFields?: Поля }).editedFields;
    if (!поля) return <Секция {...пропсы} />;
    const запись: Запись = { ключи: new Set<string>(), поля };
    чтения.set(пропсы, запись);
    return <Секция {...пропсы} editedFields={прокси(запись)} />;
  };

  const имя = Секция.displayName || Секция.name || 'Section';
  Обёртка.displayName = `memoFields(${имя})`;

  return React.memo(Обёртка, (прежние, новые) => {
    if (!равныПрочие(прежние, новые)) return false;
    const прошлые = (прежние as { editedFields?: Поля }).editedFields;
    const текущие = (новые as { editedFields?: Поля }).editedFields;
    if (!прошлые || !текущие) return прошлые === текущие;
    if (прошлые === текущие) return true;
    const запись = чтения.get(прежние);
    if (!запись || запись.ключи.has(ВСЁ)) return false;
    for (const ключ of запись.ключи) {
      if (прошлые[ключ] !== текущие[ключ]) return false;
    }
    // Перерисовку отсекаем — значит, прокси секции остаётся жить. Переводим
    // его на новые поля, иначе обработчик секции прочитает устаревшее.
    запись.поля = текущие;
    return true;
  }) as unknown as React.FC<П>;
}
