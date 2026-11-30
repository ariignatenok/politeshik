const VERSION = 'v5';
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const COLORS = {head: '#c9daf8', date: '#ffffff', n: '#f4cccc', o: '#fff2cc', b: '#d9eaf7', blank: '#eeeeee'};

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify({version: VERSION, ...data}))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return reply({ok: true});
}

function doPost(event) {
  const lock = LockService.getScriptLock();
  try {
    const config = PropertiesService.getScriptProperties();
    const body = JSON.parse(event.postData.contents);
    const token = config.getProperty('TOKEN');
    const group = config.getProperty('GROUP');
    const id = config.getProperty('SPREADSHEET_ID');
    if (!token || !group || !id) throw new Error('В свойствах скрипта нужны TOKEN, GROUP и SPREADSHEET_ID');
    if (body.source !== 'politeshik' || body.token !== token) throw new Error('Неверный ключ');
    if (body.group !== group) throw new Error('Таблица подключена к другой группе');
    const book = SpreadsheetApp.openById(id);
    if (body.action === 'ping') return reply({ok: true, group});
    if (body.action !== 'journal') throw new Error('Неизвестная операция');
    const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(body.ym);
    if (!month) throw new Error('Неверный месяц');
    const title = MONTHS[Number(month[2]) - 1] + ' ' + month[1];
    const spec = validateJournal(body.spec);
    const marker = 'politeshik:' + group + ':' + body.ym;
    lock.waitLock(25000);
    let sheet = book.getSheetByName(title);
    if (sheet && sheet.getRange('A1').getNote() !== marker)
      throw new Error('Лист «' + title + '» уже занят. Переименуйте его, чтобы сохранить ручной журнал.');
    if (body.dry !== true) {
      if (!sheet) {
        sheet = book.insertSheet(title);
        sheet.getRange('A1').setNote(marker);
      }
      writeJournal(sheet, spec);
      SpreadsheetApp.flush();
    }
    return reply({
      ok: true, dry: body.dry === true, sheet: title, students: spec.students,
      url: sheet ? book.getUrl().split('#')[0] + '#gid=' + sheet.getSheetId() : book.getUrl()
    });
  } catch (error) {
    return reply({ok: false, error: String(error.message || error)});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function validateJournal(spec) {
  if (!spec || !Array.isArray(spec.rows) || !Array.isArray(spec.widths) || !Array.isArray(spec.merges))
    throw new Error('Журнал неполный');
  const columns = spec.widths.length;
  const rows = spec.rows;
  if (columns < 8 || columns > 400 || rows.length < 3 || rows.length > 150 ||
      rows.some(row => !Array.isArray(row) || row.length > columns ||
        row.some(cell => cell == null || !['number', 'string'].includes(typeof cell.v))) ||
      rows[1][0]?.v !== '№' || rows[1][1]?.v !== 'ФИО' ||
      spec.merges.some(merge => !/^[A-Z]{1,3}1:[A-Z]{1,3}1$/.test(merge)))
    throw new Error('Формат журнала не поддерживается');
  return {...spec, columns, students: rows.slice(2).filter(row => typeof row[0]?.v === 'number').length};
}

function writeJournal(sheet, spec) {
  const width = spec.columns;
  const height = spec.rows.length;
  const oldWidth = Math.max(sheet.getLastColumn(), width);
  const oldHeight = Math.max(sheet.getLastRow(), height);
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  if (sheet.getMaxRows() < height) sheet.insertRowsAfter(sheet.getMaxRows(), height - sheet.getMaxRows());
  sheet.getRange(1, 1, 1, oldWidth).breakApart();
  sheet.getRange(1, 1, oldHeight, oldWidth).clearContent().clearFormat();
  const values = spec.rows.map(row => Array.from({length: width}, (_, i) => {
    const value = row[i]?.v ?? '';
    return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
  }));
  const colors = spec.rows.map(row => Array.from({length: width}, (_, i) => COLORS[row[i]?.s] || '#ffffff'));
  const range = sheet.getRange(1, 1, height, width);
  range.setValues(values).setBackgrounds(colors).setFontFamily('Arial').setFontSize(10).setVerticalAlignment('middle');
  sheet.getRange(1, 1, 2 + spec.students, width).setBorder(true, true, true, true, true, true);
  sheet.getRange(1, 3, 2 + spec.students, width - 2).setHorizontalAlignment('center').setWrap(true);
  sheet.getRange(1, 1, 2 + spec.students, 2).setWrap(true);
  sheet.getRange(2, 1, 1, width).setFontWeight('bold');
  sheet.setFrozenColumns(2);
  sheet.setFrozenRows(2);
  sheet.setColumnWidth(1, 42);
  sheet.setColumnWidth(2, 245);
  sheet.setColumnWidths(3, width - 2, 84);
  sheet.setRowHeight(2, 58);
  spec.merges.forEach(merge => sheet.getRange(merge).mergeAcross());
}
