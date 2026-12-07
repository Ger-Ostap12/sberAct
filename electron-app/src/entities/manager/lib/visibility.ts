// Видимость полей блока «Управляющий»: матрица «вид заявления × кто заявитель».
//
// Правило юристов, а не вёрстка: СРО нужна там, где управляющего ещё утверждает
// суд, а ФИО — там, где конкретный управляющий уже назван.
import type { ApplicationKind } from '@entities/act/model';

export interface ManagerFieldsInput {
  applicationKind: ApplicationKind;
  /** Заявление подаёт сам должник (самобанкротство). */
  selfBankruptcy: boolean;
  /** Заявитель — налоговый орган. */
  fnsCreditor: boolean;
}

export interface ManagerFields {
  /** Поле «Саморегулируемая организация». */
  showSro: boolean;
  /** Поле «ФИО управляющего». */
  showFio: boolean;
}

export function managerFields({
  applicationKind,
  selfBankruptcy,
  fnsCreditor,
}: ManagerFieldsInput): ManagerFields {
  const включениеВРтк = applicationKind === 'rtk';
  return {
    // При включении в РТК управляющий уже утверждён — СРО спрашивать не о чем.
    showSro: !включениеВРтк,
    // Самобанкрот кандидатуру не называет; банк при инициировании — тоже,
    // в заявлении стоит только СРО. ФНС кандидатуру указывает.
    showFio: !selfBankruptcy && (включениеВРтк || fnsCreditor),
  };
}
