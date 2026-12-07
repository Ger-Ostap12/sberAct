// Правка распознанного текста. Секции есть — правим их; нет (не-DOCX или
// старый бэкенд) — один «лист» с плоским текстом.
import React from 'react';
import { Box } from '@mui/material';
import type { DocxSection } from '@shared/api';
import SectionedEditor from './SectionedEditor';

interface Props {
  sections: DocxSection[];
  text: string;
  onChange: (text: string) => void;
}

export const TextPane: React.FC<Props> = ({ sections, text, onChange }) => (
  <Box
    sx={{
      flex: 1,
      minWidth: 0,
      backgroundColor: 'grey.200',
      p: sections.length > 0 ? 1 : 2,
      overflow: 'hidden',
      display: 'flex',
    }}
  >
    {sections.length > 0 ? (
      // Те же строки extract_text, сгруппированные по меткам; на выходе —
      // канонический текст в исходном порядке.
      <SectionedEditor sections={sections} onChange={onChange} />
    ) : (
      <Box
        component="textarea"
        value={text}
        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
        data-testid="text-editor"
        sx={{
          flex: 1,
          width: '100%',
          border: 'none',
          resize: 'none',
          outline: 'none',
          backgroundColor: 'white',
          boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
          px: 4,
          py: 3,
          fontFamily: '"Times New Roman", Times, serif',
          fontSize: '12pt',
          lineHeight: 1.5,
        }}
      />
    )}
  </Box>
);
