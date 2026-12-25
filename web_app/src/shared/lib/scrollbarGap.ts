/** Just before the page stops scrolling: the width its scrollbar takes, kept as padding so nothing moves (index.css). */
export function keepScrollbarGap() {
  const root = document.documentElement;
  root.style.setProperty('--scrollbar-gap', `${Math.max(0, window.innerWidth - root.clientWidth)}px`);
}
