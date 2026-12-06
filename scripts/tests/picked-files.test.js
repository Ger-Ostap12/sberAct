const test = require('node:test');
const assert = require('node:assert/strict');
const { createPickedFiles } = require('../../electron-app/pickedFiles');

function registry(limit) {
  const read = [];
  const files = createPickedFiles({
    limit,
    readFile: async (filePath) => {
      read.push(filePath);
      return Buffer.from('bytes');
    },
  });
  return { files, read };
}

test('выбранный файл читается по идентификатору, путь наружу не отдаётся', async () => {
  const { files, read } = registry();
  const handle = files.remember('C:/Дела/заявление.docx');
  assert.deepEqual(Object.keys(handle).sort(), ['id', 'name']);
  assert.equal(handle.name, 'заявление.docx');
  assert.equal((await files.read(handle.id)).toString(), 'bytes');
  assert.deepEqual(read, ['C:/Дела/заявление.docx']);
});

test('незнакомый идентификатор отклоняется понятной ошибкой', async () => {
  const { files, read } = registry();
  files.remember('C:/Дела/заявление.docx');
  for (const wrong of ['C:/Windows/System32/config/SAM', 'нет-такого', 42, null, undefined]) {
    await assert.rejects(() => files.read(wrong), /Файл не выбран в приложении/);
  }
  assert.deepEqual(read, [], 'ни одного чтения с диска не случилось');
});

test('карта не растёт без предела, самая старая запись вытесняется', async () => {
  const { files } = registry(2);
  const first = files.remember('C:/a.docx');
  files.remember('C:/b.docx');
  files.remember('C:/c.docx');
  assert.equal(files.size(), 2);
  await assert.rejects(() => files.read(first.id), /Файл не выбран/);
});

test('идентификаторы не повторяются даже для одного пути', () => {
  const { files } = registry();
  assert.notEqual(files.remember('C:/a.docx').id, files.remember('C:/a.docx').id);
});
