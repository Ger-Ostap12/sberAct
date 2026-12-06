// Расширяет expect матчерами вида toBeInTheDocument для тестов компонентов (RTL).
// CRA автоматически подхватывает src/setupTests.* перед запуском тестов.
import '@testing-library/jest-dom';

// jsdom не даёт TextEncoder/TextDecoder, а мост Electron возит байты: без них
// падает не код, а сама среда теста.
import { TextDecoder, TextEncoder } from 'util';

const globals = globalThis as unknown as Record<string, unknown>;
if (!globals.TextEncoder) globals.TextEncoder = TextEncoder;
if (!globals.TextDecoder) globals.TextDecoder = TextDecoder;

// Blob.arrayBuffer в jsdom этой версии нет, а мост берёт байты именно так.
if (typeof Blob !== 'undefined' && !Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

// @testing-library узнаёт поддельные таймеры по глобальному `jest` и без него
// крутит waitFor на поддельном setTimeout, пока тест не упадёт по таймауту.
// Прокладка отдаёт ему ровно один нужный метод.
globals.jest = { advanceTimersByTime: (ms: number) => void vi.advanceTimersByTime(ms) };
