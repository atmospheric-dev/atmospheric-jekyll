(function () {
  var STATION = encodeURIComponent('сибирская_станция_2.0');
  var BASE = 'https://sibstation2.ru';
  var API = BASE + '/api/nowplaying/' + STATION;
  var STREAM = BASE + '/listen/' + STATION + '/radio.mp3';
  var TITLE_FALLBACK = 'Сибирская Станция 2.0';

  var KEYS = {
    wanted: 'atmos_radio_wanted',
    playing: 'atmos_radio_playing'
  };
  var TS_KEY = 'atmos_radio_ts';
  var STALE_MS = 30 * 60 * 1000;

  var ICON_PLAY = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/></svg>';

  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  var track = null;
  try { track = JSON.parse(ls.get('atmos_radio_track') || 'null'); } catch (e) { track = null; }

  var plain = new Audio();
  plain.preload = 'none';
  plain.src = STREAM;

  var bar = null;
  var needsGesture = false;

  function now() { return Date.now(); }

  function wanted() { return ls.get(KEYS.wanted) === '1'; }

  function setWanted(on) {
    ls.set(KEYS.wanted, on ? '1' : '0');
    ls.set(TS_KEY, String(now()));
  }

  function isPlaying() {
    return !plain.paused;
  }

  function startStream() {
    var p = plain.play();
    if (p && typeof p.catch === 'function') p.catch(function () {});
  }

  function play() {
    setWanted(true);
    ls.set(KEYS.playing, '1');
    startStream();
    render();
  }

  function pause() {
    setWanted(true);
    ls.set(KEYS.playing, '0');
    plain.pause();
    render();
  }

  function stop() {
    setWanted(false);
    ls.set(KEYS.playing, '0');
    plain.pause();
    plain.removeAttribute('src');
    plain.load();
    plain.src = STREAM;
    render();
  }

  function toggle() {
    if (isPlaying()) { pause(); return; }
    play();
  }

  function applyTrack(data) {
    var np = data && data.now_playing && data.now_playing.song;
    if (np) {
      track = {
        title: np.title || TITLE_FALLBACK,
        artist: np.artist || (data.station && data.station.name) || '',
        art: np.art || ''
      };
    } else if (data && data.station) {
      track = { title: data.station.name || TITLE_FALLBACK, artist: '', art: '' };
    }
    if (track) ls.set('atmos_radio_track', JSON.stringify(track));
    render();
  }

  function loadNow() {
    fetch(API)
      .then(function (r) { return r.json(); })
      .then(applyTrack)
      .catch(function () {});
  }



  function setText(el, value) {
    if (el && el.textContent !== value) el.textContent = value;
  }

  function setIcon(btn, playing) {
    if (!btn) return;
    btn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    btn.setAttribute('aria-label', playing ? 'Пауза' : 'Включить');
  }

  function render() {
    var playing = isPlaying();
    var on = wanted();
    var hasBar = playing || on;
    var wantedPlaying = ls.get(KEYS.playing) === '1';

    var title = (track && track.title) || TITLE_FALLBACK;
    var artist = (track && track.artist) || 'нажмите play';
    if (on && !playing) artist = wantedPlaying ? 'нажмите для запуска' : 'на паузе';
    var art = (track && track.art) || '';

    setIcon(document.getElementById('radio-play'), playing);
    var stopBtn = document.getElementById('radio-stop');
    if (stopBtn) stopBtn.classList.toggle('is-armed', hasBar);

    var artEl = document.getElementById('radio-art');
    if (artEl) artEl.style.backgroundImage = art ? 'url("' + art + '")' : '';
    setText(document.getElementById('radio-title'), title);
    setText(document.getElementById('radio-artist'), artist);

    var barArt = document.getElementById('radio-bar-art');
    if (barArt) barArt.style.backgroundImage = art ? 'url("' + art + '")' : '';
    setText(document.getElementById('radio-bar-title'), title);
    setText(document.getElementById('radio-bar-artist'), artist);
    setIcon(document.getElementById('radio-bar-toggle'), playing);
    setText(document.getElementById('radio-bar-msg'), playing ? 'в эфире' : (wantedPlaying ? 'продолжить' : 'пауза'));

    if (bar) {
      bar.className = 'radio-bar' + (playing ? ' is-playing' : (on ? ' is-paused' : ''));
      bar.hidden = !hasBar;
      var barStop = document.getElementById('radio-bar-stop');
      if (barStop) barStop.hidden = !hasBar;
    }
  }

  function resumeIfNeeded() {
    if (!wanted() || ls.get(KEYS.playing) !== '1') return;
    var ts = parseInt(ls.get(TS_KEY) || '0', 10);
    if (now() - ts >= STALE_MS) return;
    needsGesture = true;
    startStream();
  }

  function bindBar() {
    bar = document.getElementById('radio-bar');
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';

    document.getElementById('radio-bar-toggle').addEventListener('click', toggle);
    document.getElementById('radio-bar-stop').addEventListener('click', stop);

    document.getElementById('radio-bar-track').addEventListener('click', function () {
      if (location.pathname !== '/') location.href = '/';
    });

    resumeIfNeeded();
  }

  function bindBlock() {
    var playBtn = document.getElementById('radio-play');
    if (!playBtn || playBtn.dataset.bound) return;
    playBtn.dataset.bound = '1';
    playBtn.addEventListener('click', toggle);
    document.getElementById('radio-stop').addEventListener('click', stop);
  }

  plain.addEventListener('playing', function () {
    if (needsGesture) {
      needsGesture = false;
      ls.set(KEYS.playing, '0');
      plain.pause();
      plain.src = STREAM;
      render();
      return;
    }
    ls.set(KEYS.playing, '1');
    if (!wanted()) setWanted(true);
    render();
  });
  plain.addEventListener('play', render);
  plain.addEventListener('pause', render);
  plain.addEventListener('error', function () {
    render();
    var aEl = document.getElementById('radio-artist');
    if (aEl) aEl.textContent = 'поток недоступен';
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && plain.paused) resumeIfNeeded();
  });

  function init() {
    bindBar();
    bindBlock();
    render();
    loadNow();
    setInterval(loadNow, 30000);

    window.AtmosRadio = {
      play: play,
      pause: pause,
      stop: stop,
      toggle: toggle,
      isPlaying: isPlaying
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
