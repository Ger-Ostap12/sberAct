// Согласование состояния формы: статус лица, набор актов, состав залога.
// Правила живут в редьюсере, здесь только поводы их применить.
import React, { useEffect, useRef } from 'react';
import { начальныеАкты } from '../lib/actCatalog';
import { finalActsContextKey, type IntroducedProcedure } from '../lib/finalActs';
import type { FormAction, FormState } from './formState';

interface Вход {
  state: FormState;
  dispatch: React.Dispatch<FormAction>;
  /** Заявитель — уполномоченный орган: у ФНС госпошлины не бывает. */
  fnsCreditor: boolean;
  introducedProcedure: IntroducedProcedure | undefined;
}

export function useFormSync({ state, dispatch, fnsCreditor, introducedProcedure }: Вход): void {
  const { entityType, debtorStatus, applicationKind, collateralKinds, selectedActs } = state.acts;
  const collaterals = state.data?.collaterals;

  // Статус подразумевает тип лица: отсутствующий и ликвидируемый — ЮЛ,
  // умерший — ФЛ.
  useEffect(() => {
    if (!debtorStatus) return;
    dispatch({
      type: 'entityType/set',
      value: debtorStatus === 'deceased' ? 'individual' : 'legal',
    });
  }, [debtorStatus, dispatch]);

  // Тип лица сменили на несовместимый со статусом — статус сбрасывается.
  useEffect(() => {
    dispatch({ type: 'debtorStatus/validate' });
  }, [entityType, debtorStatus, dispatch]);

  // Контекст, для которого набор финальных актов уже проставлен. Пересчёт идёт
  // на смену вида заявления, типа лица или статуса — но не на каждый рендер,
  // иначе ручной выбор юриста молча возвращался бы к автоматическому.
  const проставленоДля = useRef<string | null>(null);
  useEffect(() => {
    if (selectedActs.length === 0) return;
    const ключ = finalActsContextKey(applicationKind, entityType, debtorStatus);
    if (проставленоДля.current === ключ) return;
    проставленоДля.current = ключ;
    dispatch({ type: 'acts/syncFinal', introducedProcedure });
  }, [
    applicationKind,
    entityType,
    debtorStatus,
    introducedProcedure,
    selectedActs.length,
    dispatch,
  ]);

  // Виды залога сводятся к одному значению для генерации: ничего →
  // no_collateral, только транспорт → collateral_auto, иначе → collateral.
  useEffect(() => {
    dispatch({ type: 'collateralOption/sync' });
  }, [collateralKinds, dispatch]);

  // Карточки залога — источник истины для галок вида: юрист добавил карточку
  // недвижимости, галка встала сама; удалил последнюю — встало «Без залога».
  useEffect(() => {
    if (!collaterals) return;
    dispatch({ type: 'collateralKinds/fromCards', collaterals, fnsCreditor });
  }, [collaterals, fnsCreditor, dispatch]);

  // Залоговый акт принятия идёт за составом залога. Юрист может поставить его
  // руками — правило перебьёт выбор только при следующей смене залога.
  useEffect(() => {
    dispatch({ type: 'acts/syncCollateralAct' });
  }, [collateralKinds, applicationKind, dispatch]);

  // У ФНС госпошлины не бывает — акта «Б/Д нет ГП» для неё нет ни в одном
  // шаблоне, галку гасим (решение юристов).
  useEffect(() => {
    dispatch({ type: 'acts/syncDuty', fnsCreditor });
  }, [fnsCreditor, selectedActs.length, dispatch]);

  // Акты упрощёнки — только у включения в РТК, как залоговый за составом залога.
  useEffect(() => {
    dispatch({ type: 'acts/syncSimplified' });
  }, [applicationKind, selectedActs.length, dispatch]);

  // Список актов ставится ПОСЛЕ правил: иначе правила успевают отработать по
  // пустому виду заявления и гасят галки, которые юрист должен увидеть.
  useEffect(() => {
    dispatch({ type: 'acts/set', value: начальныеАкты() });
  }, [dispatch]);
}
