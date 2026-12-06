import { datesSectionError } from './lib/dateFields';
import StepNavigation from '../../shared/components/StepNavigation';
import { judgeSubstitutionError, resetJudgeSubstitution } from './lib/judgeSubstitution';
import { mortgageChoicesError, resetMortgageChoices } from './lib/mortgageChoices';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  Grid,
  Chip,
  Alert,
  CircularProgress,
  Divider,
} from '@mui/material';
import BackIcon from '@mui/icons-material/ArrowBack';
import CheckIcon from '@mui/icons-material/CheckCircle';
import {
  DocumentData,
  ExtractedData,
  Obligation,
  Collateral,
  CollateralType,
  EntityType,
  CollateralOption,
  DebtorStatus,
  ApplicationKind,
  SelectedAct,
  ThirdParty,
  Creditor,
  Debtor,
  Heir,
  PartyLite,
  MortgageKind,
  MortgageProperty,
} from '../../types';
import { useBanks } from './hooks/useBanks';
import { useGuardianshipOffices } from './hooks/useGuardianshipOffices';
import { extractCollateralData } from '../../shared/lib/collateral';
import { isFnsCreditor, FNS_CREDITOR_KEY } from '../../shared/lib/banks';
import { buildSubmitData } from './lib/buildSubmitData';
import {
  COLLATERAL_NO_DUTY_ID,
  POSTPONEMENT_GENERAL_ID,
  POSTPONEMENT_THIRD_PARTY_ID,
  RETURN_NO_DUTY_ID,
  SIMPLIFIED_ACT_IDS,
  collateralNoDutyAvailable,
  simplifiedActsSelected,
} from './lib/intermediateActs';
import {
  IntroducedProcedure,
  defaultRtkVariant,
  finalActsContextKey,
  initiationFinalActs,
  rtkVariantsForEntity,
} from './lib/finalActs';
import {
  CollateralKinds,
  KIND_LABEL,
  NO_COLLATERAL,
  anyKind,
  hasCardOfKind,
  kindsFromCollaterals,
  kindsWithoutCards,
} from './lib/collateralSync';
import ObligationsSection from './sections/ObligationsSection';
import CollateralSection from './sections/CollateralSection';
import CourtSection from './sections/CourtSection';
import FieldIssuesPanel from './sections/FieldIssuesPanel';
import SectionBoundary from '../../shared/components/SectionBoundary';
import { LlmHintsProvider } from './lib/LlmHintsContext';
import { useLlmChecks } from './lib/useLlmChecks';
import { LlmChecksProvider } from './lib/LlmChecksContext';
import LlmChecksProgress from './sections/LlmChecksProgress';
import { parseFieldKey } from './lib/fieldPath';
import LlmHintsProgress from './sections/LlmHintsProgress';
import DocumentTypeWarning from './sections/DocumentTypeWarning';
import DebtorNameWarning from './sections/DebtorNameWarning';
import EntityTypeWarning from './sections/EntityTypeWarning';
import CollateralWarning from './sections/CollateralWarning';
import DatesSection from './sections/DatesSection';
import ManagerSection from './sections/ManagerSection';
import LiquidationSection from './sections/LiquidationSection';
import AbsentDebtorSection from './sections/AbsentDebtorSection';
import DeceasedSection from './sections/DeceasedSection';
import ThirdPartiesSection from './sections/ThirdPartiesSection';
import CreditorsListSection from './sections/CreditorsListSection';
import FamilySection from './sections/FamilySection';
import DebtorsSection from './sections/DebtorsSection';
import CreditorSection from './sections/CreditorSection';
import FinancesSection from './sections/FinancesSection';
import PaymentOrdersSection from './sections/PaymentOrdersSection';
import PriorCollectionSection from './sections/PriorCollectionSection';
import ActSelectionSection from './sections/ActSelectionSection';
import CoborrowerSection from './sections/CoborrowerSection';
import GuarantorSection from './sections/GuarantorSection';
import MortgagePropertySection from './sections/MortgagePropertySection';
import RepresentativeSection from './sections/RepresentativeSection';
import RespondentRepresentativeSection from './sections/RespondentRepresentativeSection';
import MortgageKindSection from './sections/MortgageKindSection';
import ClaimResolutionSection from './sections/ClaimResolutionSection';
import { mortgageAwardsError } from './lib/mortgageAwards';
import SolidaryLiabilitySection from './sections/SolidaryLiabilitySection';
import { findCourtDefaults } from '../../shared/lib/courts';

interface DocumentAnalysisProps {
  documentData: DocumentData;
  extractedData?: ExtractedData | undefined;
  /** Номер фоновой проверки полей из ответа анализа. */
  llmCheckJobId?: string | undefined;
  /** Режим формы: 'bankruptcy' — полный функционал (по умолчанию); 'mortgage' —
   *  без блоков управляющий/акты/залог/статус/взыскание, с созаёмщиком/поручителем/
   *  предметом ипотеки. */
  mode?: 'bankruptcy' | 'mortgage' | undefined;
  onAnalysisComplete: (data: ExtractedData) => void;
  onBack: () => void;
  onMainMenu?: (() => void) | undefined;
}

// Человекочитаемые названия для всех documentType, которые возвращает backend
// (classify_mixin.classify_document). Раньше чип «Тип документа» был захардкожен
// на «Заявление о включении в РТК» независимо от реального типа — баг замечен
// при разборе entityTypeWarning/collateralWarning.
const DOCUMENT_TYPE_LABEL: Record<string, string> = {
  rtk_application: 'Заявление о включении в реестр требований кредиторов',
  initiation_legal: 'Заявление о признании должника (ЮЛ) банкротом',
  initiation_physical: 'Заявление о признании должника (ФЛ) банкротом',
  ip_collection: 'Исковое заявление о взыскании с ИП',
  ip_collection_collateral: 'Исковое заявление о взыскании с ИП (с залогом)',
  ip_collection_collateral_auto: 'Исковое заявление о взыскании с ИП (залог — авто)',
  ip_enforcement_statement: 'Заявление о признании ИП банкротом',
  ip_enforcement_statement_collateral: 'Заявление о признании ИП банкротом (с залогом)',
  ip_enforcement_realization: 'Заявление о банкротстве ИП (реализация имущества)',
  ip_enforcement_realization_collateral: 'Заявление о банкротстве ИП (реализация, с залогом)',
  ip_enforcement_restructuring: 'Заявление о банкротстве ИП (реструктуризация долгов)',
  ip_enforcement_restructuring_collateral:
    'Заявление о банкротстве ИП (реструктуризация, с залогом)',
  legal_collection: 'Исковое заявление о взыскании с ЮЛ',
  legal_collection_collateral: 'Исковое заявление о взыскании с ЮЛ (с залогом)',
  legal_collection_collateral_auto: 'Исковое заявление о взыскании с ЮЛ (залог — авто)',
  mortgage_claim: 'Исковое заявление об обращении взыскания на заложенное имущество',
  observation_collateral: 'Заявление о введении наблюдения (с залогом)',
  competition_collateral: 'Заявление о введении конкурсного производства (с залогом)',
  physical_realization_collateral: 'Заявление о банкротстве ФЛ (реализация, с залогом)',
  physical_restructuring_collateral: 'Заявление о банкротстве ФЛ (реструктуризация, с залогом)',
  unknown: 'Тип не определён',
};

const documentTypeLabel = (documentType: string | undefined, isSelfBankruptcy: boolean): string => {
  if (!documentType) return 'Не определён';
  const base = DOCUMENT_TYPE_LABEL[documentType] || documentType;
  return isSelfBankruptcy ? `${base} (самобанкротство)` : base;
};

