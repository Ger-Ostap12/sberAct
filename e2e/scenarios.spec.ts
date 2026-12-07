// Набор сквозных сценариев (§U 7.3): каждый вид дела доезжает до своего
// рабочего места, а отказ бэкенда — до объяснения вместо пустого окна.
// Приложение поднимается один раз, сценарий начинается перезагрузкой окна.
import { test, expect, Page } from '@playwright/test';
import { РАЗБОР } from './fake-backend';
import { загрузить, естьЗначение, поднять, Стенд } from './app';

let стенд: Стенд;

test.beforeAll(async () => {
  стенд = await поднять();
});

test.afterAll(async () => {
  await стенд?.закрыть();
});

test.beforeEach(() => {
  стенд.бэкенд.настройки.разбор = РАЗБОР;
  стенд.бэкенд.настройки.отказАнализа = null;
});

// Рекомендации бэкенда: без них форма не применяет ни статус должника, ни вид
// заявления (readRecommendations возвращает null, если их нет вовсе).
const РЕКОМЕНДАЦИИ = {
  entityType: 'individual',
  collateralOption: 'no_collateral',
  recommendedActIds: [] as string[],
};

/** Разбор сценария поверх базового: меняем только отличия. */
const разбор = (
  поля: Record<string, unknown>,
  верх: Record<string, unknown> = {},
): Record<string, unknown> => ({
  ...РАЗБОР,
  ...верх,
  fields: { ...РАЗБОР.fields, ...поля },
});

/** Загрузить заявление и выбрать дело. */
async function дойтиДоФормы(дело: 'Банкротство' | 'Ипотека'): Promise<Page> {
  const окно = стенд.окно;
  await стенд.сначала();
  await загрузить(стенд);
  await окно.getByText(дело, { exact: true }).click();
  await expect(окно.getByRole('heading', { name: 'Анализ документа' })).toBeVisible({
    timeout: 30000,
  });
  return окно;
}

test('банкротство: разбор доезжает до формы и выбора актов', async () => {
  const окно = await дойтиДоФормы('Банкротство');
  await expect(окно.getByRole('heading', { name: 'Выбор типа судебного акта' })).toBeVisible();
  await expect(окно.getByRole('heading', { name: 'Арбитражный управляющий' })).toBeVisible();
  await expect.poll(() => естьЗначение(окно, 'А53-1111/2026')).toBe(true);
});

test('ипотека: форма без банкротных блоков, обязательные выборы держат переход', async () => {
  // Рекомендации обязательны и здесь: тип лица и вид залога в режиме ипотеки
  // приезжают только из них — блока выбора актов на экране нет.
  стенд.бэкенд.настройки.разбор = разбор(
    { documentCategory: 'mortgage', mortgageKind: 'civil' },
    {
      documentType: 'mortgage_claim',
      documentCategory: 'mortgage',
      mortgageKind: 'civil',
      recommendedActs: РЕКОМЕНДАЦИИ,
    },
  );
  const окно = await дойтиДоФормы('Ипотека');

  // Блоки ипотеки на месте, банкротных нет.
  await expect(окно.getByText('Солидарность')).toBeVisible();
  await expect(окно.getByRole('heading', { name: 'Удовлетворение иска' })).toBeVisible();
  await expect(окно.getByRole('heading', { name: 'Выбор типа судебного акта' })).toHaveCount(0);
  await expect(окно.getByRole('heading', { name: 'Арбитражный управляющий' })).toHaveCount(0);

  // Пока солидарность и исход не выбраны, акт печатать нечем.
  const продолжить = окно.getByRole('button', { name: 'Продолжить' });
  await expect(продолжить).toBeDisabled();
  // exact: «Солидарное» иначе совпадает и с «Несолидарное».
  await окно.getByRole('radio', { name: 'Солидарное', exact: true }).check();
  await окно.getByRole('radio', { name: 'Удовлетворить полностью' }).check();
  await expect(продолжить).toBeEnabled({ timeout: 30000 });
});

test('ФНС: кредитор-налоговая открывает финансы по очередям', async () => {
  стенд.бэкенд.настройки.разбор = разбор({
    creditorName: 'ФНС России',
    fnsQ2Total: '50000',
  });
  const окно = await дойтиДоФормы('Банкротство');
  // У ФНС долг разложен по очередям реестра, а обязательств и залога не бывает.
  await expect(окно.getByText('Первая очередь')).toBeVisible({ timeout: 30000 });
  await expect(окно.getByText('Третья очередь')).toBeVisible();
  await expect(окно.getByRole('heading', { name: 'Обязательства' })).toHaveCount(0);
});

test('самобанкрот: статус проставлен, блок кредитора скрыт', async () => {
  стенд.бэкенд.настройки.разбор = разбор(
    {},
    { applicationKind: 'self_bankruptcy', recommendedActs: РЕКОМЕНДАЦИИ },
  );
  const окно = await дойтиДоФормы('Банкротство');
  await expect(окно.getByRole('checkbox', { name: 'Самобанкрот' })).toBeChecked({
    timeout: 30000,
  });
  await expect(окно.getByRole('heading', { name: 'Информация о кредиторе' })).toHaveCount(0);
});

test('умерший должник: открыт блок сведений о смерти', async () => {
  стенд.бэкенд.настройки.разбор = разбор(
    {},
    { debtorStatusHint: 'deceased', recommendedActs: РЕКОМЕНДАЦИИ },
  );
  const окно = await дойтиДоФормы('Банкротство');
  await expect(окно.getByRole('heading', { name: 'Сведения о смерти' })).toBeVisible({
    timeout: 30000,
  });
});

test('отказ бэкенда: юрист видит объяснение, а не пустое окно', async () => {
  стенд.бэкенд.настройки.отказАнализа = {
    код: 503,
    code: 'BACKEND_UNAVAILABLE',
    message: 'Сервис разбора недоступен.',
    hint: 'Подождите и повторите попытку.',
  };
  await стенд.сначала();
  const окно = стенд.окно;
  await окно.locator('input[type="file"]').setInputFiles(стенд.заявление);

  await expect(окно.getByText('Сервис разбора недоступен.')).toBeVisible({ timeout: 30000 });
  await expect(окно.getByText('Подождите и повторите попытку.')).toBeVisible();
  // Экран остаётся рабочим: заявление можно выбрать заново.
  await expect(окно.locator('input[type="file"]')).toHaveCount(1);
});
