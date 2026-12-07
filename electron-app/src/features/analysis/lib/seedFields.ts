// Плоские поля формы из разбора: приведение к строкам, значения по умолчанию
// и зеркальные пары. Одно-должниковые потоки и падежи читают именно их.
import type { ExtractedData } from '@entities/document';
import { findCourtDefaults } from '@shared/lib';
import type { Fields } from '../model/fieldsReducer';
import { resetJudgeSubstitution } from './judgeSubstitution';
import { resetMortgageChoices } from './mortgageChoices';

/** Поля разбора строками, без пустых значений. */
function приведённые(data: ExtractedData): Record<string, string> {
  const поля = data.fields || {};
  const чистые: Record<string, string> = {};
  Object.keys(поля).forEach((ключ) => {
    const значение = поля[ключ];
    if (значение !== undefined && значение !== null) чистые[ключ] = String(значение);
  });
  return чистые;
}

/** Запасной путь (данные берутся у Electron, а не из разбора): правила
 *  зеркаливания не применяются, их ставит только основной засев. */
export function cleanFlatFields(data: ExtractedData, isMortgage: boolean): Fields {
  const чистые = приведённые(data);
  return isMortgage
    ? resetMortgageChoices(resetJudgeSubstitution(чистые))
    : resetJudgeSubstitution(чистые);
}

export function seedFields(data: ExtractedData, isMortgage: boolean): Fields {
  const чистые = приведённые(data);

  // Название суда берётся из документа (courtName), без хардкода — суд зависит
  // от типа дела (арбитражный, районный, городской, мировой).
  if (!чистые.creditorName) чистые.creditorName = 'ПАО Сбербанк';

  // Связанные поля: одно-должниковые потоки и падежи читают плоские имена.
  if (чистые.debtorName && !чистые.applicantName) чистые.applicantName = чистые.debtorName;
  if (чистые.applicantName && !чистые.debtorName) чистые.debtorName = чистые.applicantName;
  if (чистые.inn && !чистые.companyInn) чистые.companyInn = чистые.inn;
  if (чистые.companyInn && !чистые.inn) чистые.inn = чистые.companyInn;
  if (чистые.ogrnip && !чистые.ogrn) чистые.ogrn = чистые.ogrnip;
  if (чистые.principalDebt && !чистые.loanDebt) чистые.loanDebt = чистые.principalDebt;
  if (чистые.loanDebt && !чистые.principalDebt) чистые.principalDebt = чистые.loanDebt;

  if (!isMortgage) return resetJudgeSubstitution(чистые);

  // Ипотека: представитель истца из поля шаблона, название и адрес суда из
  // маркеров [002]/[001], остальное — из справочника судов.
  if (!чистые.representativeName && чистые.mortgageRepresentative22) {
    чистые.representativeName = чистые.mortgageRepresentative22;
  }
  if (!чистые.courtName && чистые.mortgageCourtName002) {
    чистые.courtName = чистые.mortgageCourtName002;
  }
  if (!чистые.courtAddress && чистые.mortgageCourtAddress001) {
    чистые.courtAddress = чистые.mortgageCourtAddress001;
  }
  const суд = findCourtDefaults(чистые.courtName);
  if (суд) {
    if (!чистые.courtEmail) чистые.courtEmail = суд.email;
    if (!чистые.courtSite) чистые.courtSite = суд.site;
    if (!чистые.courtAddress && суд.address) чистые.courtAddress = суд.address;
    if (!чистые.mortgageCourtNameGenitive) чистые.mortgageCourtNameGenitive = суд.genitive;
  }
  return resetMortgageChoices(resetJudgeSubstitution(чистые));
}
