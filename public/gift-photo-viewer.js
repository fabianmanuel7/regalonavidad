export function createGiftPhotoViewer(dialog) {
  const frame = dialog.querySelector('#gift-photo-frame');
  const image = dialog.querySelector('#gift-photo-full');
  const more = dialog.querySelector('#gift-photo-more');
  const less = dialog.querySelector('#gift-photo-less');
  const levels = [1, 1.5, 2, 3, 4];
  let level = 0;

  function size(keepCenter = false) {
    if (!dialog.open || !image.naturalWidth || !frame.clientWidth) return;
    const centerX = (frame.scrollLeft + frame.clientWidth / 2) / frame.scrollWidth;
    const centerY = (frame.scrollTop + frame.clientHeight / 2) / frame.scrollHeight;
    const fit = Math.min(frame.clientWidth / image.naturalWidth, frame.clientHeight / image.naturalHeight, 1);
    image.style.width = Math.max(1, fit * image.naturalWidth * levels[level]) + 'px';
    if (keepCenter) {
      frame.scrollLeft = centerX * frame.scrollWidth - frame.clientWidth / 2;
      frame.scrollTop = centerY * frame.scrollHeight - frame.clientHeight / 2;
    }
    more.disabled = level === levels.length - 1;
    less.disabled = level === 0;
  }

  more.addEventListener('click', () => {
    level = Math.min(level + 1, levels.length - 1);
    size(true);
  });
  less.addEventListener('click', () => {
    level = Math.max(0, level - 1);
    size(true);
  });
  dialog.querySelector('#gift-photo-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => image.removeAttribute('src'));
  image.addEventListener('load', () => size());
  new ResizeObserver(() => size(true)).observe(frame);

  return (src, alt) => {
    level = 0;
    less.disabled = true;
    more.disabled = false;
    image.alt = alt;
    image.style.width = '100%';
    image.src = src;
    if (!dialog.open) dialog.showModal();
    frame.scrollLeft = 0;
    frame.scrollTop = 0;
    size();
  };
}
