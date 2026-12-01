import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import FamilySection from '../FamilySection';
import { GuardianshipOffice } from '../../../../shared/constants/guardianship';

const OFFICES: GuardianshipOffice[] = [
  {
    district: 'Кировский',
    NAME: 'Отдел образования по Кировскому району',
    ADDRESS: '344002, ул. Московская, 76',
  },
  {
    district: 'Ленинский',
    NAME: 'МКУ Отдел образования Ленинского района',
    ADDRESS: '344002, пер. Островского, 35',
  },
];

const renderSection = (fields: Record<string, string> = {}) => {
  const onFieldChange = jest.fn();
  render(<FamilySection editedFields={fields} onFieldChange={onFieldChange} offices={OFFICES} />);
  return onFieldChange;
};

describe('FamilySection — семья самобанкрота', () => {
  it('показывает один пустой слот ребёнка, когда детей нет', () => {
    renderSection();
    expect(screen.getByText('ФИО ребёнка 1:')).toBeInTheDocument();
    expect(screen.queryByText('ФИО ребёнка 2:')).not.toBeInTheDocument();
  });

  it('открывает следующий слот после заполненного', () => {
    renderSection({ childName_1: 'Каплунов Евгений Витальевич' });
    expect(screen.getByText('ФИО ребёнка 2:')).toBeInTheDocument();
    expect(screen.queryByText('ФИО ребёнка 3:')).not.toBeInTheDocument();
  });

  it('не открывает больше пяти слотов', () => {
    renderSection({
      childName_1: 'А А А',
      childName_2: 'Б Б Б',
      childName_3: 'В В В',
      childName_4: 'Г Г Г',
      childName_5: 'Д Д Д',
    });
    expect(screen.getByText('ФИО ребёнка 5:')).toBeInTheDocument();
    expect(screen.queryByText('ФИО ребёнка 6:')).not.toBeInTheDocument();
  });

  it('подставляет наименование и адрес органа опеки по выбранному району', () => {
    const onFieldChange = renderSection(); // eslint-disable-line testing-library/render-result-naming-convention
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Ленинский' }));
    expect(onFieldChange).toHaveBeenCalledWith('guardianshipDistrict', 'Ленинский');
    expect(onFieldChange).toHaveBeenCalledWith(
      'guardianshipName',
      'МКУ Отдел образования Ленинского района',
    );
    expect(onFieldChange).toHaveBeenCalledWith(
      'guardianshipAddress',
      '344002, пер. Островского, 35',
    );
  });

  it('предупреждает, когда улица относится к нескольким районам', () => {
    renderSection({ guardianshipDistrictOptions: 'Ворошиловский, Октябрьский' });
    expect(screen.getByText(/Улица есть в нескольких районах/)).toBeInTheDocument();
  });
});
