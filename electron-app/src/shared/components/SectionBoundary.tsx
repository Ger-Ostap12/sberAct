import React from 'react';
import DiagnosticsBoundary from './DiagnosticsBoundary';

/**
 * Граница одной секции формы: ошибка разметки или данных одного блока не
 * уносит всю форму — остальные секции остаются заполненными и годными.
 */
export default function SectionBoundary({
  name,
  children,
}: React.PropsWithChildren<{ name: string }>) {
  return (
    <DiagnosticsBoundary
      severity="warning"
      reloadable={false}
      title={`Раздел «${name}» не отобразился. Остальная форма работает.`}
      operation={`Отображение раздела «${name}»`}
    >
      {children}
    </DiagnosticsBoundary>
  );
}
