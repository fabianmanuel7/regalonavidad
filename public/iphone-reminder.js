const portableAppleUserAgent = /\b(iPhone|iPad|iPod)\b/i;

export function isAppleMobile({ userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  return portableAppleUserAgent.test(userAgent) ||
    (maxTouchPoints > 1 && (platform === 'MacIntel' || /\bMacintosh\b/.test(userAgent)));
}

export function createIphoneReminder({ panel, button, status, api, refresh, device = navigator }) {
  if (!isAppleMobile(device)) return { render() {} };

  const endpoint = '/iphone-reminder';
  const desktopIpad = !portableAppleUserAgent.test(device.userAgent);
  let visible = false;
  let registered = false;
  let asking = false;
  let giverId;
  let recipientId;
  // A token distinguishes the current display from requests tied to an old one.
  let context = 0;

  function updateButton() {
    button.disabled = asking || registered;
    button.textContent = registered ? 'Aviso solicitado' : asking ? 'Solicitando…' : 'Pedir aviso';
  }

  async function checkRegistration(requested) {
    try {
      const result = await api(desktopIpad ? endpoint + '?appleMobile=1' : endpoint);
      if (context !== requested) return;
      if (result.ready === true) await refresh();
      if (context === requested && result.registered === true) {
        registered = true;
        updateButton();
      }
    } catch {
      // The explicit button remains available after a transient status check failure.
    }
  }

  function render(giver, recipient) {
    const pending = Boolean(giver && recipient && !recipient.wishes.length);
    if (pending !== visible || giver?.id !== giverId || recipient?.id !== recipientId) {
      visible = pending;
      giverId = giver?.id;
      recipientId = recipient?.id;
      registered = false;
      asking = false;
      context++;
      status.textContent = '';
      if (pending) void checkRegistration(context);
    }
    panel.hidden = !pending;
    updateButton();
  }

  button.addEventListener('click', async () => {
    if (!visible || asking || registered) return;
    const requested = context;
    asking = true;
    status.textContent = '';
    updateButton();
    try {
      const result = await api(endpoint, 'POST', desktopIpad ? { appleMobile: true } : undefined);
      if (context !== requested) return;
      if (result.ready === true) {
        await refresh();
        if (context === requested) status.textContent = 'Tu amigo ya publicó sus opciones. Vuelve a intentar para verlas.';
        return;
      }
      if (result.registered !== true) throw new Error();
      registered = true;
      status.textContent = 'Ya pediste el aviso.';
    } catch {
      if (context === requested) status.textContent = 'No pudimos solicitar el aviso. Inténtalo de nuevo.';
    } finally {
      if (context === requested) {
        asking = false;
        updateButton();
      }
    }
  });

  return { render };
}