const DocumentAnalysis: React.FC<DocumentAnalysisProps> = ({
  documentData,
  extractedData: propExtractedData,
  llmCheckJobId,
  mode = 'bankruptcy',
  onAnalysisComplete,
  onBack,
  onMainMenu,
}) => {
  const isMortgage = mode === 'mortgage';
  const [isAnalyzing, setIsAnalyzing] = useState(true);
  const [analysisResult, setAnalysisResult] = useState<ExtractedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editedFields, setEditedFields] = useState<Record<string, string>>({});

  // Единый реестр банков с бэкенда (для дропдауна кредитора и автозаполнения).
  const banks = useBanks();
  const guardianshipOffices = useGuardianshipOffices();

  // Состояние для выбора актов
  const [entityType, setEntityType] = useState<EntityType | null>(null);
  const [collateralOption, setCollateralOption] = useState<CollateralOption | null>(null);
  // Виды залога для блока «Выбор залога» (можно несколько: недвижка, транспорт, иное).
  const [collateralKinds, setCollateralKinds] = useState<{
    realEstate: boolean;
    auto: boolean;
    other: boolean;
  }>({ realEstate: false, auto: false, other: false });
  const [selectedActs, setSelectedActs] = useState<SelectedAct[]>([]);
  const [recommendationsApplied, setRecommendationsApplied] = useState(false);
  // Статус должника (банкротство): отсутствующий / ликвидируемый / умерший.
  // Взаимоисключающие, но ОПЦИОНАЛЬНЫ и НЕЗАВИСИМЫ от вида заявления.
  const [debtorStatus, setDebtorStatus] = useState<DebtorStatus | null>(null);
  // Вид заявления (независимый блок): ВКЛ в РТК либо инициирование.
  // По умолчанию — рядовое инициирование.
  const [applicationKind, setApplicationKind] = useState<ApplicationKind>('initiation');
  // Самобанкротство — подвид инициирования: заявление подаёт сам должник.
  const [selfBankruptcy, setSelfBankruptcy] = useState<boolean>(false);
  // Чекбокс «Резолютивная часть»: доп. генерация резолютивки основной процедуры.
  const [shortText, setShortText] = useState<boolean>(true);
  // Вид ипотеки (только режим mortgage): гражданская / военная (ЦЖЗ). Военная
  // перестраивает блок «Финансовые данные».
  const [mortgageKind, setMortgageKind] = useState<MortgageKind>('civil');

  // Предупреждение по блоку залога: ручное снятие подтверждённого вида либо
  // отмеченный вид без заполненной карточки.
  const [collateralNotice, setCollateralNotice] = useState<string | null>(null);
  // Предупреждение по блоку должников: разбор дал больше одного.
  const [debtorsNotice, setDebtorsNotice] = useState<string | null>(null);
  // Кнопка «Продолжить» внизу, предупреждение — наверху: без прокрутки юрист
  // увидит только то, что ничего не произошло.
  const actSelectionRef = useRef<HTMLDivElement | null>(null);

  // Статус подразумевает тип лица: отсутствующий и ликвидируемый — ЮЛ,
  // умерший — ФЛ.
  useEffect(() => {
    if (!debtorStatus) return;
    setEntityType(debtorStatus === 'deceased' ? 'individual' : 'legal');
  }, [debtorStatus]);

  // Контекст, для которого набор финальных актов уже проставлен. Пересчёт идёт
  // на смену вида заявления, типа лица или статуса — но не на каждый рендер,
  // иначе ручной выбор юриста молча возвращался бы к автоматическому.
  const finalAppliedFor = useRef<string | null>(null);

  const introducedProcedure = (analysisResult?.fields as Record<string, unknown> | undefined)
    ?.introducedProcedure as IntroducedProcedure | undefined;

  // Набор финальных актов различается по виду заявления: у инициирования —
  // процедурные акты, у включения в РТК — виды акта ВКЛ.
  useEffect(() => {
    if (selectedActs.length === 0) return;
    const ключ = finalActsContextKey(applicationKind, entityType, debtorStatus);
    if (finalAppliedFor.current === ключ) return;
    finalAppliedFor.current = ключ;

    if (applicationKind === 'rtk') {
      const вид = defaultRtkVariant(introducedProcedure, entityType);
      setSelectedActs((prev) =>
        prev.map((act) => {
          if (act.category !== 'final') return act;
          if (act.id !== 'final_rtk_inclusion') return { ...act, selected: false };
          const прежний = act.rtkVariant;
          const годится = прежний && rtkVariantsForEntity(entityType).includes(прежний);
          return { ...act, selected: true, rtkVariant: годится ? прежний : вид || undefined };
        }),
      );
      return;
    }

    const отмечаем = initiationFinalActs(entityType, debtorStatus);
    setSelectedActs((prev) =>
      prev.map((act) =>
        act.category === 'final' ? { ...act, selected: отмечаем.includes(act.id) } : act,
      ),
    );
  }, [applicationKind, entityType, debtorStatus, introducedProcedure, selectedActs.length]);

  // Если тип лица сменили на несовместимый со статусом — сбрасываем статус
  // (умерший только у ФЛ; отсутствующий/ликвидируемый только у ЮЛ).
  useEffect(() => {
    if (!debtorStatus) return;
    if (debtorStatus === 'deceased' && entityType !== 'individual') setDebtorStatus(null);
    if ((debtorStatus === 'absent' || debtorStatus === 'liquidation') && entityType !== 'legal')
      setDebtorStatus(null);
  }, [entityType, debtorStatus]);

  // Сводим выбранные виды залога к одному значению collateralOption (для генерации):
  // ничего → no_collateral; только транспорт → collateral_auto; иначе → collateral.
  useEffect(() => {
    const { realEstate, auto, other } = collateralKinds;
    let opt: CollateralOption;
    if (!realEstate && !auto && !other) opt = 'no_collateral';
    else if (auto && !realEstate && !other) opt = 'collateral_auto';
    else opt = 'collateral';
    setCollateralOption(opt);
  }, [collateralKinds]);

  // Карточки залога — источник истины для галок вида: юрист добавил карточку
  // недвижимости, галка встала сама; удалил последнюю — встало «Без залога».
  const collaterals = analysisResult?.collaterals;
  const fnsCreditor = isFnsCreditor(editedFields.creditorName);
  useEffect(() => {
    if (!collaterals) return;
    // У ФНС залога не бывает: блок скрыт, галки держим пустыми.
    setCollateralKinds(fnsCreditor ? NO_COLLATERAL : kindsFromCollaterals(collaterals));
  }, [collaterals, fnsCreditor]);

  // Залоговый акт принятия идёт за составом залога. Юрист может поставить его
  // руками — эффект перебьёт выбор только при следующей смене залога.
  useEffect(() => {
    const доступен = collateralNoDutyAvailable(applicationKind);
    setSelectedActs((prev) =>
      prev.map((act) =>
        act.id === COLLATERAL_NO_DUTY_ID
          ? { ...act, selected: доступен && anyKind(collateralKinds) }
          : act,
      ),
    );
  }, [collateralKinds, applicationKind]);

  // У ФНС госпошлины не бывает — акта «Б/Д нет ГП» для неё нет ни в одном
  // шаблоне, галку гасим (решение юристов).
  useEffect(() => {
    setSelectedActs((prev) =>
      prev.map((act) =>
        act.id === 'acceptance_no_motion_no_duty' ? { ...act, selected: !fnsCreditor } : act,
      ),
    );
  }, [fnsCreditor, selectedActs.length]);

  // Акты упрощёнки — только у включения в РТК. Идут за видом заявления, как
  // и залоговый акт за составом залога: юрист может поставить их руками.
  useEffect(() => {
    setSelectedActs((prev) =>
      prev.map((act) =>
        SIMPLIFIED_ACT_IDS.includes(act.id)
          ? { ...act, selected: simplifiedActsSelected(applicationKind) }
          : act,
      ),
    );
  }, [applicationKind, selectedActs.length]);

  // Инициализация списка актов. Принятие и Промежуточные включены сразу:
  // юрист снимает лишнее сам. Залоговый акт ставит эффект по видам залога.
  useEffect(() => {
    const allActs: SelectedAct[] = [
      // Финальные СА
      { id: 'final_realization', name: 'Решение реализация', category: 'final', selected: false },
      { id: 'final_competition', name: 'Решение конкурсное', category: 'final', selected: false },
      {
        id: 'final_restructuring',
        name: 'Определение реструктуризация',
        category: 'final',
        selected: false,
      },
      {
        id: 'final_observation',
        name: 'Определение Наблюдение',
        category: 'final',
        selected: false,
      },
      {
        id: 'final_rtk_inclusion',
        name: 'Определение ВКЛ в РТК',
        category: 'final',
        selected: false,
      },
      // Принятие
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
      // Промежуточные
      // Отложение — два отдельных акта с собственными полями, в интерфейсе
      // показаны подсписком под общей галкой «Отложение».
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
    setSelectedActs(allActs);
  }, []);

  // Применяем рекомендации после инициализации актов и получения данных
  useEffect(() => {
    if (selectedActs.length > 0 && analysisResult && !recommendationsApplied) {
      // Рекомендации приходят от бэкенда и в типе разбора не описаны (§S.3.8).
      const recommendedActs = (analysisResult as unknown as Record<string, unknown>)
        .recommendedActs as
        | {
            entityType?: string;
            collateralOption?: string;
            recommendedActIds?: string[];
          }
        | undefined;
      if (recommendedActs) {
        // Устанавливаем рекомендуемый тип лица
        if (recommendedActs.entityType) {
          setEntityType(recommendedActs.entityType as EntityType);
        }

        // Устанавливаем рекомендуемый тип залога
        if (recommendedActs.collateralOption) {
          setCollateralOption(recommendedActs.collateralOption as CollateralOption);
        }

        // Авто-статус должника: по флагу backend (debtorStatusHint) либо, для
        // умершего, по процедуре — процедурный путь остаётся как запасной для
        // документов, где детект по тексту не сработал.
        const поля = analysisResult.fields as Record<string, unknown> | undefined;
        const procType = String(поля?.procedureType || поля?.procedureTypeRaw || '');
        if (
          String(procType).toLowerCase().includes('умер') ||
          String(procType).toLowerCase() === 'deceased'
        ) {
          setDebtorStatus('deceased');
        } else if (analysisResult.debtorStatusHint === 'liquidation') {
          setDebtorStatus('liquidation');
        } else if (analysisResult.debtorStatusHint === 'absent') {
          setDebtorStatus('absent');
        } else if (analysisResult.debtorStatusHint === 'deceased') {
          setDebtorStatus('deceased');
        }

        // Вид заявления из рекомендаций: самобанкротство (детектор backend) —
        // инициирование с флагом; рекомендация ВКЛ в РТК → 'rtk'.
        if (analysisResult.applicationKind === 'self_bankruptcy') {
          setApplicationKind('initiation');
          setSelfBankruptcy(true);
        } else if (recommendedActs.recommendedActIds?.includes('final_rtk_inclusion')) {
          setApplicationKind('rtk');
        }

        setRecommendationsApplied(true);
      }
    }
  }, [selectedActs.length, analysisResult, recommendationsApplied]);

  // Таймаут для предотвращения бесконечной загрузки
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (isAnalyzing) {
        setIsAnalyzing(false);
        setError('Превышено время ожидания анализа документа');
      }
    }, 25000); // 25 секунд

    return () => clearTimeout(timeout);
  }, [isAnalyzing]);

  useEffect(() => {
    // Анализ уже выполнен в DocumentUpload, данные переданы через props
    if (documentData) {
      if (propExtractedData) {
        // Используем данные, переданные через props

        // Устанавливаем полный analysisResult с obligations
        const defaultCollateral = (): Collateral => ({
          id: `collateral-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          collateralType: 'real_estate',
          objectName: '',
          collateralValue: '',
          cadastralNumber: '',
          address: '',
          vin: '',
          brandModel: '',
          otherDescription: '',
        });

        // Проверяем, есть ли данные о залоге в извлеченных полях
        const mortgageCollateralDescription =
          propExtractedData.fields?.mortgageCollateralDescription1221;
        let initialCollaterals: Collateral[] = [];

        const existingCollaterals = (propExtractedData as ExtractedData).collaterals;
        if (existingCollaterals && existingCollaterals.length > 0) {
          // Если уже есть массив collaterals из backend (может содержать несколько предметов залога), обрабатываем каждый
          initialCollaterals = existingCollaterals.map((collateral: Collateral, idx: number) => {
            // Используем описание из collateral.description или otherDescription
            const itemDescription = String(
              (collateral as unknown as Record<string, unknown>).description ||
                collateral.otherDescription ||
                '',
            );

            // Если у залога есть описание, определяем тип и извлекаем данные
            if (itemDescription && itemDescription.trim()) {
              const desc = itemDescription.toLowerCase();
              const detectedType = (() => {
                if (
                  desc.includes('автомобил') ||
                  desc.includes('vin') ||
                  desc.includes('марка') ||
                  desc.includes('модель')
                ) {
                  return 'auto';
                } else if (
                  desc.includes('недвижим') ||
                  desc.includes('квартир') ||
                  desc.includes('дом') ||
                  desc.includes('земел') ||
                  desc.includes('кадастр')
                ) {
                  return 'real_estate';
                } else {
                  return 'other';
                }
              })() as CollateralType;

              // Извлекаем адрес и кадастровый номер из описания конкретного предмета залога
              const extractedData = extractCollateralData(itemDescription);

              const finalType = (collateral.collateralType || detectedType) as CollateralType;
              const isOther = finalType === 'other';
              return {
                ...collateral,
                id: collateral.id || `collateral-${idx}`,
                collateralType: finalType,
                // Наименование — из бэкенда (вид объекта). Для «иное» оставляем пустым.
                objectName: collateral.objectName || '',
                // Описание показываем только для «иное»; для недвижимости/авто его нет.
                otherDescription: isOther ? collateral.otherDescription || itemDescription : '',
                // Адрес/кадастр — приоритет данным бэкенда (полные), затем фронт-извлечение.
                address: collateral.address || extractedData.address || '',
                cadastralNumber: collateral.cadastralNumber || extractedData.cadastralNumber || '',
              };
            }

            // Если описания нет, возвращаем залог как есть
            return {
              ...collateral,
              id: collateral.id || `collateral-${idx}`,
            };
          });
        } else if (mortgageCollateralDescription) {
          // Если нет массива collaterals, но есть описание предмета залога, создаем один залог с этим описанием
          // (это fallback для старых данных или случаев, когда backend не разбил на несколько предметов)
          const desc = mortgageCollateralDescription.toLowerCase();
          const detectedType = (() => {
            if (
              desc.includes('автомобил') ||
              desc.includes('vin') ||
              desc.includes('марка') ||
              desc.includes('модель')
            ) {
              return 'auto';
            } else if (
              desc.includes('недвижим') ||
              desc.includes('квартир') ||
              desc.includes('дом') ||
              desc.includes('земел') ||
              desc.includes('кадастр')
            ) {
              return 'real_estate';
            } else {
              return 'other';
            }
          })() as CollateralType;

          // Извлекаем адрес и кадастровый номер из описания
          const extractedData = extractCollateralData(mortgageCollateralDescription);

          const collateral: Collateral = {
            ...defaultCollateral(),
            collateralType: detectedType,
            objectName:
              detectedType !== 'other'
                ? mortgageCollateralDescription.length < 200
                  ? mortgageCollateralDescription
                  : mortgageCollateralDescription.substring(0, 200)
                : '',
            otherDescription: mortgageCollateralDescription,
            address: extractedData.address || '',
            cadastralNumber: extractedData.cadastralNumber || '',
          };
          initialCollaterals = [collateral];
        } else {
          // Залога нет — блок остаётся пустым (без записей).
          // Пользователь может добавить залог вручную кнопкой «Добавить залог».
          initialCollaterals = [];
        }

        // Инициализируем третьих лиц из полей или создаем пустой массив
        let initialThirdParties: ThirdParty[] = [];
        if (propExtractedData.thirdParties && propExtractedData.thirdParties.length > 0) {
          initialThirdParties = propExtractedData.thirdParties.map((tp, i) => ({
            ...tp,
            id: tp.id || `thirdParty-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
          }));
        } else if (propExtractedData.fields?.thirdPartyName) {
          // Если есть данные в старом формате (поля), создаем один объект третьего лица
          initialThirdParties = [
            {
              id: `thirdParty-${Date.now()}-${Math.random().toString(36).slice(2)}`,
              name: propExtractedData.fields.thirdPartyName || '',
              birthDate: propExtractedData.fields.thirdPartyBirthDate || '',
              address: propExtractedData.fields.thirdPartyAddress || '',
              inn: propExtractedData.fields.thirdPartyInn || '',
              snils: propExtractedData.fields.thirdPartySnils || '',
            },
          ];
        } else {
          // Если нет данных, создаем пустой массив (не создаем пустой объект по умолчанию)
          initialThirdParties = [];
        }

        // Инициализируем должников из массива debtors или из плоских полей (один должник)
        let initialDebtors: Debtor[] = [];
        if (propExtractedData.debtors && propExtractedData.debtors.length > 0) {
          initialDebtors = propExtractedData.debtors.map((d, i) => ({
            ...d,
            id: d.id || `debtor-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
          }));
        } else {
          const pf = propExtractedData.fields || {};
          initialDebtors = [
            {
              id: `debtor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
              name: pf.applicantName || pf.debtorName || '',
              address: pf.applicantAddress || '',
              inn: pf.inn || pf.companyInn || '',
              ogrn: pf.ogrn || '',
              ogrnip: pf.ogrnip || '',
              birthDate: pf.birthDate || '',
              birthPlace: pf.birthPlace || '',
              snils: pf.snils || '',
            },
          ];
        }

        // В банкротстве должник один. Если разбор дал больше — берём первого и
        // говорим юристу: иначе лишние лица молча уехали бы в акт.
        if (!isMortgage && initialDebtors.length > 1) {
          const лишние = initialDebtors
            .slice(1)
            .map((d) => d.name)
            .filter(Boolean);
          setDebtorsNotice(
            `Разбор нашёл ${initialDebtors.length} должников, а в банкротстве должник один. ` +
              `Оставлен первый: ${initialDebtors[0]?.name || 'без имени'}. ` +
              (лишние.length ? `Не показаны: ${лишние.join(', ')}.` : ''),
          );
          initialDebtors = initialDebtors.slice(0, 1);
        }

        // Наследники умершего должника: backend отдаёт их без id (как третьих лиц) —
        // проставляем свои, иначе ключи карточек и правка по индексу поедут.
        const initialHeirs: Heir[] = (propExtractedData.heirs || []).map((h, i) => ({
          ...h,
          id: h.id || `heir-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
        }));

        // Ипотека: маппинг ролей (согласовано). Ответчик ← ВСЕ должники (можно
        // несколько); Третье лицо ← третьи лица (как в банкротстве); Созаёмщик и
        // Поручитель — ПУСТЫЕ (вводятся вручную: созаёмщик может совпадать с
        // ответчиком, поручитель ≠ третье лицо, backend их не выделяет). В режиме
        // банкротства coborrowers/guarantors пусты (блоки скрыты).
        const initialCoborrowers: PartyLite[] = [];
        const initialGuarantors: PartyLite[] = [];

        // Предмет ипотеки: первый объект засеваем из извлечённых плоских полей
        // (объектов может быть несколько — добавляются вручную). Если извлечение
        // пустое — оставляем один пустой предмет, чтобы карточка была видна.
        const pmf = propExtractedData.fields || {};
        // Предмет(ы) ипотеки: приоритет — структурированный массив с бэкенда
        // (несколько объектов, стоимость/НПЦ/ЕГРН реконсилированы). Фолбэк на один
        // объект из плоских полей — если бэкенд массив не дал (нестандартный формат).
        const backendProps = propExtractedData.mortgageProperties;
        const legacyMortgageFields: Record<string, string | undefined> = Array.isArray(backendProps)
          ? {}
          : pmf;
        const initialMortgageProperties: MortgageProperty[] =
          Array.isArray(backendProps) && backendProps.length > 0
            ? backendProps.map((p, i) => ({
                id: p.id || `mortgageProperty-${i}-${Math.random().toString(36).slice(2)}`,
                description: p.description || '',
                area: p.area || '',
                cadastralNumber: p.cadastralNumber || '',
                address: p.address || '',
                value: p.value || '',
                startingPrice: p.startingPrice || '',
                appraisalReport: p.appraisalReport || '',
                egrnRecord: p.egrnRecord || '',
                egrnRecordDate: p.egrnRecordDate || '',
                npcStrategy: p.npcStrategy || '',
                dduContract: p.dduContract || '',
                dduDate: p.dduDate || '',
              }))
            : [
                {
                  id: `mortgageProperty-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                  description: legacyMortgageFields.mortgageCollateralDescription1221 || '',
                  cadastralNumber: legacyMortgageFields.mortgageCadastralNumber || '',
                  address: legacyMortgageFields.mortgagePropertyAddress || '',
                  value: legacyMortgageFields.mortgageCollateralValue1224 || '',
                  startingPrice: legacyMortgageFields.mortgageStartingPrice1225 || '',
                  appraisalReport: legacyMortgageFields.mortgageAppraisalReport1223 || '',
                },
              ];

        // Ипотека: период взыскания извлекается в плоские поля [120]/[121];
        // объект обязательства их не несёт — сеем в (единственное) обязательство,
        // если период на нём ещё не задан. Только для ипотеки.
        const initialObligations = (propExtractedData.obligations || []).map((o, i) =>
          isMortgage && i === 0
            ? {
                ...o,
                collectionPeriodFrom: o.collectionPeriodFrom || pmf.mortgagePeriodStart120 || '',
                collectionPeriodTo: o.collectionPeriodTo || pmf.mortgagePeriodEnd121 || '',
              }
            : o,
        );

        // Кредиторы приходят готовым списком из шапки самобанкрота; у прочих
        // заявлений он пуст — секция тогда не показывается. Разбор собирает всех,
        // но суд называет одного заявленного, поэтому юристу показываем первого.
        const initialCreditors: Creditor[] = (propExtractedData.creditors || [])
          .slice(0, 1)
          .map((c, i) => ({
            ...c,
            id: c.id || `creditor-${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
          }));

        const fullAnalysisResult = {
          ...propExtractedData,
          obligations: initialObligations,
          collaterals: initialCollaterals,
          thirdParties: initialThirdParties,
          creditors: initialCreditors,
          debtors: initialDebtors,
          heirs: initialHeirs,
          coborrowers: initialCoborrowers,
          guarantors: initialGuarantors,
          mortgageProperties: initialMortgageProperties,
        };
        setAnalysisResult(fullAnalysisResult);

        const fields = propExtractedData.fields || {};

        // Устанавливаем статичные значения и фильтруем undefined
        const cleanFields: Record<string, string> = {};
        Object.keys(fields).forEach((key) => {
          if (fields[key] !== undefined && fields[key] !== null) {
            cleanFields[key] = String(fields[key]);
          }
        });
        // Название суда берётся из документа (courtName), без хардкода — суд
        // зависит от типа дела (арбитражный / районный / городской / мировой).
        if (!cleanFields.creditorName) {
          cleanFields.creditorName = 'ПАО Сбербанк';
        }
        // Синхронизируем связанные поля
        if (cleanFields.debtorName && !cleanFields.applicantName) {
          cleanFields.applicantName = cleanFields.debtorName;
        }
        if (cleanFields.applicantName && !cleanFields.debtorName) {
          cleanFields.debtorName = cleanFields.applicantName;
        }
        if (cleanFields.inn && !cleanFields.companyInn) {
          cleanFields.companyInn = cleanFields.inn;
        }
        if (cleanFields.companyInn && !cleanFields.inn) {
          cleanFields.inn = cleanFields.companyInn;
        }
        if (cleanFields.ogrnip && !cleanFields.ogrn) {
          cleanFields.ogrn = cleanFields.ogrnip;
        }
        // Синхронизируем loanDebt и principalDebt
        if (cleanFields.principalDebt && !cleanFields.loanDebt) {
          cleanFields.loanDebt = cleanFields.principalDebt;
        }
        if (cleanFields.loanDebt && !cleanFields.principalDebt) {
          cleanFields.principalDebt = cleanFields.loanDebt;
        }
        // Ипотека: представитель истца из поля шаблона + дефолты суда
        // (email/сайт/адрес) по справочнику, если название суда распознано.
        if (isMortgage) {
          if (!cleanFields.representativeName && cleanFields.mortgageRepresentative22) {
            cleanFields.representativeName = cleanFields.mortgageRepresentative22;
          }
          // Вид ипотеки — авто-детект бэкендом (военная/гражданская). Инициализирует
          // переключатель; пользователь может переопределить вручную.
          if (propExtractedData.mortgageKind) {
            setMortgageKind(propExtractedData.mortgageKind);
          }
          // Название/адрес суда извлекаются бэкендом в плоские поля с маркерами
          // [002]/[001]; форма читает courtName/courtAddress — переносим, если пусто.
          if (!cleanFields.courtName && cleanFields.mortgageCourtName002) {
            cleanFields.courtName = cleanFields.mortgageCourtName002;
          }
          if (!cleanFields.courtAddress && cleanFields.mortgageCourtAddress001) {
            cleanFields.courtAddress = cleanFields.mortgageCourtAddress001;
          }
          const courtDefaults = findCourtDefaults(cleanFields.courtName);
          if (courtDefaults) {
            if (!cleanFields.courtEmail) cleanFields.courtEmail = courtDefaults.email;
            if (!cleanFields.courtSite) cleanFields.courtSite = courtDefaults.site;
            if (!cleanFields.courtAddress && courtDefaults.address)
              cleanFields.courtAddress = courtDefaults.address;
            if (!cleanFields.mortgageCourtNameGenitive)
              cleanFields.mortgageCourtNameGenitive = courtDefaults.genitive;
          }
        }
        setEditedFields(
          isMortgage
            ? resetMortgageChoices(resetJudgeSubstitution(cleanFields))
            : resetJudgeSubstitution(cleanFields),
        );
        setIsAnalyzing(false);
      } else {
        // Fallback: данные берём у Electron. Ответ асинхронный — раньше промис
        // использовался как значение, и в analysisResult попадал он сам, а поля
        // оставались пустыми.
        void (async () => {
          const extractedData = await window.electronAPI?.getExtractedData();
          if (extractedData) {
            setAnalysisResult(extractedData);

            const fields = extractedData.fields || {};
            const cleanFields: Record<string, string> = {};
            Object.keys(fields).forEach((key) => {
              if (fields[key] !== undefined && fields[key] !== null) {
                cleanFields[key] = String(fields[key]);
              }
            });
            // courtName берётся из извлечённых данных (без хардкода)
            // creditorName берется из извлеченных данных (маркер [987])
            setEditedFields(
              isMortgage
                ? resetMortgageChoices(resetJudgeSubstitution(cleanFields))
                : resetJudgeSubstitution(cleanFields),
            );
          }
          setIsAnalyzing(false);
        })();
      }
    } else {
      setIsAnalyzing(false);
    }
  }, [documentData, propExtractedData, isMortgage]);

  // Фоновая проверка полей: задачу поставил бэкенд при анализе, здесь мы её
  // только дочитываем. Пометки идут в панель внимания, подтверждения — в доверие.
  const llmChecks = useLlmChecks(llmCheckJobId, analysisResult?.fieldQuality);
  const issuesWithChecks = useMemo(
    () => [...(analysisResult?.fieldIssues || []), ...llmChecks.issues],
    [analysisResult?.fieldIssues, llmChecks.issues],
  );

  // «Подставить» в баннере расхождения: решение юриста, а не слоя. Через ref,
  // чтобы ссылка на обработчик была стабильной и правка поля не перерисовывала
  // всю форму на каждой клавише.
  const applyCheckRef = useRef<(field: string, value: string) => void>(() => undefined);
  const applyCheckValue = useCallback(
    (field: string, value: string) => applyCheckRef.current(field, value),
    [],
  );

  // Плоская карта «ключ поля формы → текущее значение» для теневой LLM-проверки.
  // Формат ключей массивов (`debtors[0].inn`) — тот же, что у fieldQuality:
  // подсказка должна лечь на конкретную строку, а не на блок целиком.
  const llmRegexValues = useMemo(() => {
    const out: Record<string, string> = {
      courtName: editedFields.courtName || '',
      courtAddress: editedFields.courtAddress || '',
      representativeName: editedFields.representativeName || '',
    };
    (analysisResult?.debtors || []).forEach((d, i) => {
      out[`debtors[${i}].name`] = d.name || '';
      out[`debtors[${i}].address`] = d.address || '';
      out[`debtors[${i}].inn`] = d.inn || '';
      out[`debtors[${i}].birthDate`] = d.birthDate || '';
      out[`debtors[${i}].birthPlace`] = d.birthPlace || '';
      out[`debtors[${i}].passportSeries`] = d.passportSeries || '';
      out[`debtors[${i}].passportNumber`] = d.passportNumber || '';
    });
    (analysisResult?.thirdParties || []).forEach((t, i) => {
      out[`thirdParties[${i}].name`] = t.name || '';
      out[`thirdParties[${i}].address`] = t.address || '';
      out[`thirdParties[${i}].inn`] = t.inn || '';
    });
    (analysisResult?.mortgageProperties || []).forEach((p, i) => {
      out[`mortgageProperties[${i}].description`] = p.description || '';
      out[`mortgageProperties[${i}].cadastralNumber`] = p.cadastralNumber || '';
      out[`mortgageProperties[${i}].address`] = p.address || '';
      out[`mortgageProperties[${i}].value`] = p.value || '';
      out[`mortgageProperties[${i}].startingPrice`] = p.startingPrice || '';
      out[`mortgageProperties[${i}].npcStrategy`] = p.npcStrategy || '';
      out[`mortgageProperties[${i}].appraisalReport`] = p.appraisalReport || '';
      out[`mortgageProperties[${i}].egrnRecord`] = p.egrnRecord || '';
      out[`mortgageProperties[${i}].dduContract`] = p.dduContract || '';
      out[`mortgageProperties[${i}].dduDate`] = p.dduDate || '';
    });
    (analysisResult?.obligations || []).forEach((o, i) => {
      out[`obligations[${i}].obligationType`] = o.obligationType || '';
      out[`obligations[${i}].contractNumber`] = o.contractNumber || '';
      out[`obligations[${i}].contractDate`] = o.contractDate || '';
      out[`obligations[${i}].collectionPeriodFrom`] = o.collectionPeriodFrom || '';
      out[`obligations[${i}].collectionPeriodTo`] = o.collectionPeriodTo || '';
    });
    return out;
  }, [editedFields, analysisResult]);

  // Подстановка в ПУСТОЕ поле: бэкенд отдаёт её только при всех пяти условиях
  // сразу (единственный кандидат, сошедшаяся арифметика, выбор модели, значение
  // не занято). Если юрист уже что-то ввёл сам, его ввод не трогаем.
  useEffect(() => {
    if (!llmChecks.fills.length) return;
    setEditedFields((prev) => {
      const next = { ...prev };
      let изменилось = false;
      llmChecks.fills.forEach(({ field, value }) => {
        if (!value || (next[field] || '').trim()) return;
        next[field] = value;
        изменилось = true;
      });
      return изменилось ? next : prev;
    });
  }, [llmChecks.fills]);

  const handleFieldChange = (fieldName: string, value: string) => {
    setEditedFields((prev) => ({
      ...prev,
      [fieldName]: value,
    }));
  };

  const handleCreditorChange = (value: string) => {
    if (value === FNS_CREDITOR_KEY) {
      // Выбрана «ФНС»: сохраняем уже распознанное детальное имя налогового органа
      // («ФНС России в лице Межрайонной ИФНС № N …») и его юр-адрес из реестра —
      // не затираем. Если имя не было ФНС, ставим общий «ФНС России» для ручного ввода.
      setEditedFields((prev) => ({
        ...prev,
        creditorName: isFnsCreditor(prev.creditorName) ? (prev.creditorName ?? '') : 'ФНС России',
      }));
    } else if (value === 'OTHER') {
      // Если выбран "Другой банк", очищаем автозаполненные данные, но оставляем creditorName пустым для ручного ввода
      setEditedFields((prev) => ({
        ...prev,
        creditorName: '',
        creditorAddress: '',
        creditorPostalAddress: '',
        creditorOgrn: '',
        creditorInn: '',
      }));
    } else if (value && banks.find((b) => b.display === value)) {
      // Если выбран банк из реестра (с бэкенда), автозаполняем данные
      const bankData = banks.find((b) => b.display === value)!;
      setEditedFields((prev) => ({
        ...prev,
        creditorName: value,
        creditorAddress: bankData.address,
        // В справочнике банков почтового адреса нет — поле ручное, чистим.
        creditorPostalAddress: '',
        creditorOgrn: bankData.ogrn,
        creditorInn: bankData.inn,
      }));
    } else {
      // Если выбрано пустое значение, очищаем все поля кредитора
      setEditedFields((prev) => ({
        ...prev,
        creditorName: '',
        creditorAddress: '',
        creditorPostalAddress: '',
        creditorOgrn: '',
        creditorInn: '',
      }));
    }
  };

  // Ипотека: при вводе/распознавании названия суда подставляем дефолты
  // (email/сайт/адрес) по справочнику, НЕ затирая уже введённые значения.
  const handleCourtNameChange = (value: string) => {
    setEditedFields((prev) => {
      const next: Record<string, string> = { ...prev, courtName: value };
      const d = findCourtDefaults(value);
      if (d) {
        if (!next.courtEmail) next.courtEmail = d.email;
        if (!next.courtSite) next.courtSite = d.site;
        if (!next.courtAddress && d.address) next.courtAddress = d.address;
        // Родительный падеж — «якорь» для акта: гарантированно верная форма для
        // известного суда, минуя морфологию бэкенда.
        if (!next.mortgageCourtNameGenitive) next.mortgageCourtNameGenitive = d.genitive;
      }
      return next;
    });
  };

  const addCollateral = () => {
    if (!analysisResult) return;
    const newCollateral: Collateral = {
      id: `collateral-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      collateralType: 'real_estate',
      objectName: '',
      collateralValue: '',
      cadastralNumber: '',
      address: '',
      vin: '',
      brandModel: '',
      otherDescription: '',
    };
    const collaterals = [...(analysisResult.collaterals || []), newCollateral];
    setAnalysisResult({ ...analysisResult, collaterals });
  };

  const updateCollateral = (index: number, field: keyof Collateral, value: string) => {
    if (!analysisResult?.collaterals) return;
    const updated = [...analysisResult.collaterals];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, collaterals: updated });
  };

  const removeCollateral = (index: number) => {
    if (!analysisResult?.collaterals) return;
    const updated = analysisResult.collaterals.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, collaterals: updated });
  };

  const addObligation = () => {
    if (!analysisResult) return;
    const newObligation: Obligation = {
      id: `obligation-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      contractNumber: '',
      contractDate: '',
      obligationType: '',
    };
    const obligations = [...(analysisResult.obligations || []), newObligation];
    setAnalysisResult({ ...analysisResult, obligations });
  };

  const removeObligation = (index: number) => {
    if (!analysisResult) return;
    const updated = (analysisResult.obligations || []).filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, obligations: updated });
  };

  const updateObligation = (index: number, patch: Partial<Obligation>) => {
    if (!analysisResult) return;
    const updated = [...(analysisResult.obligations || [])];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, ...patch };
    setAnalysisResult({ ...analysisResult, obligations: updated });
  };

  const addThirdParty = () => {
    if (!analysisResult) return;
    const newThirdParty: ThirdParty = {
      id: `thirdParty-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      birthDate: '',
      address: '',
      inn: '',
      ogrn: '',
      snils: '',
    };
    const thirdParties = [...(analysisResult.thirdParties || []), newThirdParty];
    setAnalysisResult({ ...analysisResult, thirdParties });
  };

  const updateThirdParty = (index: number, field: keyof ThirdParty, value: string) => {
    if (!analysisResult?.thirdParties) return;
    const updated = [...analysisResult.thirdParties];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, thirdParties: updated });
  };

  const removeThirdParty = (index: number) => {
    if (!analysisResult?.thirdParties) return;
    const updated = analysisResult.thirdParties.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, thirdParties: updated });
  };

  // --- Кредиторы самобанкрота: динамический список (как третьи лица) ---
  const addCreditor = () => {
    if (!analysisResult) return;
    const newCreditor: Creditor = {
      id: `creditor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      address: '',
      inn: '',
      ogrn: '',
    };
    const creditors = [...(analysisResult.creditors || []), newCreditor];
    setAnalysisResult({ ...analysisResult, creditors });
  };

  const updateCreditor = (index: number, field: keyof Creditor, value: string) => {
    if (!analysisResult?.creditors) return;
    const updated = [...analysisResult.creditors];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, creditors: updated });
  };

  const removeCreditor = (index: number) => {
    if (!analysisResult?.creditors) return;
    const updated = analysisResult.creditors.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, creditors: updated });
  };

  // --- Предметы ипотеки (ипотека): динамический список (как третьи лица) ---
  const addMortgageProperty = () => {
    if (!analysisResult) return;
    const newProperty: MortgageProperty = {
      id: `mortgageProperty-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      description: '',
      cadastralNumber: '',
      address: '',
      value: '',
      startingPrice: '',
      appraisalReport: '',
    };
    const mortgageProperties = [...(analysisResult.mortgageProperties || []), newProperty];
    setAnalysisResult({ ...analysisResult, mortgageProperties });
  };

  const updateMortgageProperty = (index: number, field: keyof MortgageProperty, value: string) => {
    if (!analysisResult?.mortgageProperties) return;
    const updated = [...analysisResult.mortgageProperties];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, mortgageProperties: updated });
  };

  const removeMortgageProperty = (index: number) => {
    if (!analysisResult?.mortgageProperties) return;
    const updated = analysisResult.mortgageProperties.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, mortgageProperties: updated });
  };

  // --- Созаёмщики (ипотека): динамический список (как третьи лица) ---
  const addCoborrower = () => {
    if (!analysisResult) return;
    const newCoborrower: PartyLite = {
      id: `coborrower-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      inn: '',
      address: '',
    };
    const coborrowers = [...(analysisResult.coborrowers || []), newCoborrower];
    setAnalysisResult({ ...analysisResult, coborrowers });
  };

  const updateCoborrower = (index: number, field: keyof PartyLite, value: string) => {
    if (!analysisResult?.coborrowers) return;
    const updated = [...analysisResult.coborrowers];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, coborrowers: updated });
  };

  const removeCoborrower = (index: number) => {
    if (!analysisResult?.coborrowers) return;
    const updated = analysisResult.coborrowers.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, coborrowers: updated });
  };

  // --- Поручители (ипотека): динамический список (как третьи лица) ---
  const addGuarantor = () => {
    if (!analysisResult) return;
    const newGuarantor: PartyLite = {
      id: `guarantor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      inn: '',
      address: '',
    };
    const guarantors = [...(analysisResult.guarantors || []), newGuarantor];
    setAnalysisResult({ ...analysisResult, guarantors });
  };

  const updateGuarantor = (index: number, field: keyof PartyLite, value: string) => {
    if (!analysisResult?.guarantors) return;
    const updated = [...analysisResult.guarantors];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, guarantors: updated });
  };

  const removeGuarantor = (index: number) => {
    if (!analysisResult?.guarantors) return;
    const updated = analysisResult.guarantors.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, guarantors: updated });
  };

  // --- Наследники умершего должника: динамический список (как третьи лица) ---
  const addHeir = () => {
    if (!analysisResult) return;
    const newHeir: Heir = {
      id: `heir-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      address: '',
    };
    const heirs = [...(analysisResult.heirs || []), newHeir];
    setAnalysisResult({ ...analysisResult, heirs });
  };

  const updateHeir = (index: number, field: keyof Heir, value: string) => {
    if (!analysisResult?.heirs) return;
    const updated = [...analysisResult.heirs];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, heirs: updated });
  };

  const removeHeir = (index: number) => {
    if (!analysisResult?.heirs) return;
    const updated = analysisResult.heirs.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, heirs: updated });
  };

  // --- Должники (со-ответчики): динамический список ---
  const DEBTOR_FLAT_MAP: Record<string, string> = {
    name: 'applicantName',
    address: 'applicantAddress',
    inn: 'inn',
    ogrn: 'ogrn',
    ogrnip: 'ogrnip',
    birthDate: 'birthDate',
    birthPlace: 'birthPlace',
    snils: 'snils',
  };

  const addDebtor = () => {
    if (!analysisResult) return;
    const newDebtor: Debtor = {
      id: `debtor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: '',
      address: '',
      inn: '',
      ogrn: '',
      ogrnip: '',
      birthDate: '',
      birthPlace: '',
      snils: '',
    };
    const debtors = [...(analysisResult.debtors || []), newDebtor];
    setAnalysisResult({ ...analysisResult, debtors });
  };

  const updateDebtor = (index: number, field: keyof Debtor, value: string) => {
    if (!analysisResult?.debtors) return;
    const updated = [...analysisResult.debtors];
    const прежний = updated[index];
    // Элемента по индексу может не быть: спред от undefined давал неполную запись.
    if (!прежний) return;
    updated[index] = { ...прежний, [field]: value };
    setAnalysisResult({ ...analysisResult, debtors: updated });
    // Зеркалим первого должника в плоские поля (одно-должниковые потоки и падежи)
    if (index === 0) {
      const flatKey = DEBTOR_FLAT_MAP[field as string];
      if (flatKey) {
        handleFieldChange(flatKey, value);
        if (field === 'inn') handleFieldChange('companyInn', value);
      }
    }
  };

  const removeDebtor = (index: number) => {
    if (!analysisResult?.debtors) return;
    const updated = analysisResult.debtors.filter((_, i) => i !== index);
    setAnalysisResult({ ...analysisResult, debtors: updated });
  };

  // Маршрут «Подставить» из баннера расхождения: плоское поле правится как
  // обычно, запись списка — своим обработчиком, иначе значение уехало бы мимо
  // карточки и юрист увидел бы, что кнопка «ничего не сделала».
  applyCheckRef.current = (field: string, value: string) => {
    const path = parseFieldKey(field);
    if (!path) {
      handleFieldChange(field, value);
      return;
    }
    if (path.list === 'debtors') updateDebtor(path.index, path.sub as keyof Debtor, value);
    else if (path.list === 'thirdParties') {
      updateThirdParty(path.index, path.sub as keyof ThirdParty, value);
    } else if (path.list === 'obligations') {
      updateObligation(path.index, { [path.sub]: value } as Partial<Obligation>);
    }
  };

  const toggleActSelection = (actId: string) => {
    setSelectedActs((prevActs) =>
      prevActs.map((act) => (act.id === actId ? { ...act, selected: !act.selected } : act)),
    );
  };

  const setActSelections = (ids: string[], selected: boolean) => {
    setSelectedActs((previous) =>
      previous.map((act) => {
        if (!ids.includes(act.id)) return act;
        if (act.id === 'final_rtk_inclusion' && selected) {
          const variants = rtkVariantsForEntity(entityType);
          const rtkVariant =
            act.rtkVariant && variants.includes(act.rtkVariant)
              ? act.rtkVariant
              : defaultRtkVariant(introducedProcedure, entityType) || variants[0];
          return { ...act, selected, rtkVariant };
        }
        return { ...act, selected };
      }),
    );
  };

  // Смена вида заявления. Набор финальных актов переставит эффект по контексту.
  const handleApplicationKindChange = (v: ApplicationKind) => {
    setApplicationKind(v);
    // Самобанкротство — подвид инициирования, при переходе в РТК снимается.
    if (v === 'rtk') setSelfBankruptcy(false);
  };

  // Снять галку вида, под которой живёт карточка, нельзя: иначе состав залога
  // в акте разойдётся с тем, что юрист видит в блоке «Залог».
  const toggleCollateralKind = (kind: keyof CollateralKinds, checked: boolean) => {
    if (!checked && hasCardOfKind(kind, analysisResult?.collaterals || [])) {
      setCollateralNotice(
        `«${KIND_LABEL[kind]}» подтверждён карточкой в блоке «Залог» — сначала удалите карточку.`,
      );
      return;
    }
    setCollateralNotice(null);
    setCollateralKinds((prev) => ({ ...prev, [kind]: checked }));
  };

  const selectNoCollateral = () => {
    if ((analysisResult?.collaterals || []).length > 0) {
      setCollateralNotice(
        'В блоке «Залог» есть карточки — удалите их, чтобы выбрать «Без залога».',
      );
      return;
    }
    setCollateralNotice(null);
    setCollateralKinds(NO_COLLATERAL);
  };

  const updateActAdditionalFields = (
    actId: string,
    field: 'reason' | 'forParties' | 'courtRequests',
    value: string,
  ) => {
    setSelectedActs((prevActs) =>
      prevActs.map((act) => {
        if (act.id === actId) {
          return {
            ...act,
            additionalFields: {
              ...act.additionalFields,
              [field]: value,
            },
          };
        }
        return act;
      }),
    );
  };

  const updateActRtkVariant = (
    actId: string,
    variant: 'realization' | 'restructuring' | 'competition' | 'observation' | 'registry',
  ) => {
    setSelectedActs((prevActs) =>
      prevActs.map((act) =>
        act.id === actId ? { ...act, selected: true, rtkVariant: variant } : act,
      ),
    );
  };

  const mortgageAwardError = isMortgage
    ? mortgageChoicesError(editedFields) || mortgageAwardsError(editedFields, mortgageKind)
    : null;

  const substitutionError = isMortgage ? '' : judgeSubstitutionError(editedFields);

  const handleContinue = () => {
    if (
      !analysisResult ||
      mortgageAwardError ||
      substitutionError ||
      datesSectionError(editedFields, mode)
    )
      return;
    const пустые = kindsWithoutCards(collateralKinds, analysisResult.collaterals || []);
    if (пустые.length > 0) {
      setCollateralNotice(
        `Отмечено: ${пустые.join(', ')} — но карточка залога не заполнена. ` +
          'Заполните её в блоке «Залог» или снимите галку.',
      );
      actSelectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    // Подготовка итоговых данных (ФИО судьи, синхронизация сумм, выбор пользователя)
    // вынесена в чистую функцию buildSubmitData (features/analysis/lib) — покрыта тестами.
    onAnalysisComplete(
      buildSubmitData({
        analysisResult,
        editedFields,
        entityType,
        collateralOption,
        debtorStatus,
        applicationKind,
        selfBankruptcy,
        selectedActs,
        shortText,
        documentCategory: isMortgage ? 'mortgage' : 'bankruptcy',
        mortgageKind: isMortgage ? mortgageKind : undefined,
      }),
    );
  };

  if (isAnalyzing) {
    return (
      <Box sx={{ textAlign: 'center', py: 8 }}>
        <CircularProgress size={64} sx={{ mb: 3 }} />
        <Typography variant="h5" gutterBottom>
          Анализируем документ...
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Извлекаем данные из заявления
        </Typography>
      </Box>
    );
  }

  if (error) {
    return (
      <Box sx={{ maxWidth: 600, mx: 'auto', textAlign: 'center' }}>
        <Alert severity="error" sx={{ mb: 3 }}>
          {error}
        </Alert>
        <Button variant="outlined" onClick={onBack} startIcon={<BackIcon />}>
          Вернуться к загрузке
        </Button>
      </Box>
    );
  }

  if (!analysisResult) {
    return null;
  }

  // Поле «Саморегулируемая организация» управляется видом заявления: «Включение в
  // РТК» → управляющий уже утверждён, СРО скрыта; иначе (инициирование/самобанкрот)
  // — суд утверждает управляющего из предложенной СРО, поле показывается.
  const rtkInclusion = applicationKind === 'rtk';
  const showSroField = !rtkInclusion;
  // Поле «ФИО» управляющего скрывается там, где конкретный управляющий ещё не
  // утверждён и в заявлении названа только СРО: банк-инициирование и самобанкрот.
  // Показывается при РТК (управляющий уже утверждён) и во всех ФНС-заявлениях
  // (уполномоченный орган указывает кандидатуру). Матрица: см. блок «Управляющий».
  const isSelf = selfBankruptcy;
  const isFns = isFnsCreditor(editedFields.creditorName);
  const showFioField = !isSelf && (rtkInclusion || isFns);

  return (
    <Box sx={{ width: '100%', maxWidth: 1600, mx: 'auto', px: 1 }}>
      <StepNavigation title="Анализ документа" onBack={onBack} onMainMenu={onMainMenu} />

      <Grid container spacing={3}>
        {/* Информация о документе */}
        <Grid item xs={12}>
          <Card>
            <CardContent sx={{ textAlign: 'center' }}>
              <Typography variant="h6" gutterBottom>
                Информация о документе
              </Typography>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Файл: {documentData.fileName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Размер: {(documentData.fileSize / 1024 / 1024).toFixed(2)} MB
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Дата загрузки: {documentData.uploadDate.toLocaleDateString('ru-RU')}
                </Typography>
              </Box>

              <Divider sx={{ my: 2 }} />

              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" color="text.secondary" gutterBottom>
                  Тип документа:
                </Typography>
                <Chip
                  label={
                    isMortgage
                      ? 'Ипотека'
                      : documentTypeLabel(
                          analysisResult?.documentType,
                          analysisResult?.applicationKind === 'self_bankruptcy',
                        )
                  }
                  color="primary"
                  size="small"
                />
              </Box>
            </CardContent>
          </Card>
        </Grid>

        {/* Предупреждения (backend: regex vs эмбеддинги/реквизиты) и блок выбора
            судебных актов — только в режиме банкротства, ипотека их не использует. */}
        {!isMortgage && (
          <>
            {/* Предупреждение о расхождении двух способов определения типа документа
            (backend: regex vs эмбеддинги) — сразу ПЕРЕД выбором «Вид заявления»,
            это ровно то, что юрист должен перепроверить, если оно показалось. */}
            <Grid item xs={12}>
              <DocumentTypeWarning warning={analysisResult?.documentTypeWarning} />
            </Grid>

            {/* Та же идея для имени должника (backend: regex vs NER-харвест) —
            перед полями лица, это то, что юрист должен сверить, если показалось. */}
            <Grid item xs={12}>
              <DebtorNameWarning warning={analysisResult?.debtorNameWarning} />
            </Grid>

            {/* Та же идея для типа лица должника (backend: regex vs реквизиты) —
            перед «Выбор лица», это то, что она предлагает перепроверить. */}
            <Grid item xs={12}>
              <EntityTypeWarning warning={analysisResult?.entityTypeWarning} />
            </Grid>

            {/* Та же идея для залога (backend: regex-тип документа vs извлечённые
            collaterals[]) — перед блоком «Залог», это то, что она предлагает
            перепроверить. */}
            <Grid item xs={12}>
              <CollateralWarning warning={analysisResult?.collateralWarning} />
            </Grid>

            {/* Блок выбора судебных актов */}
            <Grid item xs={12} ref={actSelectionRef}>
              <SectionBoundary name="Выбор актов">
                <ActSelectionSection
                  entityType={entityType}
                  setEntityType={setEntityType}
                  collateralOption={collateralOption}
                  collateralKinds={collateralKinds}
                  toggleCollateralKind={toggleCollateralKind}
                  selectNoCollateral={selectNoCollateral}
                  collateralNotice={collateralNotice}
                  dismissCollateralNotice={() => setCollateralNotice(null)}
                  applicationKind={applicationKind}
                  setApplicationKind={handleApplicationKindChange}
                  selfBankruptcy={selfBankruptcy}
                  setSelfBankruptcy={setSelfBankruptcy}
                  debtorStatus={debtorStatus}
                  setDebtorStatus={setDebtorStatus}
                  selectedActs={selectedActs}
                  toggleActSelection={toggleActSelection}
                  setActSelections={setActSelections}
                  fnsCreditor={fnsCreditor}
                  updateActAdditionalFields={updateActAdditionalFields}
                  updateActRtkVariant={updateActRtkVariant}
                  introducedProcedure={introducedProcedure}
                  recommendationsApplied={recommendationsApplied}
                  recommendedActs={analysisResult?.recommendedActs}
                  shortText={shortText}
                  setShortText={setShortText}
                />
              </SectionBoundary>
            </Grid>
          </>
        )}

        {/* Извлеченные данные */}
        <Grid item xs={12}>
          <Card sx={{ width: '100%' }}>
            <CardContent sx={{ width: '100%', boxSizing: 'border-box' }}>
              <Typography variant="h6" gutterBottom>
                Извлеченные данные
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Проверьте и при необходимости отредактируйте извлеченные данные
              </Typography>

              {/* Адресный список подозрительных полей от контракта (backend
                  field_contract): что вычищено и что стоит сверить. Стоит ПЕРВЫМ —
                  это то, что юрист смотрит раньше остальной формы. */}
              <FieldIssuesPanel issues={issuesWithChecks} />

              <LlmChecksProvider
                checks={llmChecks}
                onApply={applyCheckValue}
                documentName={documentData?.fileName}
              >
                <LlmHintsProvider
                  rawText={analysisResult?.rawText}
                  regexValues={llmRegexValues}
                  enabled={isMortgage}
                  mortgageKind={mortgageKind}
                >
                  <LlmChecksProgress />
                  <LlmHintsProgress />

                  <Grid container spacing={2} sx={{ width: '100%' }}>
                    {/* Вид ипотеки (гражданская/военная) — только в ипотеке, во всю ширину. */}
                    {isMortgage && (
                      <Grid item xs={12} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Вид ипотеки">
                          <MortgageKindSection
                            mortgageKind={mortgageKind}
                            onChange={setMortgageKind}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Солидарность — только в ипотеке. Влияет на выбор акта вместе
                    с наличием представителей истца и ответчика. */}
                    {isMortgage && (
                      <Grid item xs={12} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Солидарность">
                          <SolidaryLiabilitySection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Удовлетворение иска — только в ипотеке, полностью ручной выбор. */}
                    {isMortgage && (
                      <Grid item xs={12} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Удовлетворение иска">
                          <ClaimResolutionSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            mortgageKind={mortgageKind}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                      {/* Судебная информация */}
                      <SectionBoundary name="Судебная информация">
                        <CourtSection
                          editedFields={editedFields}
                          onFieldChange={handleFieldChange}
                          mode={mode}
                          onCourtNameChange={isMortgage ? handleCourtNameChange : undefined}
                        />
                      </SectionBoundary>
                    </Grid>

                    <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                      {/* Даты и сроки */}
                      <SectionBoundary name="Даты и сроки">
                        <DatesSection
                          editedFields={editedFields}
                          onFieldChange={handleFieldChange}
                          mode={mode}
                        />
                      </SectionBoundary>
                    </Grid>

                    <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                      {/* Данные должника / ответчика (ипотека) */}
                      <SectionBoundary name="Должник">
                        <DebtorsSection
                          debtors={analysisResult?.debtors || []}
                          entityType={entityType}
                          onUpdate={updateDebtor}
                          onAdd={addDebtor}
                          onRemove={removeDebtor}
                          fieldQuality={llmChecks.quality}
                          mode={mode}
                          notice={debtorsNotice}
                          dismissNotice={() => setDebtorsNotice(null)}
                        />
                      </SectionBoundary>
                    </Grid>

                    {/* Информация о кредиторе / истце (ипотека). У самобанкрота
                    кредитора-заявителя нет — блок скрываем. */}
                    {!isSelf && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Кредитор">
                          <CreditorSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            onCreditorChange={handleCreditorChange}
                            banks={banks}
                            fieldQuality={llmChecks.quality}
                            mode={mode}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Представитель истца — только в ипотеке (ФИО + срок доверенности). */}
                    {isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Представитель истца">
                          <RepresentativeSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Представитель ответчика — только в ипотеке (ФИО). */}
                    {isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Представитель ответчика">
                          <RespondentRepresentativeSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* ФНС: две независимые колонки — слева «Управляющий» + «Финансы»
                    встык, справа «Сведения о взыскании». Построчный Grid даёт masonry-
                    пустоту (высокие Финансы), поэтому для ФНС колонки собираем вручную.
                    В режиме ипотеки ФНС-раскладки нет. */}
                    {!isMortgage && isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12}>
                        <Grid container spacing={3}>
                          <Grid item xs={12} md={6}>
                            <SectionBoundary name="Управляющий">
                              <ManagerSection
                                editedFields={editedFields}
                                onFieldChange={handleFieldChange}
                                showSro={showSroField}
                                showFio={showFioField}
                              />
                            </SectionBoundary>
                            {/* У самобанкрота финансов нет и в ФНС-раскладке: суммы
                          по кредиторам в его акт не попадают. */}
                            {!isSelf && (
                              <Box sx={{ mt: 3 }}>
                                <SectionBoundary name="Финансы">
                                  <FinancesSection
                                    editedFields={editedFields}
                                    onFieldChange={handleFieldChange}
                                    financeBreakdown={analysisResult?.financeBreakdown}
                                    fieldQuality={llmChecks.quality}
                                  />
                                </SectionBoundary>
                              </Box>
                            )}
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <SectionBoundary name="Сведения о взыскании">
                              <PriorCollectionSection
                                editedFields={editedFields}
                                onFieldChange={handleFieldChange}
                              />
                            </SectionBoundary>
                          </Grid>
                        </Grid>
                      </Grid>
                    )}

                    {/* Арбитражный управляющий (не-ФНС; у ФНС — в колонке выше).
                    В ипотеке управляющего нет. */}
                    {!isMortgage && !isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Управляющий">
                          <ManagerSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            showSro={showSroField}
                            showFio={showFioField}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Объявление о ликвидации — только при статусе «Ликвидируемый» (ЮЛ). */}
                    {!isMortgage && debtorStatus === 'liquidation' && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Ликвидация">
                          <LiquidationSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Информация по счетам — только при статусе «Отсутствующий» (ЮЛ). */}
                    {!isMortgage && debtorStatus === 'absent' && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Отсутствующий должник">
                          <AbsentDebtorSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Сведения о смерти — только при статусе «Умерший» (физлицо). */}
                    {!isMortgage && debtorStatus === 'deceased' && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Умерший должник">
                          <DeceasedSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            heirs={analysisResult?.heirs || []}
                            onHeirUpdate={updateHeir}
                            onHeirAdd={addHeir}
                            onHeirRemove={removeHeir}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Третьи лица — показываем в банкротстве (не-ФНС) и в ипотеке
                    (роль «Третье лицо» ≠ поручитель). У ФНС третьих лиц нет. */}
                    {!isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        {/* Третьи лица */}
                        <SectionBoundary name="Третьи лица">
                          <ThirdPartiesSection
                            thirdParties={analysisResult?.thirdParties || []}
                            onUpdate={updateThirdParty}
                            onAdd={addThirdParty}
                            onRemove={removeThirdParty}
                            mode={mode}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Кредиторы перечисляет сам должник — только в заявлении
                    самобанкрота. У остальных список пуст, секцию не рисуем:
                    там кредитор один и живёт в блоке «Кредитор». */}
                    {(analysisResult?.creditors || []).length > 0 && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Список кредиторов">
                          <CreditorsListSection
                            creditors={analysisResult?.creditors || []}
                            onUpdate={updateCreditor}
                            onAdd={addCreditor}
                            onRemove={removeCreditor}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Семья должника — только у самобанкрота: от неё зависят абзацы
                    о браке, детях и привлечении органа опеки. */}
                    {isSelf && !isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Семья и опека">
                          <FamilySection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            offices={guardianshipOffices}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Созаёмщик — только в режиме ипотеки. */}
                    {isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Созаёмщик">
                          <CoborrowerSection
                            coborrowers={analysisResult?.coborrowers || []}
                            onUpdate={updateCoborrower}
                            onAdd={addCoborrower}
                            onRemove={removeCoborrower}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Информация о поручителе — только в режиме ипотеки. */}
                    {isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Поручитель">
                          <GuarantorSection
                            guarantors={analysisResult?.guarantors || []}
                            onUpdate={updateGuarantor}
                            onAdd={addGuarantor}
                            onRemove={removeGuarantor}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Предмет ипотеки (недвижимость) — только в режиме ипотеки. */}
                    {isMortgage && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Недвижимость">
                          <MortgagePropertySection
                            mortgageProperties={analysisResult?.mortgageProperties || []}
                            onUpdate={updateMortgageProperty}
                            onAdd={addMortgageProperty}
                            onRemove={removeMortgageProperty}
                            mortgageKind={mortgageKind}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Финансовые данные (не-ФНС; у ФНС — в колонке выше). У самобанкрота
                    блок скрыт: ни один шаблон Templates/самобанкротство/ не содержит
                    финансовых маркеров ([12]-[17]), то есть суммы туда не попадают ни
                    при каком раскладе. Показывать их — значит просить юриста выверять
                    числа, которые никуда не уедут (а разложены они по кредиторам и в
                    общий долг не складываются, так что выглядят как ошибка анализа). */}
                    {!isSelf && !isFnsCreditor(editedFields.creditorName) && (
                      <Grid
                        item
                        xs={12}
                        md={isMortgage && mortgageKind === 'military' ? 12 : 6}
                        sx={{ display: 'flex', minWidth: 0 }}
                      >
                        <SectionBoundary name="Финансы">
                          <FinancesSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                            financeBreakdown={analysisResult?.financeBreakdown}
                            mode={mode}
                            mortgageKind={mortgageKind}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Платёжные поручения — отдельно от финансов: у самобанкрота блок
                    финансов скрыт, а даты ПП депозит/ГП нужны при любом заявителе.
                    Платёжные поручения бывают только при инициировании: депозит
                    и госпошлина платятся при подаче заявления о банкротстве,
                    при включении в РТК их нет. В ипотеке тоже нет. */}
                    {!isMortgage && !rtkInclusion && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Платёжные поручения">
                          <PaymentOrdersSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Сведения о взыскании (не-ФНС; у ФНС — в правой колонке выше).
                    В ипотеке блока прежнего взыскания нет. */}
                    {!isMortgage && !isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Сведения о взыскании">
                          <PriorCollectionSection
                            editedFields={editedFields}
                            onFieldChange={handleFieldChange}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Обязательства — у ФНС-заявлений (уполномоченный орган) кредитных
                    обязательств/поручительств нет, блок скрываем. */}
                    {!isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12} md={6} sx={{ display: 'flex', minWidth: 0 }}>
                        {/* Блок обязательств */}
                        <SectionBoundary name="Обязательства">
                          <ObligationsSection
                            obligations={analysisResult?.obligations || []}
                            onUpdate={updateObligation}
                            onAdd={addObligation}
                            onRemove={removeObligation}
                            mode={mode}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}

                    {/* Залог — у ФНС-заявлений (уполномоченный орган) залога не бывает,
                    блок скрываем. В ипотеке предмет — в блоке «Предмет ипотеки». */}
                    {!isMortgage && !isFnsCreditor(editedFields.creditorName) && (
                      <Grid item xs={12} sx={{ display: 'flex', minWidth: 0 }}>
                        <SectionBoundary name="Залог">
                          <CollateralSection
                            collaterals={analysisResult?.collaterals || []}
                            onUpdate={updateCollateral}
                            onAdd={addCollateral}
                            onRemove={removeCollateral}
                          />
                        </SectionBoundary>
                      </Grid>
                    )}
                  </Grid>
                </LlmHintsProvider>
              </LlmChecksProvider>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Box sx={{ textAlign: 'center', mt: 4 }}>
        {substitutionError && (
          <Typography role="status" color="error" sx={{ mb: 1 }}>
            {substitutionError}
          </Typography>
        )}
        {isMortgage && mortgageChoicesError(editedFields) && (
          <Typography role="status" color="error" sx={{ mb: 1 }}>
            {mortgageChoicesError(editedFields)}
          </Typography>
        )}
        <Button
          variant="contained"
          size="large"
          onClick={handleContinue}
          startIcon={<CheckIcon />}
          sx={{ px: 4 }}
          disabled={
            !entityType ||
            !collateralOption ||
            selectedActs.filter((a) => a.selected).length === 0 ||
            Boolean(mortgageAwardError) ||
            Boolean(substitutionError) ||
            datesSectionError(editedFields, mode)
          }
        >
          Продолжить
        </Button>
      </Box>
    </Box>
  );
};

export default DocumentAnalysis;
