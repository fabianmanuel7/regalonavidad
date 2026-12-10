const android = navigator.userAgentData?.platform === 'Android' || /\bAndroid\b/i.test(navigator.userAgent);
export const androidAlertsSupported = android && window.isSecureContext &&
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function applicationKey(publicKey) {
  return Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/').padEnd(88, '=')), (ch) => ch.charCodeAt(0));
}

let registrationPromise;
function registerWorker() {
  return registrationPromise ??= navigator.serviceWorker.register('/gift-alert-sw.js')
    .then(async (registration) => {
      if (registration.active) return registration;
      for (let i = 0; i < 80; i++) {
        await new Promise((resolve) => setTimeout(resolve, 125));
        if (registration.active) return registration;
      }
      throw new Error('No se pudo preparar el aviso. Inténtalo de nuevo.');
    }).catch((error) => {
      registrationPromise = undefined;
      throw error;
    });
}

export function createGiftAlert({ panel, button, status, api, refresh }) {
  if (!androidAlertsSupported) return { render() {} };
  let current;
  const preferenceKey = 'amigo-secreto:aviso-android';
  let activated;
  try { activated = localStorage.getItem(preferenceKey); } catch {}
  let asking = false;
  function render(giver, recipient) {
    current = giver && recipient && !recipient.wishes.length ? giver.id + ':' + recipient.id : null;
    panel.hidden = !current;
    button.disabled = asking || Boolean(current && current === activated && Notification.permission === 'granted');
    button.textContent = button.disabled && current === activated ? 'Aviso activado' : 'Avísame cuando publique su pedido';
    if (!current) status.textContent = '';
  }

  button.addEventListener('click', async () => {
    if (!current || asking || button.disabled) return;
    const requested = current;
    asking = true;
    button.disabled = true;
    status.textContent = '';
    try {
      // Request only from the explicit tap, never on page load.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        status.textContent = permission === 'denied'
          ? 'Los avisos están bloqueados. Puedes permitirlos en los ajustes de este sitio.'
          : 'No activaste los avisos. Puedes intentarlo más tarde.';
        return;
      }
      const settings = await api('/gift-alert');
      if (settings.ready) {
        await refresh();
        return;
      }
      const registration = await registerWorker();
      const subscription = (await registration.pushManager.getSubscription()) ||
        await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(settings.publicKey) });
      const result = await api('/gift-alert', 'POST', subscription.toJSON());
      if (result.ready) {
        await refresh();
        return;
      }
      if (current !== requested) return;
      activated = requested;
      try { localStorage.setItem(preferenceKey, activated); } catch {}
      button.textContent = 'Aviso activado';
      status.textContent = 'Te llegará un aviso en este Android.';
    } catch (error) {
      if (current === requested) status.textContent = error.status && error.message
        ? error.message : 'No pudimos activar el aviso. Inténtalo de nuevo.';
    } finally {
      asking = false;
      button.disabled = Boolean(current && current === activated && Notification.permission === 'granted');
    }
  });

  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    if (data?.type === 'gift-ready') void refresh();
  });
  return { render };
}
