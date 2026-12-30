// iPad のホーム画面から開いたとき、画面の高さがステータスバーの分だけ低く知らされて、下に空白ができることがある（iOS の不具合）。
// 本当の画面の大きさ（screen）と比べて、足りない分を --app-gap に入れる。足りていれば 0 のままで、何も変わらない。
// 小さくした窓（幅が画面より狭い）や、ふつうのタブでは何もしない。
const root = document.documentElement;
const probe = document.createElement('div');
probe.className = 'safe-probe';
probe.setAttribute('aria-hidden', 'true');
document.body.append(probe);
function fit() {
  let gap = 0;
  if (/** @type {any} */ (navigator).standalone === true) {
    const wide = window.innerWidth > window.innerHeight;
    const long = Math.max(window.screen.width, window.screen.height), short = Math.min(window.screen.width, window.screen.height);
    const missing = (wide ? short : long) - window.innerHeight;
    // 足りない分が、上の帯（時計の所）の高さまでのときだけ。それより大きければ、別の理由なので触らない
    if (Math.abs(window.innerWidth - (wide ? long : short)) <= 1 && missing > 0 && missing <= probe.offsetHeight + 1) gap = missing;
  }
  root.style.setProperty('--app-gap', gap + 'px');
  root.classList.toggle('screen-gap', gap > 0);
}
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => setTimeout(fit, 300));
window.addEventListener('pageshow', fit);
setTimeout(fit, 500); // 開いた直後は、大きさがまだ決まっていないことがある
fit();
