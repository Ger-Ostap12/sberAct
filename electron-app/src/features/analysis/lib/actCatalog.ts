// Каталог судебных актов формы: что юрист видит в блоке «Выбор актов» на старте.
// Принятие и промежуточные включены сразу — юрист снимает лишнее сам; финальные
// и залоговый ставят правила редьюсера по виду заявления и составу залога.
import type { SelectedAct } from '@entities/act';
import {
  POSTPONEMENT_GENERAL_ID,
  POSTPONEMENT_THIRD_PARTY_ID,
  RETURN_NO_DUTY_ID,
} from './intermediateActs';

export const КАТАЛОГ_АКТОВ: readonly SelectedAct[] = [
  { id: 'final_realization', name: 'Решение реализация', category: 'final', selected: false },
  { id: 'final_competition', name: 'Решение конкурсное', category: 'final', selected: false },
  {
    id: 'final_restructuring',
    name: 'Определение реструктуризация',
    category: 'final',
    selected: false,
  },
  { id: 'final_observation', name: 'Определение Наблюдение', category: 'final', selected: false },
  { id: 'final_rtk_inclusion', name: 'Определение ВКЛ в РТК', category: 'final', selected: false },
  {
    id: 'acceptance_definition',
    name: 'Определение о принятии',
    category: 'acceptance',
    selected: true,
    additionalFields: { courtRequests: '' },
  },
  {
    id: 'acceptance_no_motion_no_duty',
    name: 'Определение Б/Д нет ГП',
    category: 'acceptance',
    selected: true,
  },
  {
    id: 'acceptance_no_motion_no_duty_collateral',
    name: 'Определение Б/Д нет ГП залог',
    category: 'acceptance',
    selected: false,
  },
  {
    id: 'acceptance_no_motion_other',
    name: 'Определение Б/Д иное',
    category: 'acceptance',
    selected: true,
    additionalFields: { reason: '', forParties: '' },
  },
  {
    id: 'acceptance_after_no_motion',
    name: 'Принятие после Б/Д',
    category: 'acceptance',
    selected: true,
    additionalFields: { courtRequests: '' },
  },
  // Отложение — два отдельных акта со своими полями, в интерфейсе они показаны
  // подсписком под общей галкой «Отложение».
  {
    id: POSTPONEMENT_GENERAL_ID,
    name: 'Общее отложение',
    category: 'intermediate',
    selected: true,
    additionalFields: { reason: '', forParties: '', courtRequests: '' },
  },
  {
    id: POSTPONEMENT_THIRD_PARTY_ID,
    name: 'Отложение 3 лицо',
    category: 'intermediate',
    selected: true,
    additionalFields: { reason: '', forParties: '', courtRequests: '' },
  },
  {
    id: 'intermediate_return_general',
    name: 'Общий возврат',
    category: 'intermediate',
    selected: true,
    additionalFields: { reason: '', forParties: '' },
  },
  {
    id: RETURN_NO_DUTY_ID,
    name: 'Возврат нет ГП',
    category: 'intermediate',
    selected: true,
    additionalFields: { reason: '', forParties: '' },
  },
  {
    id: 'intermediate_extend_no_motion',
    name: 'Продление Б/Д',
    category: 'intermediate',
    selected: true,
  },
  {
    id: 'intermediate_extend_simplified',
    name: 'Продление упрощёнка',
    category: 'intermediate',
    selected: true,
  },
  {
    id: 'intermediate_simplified_to_main',
    name: 'Переход из упрощёнки в основное производство',
    category: 'intermediate',
    selected: true,
  },
];

/** Копия каталога: редьюсер правит записи, общий объект портить нельзя. */
export const начальныеАкты = (): SelectedAct[] => КАТАЛОГ_АКТОВ.map((акт) => ({ ...акт }));
