'use strict';

const App = {
  /**
   * Определяет, что показывать вместо приложения: загрузку, вход, выбор фамилии или секретный пароль.
   * @returns {string} режим экрана входа или пустая строка.
   */
  gateMode() {
    if(typeof AuthRecovery!=='undefined'&&AuthRecovery.active)return 'recovery';
    if (Cloud.platformContext?.active) return '';
    if (Cloud.status==='online' && !Cloud.member && Cloud.meta?.signup_role==='developer') return 'developer-denied';
    if (Cloud.status === 'pending' || ui.activating) return 'loading';
    if(Cloud.status==='online'&&Cloud.facultyRequest&&Cloud.facultyRequest.status!=='approved')return 'faculty-wait';
    if (Cloud.status !== 'online' && ui.confirmEmail) return 'confirm';
    if (
      Cloud.status === 'online' &&
      ['pending', 'rejected', 'banned', 'unknown', 'nocode'].indexOf(Cloud.role) >= 0 &&
      (Cloud.role !== 'pending' || Cloud.member)
    )
      return Cloud.role;
    if (
      Cloud.status === 'online' &&
      !Cloud.member &&
      !Cloud.realAdmin &&
      !Cloud.realTeacher &&
      ['parent', 'staff', 'teacher'].indexOf((Cloud.meta || {}).signup_role) >= 0
    )
      return 'complete';
    if (
      Cloud.status === 'online' &&
      !Cloud.member &&
      !Cloud.realAdmin &&
      !Cloud.realTeacher &&
      !Cloud.profile &&
      Cloud.provider &&
      Cloud.provider !== 'email' &&
      !(Cloud.meta || {}).signup_role &&
      !ui.oauthStudentOk
    )
      return 'oauth';
    if (Cloud.status === 'online' && !Cloud.hasCabinet())
      return Cloud.claimsLoaded ? (ui.secret ? 'secret' : 'register') : 'loading';
    if (Cloud.status === 'offline' && !ui.localOk) return 'offline';
    return '';
  },
  /**
   * Рисует экран входа, выбора фамилии или секретного пароля.
   * @param {string} mode Режим: loading, register, secret или offline.
   */
  renderGate(mode) {
    const g = $('#gate');
    if(mode==='recovery')return AuthRecovery.render(g);
    if(mode==='developer-denied'){document.body.classList.add('gated');g.hidden=false;g.innerHTML='<div class="gate-card"><h1>Доступ разработчика</h1><p>Эта почта не закреплена за самостоятельным разработчиком. Обратитесь к Админу Арине.</p><button class="btn" data-action="logout-now">Выйти</button></div>';return;}
    const logged = Cloud.status === 'online';
    const hasCab = logged && Cloud.hasCabinet();
    const needClaim = logged && !hasCab && Cloud.claimsLoaded;
    if (logged && hasCab && mode!=='faculty-wait' && ['pending', 'rejected', 'banned', 'unknown', 'nocode'].indexOf(mode) < 0) return '';
    document.body.classList.add('gated');
    $('#view').innerHTML = '';
    $('#nav-side').innerHTML = '';
    $('#nav-bottom').innerHTML = '';
    g.hidden = false;
    const busy =
      Cloud.status === 'pending' ||
      (logged &&
        !Cloud.claimsLoaded &&
        mode !== 'complete' &&
        mode !== 'oauth' &&
        ['pending', 'rejected', 'banned', 'unknown', 'nocode'].indexOf(mode) < 0);
    if(g.dataset.mode===mode&&g.dataset.busy===String(busy))return '';
    g.dataset.mode=mode;g.dataset.busy=String(busy);
    if (busy) {
      g.innerHTML =
        '<div class="gate-card"><div class="gate-mascot">' +
        Mascot.svg('thinking', 110) +
        '</div><h1>Политешик</h1><p class="gate-text">Подключаемся<span class="gate-dots"><span>.</span><span>.</span><span>.</span></span></p><div class="sk-gate"><span class="sk sk-line sk-w80"></span><span class="sk sk-line sk-w60"></span><span class="sk sk-line sk-w40"></span></div></div>';
      return '';
    }
    if(mode==='faculty-wait'){g.innerHTML='<div class="gate-card"><h1>Политешик</h1><h2>'+U.esc(Cloud.facultyRequest.name)+'</h2><p class="gate-text">'+(Cloud.facultyRequest.status==='pending'?'Заявка преподавателя отправлена. Доступ к кабинету подтвердит Админ Арина.':'Доступ к преподавательскому кабинету не подтверждён. Обратитесь к Админу Арине.')+'</p><button class="btn primary" data-action="faculty-check">Проверить доступ</button><button class="btn" data-action="logout-now">Выйти</button></div>';return '';}
    if (mode === 'confirm' || mode === 'complete' || mode === 'oauth') {
      g.innerHTML = Signup.gateHtml(mode);
      return '';
    }
    if (['pending', 'rejected', 'banned', 'unknown', 'nocode'].indexOf(mode) >= 0) {
      const copy = {
        pending: ui.justSubmitted
          ? [
              'Заявка отправлена',
              'Ожидайте одобрения администратора. Страница обновится сама, когда это произойдёт.',
              'thinking'
            ]
          : [
              'Ваша заявка на рассмотрении',
              Groups.get(Groups.current).leaderPending ? 'Доступ одобрит Админ Арина. Активация старосты ожидается после привязки почты.' : 'Староста группы должна одобрить доступ. Страница обновится сама, когда это произойдёт.',
              'thinking'
            ],
        rejected: ['Заявка отклонена', 'Староста не одобрила доступ. Если это ошибка, напишите ей лично.', 'sad'],
        banned: [
          'Вы заблокированы администратором',
          'Доступ к приложению закрыт. Если это ошибка, свяжитесь со старостой группы.',
          'sad'
        ],
        unknown: [
          'Не удалось проверить доступ',
          'Проверьте интернет и попробуйте ещё раз. Пока доступ не подтверждён, приложение закрыто.',
          'worried'
        ],
        nocode: [
          'Нужен код группы',
          'Введите код, который выдала староста, чтобы отправить заявку на доступ.',
          'thinking'
        ]
      }[mode];
      g.innerHTML =
        '<div class="gate-card"><div class="gate-mascot">' +
        Mascot.svg(copy[2], 110) +
        '</div><h1>Политешик</h1><p class="gate-sub">' +
        copy[0] +
        '</p><p class="gate-text">' +
        copy[1] +
        '</p>' +
        (mode === 'nocode'
          ? '<div data-form="code"><label class="field"><span>Код группы</span><input class="input" name="group_code" autocomplete="off" placeholder="25290909-3091-XXXXX"></label><button class="btn primary big" data-action="code-send">Отправить заявку</button></div>'
          : '') +
        (mode === 'unknown' ? '<button class="btn primary big" data-action="pending-check">Повторить</button>' : '') +
        '<button class="btn ghost" style="margin-top:10px;width:100%" data-action="logout-now">Выйти из аккаунта</button></div>';
      if (mode !== 'nocode') App.watchPending();
      return '';
    }
    if (needClaim && mode === 'secret' && ui.secret) {
      g.innerHTML =
        '<div class="gate-card"><div class="gate-mascot">' +
        Mascot.svg('thinking', 110) +
        '</div><h1>Политешик</h1><p class="gate-sub">Дополнительный пароль сотрудника</p>' +
        '<p class="gate-text">«' +
        U.esc(ROSTER_BY_ID[ui.secret.rid].name) +
        '» — защищённая роль группы. Чтобы продолжить, введите дополнительный пароль.</p>' +
        '<div class="warn secret-warn" hidden>Секретный пароль ещё не задан. Задайте его в Supabase: запустите скрипт politeshik_full.sql (две первые подстановки в первой строке).</div>' +
        '<div data-form="secret"><label class="field"><span>Секретный пароль</span><input class="input" name="secret" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="••••••••"></label>' +
        '<button class="btn primary big" data-action="secret-do">Войти</button></div>' +
        '<button class="btn ghost" style="margin-top:10px;width:100%" data-action="secret-back">← Назад к выбору фамилии</button>' +
        '<button class="btn ghost" style="margin-top:6px;width:100%" data-action="logout-now">Выйти из аккаунта</button></div>';
      try {
        if (Groups.selected === 'group_1') supa.rpc('admin_secret_is_set').then(r => {
          if (r && r.data === false) {
            const w = g.querySelector('.secret-warn');
            if (w) w.hidden = false;
          }
        });
      } catch (error) {}
      const f0 = g.querySelector('input');
      if (f0)
        setTimeout(() => {
          try {
            f0.focus();
          } catch (error) {}
        }, 80);
      return '';
    }
    if (needClaim) {
      const avail = ROSTER.filter(r => !r.flag),
        taken = r => Cloud.claims[r.id] && Cloud.claims[r.id] !== Cloud.uid,
        locked = r => !!r.awaitingEmail;
      g.innerHTML =
        '<div class="gate-card"><div class="gate-mascot">' +
        Mascot.svg('cheer', 120) +
        '</div><h1>Политешик</h1><p class="gate-sub">Создай личный кабинет</p>' +
        '<p class="gate-text">Ты вошёл(ла). Теперь выбери свою фамилию из списка группы — её нельзя будет сменить.</p>' +
        '<div data-form="profile">' + Groups.selector(false) +
        field('Код группы', '<input class="input" name="group_code" autocomplete="off" value="' + U.esc(ui.registrationCode || Roles.storedCode()) + '">') +
        field(
          'Это я',
          '<select class="input" name="rid" data-change="rid-pick"><option value="">— выбери свою фамилию —</option>' +
            avail
              .map(
                r =>
                  '<option value="' +
                  r.id +
                  '"' +
                  (taken(r) || locked(r) ? ' disabled' : '') +
                  '>' +
                  U.esc(r.name) +
                  (taken(r) ? ' — занято' : r.awaitingEmail ? ' — староста, ожидается привязка почты' : r.id === ADMIN_RID && !Cloud.isAdmin ? ' — нужен секретный пароль' : '') +
                  '</option>'
              )
              .join('') +
            '</select>'
        ) +
        field(
          'Подгруппа (по списку группы)',
          '<select class="input" name="subgroup"><option value="">выбери</option><option value="1">1 подгруппа</option><option value="2">2 подгруппа</option></select>'
        ) +
        '<button class="btn primary big" data-action="save-form">Создать кабинет и войти</button></div>' +
        '<button class="btn ghost" style="margin-top:10px;width:100%" data-action="logout-now">Выйти из аккаунта</button>' +
        '<small class="gate-foot">Одну фамилию может занять только один аккаунт. Если выбрали не ту — напишите админу.</small></div>';
      return '';
    }
    const role = ui.loginRole || 'student',
      teacherMode = role === 'teacher',
      draft = ui.loginDraft || {};
    const roleBtn = (id, label) =>
      '<button class="' +
      (role === id ? 'on' : '') +
      '" data-action="login-role" data-role="' +
      id +
      '">' +
      label +
      '</button>';
    const intro = {
      student: 'Войдите или создайте аккаунт. Доступ откроется после одобрения старостой.',
      parent: 'Родитель видит успеваемость и пропуски своего ребёнка. Доступ откроется после одобрения старостой.',
      staff: 'Куратор или отделение: укажите ФИО и должность, староста назначит роль.',
      teacher: 'Выберите своё ФИО и зарегистрируйтесь. Доступ к кабинету подтверждает Админ Арина.',
      developer: 'Отдельный аккаунт команды приложения. Группа и код не нужны. Доступ выдаётся только на заранее закреплённую почту.'
    }[role];
    const codeField =
      role === 'student' || role === 'parent'
        ? Groups.selector(false) + '<label class="field"><span>Код группы (его выдаёт староста)</span><input class="input" name="group_code" autocomplete="off" placeholder="' + Groups.get(Groups.selected).number.replace('/', '-') + '-XXXXX" value="' +
          U.esc(draft.group_code || '') +
          '"></label>'
        : '';
    const extra =
      role === 'parent'
        ? '<label class="field"><span>Ваше ФИО</span><input class="input" name="person_name" placeholder="Иванова Мария Петровна" value="' +
          U.esc(draft.person_name || '') +
          '"></label>' + Groups.childSelector(draft.child_name || '')
        : role === 'staff'
          ? '<label class="field"><span>Ваше ФИО</span><input class="input" name="person_name" placeholder="Петрова Анна Сергеевна" value="' +
            U.esc(draft.person_name || '') +
            '"></label><label class="field"><span>Должность и группа</span><input class="input" name="person_note" placeholder="Куратор группы 3091" value="' +
            U.esc(draft.person_note || '') +
            '"></label>'
          : teacherMode
            ? Faculty.fields(draft.teacher_name || '')
            : '';
    const consentBox =
      '<label class="consent"><span class="consent-ico">' +
      ICONS.shield +
      '</span><input type="checkbox" name="consent" data-change="consent"' +
      (draft.consent ? ' checked' : '') +
      '><span>Я даю согласие на обработку моих персональных данных. <a href="#" data-action="consent-info">Подробнее</a></span></label>';
    g.innerHTML =
      '<div class="gate-card">' +
      '<div class="gate-mascot">' +
      Mascot.svg('wink', 110) +
      '</div>' +
      '<h1>Политешик</h1><div class="role-seg role-seg4">' +
      roleBtn('student', 'Студент') +
      roleBtn('parent', 'Родитель') +
      roleBtn('staff', 'Куратор / отделение') +
      roleBtn('teacher', 'Преподаватель') +
      roleBtn('developer', 'Разработчик') +
      '</div>' +
      '<p class="gate-text">' +
      intro +
      '</p>' +
      '<div data-form="login"><label class="field"><span>Эл. почта</span><input class="input" name="email" type="email" autocomplete="email" placeholder="you@mail.ru" value="' +
      U.esc(draft.email || '') +
      '"></label>' +
      '<label class="field"><span>Пароль</span><input class="input" name="password" type="password" autocomplete="current-password" placeholder="Введите пароль"></label>' +
      extra +
      codeField +
      consentBox +
      '<button class="btn primary big" data-action="login-do">Войти</button><button class="btn big" style="margin-top:8px" data-action="signup-do"' +
      (draft.consent ? '' : ' disabled') +
      '>Зарегистрироваться</button><button class="btn big" style="margin-top:8px" data-action="password-forgot">Забыли пароль?</button></div>' +
      '<div class="gate-or"><span>или</span></div><button class="btn big gh" data-action="oauth-github">' +
      GITHUB_MARK +
      ' Войти через GitHub</button><small class="gate-foot">Через GitHub: после входа выберите роль и введите код группы. Пароль хранится в Supabase в зашифрованном виде.</small></div>';
    const f = g.querySelector('input');
    if (f)
      setTimeout(() => {
        try {
          f.focus();
        } catch (error) {}
      }, 80);
    return '';
  },
  /**
   * Перерисовывает приложение: меню, текущий экран и бейджи.
   * @param {boolean} animate Нужна ли анимация (необязательно).
   */
  render(animate) {
    if(typeof ClubMusic!=='undefined')ClubMusic.check();
    if(App.softFrame){cancelAnimationFrame(App.softFrame);App.softFrame=null;}
    const gm = App.gateMode();
    if (gm) {
      const switcher = $('#group-switch'); if (switcher) switcher.innerHTML = '';
      App.renderGate(gm);
      return;
    }
    if (Cloud.platformContext?.active) return PlatformAdmin.render();
    if (Cloud.isSuperAdmin) {
      try {
        const target = window.sessionStorage.getItem('politeshik:open-group');
        if (target && target === Groups.current) {
          window.sessionStorage.removeItem('politeshik:open-group');
          const landing = window.sessionStorage.getItem('politeshik:open-group-tab');
          window.sessionStorage.removeItem('politeshik:open-group-tab');
          ui.tab = ['group','journal','chat','news','users','schedule'].includes(landing) ? landing : 'group'; ui.grpTab = 'students';
        }
      } catch (error) {}
    }
    document.body.classList.toggle('ro', !canEdit());
    document.body.classList.toggle('deputy', Deputies.canMark());
    document.body.classList.toggle('journal-editor', Deputies.canEditJournal());
    document.body.classList.toggle('journal-delegate', Deputies.canManageJournal());
    if (document.body.classList.contains('gated')) {
      document.body.classList.remove('gated');
      const g = $('#gate');
      g.hidden = true;
      g.innerHTML = '';
      g.dataset.mode = '';
      animate = true;
    }
    if (
      !Views[ui.tab] ||
      (ui.tab === 'group' && !Cloud.isAdmin) ||
      (ui.tab === 'groups' && !Cloud.isSuperAdmin) ||
      (ui.tab === 'requests' && !Cloud.isAdmin) ||
      (ui.tab === 'access' && !Roles.isOwner()) ||
      (ui.tab === 'users' && !Cloud.isAdmin && !Cloud.isDeveloper) ||
      (ui.tab === 'diagnostics' && !Cloud.isSuperAdmin) ||
      (ui.tab === 'stats' && !Cloud.isAdmin) ||
      (Cloud.isStaff && ui.tab !== 'more' && !Roles.allows(ui.tab)) ||
      (!Cloud.isStaff && Roles.staffOnly.indexOf(ui.tab) >= 0)
    )
      ui.tab = Cloud.isStaff ? Roles.home() : 'dashboard';
    const v = $('#view');
    const sameScreen = !animate && App.shown === ui.tab && !!v.firstChild;
    const html = App.renderView(() => Safe.html(
      'view:' + ui.tab,
      () =>
        Cloud.status === 'online' && !Cloud.ready && Date.now() - (Cloud.initAt || 0) < 4000
          ? Skeleton.forTab(ui.tab)
          : Views[ui.tab](),
      Safe.card(ui.tab)
    ));
    const fingerprint = App.fingerprint(html);
    if (!(sameScreen && fingerprint === App.shownKey)) {
      const snapshot = sameScreen ? App.scrollSnapshot(v) : null;
      const focused = sameScreen && document.activeElement && document.activeElement.matches('textarea[data-chat-draft]')
        ? {key: document.activeElement.dataset.chatDraft, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd} : null;
      if (sameScreen) v.style.minHeight = v.offsetHeight + 'px';
      v.innerHTML = html;
      v.querySelectorAll('textarea[data-chat-draft]').forEach(UI.resizeComposer);
      if (focused) {
        const input = Array.from(v.querySelectorAll('textarea[data-chat-draft]')).find(x => x.dataset.chatDraft === focused.key);
        if (input) { input.focus({preventScroll:true}); input.setSelectionRange(focused.start, focused.end); }
      }
      if (snapshot) App.scrollRestore(v, snapshot);
      v.style.minHeight = '';
    }
    App.shown = ui.tab;
    let groupSwitch = $('#group-switch');
    if (!groupSwitch) {
      groupSwitch = document.createElement('div'); groupSwitch.id = 'group-switch';
      document.querySelector('.content').insertBefore(groupSwitch, document.querySelector('.topbar').nextSibling);
    }
    groupSwitch.innerHTML = typeof Curator!=='undefined' && Curator.enabled() ? '<b>'+U.esc(Curator.context().name)+' · '+(Cloud.facultyContext?.active?'Преподаватель':'Куратор')+'</b><p class="hint">Закреплено групп: '+Curator.context().groups.length+'</p>' : Cloud.isSuperAdmin ? '<b>Админ Арина · Супер-админ</b>' + Groups.selector(true) : '<p class="hint" style="padding:0 20px">Группа ' + U.esc(Groups.get(Groups.current).number) + '</p>';
    App.shownKey = fingerprint;
    App.centerTab();
    if (animate) {
      v.classList.remove('rise');
      void v.offsetWidth;
      v.classList.add('rise');
      clearTimeout(App.riseTimer);
      App.riseTimer = setTimeout(() => v.classList.remove('rise'), 900);
    }
    const unread = chatUnread(),
      badge = n => (n ? '<span class="badge">' + n + '</span>' : '');
    $('#nav-side').innerHTML = Groups.navigation(false) + navItems()
      .map(
        t =>
          '<button class="nav-btn' +
          (ui.tab === t.id ? ' on' : '') +
          '" data-action="nav" data-tab="' +
          t.id +
          '">' + (MenuPrefs.iconsVisible()?'<span class="ico">'+t.ico+'</span>':'') +
          t.label +
          (MenuPrefs.pinned(t.id) ? '<span class="nav-pin" aria-label="Закреплено">📌</span>' : '') +
          (t.id === 'chat'
            ? badge(unread)
            : t.id === 'news'
              ? badge(News.unread())
              : t.id === 'requests'
                ? badge((Cloud.pendingCount||0)+(typeof HomeworkProposals!=='undefined'?HomeworkProposals.pending():0))
                : '') +
          '</button>'
      )
      .join('') + MenuPrefs.button();
    $('#nav-bottom').innerHTML = bottomNav()
      .map(id => {
        const t =
            id === 'more'
              ? {
                  id: 'more',
                  ico: '☰',
                  short: 'Ещё'
                }
              : NAV_ALL.find(x => x.id === id),
          on =
            id === 'more' ? ui.tab === 'more' || !bottomNav().includes(ui.tab) : ui.tab === id;
        return (
          '<button class="nav-btn' +
          (on ? ' on' : '') +
          '" data-action="nav" data-tab="' +
          t.id +
          '">' + (MenuPrefs.iconsVisible()?'<span class="ico">'+t.ico+'</span>':'') +
          t.short +
          (id === 'chat' ? badge(unread) : '') +
          '</button>'
        );
      })
      .join('');
    $('#side-date').textContent = U.fmtLong(new Date());
    QuickAdd.sync();
    const mo = Mascot.current(),
      bm = $('#brand-mascot'),
      tm = $('#top-mascot');
    if (bm && bm.dataset.m !== mo + Mascot.signature()) {
      bm.dataset.m = mo + Mascot.signature();
      bm.innerHTML = Mascot.svg(mo, 44);
    }
    if (tm && tm.dataset.m !== mo + Mascot.signature()) {
      tm.dataset.m = mo + Mascot.signature();
      tm.innerHTML = Mascot.svg(mo, 26);
    }
    if (ui.tab === 'chat') {
      const bx = $('#chat-box');
      if (bx) bx.scrollTop = bx.scrollHeight;
    }
  },
  /**
   * Переиспользует расчёты расписания только во время одной синхронной отрисовки.
   */
  renderView(build) {
    const previousWeeks=Weeks.renderCache,previousSource=ScheduleSync.renderCache;
    Weeks.renderCache=new Map();ScheduleSync.renderCache={};
    try{return build();}finally{Weeks.renderCache=previousWeeks;ScheduleSync.renderCache=previousSource;}
  },
  fingerprint(html) {
    return html.replace(/animation-duration:[\d.]+s;animation-delay:[\d.]+s/g, '').replace(/mc\d+/g, 'mc');
  },
  /**
   * Запоминает положение прокрутки страницы и внутренних блоков перед перерисовкой.
   * @param {HTMLElement} root Корень экрана.
   * @returns {Object} Объект.
   */
  scrollSnapshot(root) {
    const spots = [];
    root.querySelectorAll('*').forEach(el => {
      if (!el.scrollLeft && !el.scrollTop) return;
      const same = Array.prototype.filter.call(root.querySelectorAll('*'), x => x.className === el.className);
      spots.push({
        cls: el.className,
        nth: same.indexOf(el),
        left: el.scrollLeft,
        top: el.scrollTop
      });
    });
    return {
      x: window.scrollX,
      y: window.scrollY,
      spots
    };
  },
  /**
   * Возвращает прокрутку на прежнее место после перерисовки.
   * @param {HTMLElement} root Корень экрана.
   * @param {Object} snapshot Сохранённое положение.
   */
  scrollRestore(root, snapshot) {
    if (Math.abs(window.scrollY - snapshot.y) > 1 || Math.abs(window.scrollX - snapshot.x) > 1)
      window.scrollTo(snapshot.x, snapshot.y);
    snapshot.spots.forEach(spot => {
      const same = Array.prototype.filter.call(root.querySelectorAll('*'), x => x.className === spot.cls),
        el = same[spot.nth];
      if (el) {
        el.scrollLeft = spot.left;
        el.scrollTop = spot.top;
      }
    });
  },
  /**
   * Прокручивает полосу вкладок так, чтобы активная была по центру, не трогая саму страницу.
   */
  centerTab() {
    const tab = $('.tab.on'),
      bar = tab ? tab.parentElement : null;
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    const delta =
      tab.getBoundingClientRect().left - bar.getBoundingClientRect().left - (bar.clientWidth - tab.offsetWidth) / 2;
    if (Math.abs(delta) > 4) bar.scrollLeft += delta;
  },
  /**
   * Раз в несколько секунд проверяет, одобрили ли заявку.
   */
  watchPending() {
    clearInterval(App.pendingTimer);
    App.pendingTimer = setInterval(async () => {
      const waiting = () => ['pending', 'rejected', 'banned', 'unknown'].indexOf(Cloud.role) >= 0,
        before = Cloud.role;
      if (!waiting()) {
        clearInterval(App.pendingTimer);
        return;
      }
      await Cloud.refreshMember();
      if (!waiting()) {
        clearInterval(App.pendingTimer);
        await Cloud.init();
        App.render(true);
      } else if (Cloud.role !== before) App.render(true);
    }, 8000);
  },
  /**
   * Перерисовывает экран, если пользователь сейчас не вводит текст и не открыто окно.
   */
  renderSoft() {
    if(App.softFrame)return;
    App.softFrame=requestAnimationFrame(()=>{
      App.softFrame=null;
      if ($('#modal-root').firstChild || $('#confirm-root').firstChild) return;
      if(typeof Club!=='undefined' && ui.tab==='club' && (Club.drag || Club.walking || Club.moving || Date.now()<(Club.ignorePollUntil||0)))return;
      const a=document.activeElement;
      if(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))return;
      App.render();
    });
  },

  /**
   * Запускает приложение: загружает данные, подключает облако и таймеры.
   */
  init() {
    if(typeof AuthRecovery!=='undefined')AuthRecovery.boot();
    Store.load();
    ScheduleSync.init();
    UI.applyTheme();
    App.render(true);
    Cloud.init()
      .catch(error => Safe.report('init', error))
      .then(() => {
        if (Cloud.platformContext?.active) { PlatformAdmin.start(); App.render(true); return; }
        Safe.run('mascot', () => Mascot.syncFromProfile());
        Safe.run('requests', () => Cloud.loadRequests(true));
        Safe.run('curator-chats', () => CuratorChats.refresh());
        Safe.run('homework-proposals',()=>HomeworkProposals.load());
        Safe.run('staff-docs', () => Cloud.loadStaffDocs());
        Safe.run('focus', () => Focus.restore());
        Safe.run('solutions', () => Cloud.refreshSolutions());
        Safe.run('theme', () => UI.applyTheme());
        Safe.run('announce', () => Themes.announce());
        Safe.run('chat', () => Chat.tick());
        Safe.run('profile', () => Profile.push());
        Safe.run('achievements', () => Ach.check());
        Safe.run('messages', () => Dm.start());
        Safe.run('presence', () => Presence.start());
        Safe.run('social', () => Social.start());
        Safe.run('news', () => News.start());
        App.render(true);
        Safe.selfCheck();
      });
    setTimeout(() => App.renderSoft(), 4300);
    setInterval(() => {
      if ($('#modal-root').firstChild || $('#confirm-root').firstChild) return;
      const ch = Safe.run('chat.tick', () => Chat.tick());
      if (ch || ui.tab === 'dashboard') App.renderSoft();
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Chat.tick()) App.renderSoft();
    });
    const setNet = () => {
      const b = $('#net-badge');
      if (b) b.hidden = navigator.onLine !== false;
    };
    window.addEventListener('offline', setNet);
    window.addEventListener('online', () => {
      setNet();
      if (Cloud.status === 'online') {
        Cloud.pushAtt();
        Cloud.pushChat();
        Cloud.pushProfile();
      }
      toast('Синхронизировано ✓');
    });
    setNet();
    ['pointerdown', 'keydown'].forEach(ev =>
      document.addEventListener(
        ev,
        () => {
          Reminders.lastTouch = Date.now();
        },
        {
          passive: true
        }
      )
    );
    setInterval(() => {
      Safe.run('reminders', () => Reminders.tick());
      Safe.run('achievements', () => Ach.check());
      Safe.run('rating', () => Rating.compute());
    }, 30000);
    setTimeout(() => {
      Reminders.tick();
      Ach.check();
    }, 1500);
    const roStyle = document.createElement('style');
    roStyle.textContent =
      [...RO_ACTIONS]
        .filter(a => ['times', 'cell-add', 'cell-edit', 'pair-add', 'pair-del'].indexOf(a) < 0)
        .map(a => 'body.ro' +
          (['att-edit', 'att-day-full'].includes(a) ? ':not(.journal-editor)' : '') +
          (a === 'news-add' ? ':not(.deputy)' : '') +
          (['gs-open', 'gs-send', 'gs-dry'].includes(a) ? ':not(.journal-delegate)' : '') +
          ' [data-action="' + a + '"]')
        .join(',') + '{display:none!important}';
    document.head.appendChild(roStyle);
  }
};
window.StudyPlanner = {
  Store,
  Md,
  U,
  Fm,
  Content,
  Cloud,
  Chat,
  Att,
  Mascot,
  ui,
  Changes,
  Notifier,
  Reminders,
  canEdit,
  Themes,
  THEMES,
  Ach,
  ACH,
  Rating,
  Profile,
  FAQ_DEFAULT,
  faqItems
};
App.init();
