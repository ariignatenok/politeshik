'use strict';

const GoogleSync = {
  KEY: 'politeshik:gsync',
  pending: new Map(),

  key() { return GoogleSync.KEY + ":" + GROUP_NAME; },

  /**
   * Возвращает сохранённые настройки синхронизации (хранятся только на этом устройстве).
   * @returns {Object} url, token, auto, last.
   */
  config() {
    const base = {url: '', token: '', auto: false, last: null, ym: ''};
    try {
      return Object.assign(base, JSON.parse(window.localStorage.getItem(GoogleSync.key()) || '{}'));
    } catch (error) {
      return base;
    }
  },

  /**
   * Сохраняет изменения настроек синхронизации.
   * @param {Object} patch Новые значения.
   * @returns {Object} Настройки после сохранения.
   */
  save(patch) {
    const cfg = Object.assign(GoogleSync.config(), patch);
    try {
      window.localStorage.setItem(GoogleSync.key(), JSON.stringify(cfg));
    } catch (error) { }
    return cfg;
  },

  /**
   * Проверяет, что строка похожа на адрес веб-приложения Google Apps Script.
   * @param {string} url Адрес.
   * @returns {boolean} true, если адрес верный.
   */
  isUrl(url) {
    return /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/.test(String(url || '').trim());
  },

  async post(cfg, payload) {
    if (!GoogleSync.isUrl(cfg.url) || !cfg.token) return {ok: false, error: 'Укажите адрес и ключ скрипта этой группы'};
    const body = JSON.stringify({...payload, source: 'politeshik', token: cfg.token});
    try {
      const response = await fetch(cfg.url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body});
      const result = await response.json();
      if (result.version !== 'v5' && result.ok) return {ok: false, error: 'Обновите Apps Script до версии v5'};
      return result;
    } catch (error) {
      return {ok: false, error: 'Google не подтвердил запрос. Проверьте ссылку и повторите отправку.'};
    }
  },

  /**
   * Возвращает список месяцев для выбора: с октября 2026 до июня 2027 (и дальше, если уже позже).
   * @returns {Array<Object>} Объекты {ym, label}.
   */
  monthList() {
    const cur = U.iso(U.today()).slice(0, 7),
      last = cur > '2027-06' ? cur : '2027-06',
      out = [];
    for (let ym = ATT_START.slice(0, 7); ym <= last; ym = GoogleSync.nextMonth(ym)) out.push({ym, label: GoogleSync.monthTitle(ym)});
    return out;
  },

  /**
   * Возвращает название месяца с годом без «г.», например «Ноябрь 2026».
   * @param {string} ym Месяц ГГГГ-ММ.
   * @returns {string} Строка.
   */
  monthTitle(ym) {
    const w = monthWord(ym);
    return w.charAt(0).toUpperCase() + w.slice(1) + ' ' + ym.slice(0, 4);
  },

  /**
   * Возвращает следующий месяц.
   * @param {string} ym Месяц ГГГГ-ММ.
   * @returns {string} Месяц ГГГГ-ММ.
   */
  nextMonth(ym) {
    const p = ym.split('-').map(Number);
    return U.iso(new Date(p[0], p[1], 1)).slice(0, 7);
  },

  picked() {
    const select = document.getElementById('gs-month');
    return {ym: select?.value || GoogleSync.config().ym || U.iso(U.today()).slice(0, 7), group: GROUP_NAME};
  },

  ping() {
    return GoogleSync.post(GoogleSync.config(), {action: 'ping', group: GROUP_NAME});
  },

  async publish(ym, dry = false) {
    const group = GROUP_NAME;
    const cfg = GoogleSync.config();
    if (!Cloud.isAdmin) return {ok: false, error: 'Выгрузка доступна старосте или администратору'};
    if (!Cloud.admReady) return {ok: false, error: 'Дождитесь загрузки журнала группы'};
    const loaded = await AttReport.load(true);
    if (GROUP_NAME !== group || !Cloud.isAdmin || !Cloud.admReady) return {ok: false, error: 'Группа изменилась. Повторите отправку из её журнала.'};
    if (!loaded) return {ok: false, error: 'Не удалось загрузить журнал. Повторите отправку позже.'};
    const matrix = AttReport.matrix(ym, group, {planned: true, splitNames: true});
    const result = await GoogleSync.post(cfg, {action: 'journal', group, ym, dry, spec: matrix.spec});
    if (result.ok && !dry && GROUP_NAME === group)
      GoogleSync.save({last: {at: new Date().toISOString(), ym}});
    return result;
  },

  summary(result) {
    if (!result.ok) return U.esc(result.error || 'Ошибка Google');
    return (result.dry ? 'Проверка пройдена: ' : 'Обновлён лист: ') +
      U.esc(result.sheet) + ' · студентов: ' + U.esc(result.students) +
      (result.url && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit(?:#gid=\d+)?$/.test(result.url)
        ? ' · <a href="' + U.esc(result.url) + '" target="_blank" rel="noopener">Открыть таблицу</a>' : '');
  },

  async run(el, dry) {
    GoogleSync.readForm();
    const {ym} = GoogleSync.picked();
    el.disabled = true;
    GoogleSync.say('Собираю журнал за ' + U.esc(GoogleSync.monthTitle(ym)) + '…');
    try {
      const result = await GoogleSync.publish(ym, dry);
      GoogleSync.say(GoogleSync.summary(result), !result.ok);
    } finally {
      el.disabled = false;
    }
  },

  /**
   * Скачивает журнал выбранного месяца файлом Excel в виде матрицы (студенты × дни и пары).
   * @param {HTMLElement} el Кнопка.
   */
  async xls(el) {
    GoogleSync.readForm();
    const pk = GoogleSync.picked();
    el.disabled = true;
    try {
      await AttReport.load(true);
      const m = AttReport.matrix(pk.ym, pk.group);
      if (!m.columns) return GoogleSync.say('За ' + U.esc(GoogleSync.monthTitle(pk.ym)) + ' пар по расписанию ещё не было', true);
      await Cloud.dl.save({
        filename: 'politeshik-zhurnal-' + pk.group.replace(/[^0-9з]+/g, '-') + '-' + pk.ym + '.xlsx',
        data: Xlsx.build(m.spec)
      });
      GoogleSync.say('Файл за ' + U.esc(GoogleSync.monthTitle(pk.ym)) + ' сохранён: ' + m.students + ' студентов, ' + m.days + ' дней, ' + m.columns + ' колонок пар. Откройте его в Excel.');
    } catch (error) {
      GoogleSync.say('Не удалось сохранить файл', true);
    } finally {
      el.disabled = false;
    }
  },

  queueMonths(keys) {
    if (!Cloud.isAdmin || !GoogleSync.config().auto) return;
    const group = GROUP_NAME;
    for (const ym of new Set(keys.map(key => key.slice(0, 7)))) {
      const id = group + '|' + ym;
      clearTimeout(GoogleSync.pending.get(id));
      GoogleSync.pending.set(id, setTimeout(async () => {
        GoogleSync.pending.delete(id);
        if (GROUP_NAME !== group || !GoogleSync.config().auto) return;
        const res = await GoogleSync.publish(ym);
        if (!res.ok) toast('Google: ' + res.error);
      }, 1500));
    }
  },

  autoMarks(uid, changes) {
    GoogleSync.queueMonths(Object.keys(changes));
  },

  autoKeys(keys) {
    GoogleSync.queueMonths(keys);
  },

  /**
   * Строит карточку для экрана настроек админа.
   * @returns {string} HTML.
   */
  card() {
    const cfg = GoogleSync.config(),
      on = GoogleSync.isUrl(cfg.url);
    return (
      '<section class="card set-sec"><h2>Синхронизация с Google Таблицей</h2><div class="set-row"><div><b>Отправка посещаемости в таблицу</b><p>' +
      (on ? 'Подключено' + (cfg.auto ? ', отметки уходят сами' : '') : 'Не настроено') +
      (cfg.last ? '. Последняя отправка: ' + U.esc(fmtAgo(cfg.last.at)) : '') +
      '</p></div><button class="btn" data-action="gs-open">Настроить синхронизацию с Google</button></div></section>'
    );
  },

  /**
   * Открывает окно настройки и отправки.
   */
  open() {
    const cfg = GoogleSync.config(),
      pickedYm = cfg.ym || U.iso(U.today()).slice(0, 7),
      f = (label, html) => '<label class="field"><span>' + label + '</span>' + html + '</label>';
    UI.open(
      'Синхронизация с Google Таблицей',
      '<div class="gs">' +
        '<p class="md-help">Отметки из Политешика отправляются в вашу Google Таблицу (только в одну сторону). Сначала установите скрипт по инструкции, затем вставьте сюда его ссылку.</p>' +
        f('Ссылка на скрипт (Web App URL)', '<input class="input" id="gs-url" placeholder="https://script.google.com/macros/s/…/exec" value="' + U.esc(cfg.url) + '" autocomplete="off">') +
        f('Ключ (тот же, что в скрипте)', '<input class="input" id="gs-token" type="password" value="' + U.esc(cfg.token) + '" autocomplete="off">') +
        '<label class="check-row"><input type="checkbox" id="gs-auto"' +
        (cfg.auto ? ' checked' : '') +
        '> Отправлять автоматически, когда староста ставит отметку или вносит пары из журнала</label>' +
        '<div class="head-actions" style="margin:8px 0 14px"><button class="btn primary" data-action="gs-save">Сохранить</button><button class="btn" data-action="gs-test">Проверить связь</button></div>' +
        f('Выберите месяц', '<select class="input" id="gs-month">' + GoogleSync.monthList().map(m => '<option value="' + m.ym + '"' + (m.ym === pickedYm ? ' selected' : '') + '>' + U.esc(m.label) + '</option>').join('') + '</select>') +
        '<p class="md-help">Группа ' + U.esc(GROUP_NAME) + '. Каждый месяц сохраняется на отдельном листе, например «Ноябрь 2026». Настройки подключения хранятся отдельно для каждой группы.</p>' +
        '<div class="head-actions" style="margin-bottom:6px"><button class="btn" data-action="gs-dry">Проверить без записи</button><button class="btn" data-action="gs-xls">' + ICONS.arrowDown + ' Скачать в Excel (таблица)</button></div>' +
        '<button class="btn primary big" data-action="gs-send">Отправить в Google</button>' +
        '<div id="gs-status" class="md-help" style="margin-top:10px"></div></div>',
      {noFocus: true}
    );
  },

  /**
   * Показывает сообщение в окне синхронизации.
   * @param {string} html Текст.
   * @param {boolean} bad Ошибка.
   */
  say(html, bad) {
    const box = document.getElementById('gs-status');
    if (box) box.innerHTML = '<span class="' + (bad ? 'qa-bad' : '') + '">' + html + '</span>';
  },

  /**
   * Читает поля окна и сохраняет настройки.
   * @returns {Object} Сохранённые настройки.
   */
  readForm() {
    const val = id => (document.getElementById(id) || {}).value || '';
    return GoogleSync.save({
      url: val('gs-url').trim(),
      token: val('gs-token').trim(),
      auto: !!(document.getElementById('gs-auto') || {}).checked,
      ym: val('gs-month') || GoogleSync.config().ym
    });
  }
};
