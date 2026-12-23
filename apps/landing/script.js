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
