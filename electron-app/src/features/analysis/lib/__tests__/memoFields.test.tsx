import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { memoFields } from '../memoFields';

// Обёртка отсекает перерисовку по прочитанным полям. Проверяем обе стороны:
// не читала — не перерисовалась; читала — перерисовалась.

interface Пропсы {
  editedFields: Record<string, string | undefined>;
  onFieldChange?: ((поле: string, значение: string) => void) | undefined;
  метка?: string | undefined;
}

function сборка(Секция: React.FC<Пропсы>, начальные: Record<string, string>) {
  const Мемо = memoFields(Секция);
  const Хозяин: React.FC = () => {
    const [поля, установить] = React.useState(начальные);
    return (
      <>
        <button onClick={() => установить((п) => ({ ...п, другое: (п.другое ?? '') + 'x' }))}>
          править другое
        </button>
        <button onClick={() => установить((п) => ({ ...п, своё: (п.своё ?? '') + 'y' }))}>
          править своё
        </button>
        <Мемо editedFields={поля} />
      </>
    );
  };
  return render(<Хозяин />);
}

describe('memoFields', () => {
  it('правка непрочитанного поля секцию не перерисовывает', () => {
    let рендеров = 0;
    const Секция: React.FC<Пропсы> = ({ editedFields }) => {
      рендеров += 1;
      return <div>{editedFields.своё}</div>;
    };
    сборка(Секция, { своё: 'а', другое: '' });
    expect(рендеров).toBe(1);

    fireEvent.click(screen.getByText('править другое'));
    expect(рендеров).toBe(1);

    fireEvent.click(screen.getByText('править своё'));
    expect(рендеров).toBe(2);
    expect(screen.getByText('аy')).toBeInTheDocument();
  });

  it('перечисление ключей читает всё: секция перерисовывается на любую правку', () => {
    let рендеров = 0;
    const Секция: React.FC<Пропсы> = ({ editedFields }) => {
      рендеров += 1;
      return <div>{Object.keys(editedFields).length}</div>;
    };
    сборка(Секция, { своё: 'а', другое: '' });
    fireEvent.click(screen.getByText('править другое'));
    expect(рендеров).toBe(2);
  });

  it('обработчик после отсечённой перерисовки видит свежее значение', () => {
    const прочитано: string[] = [];
    const Секция: React.FC<Пропсы> = ({ editedFields }) => (
      <button onClick={() => прочитано.push(editedFields.другое ?? '')}>прочитать</button>
    );
    сборка(Секция, { своё: 'а', другое: '' });

    // Секция не читала «другое» в рендере, поэтому перерисовки не было.
    fireEvent.click(screen.getByText('править другое'));
    fireEvent.click(screen.getByText('прочитать'));
    expect(прочитано).toEqual(['x']);
  });

  it('смена прочих пропсов перерисовывает, как обычный memo', () => {
    let рендеров = 0;
    const Секция: React.FC<Пропсы> = ({ метка }) => {
      рендеров += 1;
      return <div>{метка}</div>;
    };
    const Мемо = memoFields(Секция);
    const поля = { своё: 'а' };
    const { rerender } = render(<Мемо editedFields={поля} метка="раз" />);
    rerender(<Мемо editedFields={поля} метка="раз" />);
    expect(рендеров).toBe(1);
    rerender(<Мемо editedFields={поля} метка="два" />);
    expect(рендеров).toBe(2);
  });

  it('секция без пропса полей работает как React.memo по ссылкам', () => {
    let рендеров = 0;
    const Секция: React.FC<{ список: string[] }> = ({ список }) => {
      рендеров += 1;
      return <div>{список.length}</div>;
    };
    const Мемо = memoFields(Секция);
    const список = ['а'];
    const { rerender } = render(<Мемо список={список} />);
    rerender(<Мемо список={список} />);
    expect(рендеров).toBe(1);
    rerender(<Мемо список={['а', 'б']} />);
    expect(рендеров).toBe(2);
  });
});
