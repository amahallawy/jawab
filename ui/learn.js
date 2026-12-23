/* Learn tab: the lesson's title, language buttons, progress and steps. Built once; render() only refreshes words and ticks, so focus stays put. */
var Learn = (function () {
  var content, title, progress, startBtn, againBtn, langBtns = {}, rows = [];

  function done() { return App.learn.done[LESSON.id]; }

  /** Shows the step's request and lesson card. Both are still to be built. */
  function openStep(stepId) {}

  function render() {
    if (!content) return;
    var lang = App.learn.lang, words = LEARN_TEXT[lang], ticked = done();
    content.lang = lang;
    content.dir = lang === 'ar' ? 'rtl' : 'ltr';
    Object.keys(langBtns).forEach(function (l) {
      langBtns[l].classList.toggle('on', l === lang);
      langBtns[l].setAttribute('aria-pressed', String(l === lang));
    });
    title.textContent = LESSON.title[lang];
    progress.textContent = words.progress.replace('{n}', ticked.length).replace('{total}', LESSON.steps.length);
    rows.forEach(function (r) {
      var finished = ticked.indexOf(r.step.id) >= 0;
      r.button.classList.toggle('done', finished);
      r.mark.textContent = finished ? '✓' : '';
      r.title.textContent = r.step.text[lang].title;
      r.state.textContent = words.done;
      r.state.hidden = !finished;
    });
    startBtn.textContent = words.start;
    startBtn.hidden = ticked.length > 0;
    againBtn.textContent = words.again;
    againBtn.hidden = !ticked.length;
  }

  function setLang(lang) {
    App.learn.lang = lang;
    App.saveWorkspace();
    render();
  }

  function startAgain() {
    App.learn.done[LESSON.id] = [];
    App.saveWorkspace();
    render();
    startBtn.focus(); // the pressed button is gone
  }

  function start() {
    var next = LESSON.steps.filter(function (s) { return done().indexOf(s.id) < 0; })[0];
    if (next) openStep(next.id);
  }

  function langButton(lang, label) {
    langBtns[lang] = h('button', { class: 'btn seg', id: 'learn-lang-' + lang, text: label, lang: lang, onclick: function () { setLang(lang); } });
    return langBtns[lang];
  }

  function stepRow(step, i) {
    var r = {
      step: step, mark: h('span', { class: 'learn-mark', attrs: { 'aria-hidden': 'true' } }),
      title: h('bdi', {}), state: h('span', { class: 'visually-hidden' })
    };
    r.button = h('button', { class: 'learn-step', id: 'learn-step-' + step.id, onclick: function () { openStep(step.id); } },
      r.mark, h('span', { text: String(i + 1) }), r.title, r.state);
    rows.push(r);
    return h('li', {}, r.button);
  }

  function init(pane) {
    title = h('bdi', {});
    progress = h('p', { class: 'muted', id: 'learn-progress' });
    startBtn = h('button', { class: 'btn primary', id: 'learn-start', onclick: start });
    againBtn = h('button', { class: 'btn', id: 'learn-again', onclick: startAgain });
    content = h('div', { class: 'learn', id: 'learn-content' },
      h('div', { class: 'learn-head' },
        h('h2', { class: 'learn-title' }, title),
        h('div', { class: 'seg-group learn-lang', role: 'group', dir: 'ltr', lang: 'en', attrs: { 'aria-label': 'Lesson language' } },
          langButton('en', 'EN'), langButton('ar', 'عربي'))),
      progress,
      h('ol', { class: 'learn-steps' }, LESSON.steps.map(stepRow)),
      h('div', {}, startBtn, againBtn));
    pane.appendChild(content);
    render();
  }

  return { init: init, render: render, openStep: openStep };
})();
