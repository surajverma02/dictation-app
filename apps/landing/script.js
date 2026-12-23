(() => {
  const THEME_KEY = 'dictation-landing-theme';
  const root = document.documentElement;
  const toggleBtn = document.getElementById('themeToggle');
  const themeIcon = document.getElementById('themeIcon');
  const themeSwitch = document.getElementById('themeSwitch');

  function applyTheme(mode) {
    const safe = mode === 'night' ? 'night' : 'day';
    root.dataset.theme = safe;
    if (themeIcon) themeIcon.textContent = safe === 'night' ? '☾' : '☀';
    if (themeSwitch) themeSwitch.classList.toggle('pill-switch-on', safe === 'night');
    try {
      localStorage.setItem(THEME_KEY, safe);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }

  let initialTheme = 'day';
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'night' || saved === 'day') initialTheme = saved;
  } catch {
    // Keep default day mode.
  }
  applyTheme(initialTheme);

  toggleBtn?.addEventListener('click', () => {
    applyTheme(root.dataset.theme === 'night' ? 'day' : 'night');
  });

  // How-to-use interactive slide carousel
  const howtoTrack = document.getElementById('howtoTrack');
  const howtoTabs = Array.from(document.querySelectorAll('[data-howto-tab]'));
  const howtoDots = Array.from(document.querySelectorAll('[data-howto-dot]'));
  const howtoPrev = document.getElementById('howtoPrev');
  const howtoNext = document.getElementById('howtoNext');
  const howtoShell = document.querySelector('[data-howto]');

  if (howtoTrack && howtoTabs.length > 0) {
    let slideIndex = 0;
    const totalSlides = howtoTabs.length;

    const goToSlide = (next) => {
      slideIndex = ((next % totalSlides) + totalSlides) % totalSlides;
      howtoTrack.style.transform = `translateX(-${(slideIndex * 100) / totalSlides}%)`;
      howtoTabs.forEach((tab, idx) => {
        const active = idx === slideIndex;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
      howtoDots.forEach((dot, idx) => {
        dot.classList.toggle('is-active', idx === slideIndex);
      });
    };

    howtoTabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => goToSlide(idx));
    });
    howtoDots.forEach((dot, idx) => {
      dot.addEventListener('click', () => goToSlide(idx));
    });
    howtoPrev?.addEventListener('click', () => goToSlide(slideIndex - 1));
    howtoNext?.addEventListener('click', () => goToSlide(slideIndex + 1));

    howtoShell?.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') goToSlide(slideIndex + 1);
      if (event.key === 'ArrowLeft') goToSlide(slideIndex - 1);
    });

    goToSlide(0);
  }

  // Show helpful fallback card if assets/demo.mp4 hasn't been dropped in yet.
  const demoVideo = document.getElementById('demoVideo');
  const videoFallback = document.getElementById('videoFallback');
  if (demoVideo && videoFallback) {
    const showFallback = () => {
      demoVideo.hidden = true;
      videoFallback.hidden = false;
    };
    const sourceEl = demoVideo.querySelector('source');
    sourceEl?.addEventListener('error', showFallback);
    demoVideo.addEventListener('error', showFallback);
  }

  // Web3Forms feedback submission
  const form = document.getElementById('feedbackForm');
  const submitBtn = document.getElementById('feedbackSubmit');
  const statusEl = document.getElementById('feedbackStatus');

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!statusEl || !submitBtn) return;

    const formData = new FormData(form);
    const accessKey = String(formData.get('access_key') ?? '').trim();
    if (!accessKey || accessKey === 'YOUR_WEB3FORMS_ACCESS_KEY') {
      statusEl.textContent =
        'Feedback form is not configured yet. Add your Web3Forms access key in apps/landing/index.html.';
      statusEl.className = 'form-status is-err';
      return;
    }

    submitBtn.disabled = true;
    const originalText = submitBtn.textContent;
    submitBtn.textContent = 'Sending...';
    statusEl.textContent = '';
    statusEl.className = 'form-status';

    try {
      const response = await fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        body: formData,
      });
      const result = await response.json();
      if (response.ok && result.success) {
        statusEl.textContent = 'Thanks! Your feedback was sent.';
        statusEl.className = 'form-status is-ok';
        form.reset();
      } else {
        statusEl.textContent = result.message || 'Could not send feedback. Please try again.';
        statusEl.className = 'form-status is-err';
      }
    } catch {
      statusEl.textContent = 'Network error. Please check your connection and try again.';
      statusEl.className = 'form-status is-err';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  });
})();
