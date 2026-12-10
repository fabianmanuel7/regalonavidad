const active = new WeakMap();
const palette = ['#f4ce7d', '#fff0c9', '#d94f64', '#e67d82', '#bbdeb3', '#6db69a'];

export function stopDrawCelebration(panel) {
  const effect = active.get(panel);
  if (!effect) return;
  clearTimeout(effect.timer);
  effect.confetti.remove();
  effect.removeHero();
  panel.classList.remove('is-celebrating');
  active.delete(panel);
}

function liftWinner(panel, reel, panelBounds) {
  const winner = reel.querySelector('.gift-reel-card.is-winner');
  if (!winner) return () => {};
  const bounds = winner.getBoundingClientRect();
  const hero = winner.cloneNode(true);
  hero.classList.replace('is-winner', 'gift-hero-accent');
  hero.classList.add('gift-hero');
  hero.setAttribute('aria-hidden', 'true');
  hero.inert = true;
  hero.style.left = (bounds.left - panelBounds.left - panel.clientLeft) + 'px';
  hero.style.top = (bounds.top - panelBounds.top - panel.clientTop) + 'px';
  hero.style.width = bounds.width + 'px';
  const shrinkOnNarrowScreens = Math.min(1.95, (panelBounds.width - 28) / Math.max(bounds.width + 10, 1));
  hero.style.setProperty('--hero-scale', Math.max(1, shrinkOnNarrowScreens));
  winner.classList.add('gift-hero-source');
  panel.append(hero);
  const remove = () => {
    hero.remove();
    winner.classList.remove('gift-hero-source');
    window.removeEventListener('resize', remove);
  };
  hero.addEventListener('animationend', (event) => {
    if (event.target === hero && event.animationName === 'gift-hero-pop') remove();
  });
  window.addEventListener('resize', remove, { once: true });
  return remove;
}

export function celebrateDraw(panel, reel) {
  stopDrawCelebration(panel);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = panel.getBoundingClientRect();
  const strip = reel.getBoundingClientRect();
  const confetti = document.createElement('div');
  confetti.className = 'gift-confetti';
  confetti.setAttribute('aria-hidden', 'true');
  confetti.style.setProperty('--burst-top', Math.round(strip.top - rect.top + strip.height * .58) + 'px');
  const spread = Math.min(245, rect.width * .46);
  for (let i = 0; i < 40; i++) {
    const piece = document.createElement('i');
    const side = i % 2 ? 1 : -1;
    const x = side * spread * (.24 + Math.random() * .76);
    const spin = side * (135 + Math.random() * 330);
    const size = 3 + Math.random() * 4;
    const values = {
      '--piece-color': palette[i % palette.length],
      '--piece-w': size + 'px',
      '--piece-h': (size * (i % 4 ? 1.65 : 1)) + 'px',
      '--piece-radius': i % 4 ? '1px' : '50%',
      '--piece-x': x + 'px',
      '--piece-mid-x': x * .67 + 'px',
      '--piece-rise': (-25 - Math.random() * 65) + 'px',
      '--piece-fall': (85 + Math.random() * 120) + 'px',
      '--piece-spin': spin + 'deg',
      '--piece-mid-spin': spin * .45 + 'deg',
      '--piece-delay': (75 + Math.random() * 200) + 'ms',
      '--piece-time': (650 + Math.random() * 480) + 'ms'
    };
    for (const [key, value] of Object.entries(values)) piece.style.setProperty(key, value);
    confetti.append(piece);
  }
  panel.classList.add('is-celebrating');
  panel.append(confetti);
  const removeHero = liftWinner(panel, reel, rect);
  active.set(panel, { confetti, removeHero, timer: setTimeout(() => stopDrawCelebration(panel), 1500) });
}
