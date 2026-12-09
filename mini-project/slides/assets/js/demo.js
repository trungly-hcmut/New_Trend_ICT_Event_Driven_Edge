/* =========================================================
   NovaPay Radar — demo section
   - Live slide: Worker URL (data-demo-url, or ?demo=… to override,
     e.g. ?demo=http://localhost:8787) → QR code + links.
   - Video slide: placeholder when the file is missing, chapter
     buttons that seek, pause the video when leaving the slide.
   ========================================================= */
(function () {
  'use strict';

  function demoUrl(slide) {
    let url = (new URLSearchParams(location.search).get('demo') || slide.dataset.demoUrl || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    return url.replace(/\/+$/, '');
  }

  function liveSlide() {
    const slide = document.getElementById('demo-live');
    if (!slide) return;
    const url = demoUrl(slide);
    slide.classList.toggle('has-url', !!url);
    if (!url) return;
    slide.querySelectorAll('[data-demo-href]').forEach((a) => { a.href = url + a.dataset.demoHref; });
    slide.querySelectorAll('[data-demo-text]').forEach((el) => { el.textContent = url.replace(/^https?:\/\//, '') + el.dataset.demoText; });
    const box = slide.querySelector('.qr-box');
    if (box && window.QRCode) {
      // eslint-disable-next-line no-new
      new window.QRCode(box, { text: url + (box.dataset.path || '/'), width: 360, height: 360, correctLevel: window.QRCode.CorrectLevel.M });
      box.removeAttribute('title'); // qrcodejs puts the raw URL in a tooltip
    } else if (box) {
      box.hidden = true; // offline: the URL text and buttons still work
    }
  }

  function backupVideo() {
    document.querySelectorAll('.video-box').forEach((box) => {
      const video = box.querySelector('video');
      const source = video && video.querySelector('source');
      if (!video) return;
      const missing = () => box.classList.add('missing');
      if (source) source.addEventListener('error', missing);
      video.addEventListener('error', missing);
      if (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) missing();
    });
    document.addEventListener('slide:enter', (e) => {
      document.querySelectorAll('.video-box video').forEach((v) => {
        if (!e.detail.slide.contains(v) && !v.paused) v.pause();
      });
    });
  }

  function chapters() {
    document.querySelectorAll('[data-chapters-for]').forEach((list) => {
      const video = document.getElementById(list.dataset.chaptersFor);
      if (!video) return;
      const buttons = Array.from(list.querySelectorAll('button[data-t]'));
      list.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-t]');
        if (!b) return;
        if (video.closest('.video-box').classList.contains('missing')) return;
        video.currentTime = Number(b.dataset.t);
        video.play().catch(() => {});
        b.blur();
      });
      video.addEventListener('timeupdate', () => {
        let cur = null;
        buttons.forEach((b) => { if (video.currentTime + 0.25 >= Number(b.dataset.t)) cur = b; });
        buttons.forEach((b) => b.classList.toggle('cur', b === cur));
      });
    });
  }

  function init() {
    liveSlide();
    backupVideo();
    chapters();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
