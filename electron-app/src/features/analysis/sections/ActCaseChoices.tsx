// Что за дело: лицо, вид заявления, статус должника и состав залога. От этих
// четырёх ответов зависит и набор актов, и состав полей формы.
import React from 'react';
import {
  Alert,
  Box,
  Checkbox,
  Chip,
  FormControlLabel,
  Radio,
  RadioGroup,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { ApplicationKind, RecommendedActs } from '@entities/act';
import type { DebtorStatus, EntityType } from '@entities/debtor';
import type { CollateralKinds } from '../lib/collateralSync';

interface Props {
  entityType: EntityType | null;
  setEntityType: (v: EntityType | null) => void;
  applicationKind: ApplicationKind;
  setApplicationKind: (v: ApplicationKind) => void;
  selfBankruptcy: boolean;
  setSelfBankruptcy: (v: boolean) => void;
  debtorStatus: DebtorStatus | null;
  setDebtorStatus: (v: DebtorStatus | null) => void;
  collateralKinds: CollateralKinds;
  /** Галки вида производны от карточек залога — родитель решает, можно ли менять. */
  toggleCollateralKind: (kind: keyof CollateralKinds, checked: boolean) => void;
  selectNoCollateral: () => void;
  collateralNotice: string | null;
  dismissCollateralNotice: () => void;
  recommendationsApplied: boolean;
  recommendedActs?: RecommendedActs | undefined;
}

const ActCaseChoices: React.FC<Props> = ({
  entityType,
  setEntityType,
  applicationKind,
  setApplicationKind,
  selfBankruptcy,
  setSelfBankruptcy,
  debtorStatus,
  setDebtorStatus,
  collateralKinds,
  toggleCollateralKind,
  selectNoCollateral,
  collateralNotice,
  dismissCollateralNotice,
  recommendationsApplied,
  recommendedActs,
}) => (
  <>
    {/* Выбор лица */}
    <Box sx={{ mb: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h6" gutterBottom sx={{ fontWeight: 'bold', mb: 0 }}>
          Выбор лица
        </Typography>
        {recommendationsApplied && recommendedActs?.entityType && (
          <Chip
            label="Автоматически определено"
            size="small"
            color="info"
            sx={{ fontSize: '0.7rem' }}
          />
        )}
      </Box>
      <RadioGroup
        row
        value={entityType || ''}
        onChange={(e) => setEntityType(e.target.value as EntityType)}
      >
        <FormControlLabel value="individual" control={<Radio />} label="Физ.лицо" />
        <FormControlLabel value="legal" control={<Radio />} label="Юр.лицо" />
        <FormControlLabel value="ip" control={<Radio />} label="ИП" />
        <FormControlLabel value="kfh" control={<Radio />} label="Глава КФХ" />
      </RadioGroup>
    </Box>

    {/* Вид заявления — две взаимоисключающие основы: ВКЛ в РТК и
                Инициирование. Самобанкротство — подвид инициирования, поэтому
                чекбокс, а не третья кнопка: оно скрывает блок кредитора, но
                заявление остаётся инициирующим. Статус лица — отдельный блок
                ниже, они совместимы. */}
    <Box sx={{ mb: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h6" gutterBottom sx={{ fontWeight: 'bold', mb: 0 }}>
          Вид заявления
        </Typography>
        {recommendationsApplied && recommendedActs?.entityType && (
          <Chip
            label="Автоматически определено"
            size="small"
            color="info"
            sx={{ fontSize: '0.7rem' }}
          />
        )}
      </Box>
      <RadioGroup
        row
        value={applicationKind}
        onChange={(e) => setApplicationKind(e.target.value as ApplicationKind)}
      >
        <FormControlLabel value="rtk" control={<Radio />} label="Включение в РТК" />
        <FormControlLabel value="initiation" control={<Radio />} label="Инициирование" />
      </RadioGroup>
      <FormControlLabel
        control={
          <Checkbox
            checked={selfBankruptcy}
            disabled={applicationKind === 'rtk'}
            onChange={(e) => setSelfBankruptcy(e.target.checked)}
          />
        }
        label="Самобанкрот"
      />
    </Box>

    {/* Статус лица — независимый, опциональный, взаимоисключающий блок:
                Ликвидируемый/Отсутствующий (ЮЛ) или Умерший (ФЛ). Совместим с любым
                видом заявления. ToggleButtonGroup exclusive: повторный клик по активной
                кнопке снимает выбор (null). Набор гейтится по типу лица. Влияет на
                рекомендацию финального СА (см. useEffect по debtorStatus). */}
    {(entityType === 'legal' || entityType === 'individual') && (
      <Box sx={{ mb: 4 }}>
        <Typography variant="h6" gutterBottom sx={{ fontWeight: 'bold', mb: 1 }}>
          Статус лица
        </Typography>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={debtorStatus}
          onChange={(_e, v) => setDebtorStatus((v as DebtorStatus | null) ?? null)}
          sx={{
            // Акцент выбранной кнопки: залитый primary + жирный белый текст,
            // иначе активное состояние почти не отличалось от неактивного.
            '& .MuiToggleButton-root': {
              px: 2,
              fontWeight: 600,
              textTransform: 'none',
              border: '1px solid',
              borderColor: 'primary.main',
              color: 'primary.main',
            },
            '& .MuiToggleButton-root.Mui-selected': {
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              '&:hover': { bgcolor: 'primary.dark' },
            },
          }}
        >
          {entityType === 'legal' && <ToggleButton value="liquidation">Ликвидируемый</ToggleButton>}
          {entityType === 'legal' && <ToggleButton value="absent">Отсутствующий</ToggleButton>}
          {entityType === 'individual' && <ToggleButton value="deceased">Умерший</ToggleButton>}
        </ToggleButtonGroup>
      </Box>
    )}

    {/* Выбор залога */}
    <Box sx={{ mb: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h6" gutterBottom sx={{ fontWeight: 'bold', mb: 0 }}>
          Выбор залога
        </Typography>
        {recommendationsApplied && recommendedActs?.collateralOption && (
          <Chip
            label="Автоматически определено"
            size="small"
            color="info"
            sx={{ fontSize: '0.7rem' }}
          />
        )}
      </Box>
      {/* Можно выбрать несколько видов залога одновременно. */}
      <Box sx={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
        <FormControlLabel
          control={
            <Checkbox
              checked={collateralKinds.realEstate}
              onChange={(e) => toggleCollateralKind('realEstate', e.target.checked)}
            />
          }
          label="Залог недвижимость"
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={collateralKinds.auto}
              onChange={(e) => toggleCollateralKind('auto', e.target.checked)}
            />
          }
          label="Залог ТС"
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={collateralKinds.other}
              onChange={(e) => toggleCollateralKind('other', e.target.checked)}
            />
          }
          label="Залог иное"
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={
                !collateralKinds.realEstate && !collateralKinds.auto && !collateralKinds.other
              }
              onChange={(e) => {
                if (e.target.checked) selectNoCollateral();
              }}
            />
          }
          label="Без залога"
        />
      </Box>
      {collateralNotice && (
        <Alert severity="warning" sx={{ mt: 1 }} onClose={dismissCollateralNotice}>
          {collateralNotice}
        </Alert>
      )}
    </Box>
  </>
);

export default ActCaseChoices;
