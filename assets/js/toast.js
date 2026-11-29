(function () {
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function coinWord(n) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return 'монет';
    if (b === 1) return 'монета';
    if (b >= 2 && b <= 4) return 'монеты';
    return 'монет';
  }
  var t = null;
  window.showCoinToast = function (n, text) {
    if (!n || Number(n) <= 0) return;
    var el = document.getElementById('coin-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'coin-toast';
      el.className = 'coin-toast';
      document.body.appendChild(el);
    }
    el.innerHTML = '<span class="coin"></span><span>' + esc(text || ('+' + n + ' ' + coinWord(n))) + '</span>';
    el.classList.add('is-show');
    clearTimeout(t);
    t = setTimeout(function () { el.classList.remove('is-show'); }, 3800);
  };
})();
