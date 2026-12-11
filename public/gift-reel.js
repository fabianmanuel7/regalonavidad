const SPIN_MS = 4000;
const CRUISE = .7;
// Same constant cruise and quadratic brake as the supplied reel demo.
const CRUISE_DISTANCE = 2 * CRUISE / (1 + CRUISE);
const CENTER = 6;
const LEAD = 40;
const TRAIL = 6;
const PORTRAIT_GRACE_MS = 1400;

export function portraitSource({ id, portraitUrl }) {
  if (!/^[a-z0-9-]{1,50}$/.test(id)) return null;
  return portraitUrl === '/api/family-portrait?id=' + id ? portraitUrl + '&v=family-2026-1' : `/avatars/${id}.svg`;
}

function position(index) {
  return `translate3d(calc(-.5 * var(--reel-card-width) - ${index} * var(--reel-step)), 0, 0)`;
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('es');
}

export function createGiftReel(reel) {
  const track = reel.querySelector('#gift-reel-track');
  let roster = [];
  let cards = [];
  let selectedId;
  const preloaded = new Map();
  let portraitLoads = Promise.resolve();

  function preloadPortrait(person) {
    const url = portraitSource(person);
    if (!url || preloaded.has(url)) return preloaded.get(url)?.ready;
    // Keep every source alive for this visit so the reel can recreate cards
    // using the same browser image cache, even for people off screen.
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'low';
    const entry = { image, failed: false };
    entry.ready = new Promise((resolve) => {
      image.onload = () => {
        if (!image.decode) return resolve();
        image.decode().then(resolve, resolve);
      };
      image.onerror = () => { entry.failed = true; resolve(); };
    });
    preloaded.set(url, entry);
    image.src = url;
    return entry.ready;
  }

  function makeCard({ id, name, portraitUrl }) {
    const card = document.createElement('div');
    card.className = 'gift-reel-card';
    card.dataset.participantId = id;
    const portal = document.createElement('div');
    portal.className = 'gift-reel-portrait';
    const fallback = document.createElement('span');
    fallback.className = 'gift-reel-initials';
    fallback.textContent = initials(name);
    portal.append(fallback);

    const src = portraitSource({ id, portraitUrl });
    if (src && !preloaded.get(src)?.failed) {
      const image = document.createElement('img');
      image.alt = '';
      image.width = image.height = 68;
      image.decoding = 'async';
      image.draggable = false;
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = src;
      portal.append(image);
    }
    const label = document.createElement('span');
    label.className = 'gift-reel-name';
    label.textContent = name;
    card.append(portal, label);
    return card;
  }

  function render(items) {
    cards = items.map(makeCard);
    track.replaceChildren(...cards);
  }

  function repeatAround(center, lead = CENTER, trail = TRAIL) {
    const count = roster.length;
    return count ? Array.from({ length: lead + 1 + trail }, (_, i) =>
      roster[((center - lead + i) % count + count) % count]) : [];
  }

  function land(index, winner) {
    track.style.transform = position(index);
    cards[index]?.classList.add('is-winner');
    selectedId = winner.id;
    reel.dataset.state = 'landed';
  }

  function show(winner) {
    if (winner && selectedId === winner.id) return;
    selectedId = undefined;
    if (!winner) {
      render(repeatAround(Math.min(2, roster.length - 1)));
      track.style.transform = position(CENTER);
      reel.dataset.state = 'idle';
      return;
    }
    const i = roster.findIndex(({ id }) => id === winner.id);
    if (i < 0) {
      const items = repeatAround(0);
      items[CENTER] = winner;
      render(items.filter(Boolean));
      land(items.length === 1 ? 0 : Math.min(CENTER, cards.length - 1), winner);
      return;
    }
    render(repeatAround(i));
    land(CENTER, winner);
  }

  function runItems(winner) {
    // Keep the visible start unchanged; the remaining decorative passes have
    // no authority over the recipient (which was already chosen by the API).
    const items = repeatAround(Math.min(2, roster.length - 1), CENTER, Math.max(TRAIL, roster.length - CENTER - 1));
    while (items.length < LEAD) {
      const remaining = roster.filter(({ id }) => id !== items.at(-1)?.id);
      const choices = remaining.length ? remaining : roster;
      if (!choices.length) break;
      const draw = crypto.getRandomValues(new Uint32Array(1))[0];
      items.push(choices[draw % choices.length]);
    }
    const i = roster.findIndex(({ id }) => id === winner.id);
    items.push(winner, ...Array.from({ length: roster.length ? TRAIL : 0 }, (_, j) =>
      roster[(Math.max(i, 0) + 1 + j) % roster.length]));
    return items;
  }

  return {
    setParticipants(people) {
      roster = people;
      portraitLoads = Promise.all(people.map(preloadPortrait));
      show();
    },
    show,
    waitForPortraits() {
      // Give very fast navigation a short head start without hanging on a bad
      // mobile connection. An unavailable photo still has initials.
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, PORTRAIT_GRACE_MS);
        portraitLoads.then(() => { clearTimeout(timer); resolve(); });
      });
    },
    async spinTo(winner, { motion }) {
      if (!motion || !track.animate || !roster.length) {
        show(winner);
        return;
      }
      render(runItems(winner));
      track.style.transform = position(CENTER);
      reel.dataset.state = 'spinning';
      try {
        await track.animate([
          { transform: position(CENTER), offset: 0, easing: 'linear' },
          { transform: position(CENTER + CRUISE_DISTANCE * (LEAD - CENTER)), offset: CRUISE,
            easing: 'cubic-bezier(.333333,.666667,.666667,1)' },
          { transform: position(LEAD), offset: 1 },
        ], { duration: SPIN_MS }).finished;
      } catch {
        // A cancelled animation must not obscure the already saved result.
      }
      land(LEAD, winner);
    },
  };
}
