import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '../download';

// Объектный URL держит blob в памяти до перезагрузки окна: проверяем, что
// ссылка и URL убираются сразу, а не «когда-нибудь».

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('скачивание готового файла', () => {
  it('кликает по ссылке с именем файла и сразу убирает её и URL', () => {
    const создан = vi.fn(() => 'blob:gotovo');
    const убран = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: создан, revokeObjectURL: убран });

    const клики: Array<{ href: string; download: string; вДереве: boolean }> = [];
    const настоящий = document.createElement.bind(document);
    const создать = vi.spyOn(document, 'createElement').mockImplementation((имя: string) => {
      const элемент = настоящий(имя) as HTMLAnchorElement;
      if (имя === 'a') {
        элемент.click = () =>
          клики.push({
            href: элемент.href,
            download: элемент.download,
            // Клик обязан случиться, когда ссылка уже в документе.
            вДереве: document.body.contains(элемент),
          });
      }
      return элемент;
    });

    downloadBlob(new Blob(['x']), 'акт.docx');
    создать.mockRestore();

    expect(клики).toEqual([{ href: 'blob:gotovo', download: 'акт.docx', вДереве: true }]);
    expect(убран).toHaveBeenCalledWith('blob:gotovo');
    expect(document.querySelector('a')).toBeNull();
  });
});
