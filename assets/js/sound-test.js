/* ================= МУЗЫКАЛЬНЫЙ ПРОФИЛЬ ================= */
/*
 * Общий модуль тестов «Архетип» и «Под настроение».
 * Ядро подбора (similarity/closest, вопросы, начисление очков,
 * archetypeOf, сохранение в sound_tests) перенесено без изменений
 * из профиля — меняется только оформление результата.
 *
 * Разметка окна ожидается в diary.html (id-sound-*), данные —
 * в sound-profiles.json. Запуск: SoundTest.init({ base, sb }).
 */
(function (global) {
  'use strict';

  var WEIGHT_NAMES = ['Вес', 'Меланхолия', 'Хаос', 'Ритуальность'];

  var SOUND_QUESTIONS = [
    { q: 'Как звучит тяжёлая гитара, которая нравится?',
      a: ['Сдавливает, как стена', 'Гудит и раскачивается',
          'Рвётся вперёд', 'Тянется и обволакивает'] },
    { q: 'Что важнее в альбоме?',
      a: ['Скорость и злость', 'Протяжённость и вес',
          'Тембр и атмосфера', 'Обряд и повторение'] },
    { q: 'Тёмное — это…',
      a: ['Ярость', 'Печаль', 'Страх', 'Сакральное'] },
    { q: 'Длина трека — это…',
      a: ['Чем короче, тем лучше', '4–6 минут без потерь',
          '10 минут пути', 'Полчаса и не меньше'] },
    { q: 'Любимая плотность звука?',
      a: ['Разреженная, чтобы слышать каждый инструмент', 'Средняя',
          'Плотная', 'Оглушающая, без воздуха'] },
    { q: 'Что тянет включить вечером?',
      a: ['Что-то быстрое и злое', 'Что-то медленное и тяжёлое',
          'Что-то тихое и мрачное', 'Что-то бесконечное и ритуальное'] }
  ];

  var DAILY_QUESTIONS = [
    { q: 'Как прошёл сегодняшний день?',
      a: ['Выжал до предела', 'Тянется медленно и вязко',
          'Дёрганый, не собрать', 'Тихий и пустой'] },
    { q: 'Чего хочется от музыки прямо сейчас?',
      a: ['Чтобы сдавило и отпустило', 'Чтобы никуда не спешила',
          'Чтобы сорвало с места', 'Чтобы унесло и не отпускало'] },
    { q: 'Что сейчас в теле?',
      a: ['Тяжесть в плечах', 'Усталость',
          'Беспокойство', 'Оцепенение'] },
    { q: 'Что сейчас внутри громче?',
      a: ['Злость', 'Печаль', 'Тревога', 'Пустота'] },
    { q: 'Какое сейчас время суток?',
      a: ['Утро', 'День', 'Вечер', 'Ночь'] },
    { q: 'Что включите, если выбор будет прямо сейчас?',
      a: ['Что-то плотное и медленное', 'Что-то меланхоличное',
          'Что-то быстрое и злое', 'Что-то долгое и обволакивающее'] }
  ];

  var cfg = { base: '', sb: null };
  var soundData = null;
  var state = { mode: 'general', step: 0, sum: [0, 0, 0, 0], list: SOUND_QUESTIONS };
  var saved = null; /* сохранённый общий профиль: { name, vector } */
  var started = false; /* пользователь уже запускал тест в этой сессии */

  var el = {};

  /* косинусное сходство векторов [вес, меланхолия, хаос, ритуальность] */
  function similarity(a, b) {
    var dot = 0, la = 0, lb = 0;
    for (var i = 0; i < 4; i++) {
      var x = Number(a[i]) || 0;
      var y = Number(b[i]) || 0;
      dot += x * y;
      la += x * x;
      lb += y * y;
    }
    if (!la || !lb) return 0;
    return dot / (Math.sqrt(la) * Math.sqrt(lb));
  }

  function vectorOf(key) {
    var d = soundData[key];
    if (!d) return null;
    return Array.isArray(d) ? d : d.v;
  }

  function closest(vector, count) {
    var rows = [];
    Object.keys(soundData || {}).forEach(function (key) {
      rows.push({ key: key, score: similarity(vector, vectorOf(key)) });
    });
    rows.sort(function (a, b) { return b.score - a.score; });
    return rows.filter(function (r) { return r.score >= 0.9; }).slice(0, count || 4);
  }

  function loadSoundData() {
    if (soundData) return Promise.resolve(soundData);
    return fetch(cfg.base + '/sound-profiles.json').then(function (r) {
      if (!r.ok) throw new Error('sound-profiles');
      return r.json();
    }).then(function (d) {
      soundData = d;
      return d;
    });
  }

  function archetypeOf(v) {
    var top = 0;
    for (var i = 1; i < 4; i++) if (v[i] > v[top]) top = i;
    return WEIGHT_NAMES[top];
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- отрисовка: вопрос ---------- */

  function paintQuestion() {
    if (!el.recs) return;

    var s = state;

    if (s.step >= s.list.length) {
      finishTest();
      return;
    }

    var item = s.list[s.step];
    var progress = Math.round((s.step / s.list.length) * 100);

    var html = '<div class="sound-q">' +
      '<div class="sound-q-progress"><span style="width:' + progress + '%"></span></div>' +
      '<p class="sound-q-num">Вопрос ' + (s.step + 1) + ' из ' + s.list.length + '</p>' +
      '<p class="sound-q-text">' + esc(item.q) + '</p>' +
      '<div class="sound-opts">';

    item.a.forEach(function (label, idx) {
      html += '<button type="button" class="sound-opt" data-i="' + idx + '">' +
        esc(label) + '</button>';
    });

    html += '</div></div>';
    el.recs.innerHTML = html;

    var btns = el.recs.querySelectorAll('.sound-opt');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () {
        answer(parseInt(this.dataset.i, 10) || 0);
      });
    }
  }

  function answer(idx) {
    var s = state;
    var item = s.list[s.step];

    if (item.a.length === 4) {
      /* порядок вариантов — это и есть шкалы: вес, меланхолия, хаос, ритуальность */
      s.sum[0] += idx === 0 ? 10 : idx === 1 ? 6 : idx === 2 ? 3 : 1;
      s.sum[1] += idx === 1 ? 10 : idx === 2 ? 6 : idx === 0 ? 3 : 1;
      s.sum[2] += idx === 2 ? 10 : idx === 0 ? 6 : idx === 3 ? 3 : 1;
      s.sum[3] += idx === 3 ? 10 : idx === 2 ? 6 : idx === 1 ? 3 : 1;
    }

    s.step++;
    paintQuestion();
  }

  function finishTest() {
    var sum = state.sum;
    var vector = sum.map(function (v) {
      return Math.max(1, Math.min(10, Math.round(v / state.list.length)));
    });

    if (state.mode === 'general') {
      showResult(archetypeOf(vector), vector, 'general');
      saveGeneral(vector);
    } else {
      showResult(archetypeOf(vector), vector, 'daily');
    }
  }

  /* ---------- отрисовка: результат ---------- */

  function showResult(name, vector, mode) {
    if (!el.recs) return;

    var kicker = mode === 'daily' ? 'Сегодня вам ближе' : 'Ваш архетип';

    var html = '<div class="sound-result">' +
      '<p class="sound-result-kicker">' + kicker + '</p>' +
      '<p class="sound-result-name">' + esc(name) + '</p>' +
      '<p class="sound-result-sub">' +
        (mode === 'daily'
          ? 'Подборка под текущее состояние'
          : 'Постоянный рисунок вашего вкуса') +
      '</p>' +
      '<button type="button" class="sound-again" data-mode="' + mode + '">' +
        (mode === 'daily' ? 'Пройти заново' : 'Перепройти тест') +
      '</button>' +
      '</div>' +
      '<p class="sound-recs-title">Вам может понравиться</p>' +
      '<div class="sound-recs" id="sound-recs-list"></div>';

    el.recs.innerHTML = html;

    var list = el.recs.querySelector('#sound-recs-list');
    var again = el.recs.querySelector('.sound-again');

    if (again) {
      again.addEventListener('click', function () { start(mode); });
    }

    renderRecsInto(list, vector);
  }

  function renderRecsInto(box, vector) {
    if (!box) return;
    box.innerHTML = '<p class="sound-empty">Подбираем…</p>';

    loadSoundData().then(function () {
      var found = closest(vector, 4);

      if (!found.length) {
        box.innerHTML = '<p class="sound-empty">Подходящих альбомов пока нет.</p>';
        return;
      }

      var html = '';
      found.forEach(function (r) {
        var d = soundData[r.key] || {};
        var cover = d.cover ? cfg.base + '/' + d.cover : '';
        var title = d.title || r.key.replace(/^\d{4}-/, '').replace(/-/g, ' ');
        var artist = d.artist || '';

        html += '<a class="sound-rec" href="' + cfg.base + '/albums/' + encodeURIComponent(r.key) + '.html">' +
          '<span class="sound-rec-cover">' +
            (cover
              ? '<img src="' + esc(cover) + '" alt="" loading="lazy">'
              : '<span class="sound-rec-cover--empty"></span>') +
          '</span>' +
          '<span class="sound-rec-body">' +
            '<span class="sound-rec-artist">' + esc(artist) + '</span>' +
            '<span class="sound-rec-title">' + esc(title) + '</span>' +
          '</span>' +
        '</a>';
      });

      box.innerHTML = html;
    }).catch(function () {
      box.innerHTML = '<p class="sound-empty">Не удалось загрузить список.</p>';
    });
  }

  /* ---------- сохранение и восстановление ---------- */

  function saveGeneral(vector) {
    saved = { name: archetypeOf(vector), vector: vector };
    if (!cfg.sb) return;
    cfg.sb.auth.getUser().then(function (u) {
      var user = u && u.data && u.data.user;
      if (!user) return;

      cfg.sb.from('sound_tests').upsert({
        user_id: user.id,
        weight: vector[0], melancholy: vector[1],
        chaos: vector[2], ritual: vector[3],
        archetype: archetypeOf(vector),
        updated_at: new Date().toISOString()
      }).then(function (res) {
        if (res.error && window.console) console.warn('sound_tests:', res.error.message);
      }).catch(function () {});
    }).catch(function () {});
  }

  function restore(userId) {
    if (!cfg.sb || !userId) return Promise.resolve();
    return cfg.sb.from('sound_tests')
      .select('weight,melancholy,chaos,ritual,archetype')
      .eq('user_id', userId)
      .maybeSingle()
      .then(function (res) {
        var t = res && res.data;
        if (!t) return;
        var vector = [t.weight, t.melancholy, t.chaos, t.ritual];
        saved = {
          name: t.archetype || archetypeOf(vector),
          vector: vector
        };
        /* если окно уже открыто и тест ещё не запускали — показываем сразу */
        if (!el.root.hidden && !started) {
          showResult(saved.name, saved.vector, 'general');
          syncTabs('general');
        }
      })
      .catch(function () {});
  }

  /* ---------- управление ---------- */

  function start(mode) {
    started = true;
    var list = mode === 'daily' ? DAILY_QUESTIONS : SOUND_QUESTIONS;
    state = { mode: mode, step: 0, sum: [0, 0, 0, 0], list: list };
    syncTabs(mode);
    paintQuestion();
  }

  function syncTabs(mode) {
    if (!el.tabs) return;
    var tabs = el.tabs.querySelectorAll('.sound-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('is-on', tabs[i].dataset.mode === mode);
    }
  }

  function open(mode) {
    if (!el.root) return;
    el.root.hidden = false;
    document.body.classList.add('modal-open');

    /* при первом открытии показываем сохранённый архетип вместо пустого теста */
    var m = mode || 'general';
    if (m === 'general' && saved && !started) {
      syncTabs('general');
      showResult(saved.name, saved.vector, 'general');
      return;
    }
    start(m);
  }

  function close() {
    if (!el.root) return;
    el.root.hidden = true;
    document.body.classList.remove('modal-open');
  }

  function init(options) {
    cfg.base = (options && options.base) || '';
    cfg.sb = (options && options.sb) || null;

    el.root = document.getElementById('sound-modal');
    el.tabs = document.getElementById('sound-tabs');
    el.recs = document.getElementById('sound-stage');
    if (!el.root) return;

    el.close = document.getElementById('sound-close');

    if (el.close) el.close.addEventListener('click', close);

    el.root.addEventListener('click', function (e) {
      if (e.target === el.root) close();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !el.root.hidden) close();
    });

    if (el.tabs) {
      el.tabs.addEventListener('click', function (e) {
        var t = e.target.closest('.sound-tab');
        if (!t) return;
        start(t.dataset.mode || 'general');
      });
    }
  }

  global.SoundTest = {
    init: init,
    open: open,
    close: close,
    restore: restore
  };
})(window);
