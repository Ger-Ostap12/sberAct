// Шаг «Категория»: банкротство, ипотека или взыскание. От выбора зависит режим
// формы анализа.
import React from 'react';
import { CategorySelection, CollectionStub } from '@features/category';
import type { DocumentCategory, ExtractedData } from '@entities/document';

interface Props {
  extractedData: ExtractedData | null;
  onSelect: (category: DocumentCategory) => void;
  onBack: () => void;
}

export const CategoryPage: React.FC<Props> = ({ extractedData, onSelect, onBack }) => (
  <CategorySelection
    extractedData={extractedData || undefined}
    onSelect={onSelect}
    onBack={onBack}
  />
);

/** Взыскание ещё не реализовано: показываем заглушку, а не пустой экран. */
export const CollectionStubPage: React.FC<{ onBack: () => void }> = ({ onBack }) => (
  <CollectionStub onBack={onBack} />
);
