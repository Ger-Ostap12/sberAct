// Скачивание готового файла из окна: ссылку создаём и сразу убираем, иначе
// объектный URL держит blob в памяти до перезагрузки окна.
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const ссылка = document.createElement('a');
  ссылка.href = url;
  ссылка.download = fileName;
  document.body.appendChild(ссылка);
  ссылка.click();
  ссылка.remove();
  URL.revokeObjectURL(url);
}
