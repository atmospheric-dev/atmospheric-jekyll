/* ================= КОНСТРУКТОР ПЛЕЙЛИСТА =================
 * Один модуль для двух страниц:
 *   - playlist-builder.html  (id="plb")      — конструктор
 *   - pl.html                (id="pl-page")  — сохранённая / расшаренная подборка
 *
 * Данные альбомов: /playlist-builder.json (генерируется Jekyll-плагином).
 * Картинки шапки:  /covers/heroes/heroes.json (список файлов) + сами файлы.
 *
 * Плеер: если у альбома есть собранные треки с прямой ссылкой (src) —
 * играют через <audio> (пауза, перемотка, прогресс). Если ссылки нет —
 * откат на официальный iframe Bandcamp (bandcamp.com/EmbeddedPlayer),
 * встроенный прямо в шапку подборки; список треков и длительности
 * подтягиваются с Bandcamp API и кэшируются в localStorage.
 */
(function (global) {
  'use strict';

  var AXES = [
    { name: 'Вес', lo: 'лёгкий', hi: 'давящий' },
    { name: 'Меланхолия', lo: 'светлая', hi: 'безысходная' },
    { name: 'Хаос', lo: 'стройный', hi: 'рваный' },
    { name: 'Ритуальность', lo: 'обыденная', hi: 'обрядовая' }
  ];

  var SIZES = 10;
  var MAX_GENRES = 3;
  var DRAFT_KEY = 'atmos_pl_builder_v1';
  var TRACKS_CACHE_KEY = 'atmos_bc_tracks_v1';
  var TRACKS_CACHE_TTL = 14 * 24 * 3600 * 1000;
  var BC_API = 'https://bandcamp.com/api/mobile/24/tralbum_details?tralbum_id={id}&tralbum_type=a';
  var BC_EMBED = 'https://bandcamp.com/EmbeddedPlayer/';

  var cfg = { base: '', sb: null, page: 'builder' };
  var albums = [];
  var albumsByKey = {};
  var heroes = [];
  var el = {};
  var user = null;

  var state = {
    country: [],
    label: [],
    genre: [],
    v: [0, 0, 0, 0],
    title: '',
    hero: '',
    items: [],
    savedId: null,
    savedSlug: null,
    heroPreview: '',
    dateLabel: '',
    slug: '',
    loadingSlug: false
  };

  var current = -1;
  var audio = null;
  var mode = 'audio'; /* audio | iframe */
  var iframe = null;
  var iframeTimer = null;
  var iframeStartedAt = 0;
  var iframeOffset = 0;   /* на сколько секунд сдвинуть старт iframe при перемотке */
  var iframeDuration = 0;
  var playing = false;
  var playingIndex = -1;

  /* ---------- утилиты ---------- */

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function shuffle(a) {
    var arr = a.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function fmtTotal(sec) {
    sec = Math.floor(sec || 0);
    if (sec >= 3600) return Math.floor(sec / 3600) + ' ч ' + Math.round((sec % 3600) / 60) + ' мин';
    return Math.max(1, Math.round(sec / 60)) + ' мин';
  }

  function cap(s) { s = String(s || ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  function splitVal(val, sep) {
    return String(val || '').split(sep || '|').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function toast(text, sub) {
    if (global.atmToast) { global.atmToast(text, sub); return; }
    var old = document.querySelector('.plb-toast');
    if (old) old.remove();
    var d = document.createElement('div');
    d.className = 'plb-toast';
    d.textContent = text + (sub ? ' — ' + sub : '');
    document.body.appendChild(d);
    setTimeout(function () { d.classList.add('is-out'); }, 3400);
    setTimeout(function () { d.remove(); }, 4000);
  }

  /* ---------- данные ---------- */

  function loadAlbums() {
    return fetch(cfg.base + '/playlist-builder.json')
      .then(function (r) {
        if (!r.ok) throw new Error('albums ' + r.status);
        return r.json();
      })
      .then(function (d) {
        albums = Array.isArray(d) ? d : [];
        albumsByKey = {};
        albums.forEach(function (a) { albumsByKey[a.key] = a; });
        markAlbumsReady();
        return albums;
      });
  }

  var albumsReady = false, albumsWaiters = [];
  function waitForAlbums(done) {
    if (albumsReady) { done(); return; }
    albumsWaiters.push(done);
  }
  function markAlbumsReady() {
    albumsReady = true;
    albumsWaiters.splice(0).forEach(function (fn) { fn(); });
  }

  function loadHeroes() {
    return fetch(cfg.base + '/covers/heroes/heroes.json')
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (d) { heroes = Array.isArray(d) ? d.filter(Boolean) : []; })
      .catch(function () { heroes = []; });
  }

  function randomHero() {
    if (!heroes.length) return '';
    return cfg.base + '/covers/heroes/' + encodeURIComponent(heroes[Math.floor(Math.random() * heroes.length)]);
  }

  function uniqSorted(pick) {
    var set = {};
    albums.forEach(function (a) { (pick(a) || []).forEach(function (x) { if (x) set[x] = true; }); });
    return Object.keys(set).sort(function (x, y) { return x.localeCompare(y, 'ru'); });
  }

  /* треки альбома: из json, если собраны, иначе из локального кэша (подтянуто с Bandcamp) */
  function albumTracks(a) {
    if (!a) return [];
    if (a.tracks && a.tracks.length) return a.tracks;
    var cache = readTracksCache();
    var row = cache[a.bandcamp_id];
    if (row && row.at && Date.now() - row.at < TRACKS_CACHE_TTL) return row.tracks || [];
    return [];
  }

  function readTracksCache() {
    try {
      var d = JSON.parse(localStorage.getItem(TRACKS_CACHE_KEY) || '{}');
      return d && typeof d === 'object' ? d : {};
    } catch (e) { return {}; }
  }

  function writeTracksCache(cache) {
    try { localStorage.setItem(TRACKS_CACHE_KEY, JSON.stringify(cache)); } catch (e) {}
  }

  function bcGet(url) {
    var ctrl = global.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 7000) : null;
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('bc ' + r.status); return r.json(); })
      .then(function (d) { if (timer) clearTimeout(timer); return d; }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  function fetchTracksForAlbum(a) {
    if (!a || !a.bandcamp_id) return Promise.resolve([]);
    var url = BC_API.replace('{id}', encodeURIComponent(a.bandcamp_id));
    return bcGet(url).then(function (d) {
      var out = ((d && d.tracks) || []).map(function (t, i) {
        return {
          id: String(t.track_id || t.id || ''),
          n: t.track_num || i + 1,
          title: String(t.title || '').trim(),
          dur: Math.round(Number(t.duration) || 0),
          src: ''
        };
      }).filter(function (t) { return t.title || t.id; });
      var cache = readTracksCache();
      cache[a.bandcamp_id] = { at: Date.now(), tracks: out };
      writeTracksCache(cache);
      return out;
    }).catch(function () { return []; });
  }

  /* подтянуть списки треков для всех альбомов подборки (если их нет в json) */
  var tracksQueue = Promise.resolve();
  function ensureTracks(items) {
    var keys = {};
    (items || []).forEach(function (it) { if (it && it.key) keys[it.key] = true; });
    var pending = [];
    Object.keys(keys).forEach(function (k) {
      var a = albumsByKey[k];
      if (!a || (a.tracks && a.tracks.length) || !a.bandcamp_id) return;
      if (tracksBusy[a.bandcamp_id]) return;
      var cache = readTracksCache();
      var row = cache[a.bandcamp_id];
      if (row && row.at && Date.now() - row.at < TRACKS_CACHE_TTL) return;
      pending.push(a);
    });
    if (!pending.length) return tracksQueue;
    pending.forEach(function (a) { tracksBusy[a.bandcamp_id] = true; });
    tracksQueue = tracksQueue.then(function () {
      return Promise.all(pending.slice(0, 10).map(function (a) {
        return fetchTracksForAlbum(a).then(function (r) { delete tracksBusy[a.bandcamp_id]; return r; });
      }));
    });
    return tracksQueue;
  }
  var tracksBusy = {};

  /* назначить каждому элементу подборки его собственный трек из кэша */
  function bindTracks(items) {
    var changed = false;
    (items || []).forEach(function (it) {
      var a = albumsByKey[it.key];
      if (!a) return;
      var list = albumTracks(a);
      if (!list.length) return;
      var tr = null;
      if (it.track && it.track.id) {
        for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(it.track.id)) { tr = list[i]; break; }
      }
      if (!tr && it.track && it.track.n) {
        var n = Number(it.track.n);
        for (var j = 0; j < list.length; j++) if (Number(list[j].n) === n) { tr = list[j]; break; }
      }
      if (!tr && !it.track) tr = list[0];
      if (tr && tr !== it.track) { it.track = tr; changed = true; }
    });
    return changed;
  }

  /* подтянуть треки и обновить подборку: сначала из кэша, потом с Bandcamp */
  function loadTracksForItems(items) {
    var had = bindTracks(items);
    ensureTracks(items).then(function () {
      var more = bindTracks(items);
      if (!had && !more) return;
      if (current >= 0) return;
      saveDraft();
      renderResultShell();
      refreshBuilder();
    });
    return had;
  }

  /* ---------- подбор ---------- */

  function matches(a, st) {
    if (st.country.length && !st.country.some(function (c) { return a.country.indexOf(c) !== -1; })) return false;
    if (st.label.length && !st.label.some(function (c) { return a.label.indexOf(c) !== -1; })) return false;
    if (st.genre.length && !st.genre.some(function (c) { return a.genres.indexOf(c) !== -1; })) return false;
    return true;
  }

  /* мягкое расстояние в 4D: считаем только оси, отличные от «неважно» */
  function distance(a, v) {
    var sum = 0, n = 0;
    for (var i = 0; i < 4; i++) {
      if (!v[i]) continue;
      var d = (a.v[i] || 0) - v[i];
      sum += d * d;
      n++;
    }
    return n ? Math.sqrt(sum / n) : 0;
  }

  function hasVector(st) { return st.v.some(function (x) { return x > 0; }); }

  /* альбомы по фильтрам; при заданном профиле — по возрастанию расстояния */
  function filtered(st) {
    var rows = albums.filter(function (a) { return matches(a, st); });
    if (!hasVector(st)) return shuffle(rows);
    return rows
      .map(function (a) { return { a: a, d: distance(a, st.v) }; })
      .sort(function (x, y) { return x.d - y.d; })
      .map(function (x) { return x.a; });
  }

  /* сколько треков наберётся из пула: по одному с альбома + добор вторыми-третьими */
  function capacity(list) {
    var cap1 = list.length;
    if (cap1 >= SIZES) return cap1;
    var extra = 0;
    list.forEach(function (a) {
      var n = albumTracks(a).length;
      if (n > 1) extra += n - 1;
    });
    return cap1 + extra;
  }

  function pickTracks(list, count) {
    var out = [];
    var used = {};
    var shuffled = shuffle(list);

    /* по одному случайному треку с каждого альбома */
    shuffled.forEach(function (a) {
      if (out.length >= count) return;
      var opts = albumTracks(a);
      var tr = opts.length ? opts[Math.floor(Math.random() * opts.length)] : null;
      out.push({ key: a.key, track: tr });
      if (tr) {
        used[a.key] = used[a.key] || {};
        used[a.key][tr.id || tr.n] = true;
      }
    });

    /* недобор: вторые, третьи треки с тех же альбомов */
    var guard = 0;
    while (out.length < count && guard < 20) {
      guard++;
      var added = false;
      for (var i = 0; i < shuffled.length && out.length < count; i++) {
        var a = shuffled[i];
        var opts = albumTracks(a);
        for (var j = 0; j < opts.length; j++) {
          var tr = opts[j];
          if (used[a.key] && used[a.key][tr.id || tr.n]) continue;
          used[a.key] = used[a.key] || {};
          used[a.key][tr.id || tr.n] = true;
          out.push({ key: a.key, track: tr });
          added = true;
          break;
        }
      }
      if (!added) break;
    }

    return out;
  }

  /* ---------- название ---------- */

  function titleFor(st) {
    var parts = [];
    if (st.genre.length) parts.push(st.genre.map(cap).join(' + '));
    if (st.country.length) {
      parts.push(st.country.slice(0, 2).join(' и ') + (st.country.length > 2 ? ' и др.' : ''));
    }
    if (st.label.length) {
      parts.push(st.label.length === 1 ? st.label[0] : 'избранных лейблов');
    }
    if (hasVector(st)) {
      var moods = ['весомое', 'меланхоличное', 'хаотичное', 'ритуальное'];
      var top = -1;
      for (var i = 0; i < 4; i++) if (st.v[i] >= 5 && (top < 0 || st.v[i] > st.v[top])) top = i;
      if (top >= 0) parts.push(moods[top]);
    }
    if (!parts.length) return 'Случайная подборка';
    return cap(parts.join(' · '));
  }

  /* ---------- конструктор: панель ---------- */

  function renderChips(box, field, values) {
    if (!box) return;
    box.textContent = '';
    var open = box.dataset.open === '1';
    var limit = 12;
    var shown = open ? values : values.slice(0, limit);

    shown.forEach(function (val) {
      var on = state[field].indexOf(val) !== -1;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'plb-chip' + (on ? ' is-on' : '');
      b.textContent = val;
      b.addEventListener('click', function () {
        var idx = state[field].indexOf(val);
        if (idx !== -1) {
          state[field].splice(idx, 1);
        } else {
          if (field === 'genre' && state.genre.length >= MAX_GENRES) {
            toast('В жанрах — не больше трёх');
            return;
          }
          state[field].push(val);
        }
        b.classList.toggle('is-on', state[field].indexOf(val) !== -1);
        refreshBuilder();
      });
      box.appendChild(b);
    });

    if (values.length > limit) {
      var more = document.createElement('button');
      more.type = 'button';
      more.className = 'plb-more';
      more.textContent = open ? 'свернуть' : 'ещё ' + (values.length - limit) + '…';
      more.addEventListener('click', function () {
        box.dataset.open = open ? '0' : '1';
        renderChips(box, field, values);
      });
      box.appendChild(more);
    }
  }

  function refreshOptions() {
    renderChips(el.chips.country, 'country', uniqSorted(function (a) { return a.country; }));
    renderChips(el.chips.label, 'label', uniqSorted(function (a) { return a.label; }));
    renderChips(el.chips.genre, 'genre', uniqSorted(function (a) { return a.genres; }));
  }

  function buildSliders() {
    if (!el.sliders) return;
    el.sliders.textContent = '';
    AXES.forEach(function (ax, i) {
      var row = document.createElement('div');
      row.className = 'plb-slider';

      var lab = document.createElement('label');
      lab.htmlFor = 'plb-s' + i;
      lab.textContent = ax.name;

      var inp = document.createElement('input');
      inp.type = 'range';
      inp.className = 'plb-range';
      inp.id = 'plb-s' + i;
      inp.min = '0';
      inp.max = '10';
      inp.step = '1';
      inp.value = String(state.v[i] || 0);

      var pole = document.createElement('span');
      pole.className = 'pole';
      pole.textContent = ax.lo + ' → ' + ax.hi;

      var val = document.createElement('span');
      val.className = 'plb-sval';

      function paintVal() {
        var v = Number(inp.value) || 0;
        val.textContent = v ? String(v) : 'неважно';
        inp.classList.toggle('is-any', !v);
      }
      paintVal();

      inp.addEventListener('input', function () {
        state.v[i] = Number(inp.value) || 0;
        paintVal();
        refreshBuilder();
      });

      row.appendChild(lab);
      row.appendChild(inp);
      row.appendChild(pole);
      row.appendChild(val);
      el.sliders.appendChild(row);
    });
  }

  function refreshBuilder() {
    var found = albums.filter(function (a) { return matches(a, state); });
    var will = Math.min(SIZES, capacity(found));

    if (el.sum) {
      el.sum.textContent = '';
      var b1 = document.createElement('b');
      b1.textContent = 'Подходит альбомов: ' + found.length;
      var sep = document.createTextNode(' · треков наберётся ');
      var b2 = document.createElement('b');
      b2.textContent = will + ' из ' + SIZES;
      el.sum.appendChild(b1); el.sum.appendChild(sep); el.sum.appendChild(b2);
      el.sum.classList.toggle('is-warn', will < SIZES);
    }

    if (!el.side) return;
    if (el.sideHero) {
      var hero = randomHeroPreview();
      el.sideHero.style.backgroundImage = hero ? 'url("' + hero + '")' : '';
      el.sideHero.hidden = !hero;
    }
    el.sideName.textContent = titleFor(state);
    el.sideMeta.textContent = will > 0 ? (will + ' трек(ов) · ' + found.length + ' альбом(ов)') : 'пока пусто';
    el.sideList.textContent = '';

    var src = filtered(state).slice(0, will);
    if (!src.length) {
      var li0 = document.createElement('li');
      li0.textContent = 'Ничего не подходит — ослабь фильтры';
      el.sideList.appendChild(li0);
      return;
    }
    src.forEach(function (a, i) {
      var li = document.createElement('li');
      var n = document.createElement('i'); n.textContent = String(i + 1);
      var b = document.createElement('b'); b.textContent = a.artist;
      li.appendChild(n); li.appendChild(b);
      li.appendChild(document.createTextNode(' — ' + a.title));
      el.sideList.appendChild(li);
    });
  }

  function randomHeroPreview() {
    if (!heroes.length || state.heroPreview) return state.heroPreview || '';
    state.heroPreview = cfg.base + '/covers/heroes/' + encodeURIComponent(heroes[Math.floor(Math.random() * heroes.length)]);
    return state.heroPreview;
  }

  function resetBuilder() {
    state.country = []; state.label = []; state.genre = [];
    state.v = [0, 0, 0, 0];
    state.title = ''; state.hero = ''; state.items = [];
    state.savedId = null; state.savedSlug = null;
    refreshOptions();
    buildSliders();
    refreshBuilder();
  }

  /* ---------- сборка подборки ---------- */

  function createPlaylist() {
    var found = filtered(state);
    var items = pickTracks(found, SIZES);
    if (!items.length) {
      toast('Не получилось собрать подборку — ослабь фильтры');
      return;
    }
    state.items = items;
    state.hero = randomHero();
    state.title = titleFor(state);
    state.savedId = null;
    state.savedSlug = null;
    saveDraft();
    showResult(true);
    setShareButton();
    loadTracksForItems(state.items);
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        title: state.title, hero: state.hero, items: state.items,
        country: state.country, label: state.label, genre: state.genre, v: state.v
      }));
    } catch (e) {}
  }

  /* ---------- фильтры из URL (?c=...&l=...&g=...&v=0,0,0,0) ---------- */

  function applyParamsFromURL() {
    var q = new URLSearchParams(location.search);
    if (!(q.get('c') || q.get('l') || q.get('g') || q.get('v'))) return false;
    state.country = splitVal(q.get('c'));
    state.label = splitVal(q.get('l'));
    state.genre = splitVal(q.get('g')).slice(0, MAX_GENRES);
    var vv = splitVal(q.get('v'), ',');
    state.v = [0, 0, 0, 0];
    for (var i = 0; i < 4; i++) state.v[i] = Math.max(0, Math.min(10, Number(vv[i]) || 0));
    return true;
  }

  /* ---------- результат и плеер ---------- */

  /* есть ли у элемента собственные данные трека (из JSON или привязанные из кэша по id) */
  function hasOwnTrack(it) {
    var t = it && it.track;
    if (!t) return false;
    return !!(t.src || t.title);
  }

  function trackTitle(it, a) {
    if (!hasOwnTrack(it)) return '';
    var tr = resolveTrack(it, a);
    return (tr && tr.title) || '';
  }

  /* трек подборки для плеера: сам элемент, если у него есть данные; иначе ищем
     в кэше альбома трек с тем же id (или по позиции n). Первый попавшийся трек
     подставлять нельзя — тогда все строки показывают одно и то же название. */
  function resolveTrack(it, a) {
    var t = it && it.track;
    var list = albumTracks(a);
    if (!list.length) return hasOwnTrack(it) ? t : null;
    if (t) {
      if (t.id) {
        for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(t.id)) return list[i];
      }
      if (t.n) {
        var n = Number(t.n);
        for (var j = 0; j < list.length; j++) if (Number(list[j].n) === n) return list[j];
      }
      if (t.src) return t;
      return null;
    }
    return list[0];
  }

  /* данные трека для строки списка: только явно известные (из json или привязанные из кэша) */
  function ownTrack(it, a) {
    if (!hasOwnTrack(it)) return null;
    return resolveTrack(it, a);
  }

  function renderResultShell() {
    var st = state;
    bindTracks(st.items);
    var total = 0;
    st.items.forEach(function (it) {
      var a = albumsByKey[it.key];
      var tr = resolveTrack(it, a);
      if (tr && tr.dur) total += Number(tr.dur) || 0;
    });

    if (el.result) el.result.hidden = false;

    if (el.heroImg) {
      var heroSrc = st.hero;
      if (!heroSrc && st.items.length) {
        var a0 = albumsByKey[st.items[0].key];
        if (a0 && a0.cover) heroSrc = cfg.base + '/' + a0.cover;
      }
      if (heroSrc) {
        el.heroImg.src = heroSrc;
        el.heroImg.alt = '';
        el.heroImg.hidden = false;
      } else {
        el.heroImg.removeAttribute('src');
        el.heroImg.hidden = true;
      }
    }
    if (el.heroTitle) el.heroTitle.textContent = st.title || titleFor(st);
    if (el.heroMeta) {
      var parts = [st.items.length + ' из ' + SIZES + ' треков'];
      if (total) parts.push(fmtTotal(total));
      if (state.dateLabel) parts.push(state.dateLabel);
      else if (cfg.page === 'builder') parts.push('собрано ' + new Date().toLocaleDateString('ru-RU'));
      el.heroMeta.textContent = parts.join(' · ');
    }
    if (el.shareBtn) {
      el.shareBtn.hidden = !st.items.length;
      if (cfg.page === 'pl') el.shareBtn.textContent = 'Скопировать ссылку';
    }

    if (!el.tracks) return;
    el.tracks.textContent = '';

    st.items.forEach(function (it, i) {
      var a = albumsByKey[it.key];
      if (!a) return;

      var li = document.createElement('li');
      li.className = 'plb-track';
      li.dataset.i = String(i);

      var n = document.createElement('span');
      n.className = 'n';
      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1);
      n.appendChild(num);

      var body = document.createElement('span');
      body.className = 'a';

      var artist = document.createElement('a');
      artist.href = cfg.base + (a.artist_url || ('/bands/' + a.key + '.html'));
      artist.textContent = a.artist;
      artist.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });

      var t = document.createElement('span');
      t.className = 't';
      var tr = ownTrack(it, a);
      var ttl = trackTitle(it, a);
      t.textContent = ' ' + (ttl || 'трек ' + (i + 1));
      if (!ttl) t.classList.add('is-placeholder');
      if (!tr || !tr.id) t.style.display = 'none';

      var al = document.createElement('span');
      al.className = 'al';
      var alLink = document.createElement('a');
      alLink.href = cfg.base + a.url;
      alLink.textContent = '«' + a.title + '»';
      alLink.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
      al.appendChild(alLink);

      body.appendChild(artist);
      body.appendChild(t);
      body.appendChild(al);

      var d = document.createElement('span');
      d.className = 'd';
      d.textContent = tr && tr.dur ? fmtTime(tr.dur) : '';

      li.appendChild(n); li.appendChild(body); li.appendChild(d);
      li.addEventListener('click', function () { playIndex(i); });
      el.tracks.appendChild(li);
    });

    renderNowLine();
    setPlayIcon(false);
    updateProgress(0, 0);
  }

  function markCurrent() {
    if (!el.tracks) return;
    Array.prototype.forEach.call(el.tracks.children, function (li) {
      var isCur = Number(li.dataset.i) === current;
      li.classList.toggle('is-cur', isCur);
      var n = li.querySelector('.n');
      if (!n) return;
      var eq = n.querySelector('.eq');
      var num = n.querySelector('.num');
      if (isCur) {
        if (num) num.style.display = 'none';
        if (!eq) {
          eq = document.createElement('span');
          eq.className = 'eq';
          eq.innerHTML = '<i></i><i></i><i></i>';
          n.appendChild(eq);
        }
        eq.classList.toggle('is-on', playing);
      } else {
        if (eq) eq.remove();
        if (num) num.style.display = '';
      }
    });
  }

  function renderNowLine() {
    if (!el.now) return;
    el.now.textContent = '';
    if (current < 0 || !state.items[current] || !state.items.length) {
      el.now.textContent = state.items.length ? 'Нажми на трек, чтобы слушать' : '';
      return;
    }
    var it = state.items[current];
    var a = albumsByKey[it.key];
    el.now.appendChild(document.createTextNode('Сейчас играет: '));
    var b = document.createElement('b');
    b.textContent = (a ? a.artist + ' — ' : '') + trackTitle(it, a);
    el.now.appendChild(b);
  }

  function setPlayIcon(isPlaying) {
    if (!el.playBtn) return;
    el.playBtn.setAttribute('aria-label', isPlaying ? 'Пауза' : 'Играть');
    el.playBtn.innerHTML = isPlaying
      ? '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  }

  function updateProgress(cur, dur) {
    if (!el.progFill) return;
    var pct = dur ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
    el.progFill.style.width = pct + '%';
    if (el.progCur) el.progCur.textContent = fmtTime(cur);
    if (el.progDur) el.progDur.textContent = dur ? fmtTime(dur) : '—';
    if (el.playBtn) el.playBtn.classList.toggle('is-paused', !playing && cur > 0);
    if (el.progTrack) {
      var p = el.progCur ? el.progCur.parentNode : null;
      if (p) p.classList.toggle('is-live', cur > 0 || playing);
    }
  }

  function iframeSrc(a, tr) {
    var id = a.bandcamp_id;
    var t = tr && tr.id ? '/track=' + encodeURIComponent(tr.id) : '';
    return BC_EMBED + 'album=' + encodeURIComponent(id) + t +
      '/size=large/bgcol=0d0c0b/linkcol=b08e5a/tracklist=false/artwork=none/transparent=true/';
  }

  /* текущая позиция для iframe-режима: реальный старт + оффсет перемотки */
  function iframePosition() {
    return iframeOffset + (playing ? (Date.now() - iframeStartedAt) / 1000 : 0);
  }

  function clearPlayer() {
    playing = false;
    playingIndex = -1;
    clearIframeTimer();
    if (audio) {
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) {}
      audio = null;
    }
    if (iframe) {
      iframe.classList.remove('is-playing');
      try { iframe.src = 'about:blank'; } catch (e) {}
      iframe = null;
    }
    iframeOffset = 0;
    if (el.frameBox) { el.frameBox.textContent = ''; el.frameBox.hidden = true; el.frameBox.classList.remove('is-live'); }
    if (el.loadingTrack) el.loadingTrack.hidden = true;
    document.body.classList.remove('plb-playing');
  }

  function stopPlayback() {
    clearPlayer();
    setPlayIcon(false);
    markCurrent();
    updateProgress(0, 0);
    renderNowLine();
  }

  function startAudio(it, a) {
    mode = 'audio';
    audio = new Audio();
    audio.preload = 'auto';
    audio.src = it.track.src;

    audio.addEventListener('timeupdate', function () {
      if (audio) updateProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : (it.track.dur || 0));
    });
    audio.addEventListener('loadedmetadata', function () {
      if (audio) updateProgress(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : (it.track.dur || 0));
    });
    audio.addEventListener('ended', function () {
      if (current < state.items.length - 1) playIndex(current + 1); else stopPlayback();
    });
    audio.addEventListener('error', function () {
      /* ссылка протухла или недоступна — откатываемся на официальный iframe */
      startIframe(it, a);
    });

    playing = true;
    setPlayIcon(true);
    markCurrent();
    document.body.classList.add('plb-playing');

    var p = audio.play();
    if (p && p.catch) {
      p.catch(function () {
        /* автозапуск заблокирован браузером — играем через iframe */
        startIframe(it, a);
      });
    }
  }

  function clearIframeTimer() {
    if (iframeTimer) { clearTimeout(iframeTimer); iframeTimer = null; }
  }

  function iframeTick() {
    if (mode !== 'iframe' || !iframe) return;
    if (!playing) return;
    var cur = iframePosition();
    updateProgress(Math.min(cur, iframeDuration), iframeDuration);
    if (cur >= iframeDuration) {
      if (current < state.items.length - 1) playIndex(current + 1);
      else stopPlayback();
      return;
    }
    iframeTimer = setTimeout(iframeTick, 1000);
  }

  function startIframe(it, a, startAt, keepOffset) {
    var at = Math.max(0, Number(startAt) || 0);
    var keep = !!keepOffset;
    if (!keep) clearPlayer();
    mode = 'iframe';

    if (el.frameBox) {
      el.frameBox.hidden = false;
      el.frameBox.classList.add('is-live');
      el.frameBox.textContent = '';
      var f = document.createElement('iframe');
      f.src = iframeSrc(a, it.track);
      f.setAttribute('allow', 'autoplay');
      f.setAttribute('frameborder', '0');
      f.setAttribute('seamless', '');
      f.tabIndex = -1;
      f.setAttribute('aria-hidden', 'true');
      f.title = (a.artist || '') + ' — ' + trackTitle(it, a);
      el.frameBox.appendChild(f);
      iframe = f;
    }

    playing = true;
    setPlayIcon(true);
    markCurrent();
    document.body.classList.add('plb-playing');

    var dur = Number((it.track && it.track.dur) || (resolveTrack(it, a) || {}).dur) || 0;
    iframeDuration = dur || 240;
    iframeOffset = at;
    iframeStartedAt = Date.now();
    updateProgress(at, iframeDuration);

    clearIframeTimer();
    iframeTimer = setTimeout(iframeTick, 1000);
  }

  function playIndex(i) {
    var it = state.items[i];
    if (!it) return;
    var a = albumsByKey[it.key];
    if (!a) return;

    if (it.track && it.track.src) {
      /* аудио */
    } else {
      var cached = albumTracks(a);
      if (cached.length) {
        if (it.track && it.track.id) {
          var found = null;
          for (var k = 0; k < cached.length; k++) if (cached[k].id === it.track.id) found = cached[k];
          if (found) it.track = found;
        }
        if (!it.track || !it.track.src) it.track = cached[0];
      }
    }

    /* тот же трек: пауза / продолжение */
    if (i === current) {
      if (playing) {
        if (mode === 'audio' && audio) {
          playing = false;
          audio.pause();
          setPlayIcon(false); markCurrent();
          document.body.classList.remove('plb-playing');
        } else {
          var pausedAt = iframeOffset + (Date.now() - iframeStartedAt) / 1000;
          playing = false;
          clearIframeTimer();
          if (iframe) { try { iframe.src = 'about:blank'; } catch (e) {} }
          iframe = null;
          if (el.frameBox) { el.frameBox.textContent = ''; el.frameBox.hidden = true; }
          iframeOffset = pausedAt;
          updateProgress(pausedAt, iframeDuration);
          setPlayIcon(false); markCurrent();
          document.body.classList.remove('plb-playing');
        }
        return;
      }
      if (mode === 'audio' && audio) {
        playing = true;
        audio.play().catch(function () { startIframe(it, a); });
        setPlayIcon(true); markCurrent();
        document.body.classList.add('plb-playing');
        return;
      }
      /* iframe на паузе: перезапускаем с сохранённой позиции */
      var resumeAt = iframeOffset || 0;
      startIframe(it, a, resumeAt, false);
      return;
    }

    clearPlayer();
    current = i;
    renderNowLine();
    markCurrent();

    var canAudio = !!(it.track && it.track.src && global.Audio);
    if (canAudio) startAudio(it, a);
    else startIframe(it, a);
  }

  function toggle() {
    if (current < 0) { playIndex(0); return; }
    playIndex(current);
  }

  function next(delta) {
    if (!state.items.length) return;
    var i = current + delta;
    if (i < 0) i = state.items.length - 1;
    if (i >= state.items.length) i = 0;
    playIndex(i);
  }

  function seek(e) {
    if (!el.progTrack || current < 0) return;
    var rect = el.progTrack.getBoundingClientRect();
    var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    var pct = Math.max(0, Math.min(1, x / rect.width));
    if (mode === 'audio' && audio) {
      if (audio.duration) {
        audio.currentTime = pct * audio.duration;
        updateProgress(audio.currentTime, audio.duration);
      }
      return;
    }
    /* iframe не умеет перематываться: перезапускаем плеер с нужной позиции */
    if (mode === 'iframe' && iframeDuration) {
      var it = state.items[current];
      var a = albumsByKey[it.key];
      if (!a) return;
      var at = pct * iframeDuration;
      var wasPlaying = playing;
      startIframe(it, a, at, false);
      if (!wasPlaying) {
        iframeOffset = at;
        playing = false;
        clearIframeTimer();
        if (iframe) { try { iframe.src = 'about:blank'; } catch (e2) {} iframe = null; }
        if (el.frameBox) { el.frameBox.textContent = ''; el.frameBox.hidden = true; }
        setPlayIcon(false); markCurrent();
        document.body.classList.remove('plb-playing');
        updateProgress(at, iframeDuration);
      }
    }
  }

  function showResult(fresh) {
    stopPlayback();
    current = -1;
    renderResultShell();
    if (el.result && el.result.scrollIntoView) {
      el.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (fresh) setShareButton();
  }

  /* ---------- сохранение и шаринг ---------- */

  function payload() {
    return {
      title: state.title || titleFor(state),
      params: { country: state.country, label: state.label, genre: state.genre, v: state.v },
      items: state.items.map(function (it) {
        var tr = it.track;
        return tr ? { key: it.key, track: { id: tr.id, n: tr.n, title: tr.title, dur: tr.dur } } : { key: it.key, track: null };
      }),
      hero: String(state.hero || '').indexOf(cfg.base + '/') === 0 ? state.hero.slice(cfg.base.length + 1) : state.hero
    };
  }

  function slugify(s) {
    var map = {
      'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y',
      'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u',
      'ф':'f','х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'
    };
    return String(s || '').toLowerCase().split('').map(function (c) { return map[c] || c; }).join('')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  }

  function makeSlug() {
    var base = slugify(state.title || 'playlist') || 'playlist';
    return base + '-' + Math.random().toString(36).slice(2, 7);
  }

  function ensureAuth() {
    return new Promise(function (resolve) {
      if (!cfg.sb) { resolve(null); return; }
      cfg.sb.auth.getSession().then(function (res) {
        resolve((res && res.data && res.data.session && res.data.session.user) || null);
      }).catch(function () { resolve(null); });
    });
  }

  function authBar() {
    var box = $('plb-auth');
    if (!box) return;
    box.hidden = false;
    var link = $('plb-auth-link');
    if (link) link.href = cfg.base + '/profile.html';
    var mine = $('plb-auth-mine');
    if (mine) mine.href = cfg.base + '/playlists.html';
  }

  function saveRow(data, isUpdate) {
    var q = isUpdate
      ? cfg.sb.from('playlists').update(data).eq('id', state.savedId).select('id,slug').single()
      : cfg.sb.from('playlists').insert(data).select('id,slug').single();
    return q.then(function (res) {
      if (res.error) throw res.error;
      state.savedId = res.data.id;
      state.savedSlug = res.data.slug;
      setShareButton();
      if (el.saveBtn) el.saveBtn.textContent = 'Сохранить изменения';
      return res.data;
    });
  }

  function savePlaylist() {
    if (!state.items.length) return;
    ensureAuth().then(function (u) {
      if (!u) { authBar(); return; }
      var data = {
        user_id: u.id,
        title: payload().title,
        params: payload().params,
        items: payload().items,
        hero: payload().hero,
        updated_at: new Date().toISOString()
      };
      var isUpd = !!state.savedId;
      if (!isUpd) data.slug = makeSlug();
      saveRow(data, isUpd).then(function () {
        toast(isUpd ? 'Изменения сохранены' : 'Подборка сохранена в профиле');
      }).catch(function (e) {
        console.warn('playlists save:', e && e.message);
        toast('Не получилось сохранить подборку');
      });
    });
  }

  function sharePlaylist() {
    if (!state.items.length) return;
    ensureAuth().then(function (u) {
      if (!u) { authBar(); return; }
      if (state.savedSlug) {
        copyShare(location.origin + cfg.base + '/pl.html?slug=' + encodeURIComponent(state.savedSlug));
        return;
      }
      var data = {
        user_id: u.id,
        title: payload().title,
        params: payload().params,
        items: payload().items,
        hero: payload().hero,
        slug: makeSlug(),
        updated_at: new Date().toISOString()
      };
      saveRow(data, false).then(function (row) {
        copyShare(location.origin + cfg.base + '/pl.html?slug=' + encodeURIComponent(row.slug));
      }).catch(function () {
        toast('Не получилось создать ссылку');
      });
    });
  }

  function copyShare(url) {
    var ok = function () { toast('Ссылка скопирована'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(ok).catch(function () { prompt('Скопируйте ссылку:', url); });
    } else {
      prompt('Скопируйте ссылку:', url);
    }
  }

  function setShareButton() {
    if (!el.shareBtn || cfg.page !== 'builder') return;
    el.shareBtn.textContent = state.savedSlug ? 'Скопировать ссылку' : 'Поделиться ссылкой';
  }

  /* ---------- auth-состояние ---------- */

  function watchAuth() {
    if (!cfg.sb) return;
    cfg.sb.auth.getSession().then(function (res) {
      user = (res && res.data && res.data.session && res.data.session.user) || null;
      paintAuth();
    }).catch(function () {});
    if (cfg.sb.auth.onAuthStateChange) {
      cfg.sb.auth.onAuthStateChange(function (_ev, session) {
        user = (session && session.user) || null;
        paintAuth();
      });
    }
  }

  function paintAuth() {
    if (el.authHint) {
      if (!user) authBar();
      el.authHint.textContent = user
        ? 'Вы вошли — подборку можно сохранить в профиле и поделиться ссылкой'
        : 'Сохранять подборки и делиться ими могут только зарегистрированные пользователи';
      el.authHint.classList.toggle('is-in', !!user);
    }
    if (el.authLink) el.authLink.hidden = !!user;
    if (el.authMine) el.authMine.hidden = !user;
  }

  /* ---------- страница /pl.html ---------- */

  function loadSlug(slug) {
    if (!slug) {
      if (el.loading) el.loading.textContent = 'Подборка не найдена.';
      return;
    }
    cfg.sb = cfg.sb || global.__atm || global.supabase || null;
    if (!cfg.sb) {
      if (el.loading) el.loading.textContent = 'Загружаем подборку…';
      return;
    }
    cfg.sb.from('playlists')
      .select('id,slug,user_id,title,params,items,hero,created_at')
      .eq('slug', slug)
      .maybeSingle()
      .then(function (res) {
        var row = res && res.data;
        if (!row) {
          if (el.loading) el.loading.textContent = 'Подборка не найдена — возможно, ссылка устарела.';
          return;
        }
        state.row = row;
        state.savedId = row.id;
        state.savedSlug = row.slug;
        state.title = row.title || 'Подборка';
        state.items = Array.isArray(row.items) ? row.items : [];
        state.hero = row.hero ? (row.hero.indexOf('http') === 0 ? row.hero : cfg.base + '/' + row.hero) : '';

        if (el.loading) el.loading.hidden = true;
        /* #plb скрыт и на странице конструктора, но там это единственное содержимое */
        if (el.builder && cfg.page === 'pl') el.builder.hidden = true;
        if (el.plHead) el.plHead.hidden = false;
        state.dateLabel = row.created_at ? 'собрано ' + new Date(row.created_at).toLocaleDateString('ru-RU') : '';
        if (el.plDate) el.plDate.textContent = state.dateLabel;

        document.title = (state.title || 'Подборка') + ' — Atmospheric';
        waitForAlbums(function () {
          renderResultShell();
          loadTracksForItems(state.items);
        });
        if (el.result) el.result.scrollIntoView({ block: 'start' });
        if (el.plAuthor) { el.plAuthor.hidden = true; }
        loadAuthor(row.user_id);
        renderOwnerActions(row);
      })
      .catch(function () {
        if (el.loading) el.loading.textContent = 'Не удалось загрузить подборку.';
      });
  }

  function loadAuthor(uid) {
    if (!uid || !cfg.sb || !el.plAuthor) return;
    cfg.sb.from('profiles').select('username').eq('id', uid).maybeSingle().then(function (res) {
      var name = res && res.data && res.data.username;
      if (!name) return;
      el.plAuthor.textContent = '· ' + name;
      el.plAuthor.href = cfg.base + '/u.html?id=' + encodeURIComponent(uid);
      el.plAuthor.hidden = false;
    }).catch(function () {});
  }

  function renderOwnerActions(row) {
    ensureAuth().then(function (u) {
      var mine = !!u && u.id === row.user_id;
      if (el.plEdit) el.plEdit.hidden = !mine;
      if (el.plDelete) el.plDelete.hidden = !mine;
    });
  }

  var deleting = false;
  function deleteRow() {
    if (!state.savedId || !deleting) return;
    cfg.sb.from('playlists').delete().eq('id', state.savedId).then(function (res) {
      if (res.error) { toast('Не получилось удалить'); return; }
      toast('Подборка удалена');
      setTimeout(function () { location.href = cfg.base + '/playlists.html'; }, 800);
    });
  }

  /* ---------- инициализация ---------- */

  function bindPlayer() {
    if (el.playBtn) el.playBtn.addEventListener('click', toggle);
    if (el.nextBtn) el.nextBtn.addEventListener('click', function () { next(1); });
    if (el.prevBtn) el.prevBtn.addEventListener('click', function () { next(-1); });
    if (el.progTrack) el.progTrack.addEventListener('click', seek);
    if (cfg.page === 'builder') {
      if (el.rebuildBtn) el.rebuildBtn.addEventListener('click', createPlaylist);
      if (el.saveBtn) el.saveBtn.addEventListener('click', savePlaylist);
      if (el.shareBtn) el.shareBtn.addEventListener('click', sharePlaylist);
      if (el.resetBtn) el.resetBtn.addEventListener('click', function () {
        resetBuilder();
        if (el.builder) el.builder.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      if (el.createBtn) el.createBtn.addEventListener('click', createPlaylist);
    } else if (el.shareBtn) {
      el.shareBtn.addEventListener('click', function () {
        copyShare(location.origin + cfg.base + '/pl.html?slug=' + encodeURIComponent(state.savedSlug || ''));
      });
    }
    if (el.deleteBtn) {
      el.deleteBtn.addEventListener('click', function () {
        if (!deleting) {
          deleting = true;
          el.deleteBtn.textContent = 'Точно удалить?';
          el.deleteBtn.classList.add('is-armed');
          var label = el.plDelete.dataset.label || 'Удалить подборку';
          setTimeout(function () { deleting = false; el.deleteBtn.textContent = label; el.deleteBtn.classList.remove('is-armed'); }, 3500);
          return;
        }
        deleteRow();
      });
    }
  }

  function initBuilder() {
    refreshOptions();
    buildSliders();

    var fromUrl = applyParamsFromURL();
    if (fromUrl) {
      refreshOptions();
      buildSliders();
      var q = new URLSearchParams(location.search);
      if (q.get('auto') === '1') { createPlaylist(); return; }
    } else {
      try {
        var draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
        if (draft && Array.isArray(draft.items) && draft.items.length) {
          state.title = draft.title || '';
          state.hero = draft.hero ? (draft.hero.indexOf('http') === 0 ? draft.hero : cfg.base + '/' + draft.hero) : '';
          state.items = draft.items;
          showResult(false);
          loadTracksForItems(state.items);
          refreshBuilder();
        }
      } catch (e) {}
    }
    refreshBuilder();
  }

  var supabaseWaiters = [];
  function whenClientReady(done) {
    if (cfg.sb) { done(true); return; }
    if (done) supabaseWaiters.push(done);
    if (_supabasePolling) return;
    _supabasePolling = true;
    var tries = 0;
    (function tick() {
      if (!cfg.sb) cfg.sb = global.__atm || global.supabase || null;
      if (cfg.sb) {
        _supabasePolling = false;
        supabaseWaiters.splice(0).forEach(function (fn) { fn(true); });
        return;
      }
      if (++tries > 80) {
        _supabasePolling = false;
        supabaseWaiters.splice(0).forEach(function (fn) { fn(false); });
        return;
      }
      setTimeout(tick, 50);
    })();
  }
  var _supabasePolling = false;

  function embedFallback() {
    if (albums.length) return;
    try {
      var raw = document.documentElement.getAttribute('data-atmos-albums');
      if (!raw) return;
      albums = JSON.parse(raw);
      albumsByKey = {};
      albums.forEach(function (a) { albumsByKey[a.key] = a; });
      markAlbumsReady();
    } catch (e) {}
  }

  function init() {
    cfg.base = String(global.ATMOSPHERIC_BASE == null ? '' : global.ATMOSPHERIC_BASE).replace(/\/$/, '');
    el.page = $('pl-page') || $('plb');
    if (!el.page) return;

    cfg.page = $('pl-page') ? 'pl' : 'builder';
    state.slug = (new URLSearchParams(location.search).get('slug') || '').trim();
    cfg.sb = global.__atm || global.supabase || null;

    el.loading = $('pl-loading');
    el.plHead = $('pl-head');
    el.plDate = $('pl-date');
    el.plAuthor = $('pl-author');
    el.plEdit = $('pl-edit');
    el.plDelete = $('pl-delete');
    el.deleteBtn = $('pl-delete');
    el.builder = cfg.page === 'builder' ? $('plb') : null;
    el.sliders = $('plb-sliders');
    el.sum = $('plb-sum');
    el.chips = {
      country: $('plb-chips-country'),
      label: $('plb-chips-label'),
      genre: $('plb-chips-genre')
    };
    el.side = document.querySelector('.plb-side');
    el.sideHero = $('plb-side-hero');
    el.sideName = $('plb-side-name');
    el.sideMeta = $('plb-side-meta');
    el.sideList = $('plb-side-list');
    el.createBtn = $('plb-create');
    el.resetBtn = $('plb-reset');
    el.authHint = $('plb-auth-hint');
    el.authLink = $('plb-auth-link');
    el.authMine = $('plb-auth-mine');

    el.result = $('plb-result');
    el.heroImg = $('plb-hero-img');
    el.heroTitle = $('plb-hero-title');
    el.heroMeta = $('plb-hero-meta');
    el.rebuildBtn = $('plb-rebuild');
    el.playBtn = $('plb-play');
    el.prevBtn = $('plb-prev');
    el.nextBtn = $('plb-next');
    el.progTrack = $('plb-prog-track');
    el.progFill = $('plb-prog-fill');
    el.progCur = $('plb-prog-cur');
    el.progDur = $('plb-prog-dur');
    el.now = $('plb-now');
    el.tracks = $('plb-tracks');
    el.frameBox = $('plb-frame');
    el.saveBtn = $('plb-save');
    el.shareBtn = $('plb-share');
    if (el.plDelete) el.plDelete.dataset.label = el.plDelete.textContent;

    if (el.result) el.result.hidden = true;
    if (el.plEdit) el.plEdit.hidden = true;
    if (el.plDelete) el.plDelete.hidden = true;
    bindPlayer();
    if (cfg.page === 'builder') watchAuth();

    loadAlbums().then(function () {
      return loadHeroes();
    }).then(function () {
      if (cfg.page === 'pl') {
        var q = new URLSearchParams(location.search);
        var slug = (q.get('slug') || '').trim();
        if (!slug) {
          if (el.loading) { el.loading.hidden = false; el.loading.textContent = 'Ссылка на подборку неполная. Соберите свою в конструкторе.'; }
          return;
        }
        return;
      }
      initBuilder();
    }).catch(function (e) {
      console.warn('playlist-builder:', e);
      embedFallback();
      if (!albums.length) {
        if (el.loading) el.loading.textContent = 'Не удалось загрузить данные конструктора.';
        if (el.sum) el.sum.textContent = 'Не удалось загрузить данные конструктора.';
      } else if (cfg.page === 'builder') {
        initBuilder();
      }
    });

    /* страницы грузят supabase-js после этого скрипта — ждём клиент, если его ещё нет */
    whenClientReady(function (ok) {
      if (!ok) {
        if (cfg.page === 'pl' && !state.savedSlug && el.loading) {
          el.loading.hidden = false;
          el.loading.textContent = 'Не удалось загрузить подборку — нет связи с сервером.';
        }
        return;
      }
      if (cfg.page === 'pl') {
        if (!state.slug) return;
        if (!albums.length && el.loading) { el.loading.hidden = false; el.loading.textContent = 'Загружаем подборку…'; }
        waitForAlbums(function () {
          if (state.slug && !state.savedSlug && !state.loadingSlug) {
            state.loadingSlug = true;
            loadSlug(state.slug);
          }
        });
      } else if (el.authHint) {
        watchAuth();
      }
    });

    if (cfg.page === 'builder') {
      global.PlaylistBuilder = { toast: toast };
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
