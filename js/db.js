'use strict';

const Cloud = (() => {
  const C = {
    status: 'pending',
    loaded: false,
    claims: {},
    claimsLoaded: false,
    changes: [],
    changesLoaded: false,
    ratings: null,
    faq: null,
    extraSig: '',
    uid: null,
    me: null,
    isAdmin: false,
    db: null,
    dl: null,
    profile: null,
    cfg: null,
    cfgSig: '',
    gworks: [],
    chatLoaded: false,
    my: {
      certs: [],
      files: []
    },
    adm: {
      profiles: {},
      att: {},
      certs: {},
      chat: {}
    },
    err: '',
    pending: 0,
    admReady: false,
    attLoaded: false,
    certsLoaded: false
  };
  /**
   * Создаёт глубокую копию данных.
   * @param {*} o Данные.
   * @returns {*} копия.
   */
  const clone = o => JSON.parse(JSON.stringify(o));
  /**
   * Создаёт доступ к одному документу таблицы docs.
   * @param {string} path Путь документа.
   * @returns {Object} методы get, set, delete, acquire.
   */
  function docAPI(path) {
    const tenant = C.tenantId || 'group_1';
    return {
      async get() {
        const {data, error} = await supa.from('docs').select('data').eq('tenant_id', tenant).eq('path', path).maybeSingle();
        if (error) throw error;
        return {
          exists: !!data,
          data: () => (data ? data.data : null)
        };
      },
      async set(obj) {
        const {error} = await supa.from('docs').upsert({
          tenant_id: tenant,
          path,
          data: obj,
          updated: new Date().toISOString()
        }, {onConflict: 'tenant_id,path'});
        if (error) throw error;
      },
      async delete() {
        const {error} = await supa.from('docs').delete().eq('tenant_id', tenant).eq('path', path);
        if (error) throw error;
      },
      collection(name) {
        return colAPI(path + '/' + name);
      },
      async acquire({holder}) {
        const {error} = await supa.from('docs').insert({
          tenant_id: tenant,
          path,
          data: {
            uid: holder,
            at: new Date().toISOString()
          },
          updated: new Date().toISOString()
        });
        if (error && error.code === '23505') {
          const {data} = await supa.from('docs').select('data').eq('tenant_id', tenant).eq('path', path).maybeSingle();
          if (data && data.data && data.data.uid === holder)
            return {
              acquired: true
            };
          return {
            acquired: false
          };
        }
        if (error)
          return {
            acquired: false,
            error
          };
        return {
          acquired: true
        };
      },
      onSnapshot(cb, errCb) {
        let inFlight=false,active=true,lastSignature;
        const run = async () => {
          if(!active||inFlight||typeof document!=='undefined'&&document.hidden&&lastSignature!==undefined)return;
          inFlight=true;
          try {
            const {data, error} = await supa.from('docs').select('data').eq('tenant_id', tenant).eq('path', path).maybeSingle();
            if (error) throw error;
            const signature=JSON.stringify(data);if(!active||signature===lastSignature)return;lastSignature=signature;
            cb({
              exists: !!data,
              data: () => (data ? data.data : null)
            });
          } catch (error) {
            if (active&&errCb) errCb(error);
          } finally {inFlight=false;}
        };
        run();
        const id = setInterval(run, 20000);
        return {
          unsubscribe: () => {active=false;clearInterval(id);}
        };
      }
    };
  }
  /**
   * Создаёт доступ к группе документов по префиксу пути.
   * @param {string} prefix Префикс пути.
   * @returns {Object} метод onSnapshot.
   */
  function colAPI(prefix) {
    const p = prefix + '/';
    const tenant = C.tenantId || 'group_1';
    return {
      doc(id) {
        return docAPI(p + id);
      },
      onSnapshot(cb, errCb) {
        let inFlight=false,active=true,lastSignature;
        const run = async () => {
          if(!active||inFlight||typeof document!=='undefined'&&document.hidden&&lastSignature!==undefined)return;
          inFlight=true;
          try {
            const {data, error} = await supa
              .from('docs')
              .select('path,data')
              .eq('tenant_id', tenant)
              .like('path', p + '%')
              .not('path', 'like', p + '%/%');
            if (error) throw error;
            if(!active)return;
            const signature=JSON.stringify(data);if(signature===lastSignature)return;lastSignature=signature;
            const direct = (data || []).filter(r => r.path.slice(p.length).indexOf('/') === -1);
            cb({
              docs: direct.map(r => ({
                id: r.path.slice(p.length),
                data: () => r.data
              }))
            });
          } catch (error) {
            if (active&&errCb) errCb(error);
          } finally {inFlight=false;}
        };
        run();
        const id = setInterval(run, 20000);
        return {
          unsubscribe: () => {active=false;clearInterval(id);}
        };
      }
    };
  }
  const DB = {
    /**
     * Возвращает доступ к документу по пути.
     * @param {string} p Путь документа.
     * @returns {Object} Объект.
     */
    doc: p => docAPI(p),
    /**
     * Возвращает доступ к группе документов.
     * @param {string} n Префикс пути.
     * @returns {Object} Объект.
     */
    collection: n => colAPI(n)
  };
  C.db = DB;
  C.adminUids = new Set();
  C.dl = {
    async save({filename, data}) {
      const blob = new Blob([data]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
  /**
   * Считает подпись расписания, которое сейчас лежит в этом устройстве.
   * @returns {string} Строка.
   */
  function localCfgSig() {
    const state = Store.s;
    return JSON.stringify([
      state.schedule,
      state.settings.pairs,
      state.settings.numeratorAnchor,
      state.subjects.map(x => ({
        id: x.id,
        name: x.name,
        short: x.short,
        color: x.color
      })),
      state.weeks
    ]);
  }
  /**
   * Решает, что делать админу при расхождении данных устройства и облака.
   * @param {string} baseKey Ключ, где хранится подпись последней сверки.
   * @param {string} cloudSig Подпись данных в облаке.
   * @param {string} localSig Подпись данных на этом устройстве.
   * @param {string} cloudUpdated Время обновления данных в облаке, ISO.
   * @returns {string} same, take (взять облако) или keep (отправить своё).
   */
  function adminDecide(baseKey, cloudSig, localSig, cloudUpdated) {
    const meta = Store.s.meta,
      base = meta[baseKey];
    if (cloudSig === localSig) {
      meta[baseKey] = cloudSig;
      return 'same';
    }
    if (base === undefined) return meta.localEditAt && meta.localEditAt > (cloudUpdated || '') ? 'keep' : 'take';
    if (localSig === base) return 'take';
    if (cloudSig === base) return 'keep';
    return 'take';
  }
  /**
   * Сверяет общий контент админа (ДЗ, предметы, конспекты, карточки) с облаком.
   * @param {Object} x Общий контент из облака.
   * @param {string} cloudSig Подпись контента в облаке.
   */
  function syncAdminExtra(x, cloudSig) {
    const act = adminDecide('extraBase', cloudSig, C.extraSigOf(C.buildExtra()), x.updated);
    C.syncedExtra = true;
    if (act === 'take') {
      applyExtra(x);
      Store.s.meta.extraBase = cloudSig;
      Store.save();
      App.renderSoft();
    } else if (act === 'keep') C.pushExtra();
    else Store.save();
  }
  /**
   * Применяет к приложению общее расписание группы.
   * @param {Object} cfg Расписание группы.
   */
  function applyConfig(cfg) {
    const state = Store.s;
    ScheduleSync.cleanCatalog(state);
    if (C.isAdmin) {
      const cloudSig = JSON.stringify([cfg.schedule, cfg.pairs, cfg.anchor, cfg.subjects, cfg.weeks || {}]),
        act = adminDecide('cfgBase', cloudSig, localCfgSig(), cfg.updated);
      C.syncedCfg = true;
      C.cfgSig = cloudSig;
      if (act === 'keep') {
        C.pushConfig();
      }
      if (act !== 'take') return;
      state.schedule = (cfg.schedule || []).map(l =>
        Object.assign(
          {
            start: '',
            end: '',
            who: '',
            room: '',
            subgroup: ''
          },
          l
        )
      );
      state.weeks = cfg.weeks && typeof cfg.weeks === 'object' ? cfg.weeks : {};
      if (Array.isArray(cfg.pairs) && cfg.pairs.length)
        state.settings.pairs = cfg.pairs.map(p => ({
          start: p.start || '',
          end: p.end || ''
        }));
      if (cfg.anchor) state.settings.numeratorAnchor = cfg.anchor;
      (cfg.subjects || []).forEach(x => {
        const have = state.subjects.find(y => y.id === x.id);
        if (have)
          Object.assign(have, {
            name: x.name,
            short: x.short,
            color: x.color
          });
        else
          state.subjects.push(
            Object.assign(
              {
                links: [],
                hasFormulas: false,
                formulas: []
              },
              x
            )
          );
      });
      state.meta.cfgBase = cloudSig;
      Store.save();
      App.renderSoft();
      return;
    }
    state.schedule = (cfg.schedule || []).map(l =>
      Object.assign(
        {
          start: '',
          end: '',
          who: '',
          room: '',
          subgroup: ''
        },
        l
      )
    );
    state.weeks = cfg.weeks && typeof cfg.weeks === 'object' ? cfg.weeks : {};
    if (Array.isArray(cfg.pairs) && cfg.pairs.length)
      state.settings.pairs = cfg.pairs.map(p => ({
        start: p.start || '',
        end: p.end || ''
      }));
    if (cfg.anchor) state.settings.numeratorAnchor = cfg.anchor;
    (cfg.subjects || []).forEach(x => {
      if (!state.subjects.some(y => y.id === x.id))
        state.subjects.push(
          Object.assign(
            {
              links: [],
              hasFormulas: false,
              formulas: []
            },
            x
          )
        );
    });
    Store.save();
  }
  /**
   * Применяет к студенту общий контент админа: ДЗ, предметы, конспекты, карточки.
   * @param {Object} x Общий контент админа.
   */
  function applyExtra(x) {
    const state = Store.s;
    if (Array.isArray(x.teachers)) state.teachers = x.teachers;
    if (Array.isArray(x.subjects))
      state.subjects = x.subjects.map(sb =>
        Object.assign(
          {
            links: [],
            hasFormulas: false,
            formulas: []
          },
          sb
        )
      );
    if (Array.isArray(x.homework)) state.homework = x.homework.map(h => Object.assign({}, h));
    if (Array.isArray(x.notes))
      state.notes = state.notes.filter(n => String(n.id).indexOf('sd_') === 0 || !n.subjectId).concat(x.notes);
    if (Array.isArray(x.cards)) {
      const known = {};
      state.cards.forEach(c => {
        if (c.known) known[c.id] = true;
      });
      state.cards = state.cards
        .filter(c => String(c.id).indexOf('sd_') === 0)
        .concat(
          x.cards.map(c =>
            Object.assign(
              {
                known: !!known[c.id]
              },
              c,
              {
                known: !!known[c.id]
              }
            )
          )
        );
    }
    ScheduleSync.populateCatalog();
    Store.save();
  }
  /**
   * Сливает чат Политешика из облака с локальным: сообщения не теряются, отметки «сделано» объединяются.
   * @param {Object} local Локальный чат.
   * @param {Object} cloud Чат из облака.
   * @returns {Object} объединённый чат.
   */
  function mergeChat(local, cloud) {
    const byId = {};
    (cloud.msgs || []).forEach(m => {
      byId[m.id] = m;
    });
    (local.msgs || []).forEach(m => {
      byId[m.id] = byId[m.id]
        ? Object.assign({}, m, byId[m.id], {
            done: !!(m.done || byId[m.id].done)
          })
        : m;
    });
    const msgs = Object.keys(byId)
      .map(id => byId[id])
      .sort((a, b) => String(a.t).localeCompare(String(b.t)));
    return Object.assign({}, local, cloud, {
      msgs,
      answers: Object.assign({}, cloud.answers, local.answers),
      asked: Object.assign({}, cloud.asked, local.asked),
      follow: Object.assign({}, cloud.follow, local.follow),
      flags: Object.assign({}, cloud.flags, local.flags),
      reqs: cloud.reqs && cloud.reqs.length >= (local.reqs || []).length ? cloud.reqs : local.reqs || []
    });
  }
  /**
   * Подписывается на свои данные студента.
   */
  function watchOwn() {
    DB.doc('attendance/' + C.uid).onSnapshot(snap => {
      if (snap.exists) {
        const cloud = clone(snap.data().marks || {}),
          local = Store.s.attendance.marks;
        if (Store.s.meta.pendingAtt) {
          const same = Object.keys(local).every(k => cloud[k] === local[k]);
          Store.s.attendance.marks = Object.assign({}, cloud, local);
          if (same) Store.s.meta.pendingAtt = false;
          else C.pushAtt();
        } else Store.s.attendance.marks = cloud;
        Store.save();
      } else if (Object.keys(Store.s.attendance.marks).length) C.pushAtt();
      C.attLoaded = true;
      App.renderSoft();
    });
    DB.doc('certs/' + C.uid).onSnapshot(snap => {
      C.my.certs = snap.exists ? clone(snap.data().items || []) : [];
      C.certsLoaded = true;
      App.renderSoft();
    });
    DB.doc('chat/' + C.uid).onSnapshot(snap => {
      if (snap.exists) {
        const cloudChat = clone(snap.data()),
          merged = mergeChat(Store.s.chat, cloudChat);
        Store.s.chat = Object.assign(Chat.blank(), merged, {
          readAt: Store.s.chat.readAt || ''
        });
        Store.save();
        if (merged.msgs.length > (cloudChat.msgs || []).length) C.pushChat();
      } else if (!snap.exists && Store.s.chat.msgs.length) C.pushChat();
      C.chatLoaded = true;
      App.renderSoft();
    });
    DB.doc('data/users/' + C.uid + '/cab').onSnapshot(snap => {
      C.my.files = snap.exists ? clone(snap.data().files || []) : [];
      App.renderSoft();
    });
  }
  /**
   * Подписывается на общие данные группы.
   */
  function watchGroup() {
    DB.doc('group/config').onSnapshot(snap => {
      const first = !C.ready;
      C.ready = true;
      C.cfg = snap.exists ? clone(snap.data()) : null;
      if (C.cfg) applyConfig(C.cfg);
      else if (C.isAdmin) {
        C.syncedCfg = true;
        C.pushConfig(true);
      }
      if (first) App.renderSoft();
    });
    DB.doc('group/works').onSnapshot(snap => {
      C.gworks = snap.exists ? clone(snap.data().items || []) : [];
      App.renderSoft();
    });
    DB.doc('group/extra').onSnapshot(snap => {
      if (snap.exists) {
        const x = clone(snap.data()),
          cloudSig = C.extraSigOf(x);
        C.extraSig = cloudSig;
        if (C.isAdmin) syncAdminExtra(x, cloudSig);
        else applyExtra(x);
      } else if (C.isAdmin) {
        C.syncedExtra = true;
        C.pushExtra(true);
      }
    });
    DB.doc('group/changes').onSnapshot(snap => {
      C.changes = snap.exists ? clone(snap.data().items || []) : [];
      if (window.Notice) Notice.changes();
      C.changesLoaded = true;
    });
    DB.doc('group/ratings').onSnapshot(snap => {
      C.ratings = snap.exists ? clone(snap.data()) : null;
      if (window.Notice) Notice.ratings();
    });
    DB.doc('group/faq').onSnapshot(snap => {
      C.faq = snap.exists ? clone(snap.data().items || null) : null;
    });
  }
  /**
   * Подгружает студентов, отметки и справки для преподавателя или куратора раз в 30 секунд.
   * @param {string} kind Teacher или curator.
   */
  function watchStaff(kind) {
    /**
     * Загружает студентов и справки (только даты) для журнала преподавателя.
     */
    const refresh = async () => {
      try {
        const timed = request =>
          Promise.race([
            request,
            new Promise((resolve, reject) => setTimeout(() => reject(new Error('timeout')), 9000))
          ]);
        const [st, ce] = await Promise.all([timed(supa.rpc(kind + '_students')), timed(supa.rpc(kind + '_certs'))]);
        const profiles = {},
          certs = {};
        (st.data || []).forEach(r => {
          profiles[r.uid] = {
            name: r.name,
            rid: r.rid,
            subgroup: (ROSTER_BY_ID[r.rid] || {}).sub || r.subgroup || ''
          };
        });
        (ce.data || []).forEach(r => {
          (certs[r.uid] = certs[r.uid] || {
            items: []
          }).items.push({
            id: r.uid + r.date_from,
            kind: 'Справка',
            from: r.date_from,
            to: r.date_to,
            pairs: Array.isArray(r.pairs) ? r.pairs : undefined,
            confirmed: r.confirmed
          });
        });
        C.adm.profiles = profiles;
        C.adm.certs = certs;
      } catch (error) {}
      C.admReady = true;
      App.renderSoft();
    };
    DB.collection('attendance').onSnapshot(
      snap => {
        const m = {};
        snap.docs.forEach(x => {
          m[x.id] = clone(x.data());
        });
        C.adm.att = m;
        App.renderSoft();
      },
      () => {}
    );
    refresh();
    if (!C.teacherTimer) C.teacherTimer = setInterval(refresh, 30000);
  }
  /**
   * Подписывается на данные всех студентов (только админ).
   */
  function watchAdmin() {
    const loaded = {};
    [
      ['profiles', 'profiles'],
      ['attendance', 'att'],
      ['certs', 'certs'],
      ['chat', 'chat']
    ].forEach(([col, key]) => {
      const done = () => {
        loaded[key] = true;
        C.admReady = Object.keys(loaded).length === 4;
      };
      DB.collection(col).onSnapshot(
        snap => {
          const m = {};
          snap.docs.forEach(x => {
            m[x.id] = clone(x.data());
          });
          C.adm[key] = m;
          if (key === 'chat' && window.Notice) Notice.requests();
          done();
          App.renderSoft();
        },
        () => {
          done();
        }
      );
    });
  }
  /**
   * Перечитывает занятые фамилии из облака.
   * @returns {Promise<boolean>} true, если получилось.
   */
  C.loadClaims = async () => {
    try {
      const {data, error} = await supa.from('docs').select('path,data').like('path', 'claims/%').not('path', 'like', 'claims/%/%');
      if (error) return false;
      const m = {};
      (data || []).forEach(r => {
        m[r.path.slice(7)] = (r.data || {}).uid || '';
      });
      C.claims = m;
      App.renderSoft();
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Следит за занятыми фамилиями.
   */
  function watchClaims() {
    DB.collection('claims').onSnapshot(snap => {
      const m = {};
      snap.docs.forEach(x => {
        m[x.id] = (x.data() || {}).uid || '';
      });
      C.claims = m;
      C.claimsLoaded = true;
      App.renderSoft();
    });
  }
  /**
   * Подключается к облаку: проверяет сессию, права админа и запускает подписки.
   */
  C.init = async function () {
    try {
      C.initAt = C.initAt || Date.now();
      if (!supa) {
        C.status = 'offline';
        C.err = 'no-supabase-lib';
        return;
      }
      const {
        data: {session}
      } = await supa.auth.getSession();
      if (!session) {
        C.status = 'offline';
        C.err = 'not-logged';
        return;
      }
      C.uid = session.user.id;
      const platformResult = await supa.rpc('platform_context');
      if (platformResult.error) throw new Error(platformResult.error.message);
      C.platformContext = platformResult.data?.active === true ? platformResult.data : null;
      if (C.platformContext) {
        C.status='online'; C.profile=C.platformContext.profile; C.tenantId=null; C.homeTenant=null;
        C.member=null; C.memberKnown=true; C.role='platform_developer'; C.realRole=C.role;
        C.isAdmin=false; C.realAdmin=false; C.isSuperAdmin=false; C.isTeacher=false; C.realTeacher=false;
        C.isCurator=false; C.isDeputy=false; C.isStaff=false; C.isParent=false; C.isDepartment=false; C.isDeveloper=true;
        C.provider=C.providerOf(session); C.oauthEmail=session.user.email||''; C.meta=session.user.user_metadata||{};
        C.ready=true; C.loaded=true; C.admReady=false; C.adm={profiles:{},att:{},certs:{},chat:{}};
        PlatformAdmin.activate(); PlatformAdmin.start(); return;
      }
      const {data: curatorContext, error: curatorError} = await supa.rpc('activate_bound_curator');
      if(curatorError)throw new Error(curatorError.message);
      C.curatorContext=curatorContext?.matched && curatorContext.active?curatorContext:null;
      const [facultyResult,groupResult]=await Promise.all([supa.rpc('faculty_context'),supa.rpc('group_context')]);
      const {data:facultyContext,error:facultyError}=facultyResult;
      if(facultyError)throw new Error(facultyError.message);
      C.facultyRequest=facultyContext?.matched?facultyContext:null;
      C.facultyContext=facultyContext?.active?facultyContext:null;
      const {data:context,error:contextError}=groupResult;
      if (contextError || !context) throw new Error('Не удалось проверить группу и права аккаунта');
      C.tenantId = context.tenant_id;
      C.homeTenant = context.home_tenant;
      C.isSuperAdmin = context.is_super_admin === true;
      C.isDeveloper = context.is_developer === true;
      Groups.activate(context);
      C.provider = C.providerOf(session);
      C.oauthEmail = (session.user && session.user.email) || '';
      C.me = {
        id: session.user.id,
        name: session.user.email || 'user',
        isOwner: context.is_admin === true
      };
      C.meta = (session.user && session.user.user_metadata) || {};
      const [teacherResult,memberResult,ps]=await Promise.all([
        Promise.resolve(supa.from('teachers').select('uid').eq('uid',C.uid).maybeSingle()).catch(()=>({data:null})),
        Promise.resolve(supa.from('members').select('*').eq('uid',C.uid).maybeSingle()).catch(()=>({data:null,error:true})),
        C.isSuperAdmin?Promise.resolve({exists:!!context.profile,data:()=>context.profile}):DB.doc('profiles/'+C.uid).get()
      ]);
      C.isTeacher=!!teacherResult.data;C.realTeacher=C.isTeacher;
      C.memberKnown=!memberResult.error;C.member=C.memberKnown?memberResult.data:null;
      C.me.isOwner = context.is_admin === true;
      C.isAdmin = !!C.me.isOwner;
      C.realAdmin = C.isAdmin;
      C.status = 'online';
      C.adminUids = new Set(C.isAdmin ? [C.uid] : []);
      watchClaims();
      C.profile = C.isSuperAdmin ? clone(context.profile || {}) : ps.exists ? clone(ps.data()) : null;
      if (C.realTeacher && !C.profile) {
        C.profile = {
          role: 'teacher',
          name: 'Преподаватель',
          joined: new Date().toISOString()
        };
        if (!(C.isSuperAdmin && C.tenantId !== C.homeTenant)) await DB.doc('profiles/' + C.uid)
          .set(C.profile)
          .catch(() => {});
      }
      if (C.memberKnown && !C.member && C.profile && C.profile.rid && C.profile.role !== 'parent' && C.meta.signup_role !== 'parent' && !C.realAdmin && !C.realTeacher) {
        await C.requestAccess('student', C.profile.name || '', '', '', Roles.storedCode());
      }
      C.applyRole();
      await Deputies.refresh();
      if(C.profile)await C.loadSubgroups(false);
      if (C.hasCabinet() && C.profile) {
        if (C.profile.theme && THEME_IDS.indexOf(C.profile.theme) >= 0 && Store.s.settings.theme !== C.profile.theme) {
          Store.s.settings.theme = C.profile.theme;
        }
        if(Profile.visiting())Store.s.settings.subgroup='';
        else {Store.s.settings.subgroup = (ROSTER_BY_ID[C.profile.rid] || {}).sub || C.profile.subgroup || '';C.profile.subgroup = Store.s.settings.subgroup;}
        Store.s.settings.displayName = C.profile.name || '';
        C.profile.seen = new Date().toISOString();
        if (!(C.isSuperAdmin && C.tenantId !== C.homeTenant)) await DB.doc('profiles/' + C.uid)
          .set(C.profile)
          .catch(() => {});
      }
      if (!(C.isSuperAdmin && C.tenantId !== C.homeTenant)) watchOwn();
      watchGroup();
      if (C.realAdmin || C.isDeveloper) {
        const members = await supa.from('members').select('uid,role,status,requested_role').eq('tenant_id',C.tenantId);
        if (!members.error) (members.data || []).forEach(m => { C.memberMap[m.uid] = m; });
        watchAdmin();
      }
      if (C.realTeacher && !C.facultyContext?.active) watchStaff('teacher');
      else if (C.realRole === 'curator' && !C.curatorContext) watchStaff('curator');
      if (C.realRole === 'parent' || C.realAdmin) {
        C.loadChild();
        clearInterval(C.childTimer);
        C.childTimer = setInterval(C.loadChild, 30000);
      }
      Safe.run('mascot', () => Mascot.syncFromProfile());
      Safe.run('consent', () => C.syncConsent());
      Safe.run('subgroups', () => C.loadSubgroups());
      Safe.run('avatars', () => {
        Avatars.load().then(() => Avatars.publish());
        Avatars.start();
      });
      clearInterval(C.statusTimer);
      C.statusTimer = setInterval(async () => {
        const closed = ['pending', 'rejected', 'banned', 'unknown', 'nocode'];
        if (C.status !== 'online' || C.realAdmin || closed.indexOf(C.role) >= 0) return;
        const before = C.role;
        await C.refreshMember();
        if (C.role !== before && closed.indexOf(C.role) >= 0) App.render(true);
      }, 10000);
      clearTimeout(C.readyTimer);
      C.readyTimer = setTimeout(() => {
        if (!C.ready) {
          C.ready = true;
          App.renderSoft();
        }
      }, 3500);
    } catch (error) {
      C.status = 'offline';
      C.err = String((error && error.message) || error);
    }
    C.loaded = true;
  };
  /**
   * Записывает документ в облако.
   * @param {string} path Путь документа.
   * @param {Function} build Функция, возвращающая данные документа.
   */
  C.put = (path, build) => {
    Promise.resolve()
      .then(() => build())
      .then(
        obj => writeDoc(path, obj),
        () => {}
      );
  };
  /**
   * Записывает документ в таблицу docs и запоминает ошибку.
   * @param {string} path Путь документа.
   * @param {Object} obj Данные документа.
   * @returns {Promise} Результат выполнения.
   */
  const writeDoc = async (path, obj) => {
    if (C.platformContext?.active) return {ok:false,error:'Изменения доступны через панель разработчика'};
    try {
      await DB.doc(path).set(obj);
      return {
        ok: true
      };
    } catch (first) {
      try {
        if (supa && supa.auth && supa.auth.refreshSession) await supa.auth.refreshSession();
        await DB.doc(path).set(obj);
        return {
          ok: true
        };
      } catch (error) {
        C.err = String((error && error.message) || error);
        C.writeFailed(path);
        return {
          ok: false,
          error: C.err
        };
      }
    }
  };
  /**
   * Один раз в несколько секунд сообщает, что запись в облако не удалась.
   * @param {string} path Путь документа в таблице docs.
   */
  C.writeFailed = path => {
    if (Date.now() - (C.lastWriteToast || 0) < 8000) return;
    C.lastWriteToast = Date.now();
    toast(
      'Не удалось сохранить в облаке (' +
        path.split('/')[0] +
        '). Проверьте интернет; если не помогает, выйдите и войдите заново.'
    );
  };
  /**
   * Отправляет свои отметки в облако с учётом правок админа.
   */
  C.pushAtt = async () => {
    if (C.tenantId !== 'group_1' && !C.isAdmin || C.isSuperAdmin && C.tenantId !== C.homeTenant) return {ok: true};
    if (Store.s.meta.pendingAtt) {
      try {
        const sn = await DB.doc('attendance/' + C.uid).get(),
          cm = sn.exists ? sn.data().marks || {} : {};
        Store.s.attendance.marks = Object.assign({}, cm, Store.s.attendance.marks);
        Store.save();
      } catch (error) {}
    }
    return writeDoc('attendance/' + C.uid, {
      marks: Store.s.attendance.marks,
      updated: new Date().toISOString()
    });
  };
  /**
   * Отправляет состояние чата с Политешиком в облако.
   */
  C.pushChat = () => {
    if (C.status !== 'online' || !C.uid || !C.hasCabinet() ||
      C.member && C.member.status !== 'approved' && !C.realAdmin ||
      C.isSuperAdmin && C.tenantId !== C.homeTenant) return {ok: true};
    const c = Store.s.chat;
    writeDoc('chat/' + C.uid, {
      msgs: c.msgs,
      answers: c.answers,
      asked: c.asked,
      follow: c.follow,
      flags: c.flags || {},
      reqs: c.reqs || [],
      updated: c.updated || new Date().toISOString()
    });
  };
  /**
   * Отправляет расписание группы в облако (админ).
   * @param {boolean} force Отправить даже без изменений.
   */
  C.pushConfig = force => {
    if (!C.isAdmin || (!force && !C.syncedCfg)) return;
    ScheduleSync.cleanCatalog(Store.s);
    const state = Store.s,
      cfg = {
        schedule: state.schedule,
        weeks: state.weeks,
        pairs: state.settings.pairs,
        anchor: state.settings.numeratorAnchor,
        subjects: state.subjects.map(x => ({
          id: x.id,
          name: x.name,
          short: x.short,
          color: x.color
        })),
        updated: new Date().toISOString()
      };
    const sig = JSON.stringify([cfg.schedule, cfg.pairs, cfg.anchor, cfg.subjects, cfg.weeks || {}]);
    if (!force && sig === C.cfgSig) return;
    C.cfgSig = sig;
    Store.s.meta.cfgBase = sig;
    Store.save();
    writeDoc('group/config', cfg);
  };
  /**
   * Считает подпись общего контента, чтобы не отправлять его зря.
   * @param {Object} x Общий контент.
   * @returns {string} Строка.
   */
  C.reloadExtra=async()=>{const snap=await DB.doc('group/extra').get();if(!snap.exists)return;const x=snap.data(),sig=C.extraSigOf(x);C.extraSig=sig;if(C.isAdmin)syncAdminExtra(x,sig);else applyExtra(x);};
  C.extraSigOf = x => JSON.stringify([x.teachers, x.subjects, x.homework, x.notes, x.cards]);
  /**
   * Собирает общий контент админа из локальных данных.
   * @returns {Object} преподаватели, предметы, ДЗ, конспекты, карточки.
   */
  C.buildExtra = () => {
    ScheduleSync.cleanCatalog(Store.s);
    const state = Store.s,
      isSeed = id => String(id).indexOf('sd_') === 0;
    return {
      teachers: state.teachers,
      subjects: state.subjects,
      homework: state.homework.map(h => ({
        id: h.id,
        subjectId: h.subjectId,
        text: h.text,
        deadline: h.deadline
      })),
      notes: state.notes.filter(n => n.subjectId && !isSeed(n.id)),
      cards: state.cards
        .filter(c => !isSeed(c.id))
        .map(c => ({
          id: c.id,
          subjectId: c.subjectId,
          cat: c.cat,
          q: c.q,
          a: c.a,
          link: c.link || ''
        }))
    };
  };
  /**
   * Отправляет общий контент админа в облако.
   * @param {boolean} force Отправить даже без изменений.
   */
  C.pushExtra = force => {
    if (!C.isAdmin || (!force && !C.syncedExtra)) return;
    const x = C.buildExtra();
    const sig = C.extraSigOf(x);
    if (!force && sig === C.extraSig) return;
    if (sig.length > 230000) {
      C.err = 'extra-too-big';
      return;
    }
    C.extraSig = sig;
    Store.s.meta.extraBase = sig;
    Store.save();
    writeDoc(
      'group/extra',
      Object.assign({}, x, {
        updated: new Date().toISOString()
      })
    );
  };
  /**
   * Сохраняет отмены и замены пар.
   */
  C.saveChanges = () =>
    writeDoc('group/changes', {
      items: C.changes,
      updated: new Date().toISOString()
    });
  /**
   * Сохраняет вопросы Политешика.
   */
  C.saveFaq = () =>
    writeDoc('group/faq', {
      items: C.faq,
      updated: new Date().toISOString()
    });
  /**
   * Сохраняет рейтинг.
   * @param {Object} obj Рейтинг.
   */
  C.saveRatings = obj => writeDoc('group/ratings', obj);
  /**
   * Сохраняет работы группы.
   */
  C.saveGworks = () =>
    writeDoc('group/works', {
      items: C.gworks,
      updated: new Date().toISOString()
    });
  /**
   * Проверяет, создан ли у пользователя личный кабинет.
   * @returns {boolean} true, если условие выполнено.
   */
  C.hasCabinet = () => {
    if (C.platformContext?.active) return false;
    if (C.isSuperAdmin) return true;
    if (C.isStaff) return true;
    if (C.member && C.member.requested_role && C.member.requested_role !== 'student' && C.member.status !== 'approved')
      return true;
    const p = C.profile,
      r = p && ROSTER_BY_ID[p.rid];
    if (!r || r.flag) return false;
    if (p.rid === ADMIN_RID && !C.realAdmin) return false;
    return true;
  };
  /**
   * Сразу записывает текущий профиль в облако и ждёт завершения.
   */
  C.saveProfileNow = async () => {
    if (C.isSuperAdmin && C.tenantId !== C.homeTenant) return;
    await DB.doc('profiles/' + C.uid).set(C.profile);
  };
  /**
   * Сохраняет профиль студента.
   * @param {string} rid Идентификатор фамилии.
   * @param {string} subgroup Подгруппа.
   */
  C.saveProfile = async (rid, subgroup) => {
    const r = ROSTER_BY_ID[rid];
    C.profile = Object.assign(
      {
        joined: new Date().toISOString()
      },
      C.profile || {},
      {
        rid,
        name: r.name,
        subgroup,
        seen: new Date().toISOString()
      }
    );
    Store.s.settings.subgroup = subgroup;
    Store.s.settings.displayName = r.name;
    Store.save();
    await DB.doc('profiles/' + C.uid).set(C.profile);
  };
  /**
   * Занимает фамилию за аккаунтом.
   * @param {string} rid Идентификатор фамилии.
   * @returns {Promise<Object>} результат: ok или причина отказа.
   */
  C.claim = async rid => {
    const ro = ROSTER_BY_ID[rid];
    if (!ro || ro.flag)
      return {
        ok: false,
        why: 'bad'
      };
    try {
      const ref = DB.doc('claims/' + rid);
      const lease = await ref.acquire({
        holder: C.uid
      });
      if (!lease.acquired)
        return {
          ok: false,
          why: 'taken'
        };
      const s = await ref.get(),
        d = s.exists ? s.data() : null;
      if (d && d.uid && d.uid !== C.uid)
        return {
          ok: false,
          why: 'taken'
        };
      if (!d || d.uid !== C.uid)
        await ref.set({
          uid: C.uid,
          at: new Date().toISOString()
        });
      return {
        ok: true
      };
    } catch (error) {
      return {
        ok: false,
        why: 'denied'
      };
    }
  };
  /**
   * Освобождает фамилию и удаляет профиль студента.
   * @param {string} rid Идентификатор фамилии.
   * @param {string} uid Идентификатор студента.
   */
  C.release = async (rid, uid) => {
    try {
      if (rid) await DB.doc('claims/' + rid).delete();
    } catch (error) {}
    try {
      if (uid) await DB.doc('profiles/' + uid).delete();
    } catch (error) {}
    if (uid) delete C.adm.profiles[uid];
    if (rid) delete C.claims[rid];
  };
  /**
   * Добавляет справку с фото.
   * @param {Object} meta Описание справки.
   * @param {string} dataUrl Фото справки в виде data-URL.
   */
  C.addCert = async (meta, dataUrl) => {
    const id = U.uid('c');
    await DB.doc('certs/' + C.uid + '/img/' + id).set({
      data: dataUrl
    });
    C.my.certs = C.my.certs.concat([
      Object.assign(
        {
          id,
          at: new Date().toISOString()
        },
        meta
      )
    ]);
    return writeDoc('certs/' + C.uid, {
      items: C.my.certs
    });
  };
  /**
   * Удаляет справку.
   * @param {string} id Идентификатор справки.
   */
  C.delCert = async id => {
    C.my.certs = C.my.certs.filter(c => c.id !== id);
    writeDoc('certs/' + C.uid, {
      items: C.my.certs
    });
    try {
      await DB.doc('certs/' + C.uid + '/img/' + id).delete();
    } catch (error) {}
  };
  /**
   * Загружает фото справки.
   * @param {string} uid Идентификатор студента.
   * @param {string} id Идентификатор справки.
   * @returns {Promise<string|null>} data-URL.
   */
  C.getCertImg = async (uid, id) => {
    const s = await DB.doc('certs/' + uid + '/img/' + id).get();
    return s.exists ? s.data().data : null;
  };
  /**
   * Добавляет личный файл.
   * @param {Object} meta Описание файла.
   * @param {string} dataUrl Файл в виде data-URL.
   */
  C.addFile = async (meta, dataUrl) => {
    const id = U.uid('f'),
      base = 'data/users/' + C.uid + '/cab';
    await DB.doc(base + '/blobs/' + id).set({
      data: dataUrl
    });
    C.my.files = C.my.files.concat([
      Object.assign(
        {
          id,
          at: new Date().toISOString()
        },
        meta
      )
    ]);
    writeDoc(base, {
      files: C.my.files
    });
  };
  /**
   * Удаляет личный файл.
   * @param {string} id Идентификатор записи.
   */
  C.delFile = async id => {
    const base = 'data/users/' + C.uid + '/cab';
    C.my.files = C.my.files.filter(f => f.id !== id);
    writeDoc(base, {
      files: C.my.files
    });
    try {
      await DB.doc(base + '/blobs/' + id).delete();
    } catch (error) {}
  };
  /**
   * Загружает личный файл.
   * @param {string} id Идентификатор записи.
   * @returns {Promise<string|null>} data-URL.
   */
  C.getFile = async id => {
    const s = await DB.doc('data/users/' + C.uid + '/cab/blobs/' + id).get();
    return s.exists ? s.data().data : null;
  };
  /**
   * Ставит или снимает одну отметку студента (админ).
   * @param {string} uid Идентификатор студента.
   * @param {string} key Ключ вида "дата|пара".
   * @param {string} st Статус.
   */
  C.setMarkFor = (uid, key, st) => {
    const cur = Object.assign({}, (C.adm.att[uid] || {}).marks || {});
    if (cur[key] === st) delete cur[key];
    else cur[key] = st;
    C.adm.att[uid] = {
      marks: cur,
      updated: new Date().toISOString()
    };
    writeDoc('attendance/' + uid, C.adm.att[uid]);
    GoogleSync.autoMarks(uid, {[key]: cur[key] || ''});
  };
  /**
   * Загружает файл конспекта в облако.
   * @param {Object} f Файл конспекта: id, name, type, size, data.
   */
  C.addNoteFile = async f => {
    await DB.doc('group/file/' + f.id).set({
      data: f.data,
      name: f.name,
      type: f.type,
      size: f.size
    });
  };
  /**
   * Загружает файл конспекта.
   * @param {string} id Идентификатор файла.
   * @returns {Promise<Object|null>} имя, тип и содержимое в виде data-URL.
   */
  C.getNoteFile = async id => {
    const d = await DB.doc('group/file/' + id).get();
    return d.exists ? d.data() : null;
  };
  /**
   * Удаляет файл конспекта из облака.
   * @param {string} id Идентификатор файла.
   */
  C.delNoteFile = async id => {
    try {
      await DB.doc('group/file/' + id).delete();
    } catch (error) {}
  };
  /**
   * Подтверждает справку студента или снимает подтверждение (админ).
   * @param {string} uid Идентификатор студента.
   * @param {string} id Идентификатор справки.
   * @param {boolean} ok Подтверждена ли справка.
   */
  C.setCertStatus = (uid, id, ok) => {
    const items = ((C.adm.certs[uid] || {}).items || []).map(c =>
      c.id === id
        ? Object.assign({}, c, {
            confirmed: !!ok,
            rejected: false,
            confirmedAt: ok ? new Date().toISOString() : ''
          })
        : c
    );
    C.adm.certs[uid] = {
      items
    };
    writeDoc('certs/' + uid, {
      items
    });
  };
  /**
   * Удаляет справку студента вместе с фото (админ).
   * @param {string} uid Идентификатор студента.
   * @param {string} id Идентификатор справки.
   */
  C.admDelCert = async (uid, id) => {
    const items = ((C.adm.certs[uid] || {}).items || []).filter(c => c.id !== id);
    C.adm.certs[uid] = {
      items
    };
    writeDoc('certs/' + uid, {
      items
    });
    try {
      await DB.doc('certs/' + uid + '/img/' + id).delete();
    } catch (error) {}
  };
  /**
   * Сохраняет профиль преподавателя с именем.
   * @param {string} name Имя преподавателя.
   */
  C.saveTeacherName = async name => {
    const clean =
      String(name || '')
        .trim()
        .slice(0, 60) || 'Преподаватель';
    C.profile = Object.assign({}, C.profile || {}, {
      role: 'teacher',
      name: clean,
      seen: new Date().toISOString()
    });
    await DB.doc('profiles/' + C.uid).set(C.profile);
  };
  /**
   * Сохраняет несколько отметок студента за день (админ).
   * @param {string} uid Идентификатор студента.
   * @param {Object<string,string>} changes Отметки вида {"дата|пара": статус или пустая строка}.
   */
  C.saveMarksFor = async (uid, changes) => {
    if (Deputies.canEditJournal()) return Deputies.saveMarks(uid, changes);
    const own = uid === C.uid,
      before = own ? null : C.adm.att[uid];
    const cur = Object.assign({}, own ? Store.s.attendance.marks : (C.adm.att[uid] || {}).marks || {});
    if (!C.isAdmin && Object.keys(changes).some(k => (['у','уп'].includes(cur[k]) || ['у','уп'].includes(changes[k])) && cur[k] !== changes[k]))
      return {ok: false, error: 'Уважительную причину отмечают только староста и Админ Арина'};
    Object.keys(changes).forEach(k => {
      if (changes[k]) cur[k] = changes[k];
      else delete cur[k];
    });
    if (own) {
      Store.s.attendance.marks = cur;
      Store.s.meta.pendingAtt = true;
      Store.save();
      return C.pushAtt();
    }
    C.adm.att[uid] = {
      marks: cur,
      updated: new Date().toISOString()
    };
    const result = await writeDoc('attendance/' + uid, C.adm.att[uid]);
    if (!result.ok) {
      if (before) C.adm.att[uid] = before;
      else delete C.adm.att[uid];
    } else GoogleSync.autoMarks(uid, changes);
    return result;
  };
  C.mapPoints = {};
  C.solutions = {};
  /**
   * Загружает документы верхнего уровня по префиксу пути.
   * @param {string} prefix Префикс пути.
   * @returns {Promise<Array<Object>>} Массив.
   */
  const listTopLevel = async prefix => {
    const {data, error} = await supa
      .from('docs')
      .select('path,data')
      .like('path', prefix + '/%')
      .not('path', 'like', prefix + '/%/%');
    if (error) throw error;
    return data || [];
  };
  /**
   * Загружает точки группы на карте.
   * @returns {Promise<boolean>} удалось ли.
   */
  C.refreshMap = async () => {
    try {
      const points = {};
      (await listTopLevel('map')).forEach(row => {
        points[row.path.slice(4)] = row.data;
      });
      C.mapPoints = points;
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Сохраняет свою точку на карте.
   * @param {Object} point Этаж, x, y, имя, время.
   */
  C.saveMapPoint = point => writeDoc('map/' + C.uid, point);
  /**
   * Удаляет свою точку с карты.
   * @returns {Promise<Object>} результат.
   */
  C.clearMapPoint = async () => {
    try {
      await DB.doc('map/' + C.uid).delete();
      return {
        ok: true
      };
    } catch (error) {
      return {
        ok: false,
        error: String((error && error.message) || error)
      };
    }
  };
  /**
   * Загружает готовые решения группы.
   * @returns {Promise<boolean>} удалось ли.
   */
  C.refreshSolutions = async () => {
    try {
      const all = {};
      (await listTopLevel('solutions')).forEach(row => {
        all[row.path.slice(10)] = Array.isArray(row.data.items) ? row.data.items : [];
      });
      C.solutions = all;
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Сохраняет список решений автора.
   * @param {Array<Object>} items Решения.
   * @param {string} uid Автор (для админа), необязательно.
   */
  C.saveSolutions = (items, uid) =>
    writeDoc('solutions/' + (uid || C.uid), {
      items
    });
  /**
   * Сохраняет файл решения.
   * @param {Object} file Файл решения.
   */
  C.addSolutionFile = file =>
    writeDoc('solutions/' + C.uid + '/file/' + file.id, {
      data: file.data,
      name: file.name,
      type: file.type,
      size: file.size
    });
  /**
   * Загружает файл решения.
   * @param {string} uid Автор.
   * @param {string} id Файл.
   * @returns {Promise<Object|null>} Объект.
   */
  C.getSolutionFile = async (uid, id) => {
    const doc = await DB.doc('solutions/' + uid + '/file/' + id).get();
    return doc.exists ? doc.data() : null;
  };
  /**
   * Удаляет файл решения.
   * @param {string} uid Автор.
   * @param {string} id Файл.
   */
  C.delSolutionFile = async (uid, id) => {
    try {
      await DB.doc('solutions/' + uid + '/file/' + id).delete();
    } catch (error) {
      return;
    }
  };
  /**
   * Определяет роль (с учётом режима просмотра владельца) и выставляет признаки доступа.
   */
  C.applyRole = () => {
    const blocked = C.member && (C.member.status === 'banned' || C.member.status === 'rejected');
    C.realRole = C.realAdmin
      ? 'admin'
      : blocked
        ? C.member.status
        : C.realTeacher
          ? 'teacher'
          : C.member
            ? C.member.status === 'approved'
              ? C.member.role
              : C.member.status
            : !C.memberKnown
              ? 'unknown'
              : C.profile && C.profile.rid
                ? 'nocode'
                : 'student';
    const owner = C.isSuperAdmin === true,
      view = owner ? Store.s.settings.viewAs : '';
    let role = C.realRole;
    if (view && ['student', 'curator', 'teacher', 'parent', 'department'].indexOf(view) >= 0) role = view;
    C.role = role;
    C.isAdmin = role === 'admin';
    C.isTeacher = role === 'teacher';
    C.isCurator = role === 'curator';
    C.isDepartment = role === 'department';
    C.isParent = role === 'parent';
    C.isDeveloper = role === 'developer';
    C.isStaff = C.isTeacher || C.isCurator || C.isDepartment || C.isParent;
  };
  /**
   * Просит базу вернуть посещаемость и справки, сохранённые за ФИО этого студента (после пересоздания аккаунта).
   * Данные подтянутся в профиль при ближайшем обновлении (до 20 секунд).
   * @returns {Promise<boolean>} true, если данные были возвращены.
   */
  C.syncRidData = async () => {
    try {
      const {data, error} = await supa.rpc('sync_my_rid_data');
      if (error || !data || !data.restored) return false;
      toast('Ваши отметки и справки вернулись по ФИО');
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Перечитывает свою заявку и роль.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.refreshMember = async () => {
    try {
      const {data, error} = await supa.from('members').select('*').eq('uid', C.uid).maybeSingle();
      if (error) return false;
      C.member = data;
      C.memberKnown = true;
      C.applyRole();
      if (C.ridSyncedFor !== C.uid && C.profile && C.profile.rid && (C.realAdmin || (data && data.status === 'approved'))) {
        C.ridSyncedFor = C.uid;
        C.syncRidData();
      }
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Подаёт заявку на доступ.
   * @param {string} kind Student, parent или staff.
   * @param {string} name ФИО.
   * @param {string} child ФИО ребёнка.
   * @param {string} note Комментарий.
   * @param {string} code Код группы.
   * @returns {Promise<Object>} результат.
   */
  C.requestAccess = async (kind, name, child, note, code) => {
    try {
      const {data, error} = await supa.rpc('request_access', {
        p_role: kind,
        p_name: name || '',
        p_child: child || '',
        p_note: note || '',
        p_code: code || ''
      });
      if (error)
        return {
          ok: false,
          error: error.message
        };
      await C.refreshMember();
      if (C.member && C.member.tenant_id !== C.tenantId) {
        const context = await supa.rpc('group_context');
        if (context.error || !context.data) throw new Error('Не удалось проверить группу');
        C.tenantId = context.data.tenant_id;
        C.homeTenant = context.data.home_tenant;
        Groups.activate(context.data);
      }
      return {
        ok: true,
        status: data
      };
    } catch (error) {
      return {
        ok: false,
        error: String((error && error.message) || error)
      };
    }
  };
  C.requests = [];
  C.groups = [];
  C.pendingCount = 0;
  C.reqAt = 0;
  C.needApproval = true;
  /**
   * Загружает заявки, группы и настройку одобрения для старосты.
   * @param {boolean} force Обновить без паузы.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadRequests = async force => {
    if (!C.realAdmin || (!force && Date.now() - C.reqAt < 6000)) return false;
    C.reqAt = Date.now();
    try {
      const [list, groups, need] = await Promise.all([
        supa.rpc('list_access_requests'),
        supa.from('groups').select('id,name,curator_uid'),
        supa.rpc('require_approval')
      ]);
      if (list.error) return false;
      const before = JSON.stringify([C.requests, C.needApproval, C.pendingCount]);
      C.requests = list.data || [];
      C.groups = groups.data || [];
      C.memberMap = {};
      C.requests.forEach(r => {
        C.memberMap[r.uid] = {
          status: r.status,
          role: r.role, requested_role: r.requested_role
        };
      });
      C.needApproval = need.data !== false;
      C.pendingCount = C.requests.filter(r => r.status === 'pending').length;
      if (before !== JSON.stringify([C.requests, C.needApproval, C.pendingCount])) App.renderSoft();
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Одобряет или отклоняет заявку.
   * @param {string} uid Заявитель.
   * @param {boolean} approve Одобрить.
   * @param {string} role Роль.
   * @param {string} group Группа.
   * @param {string} child Ребёнок.
   * @returns {Promise<Object>} Объект.
   */
  C.decide = async (uid, approve, role, group, child) => {
    const {error} = await supa.rpc('decide_access', {
      p_uid: uid,
      p_approve: approve,
      p_role: role || null,
      p_group: group || null,
      p_child: child || null
    });
    if (error)
      return {
        ok: false,
        error: error.message
      };
    await C.loadRequests(true);
    return {
      ok: true
    };
  };
  /**
   * Меняет роль участника.
   * @param {string} uid Участник.
   * @param {string} role Роль.
   * @returns {Promise<Object>} Объект.
   */
  C.setMemberRole = async (uid, role) => {
    const {error} = await supa.rpc('set_member_role', {
      p_uid: uid,
      p_role: role
    });
    if (error)
      return {
        ok: false,
        error: error.message
      };
    await C.loadRequests(true);
    return {
      ok: true
    };
  };
  /**
   * Включает или выключает обязательное одобрение.
   * @param {boolean} on Требовать одобрение.
   * @returns {Promise<Object>} Объект.
   */
  C.setRequireApproval = async on => {
    const {error} = await supa.rpc('set_require_approval', {
      p_on: on
    });
    if (error)
      return {
        ok: false,
        error: error.message
      };
    await C.loadRequests(true);
    return {
      ok: true
    };
  };
  C.teacherNotes = {};
  C.consults = [];
  /**
   * Загружает личные заметки и консультации сотрудника.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadStaffDocs = async () => {
    try {
      const notes = await DB.doc('data/users/' + C.uid + '/tnotes').get(),
        consults = await DB.doc('data/users/' + C.uid + '/consult').get();
      C.teacherNotes = notes.exists ? notes.data().items || {} : {};
      C.consults = consults.exists ? consults.data().items || [] : [];
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Сохраняет заметку о студенте.
   * @param {string} uid Студент.
   * @param {string} text Заметка.
   * @returns {Promise<Object>} Объект.
   */
  C.saveTeacherNote = async (uid, text) => {
    const next = Object.assign({}, C.teacherNotes);
    if (text) next[uid] = text;
    else delete next[uid];
    C.teacherNotes = next;
    return writeDoc('data/users/' + C.uid + '/tnotes', {
      items: next
    });
  };
  /**
   * Сохраняет консультации.
   * @param {Array<Object>} items Консультации.
   * @returns {Promise<Object>} Объект.
   */
  C.saveConsults = async items => {
    C.consults = items;
    return writeDoc('data/users/' + C.uid + '/consult', {
      items
    });
  };
  C.deptReport = [];
  /**
   * Загружает отчёт отделения.
   * @returns {Promise<Object>} Объект.
   */
  C.loadDeptReport = async () => {
    const {data, error} = await supa.rpc('department_report');
    if (error)
      return {
        ok: false,
        error: error.message
      };
    C.deptReport = data || [];
    return {
      ok: true
    };
  };
  C.child = null;
  C.childLoaded = false;
  /**
   * Загружает данные ребёнка для родителя.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadChild = async () => {
    try {
      let info = null;
      if (C.realAdmin) {
        const uid = Store.s.settings.viewChild,
          profile = uid && (C.adm.profiles || {})[uid];
        if (profile)
          info = {
            uid,
            name: profile.name,
            subgroup: (ROSTER_BY_ID[profile.rid] || {}).sub || profile.subgroup || '',
            marks: ((C.adm.att || {})[uid] || {}).marks || {}
          };
      } else if (C.realRole === 'parent') {
        const {data} = await supa.rpc('parent_child'),
          row = data && data[0];
        if (row) {
          const doc = await DB.doc('attendance/' + row.uid).get();
          info = {
            uid: row.uid,
            name: row.name,
            subgroup: (ROSTER_BY_ID[row.rid] || {}).sub || row.subgroup || '',
            marks: doc.exists ? doc.data().marks || {} : {}
          };
        }
      }
      C.child = info;
      C.childLoaded = true;
      return true;
    } catch (error) {
      C.childLoaded = true;
      return false;
    }
  };
  C.users = [];
  C.usersLoaded = false;
  C.usersAt = 0;
  C.memberMap = {};
  /**
   * Загружает список всех аккаунтов для старосты.
   * @param {boolean} force Обновить без паузы.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadUsers = async force => {
    if ((!C.realAdmin && !C.isDeveloper) || (!force && Date.now() - C.usersAt < 6000)) return false;
    C.usersAt = Date.now();
    try {
      const {data, error} = await supa.rpc('admin_users');
      if (error) return false;
      const before = JSON.stringify(C.users);
      C.users = data || [];
      C.usersLoaded = true;
      C.users.forEach(u => {
        C.memberMap[u.uid] = {
          status: u.status,
          role: u.role, requested_role: u.requested_role
        };
      });
      if (before !== JSON.stringify(C.users)) App.renderSoft();
      return true;
    } catch (error) {
      return false;
    }
  };
  C.groupCodes = [];
  C.codeRequired = true;
  C.codesAt = 0;
  /**
   * Загружает коды группы и настройку обязательности кода.
   * @param {boolean} force Обновить без паузы.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadGroupCodes = async force => {
    if (!C.realAdmin || (!force && Date.now() - C.codesAt < 6000)) return false;
    C.codesAt = Date.now();
    try {
      const [list, need] = await Promise.all([supa.rpc('list_group_codes'), supa.rpc('require_code')]);
      if (list.error) return false;
      const before = JSON.stringify([C.groupCodes, C.codeRequired]);
      C.groupCodes = list.data || [];
      C.codeRequired = need.data !== false;
      if (before !== JSON.stringify([C.groupCodes, C.codeRequired])) App.renderSoft();
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Вызывает функцию управления кодами и обновляет список.
   * @param {string} name Имя функции.
   * @param {Object} params Параметры.
   * @returns {Promise<Object>} Объект.
   */
  C.groupCodeCall = async (name, params) => {
    const {data, error} = await supa.rpc(name, params || {});
    if (error)
      return {
        ok: false,
        error: error.message
      };
    await C.loadGroupCodes(true);
    return {
      ok: true,
      data
    };
  };
  /**
   * Записывает факт согласия на обработку данных в профиль.
   * @returns {boolean} true, если условие выполнено.
   */
  C.syncConsent = () => {
    const meta = C.meta || {};
    if (!C.profile || C.profile.consent || !meta.consent) return false;
    C.profile.consent = true;
    C.profile.consent_date = meta.consent_date || new Date().toISOString();
    C.pushProfile();
    return true;
  };
  const saveProfileBase = C.saveProfile,
    saveTeacherNameBase = C.saveTeacherName;
  /**
   * Сохраняет профиль студента.
   * @param {string} rid Идентификатор фамилии.
   * @param {string} subgroup Подгруппа.
   */
  C.saveProfile = async (rid, subgroup) => {
    await saveProfileBase(rid, subgroup);
    C.syncConsent();
  };
  /**
   * Сохраняет профиль преподавателя с именем.
   * @param {string} name Имя преподавателя.
   */
  C.saveTeacherName = async name => {
    await saveTeacherNameBase(name);
    C.syncConsent();
  };
  /**
   * Сохраняет свою аватарку в облаке.
   * @param {string} value Картинка или фото.
   */
  C.saveAvatar = async value => {
    try {
      const {error} = await supa.rpc('save_my_avatar', {p_value: value});
      return {ok: !error, error: error && error.message};
    } catch (error) { return {ok: false, error: error.message}; }
  };
  /**
   * Удаляет свою аватарку из облака.
   * @returns {Promise<Object>} Объект.
   */
  C.deleteAvatar = () => C.saveAvatar('');
  /**
   * Загружает закреплённые подгруппы студентов из облака.
   * @returns {Promise<boolean>} true, если список получен.
   */
  C.loadSubgroups = async (render = true) => {
    const tenant=C.tenantId,uid=C.uid;
    try {
      const {data, error} = await supa.rpc('subgroup_list');
      if (error || !data || tenant!==C.tenantId || uid!==C.uid) return false;
      const changed=data.some(x=>ROSTER_BY_ID[x.rid]&&ROSTER_BY_ID[x.rid].sub!==x.subgroup);
      applySubgroups(data);
      const mine = !Profile.visiting() && ROSTER_BY_ID[C.profile?.rid];
      const subgroup = mine && (mine.sub || C.profile.subgroup || '');
      const ownChanged = mine && Store.s.settings.subgroup !== subgroup;
      if (mine) {
        C.profile.subgroup = subgroup;
        Store.s.settings.subgroup = subgroup;
        if (ownChanged && render) Store.save();
      }
      if (render && (changed || ownChanged)) App.renderSoft();
      return true;
    } catch (error) {
      return false;
    }
  };
  C.subgroupTimer=setInterval(()=>{if(C.status==='online'&&!document.hidden&&(C.member?.status==='approved'||C.isSuperAdmin))C.loadSubgroups();},30000);
  /**
   * Загружает аватарки всех участников.
   * @returns {Promise<boolean>} true, если условие выполнено.
   */
  C.loadAvatars = async () => {
    try {
      const tenant = C.tenantId, uid = C.uid, revision = Wardrobe.revision,avatarRevision=Profile.avatarRevision||0;
      const {data, error} = await supa.rpc('group_mascots');
      if (error || !Array.isArray(data) || tenant !== C.tenantId || uid !== C.uid) return false;
      const map = {}, looks = {}, people = {};
      data.forEach(row => {
        if (!row.uid) return;
        map[row.uid] = row.avatar || '';
        looks[row.uid] = Wardrobe.normalize(row.mascot);
        people[row.uid] = {rid: row.rid, name: row.name, role: row.role};
      });
      const portraitSettled=avatarRevision===(Profile.avatarRevision||0)&&!(typeof ProfilePhotos!=='undefined'&&ProfilePhotos.busy);
      if(!portraitSettled&&Object.hasOwn(Avatars.map,uid))map[uid]=Avatars.map[uid];
      Avatars.map = map; Avatars.looks = looks; Avatars.people = people;
      if(portraitSettled&&(C.isSuperAdmin||C.isStaff)&&Object.hasOwn(map,C.uid)&&!Store.s.meta.avatarPending){Store.s.settings.avatar=Profile.avatarSettings(map[C.uid]);if(C.profile)C.profile.avatar=map[C.uid];Store.save();}
      if (looks[C.uid] && revision === Wardrobe.revision && !(Store.s.meta && Store.s.meta.mascotPending)) {
        Store.s.settings.mascot = looks[C.uid];
        if (C.profile) C.profile.mascot = looks[C.uid];
        Store.save();
      }
      return true;
    } catch (error) {
      return false;
    }
  };
  /**
   * Отправляет профиль в облако.
   */
  C.pushProfile = () => {
    if (C.isSuperAdmin && C.tenantId !== C.homeTenant) return;
    if (C.status === 'online' && C.profile) writeDoc('profiles/' + C.uid, C.profile);
  };
  /**
   * Проверяет, закрыто ли расписание для правки.
   * @returns {boolean} true, если условие выполнено.
   */
  C.locked = () => C.status === 'online' && !C.isAdmin && !!C.cfg;
  /**
   * Определяет, каким способом человек вошёл: email (почта и пароль) или внешний сервис (github).
   * @param {Object} session Сессия Supabase.
   * @returns {string} Название способа входа.
   */
  C.providerOf = session => ((session && session.user && session.user.app_metadata) || {}).provider || 'email';
  /**
   * Открывает вход через GitHub (окно авторизации GitHub, затем возврат в Политешик).
   * @returns {Promise<Object>} ok и сообщение об ошибке.
   */
  C.loginGithub = async () => {
    if (!supa)
      return {
        ok: false,
        msg: 'Библиотека Supabase не загрузилась. Проверьте интернет и обновите страницу.'
      };
    try {
      const {error} = await supa.auth.signInWithOAuth({
        provider: 'github',
        options: {
          redirectTo: location.origin + location.pathname
        }
      });
      if (error)
        return {
          ok: false,
          msg: /provider is not enabled|unsupported provider/i.test(String(error.message || '') + String(error.code || ''))
            ? 'Вход через GitHub ещё не включён в Supabase (Authentication → Sign In / Providers → GitHub).'
            : friendlyAuthError(error)
        };
      return {
        ok: true
      };
    } catch (error) {
      return {
        ok: false,
        msg: friendlyAuthError(error)
      };
    }
  };
  /**
   * Сохраняет данные регистрации в аккаунте (согласие, выбранная роль, ФИО).
   * @param {Object} data Данные.
   * @returns {Promise<boolean>} true, если сохранилось.
   */
  C.saveMeta = async data => {
    C.meta = Object.assign({}, C.meta || {}, data);
    try {
      const {error} = await supa.auth.updateUser({data});
      return !error;
    } catch (error) {
      return false;
    }
  };
  /**
   * Входит по email и паролю.
   * @param {string} email Адрес электронной почты.
   * @param {string} password Пароль.
   * @returns {Promise<Object>} ok и сообщение об ошибке.
   */
  C.login = async (email, password) => {
    if (!supa)
      return {
        ok: false,
        msg: 'Библиотека Supabase не загрузилась. Проверьте интернет и обновите страницу.'
      };
    const {error} = await supa.auth.signInWithPassword({
      email,
      password
    });
    if (error)
      return {
        ok: false,
        msg: friendlyAuthError(error),
        unconfirmed: /not confirmed|email_not_confirmed/i.test((error.code || '') + ' ' + (error.message || ''))
      };
    await C.init();
    return {
      ok: true
    };
  };
  /**
   * Регистрирует аккаунт.
   * @param {string} email Адрес электронной почты.
   * @param {string} password Пароль.
   * @param {Object} meta Описание файла.
   * @returns {Promise<Object>} ok и сообщение об ошибке.
   */
  C.signup = async (email, password, meta) => {
    if (!supa)
      return {
        ok: false,
        msg: 'Библиотека Supabase не загрузилась.'
      };
    const options = {
      data: meta || {},
      emailRedirectTo: location.origin + location.pathname
    };
    const {data, error} = await supa.auth.signUp({
      email,
      password,
      options
    });
    if (error)
      return {
        ok: false,
        msg: friendlyAuthError(error)
      };
    if (data.session) {
      await C.init();
      return {
        ok: true
      };
    }
    if (data.user)
      return {
        ok: false,
        confirm: true,
        msg: 'Подтвердите почту'
      };
    return {
      ok: false,
      msg: 'Не удалось создать аккаунт'
    };
  };
  /**
   * Повторно отправляет письмо с подтверждением почты.
   * @param {string} email Почта.
   * @returns {Promise<Object>} Объект.
   */
  C.resendConfirm = async email => {
    try {
      const {error} = await supa.auth.resend({
        type: 'signup',
        email,
        options: {
          emailRedirectTo: location.origin + location.pathname
        }
      });
      return error
        ? {
            ok: false,
            error: friendlyAuthError(error)
          }
        : {
            ok: true
          };
    } catch (error) {
      return {
        ok: false,
        error: String((error && error.message) || error)
      };
    }
  };
  /**
   * Выходит из аккаунта и перезагружает страницу.
   */
  C.logout = async () => {
    if (supa) await supa.auth.signOut();
    location.reload();
  };
  return C;
})();
