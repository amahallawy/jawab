/*
 * Learn tab: the lesson's title, language buttons, progress and steps, and the lesson card above the request line.
 * Both are built once; render() only refreshes words and ticks, so focus stays put.
 */
var Learn = (function () {
  var content, title, progress, startBtn, againBtn, langBtns = {}, rows = [];
  var card = {};
  var active = null; // {id, load, result: null | 'filled' | 'done' | 'hint' | 'elsewhere', completed} while a step's request is in the editor
  var loads = 0; // numbers each load, so that an answer to an older one leaves the card alone
  var failed = null; // the step the practice server did not start for
  var trying = false; // Try again is waiting for the server
  var quiet = false; // the card is about to take the focus, which reads its words: the live region must not read them too
  var origins = {}; // step id -> the practice origin its request was loaded with
  var clicks = 0; // a step waiting for the server is dropped when this has moved on

  function done() { return App.learn.done[LESSON.id]; }
  function stepById(id) { return LESSON.steps.filter(function (s) { return s.id === id; })[0]; }
  function firstUnfinished() { return LESSON.steps.filter(function (s) { return done().indexOf(s.id) < 0; })[0]; }
  function current() { return active ? active.id : null; }
  function loadNumber() { return active ? active.load : null; }

  /** Is the editor's address still on the practice server the open step was loaded with? */
  function onPractice() {
    if (App.req.url.indexOf('{{') >= 0) return false;
    try { return new URL(App.req.url).origin === new URL(origins[active.id]).origin; } catch (e) { return false; }
  }

  /** The Replace prompt's words, in the lesson's language. */
  function promptWords() {
    var lang = App.learn.lang, words = LEARN_TEXT[lang];
    return { question: words.replaceAsk, verb: words.replace, cancel: words.cancel, lang: lang, dir: lang === 'ar' ? 'rtl' : 'ltr' };
  }

  /** Does the editor hold a step's request exactly as the lesson wrote it? True after Jawab is reopened in mid-lesson: the request comes back, its card does not. */
  function asWritten(origin) {
    return LESSON.steps.some(function (s) { return Editor.holds(lessonRequest(s, origin, false)) || Editor.holds(lessonRequest(s, origin, true)); });
  }

  /** Puts a step's request over what the editor holds: straight away only while that is still the lesson's own. */
  function overEditor(origin, go) {
    if ((active && !Editor.isDirty() && onPractice()) || asWritten(origin)) go(); else Editor.replaceable(go, promptWords());
  }

  function load(step, origin, solved) {
    Editor.clearPrompt(); // a prompt still showing is about a request that is being replaced
    origins[step.id] = origin;
    active = { id: step.id, load: ++loads, result: solved ? 'filled' : null, completed: false }; // completed: a send here finished the lesson
    failed = null;
    if (!solved) Resp.reset(); // a new step starts with no response; Do it for me keeps the one just read
    Editor.load(lessonRequest(step, origin, solved), null, { lesson: true });
    Collections.render();
    render();
    card.el.scrollTop = 0;
    if (!solved) card.el.focus(); // a new step is read out
    else {
      if (document.activeElement === document.body) card.doIt.focus(); // the pressed Replace button went with its prompt
      card.result.scrollIntoView({ block: 'nearest' });
    }
  }

  /**
   * Starts the practice server, then puts the step's request in the editor. Only the latest click counts.
   * A retry takes the message away and waits a moment, so that a second failure is seen and announced again.
   */
  function openStep(stepId, retry) {
    var mine = ++clicks, step = stepById(stepId);
    trying = !!retry;
    if (retry) renderCard();
    var wait = retry ? new Promise(function (go) { setTimeout(go, 300); }) : Promise.resolve();
    wait.then(function () { return window.api.practiceStart(); }).then(function (server) {
      if (mine !== clicks) return;
      trying = false;
      if (failed) { failed = null; renderCard(); } // it started: a Replace prompt may come next, and Cancel must not leave the failure up
      overEditor(server.origin, function () { load(step, server.origin, false); });
    }, function () {
      if (mine !== clicks) return;
      trying = false;
      failed = stepId;
      quiet = !retry; // a second failure keeps the focus on Try again, so there the live region speaks
      render();
      if (quiet) card.el.focus();
      quiet = false;
    });
  }

  function doIt() {
    var step = stepById(active.id), origin = origins[active.id];
    overEditor(origin, function () { load(step, origin, true); });
  }

  function next() {
    var following = LESSON.steps[LESSON.steps.indexOf(stepById(active.id)) + 1] || firstUnfinished();
    openStep(following.id);
  }

  /** The editor no longer holds a lesson request: hide the card. */
  function leave() {
    clicks++;
    active = failed = null;
    trying = false;
    Editor.clearLessonPrompt(); // it asks about a step that is no longer wanted
    render();
  }

  function rowOf(stepId) { return rows.filter(function (r) { return r.step.id === stepId; })[0].button; }

  function close() {
    var id = failed || active.id;
    leave();
    var row = rowOf(id);
    if (row.offsetParent) row.focus(); else document.getElementById('url-input').focus();
  }

  /** A send that went out while `stepId` was in the editor has come back. `sentLoad` is loadNumber() as it was then. */
  function onResult(stepId, spec, res, sentLoad) {
    var verdict = checkStep(stepById(stepId), spec, res, origins[stepId]);
    var ticks = verdict === 'done' && done().indexOf(stepId) < 0;
    if (ticks) {
      var ticked = done().concat(stepId); // kept in lesson order, as cleanLearn keeps the saved ones
      App.learn.done[LESSON.id] = LESSON.steps.map(function (s) { return s.id; }).filter(function (i) { return ticked.indexOf(i) >= 0; });
      App.saveWorkspace();
    }
    var open = current() === stepId && (sentLoad === undefined || sentLoad === active.load);
    var onStart = document.activeElement === startBtn;
    if (open && active.result !== 'done') { // a finished step stays finished
      active.result = verdict;
      active.completed = ticks && !firstUnfinished();
    }
    render();
    if (onStart && startBtn.hidden) rowOf(stepId).focus(); // the first tick hides Start lesson
    if (!open) return;
    card.result.scrollIntoView({ block: 'nearest' }); // a small window scrolls the card
    if (!card.next.hidden) card.next.scrollIntoView({ block: 'nearest' }); // Next wins when both do not fit
  }

  /**
   * Sets an element's words. In Arabic, addresses, methods and other left-to-right runs are isolated so their punctuation stays in place.
   * Unchanged words are left alone, so a screen reader does not hear the result twice.
   */
  function say(el, text, lang) {
    el.hidden = !text && el !== card.result; // the live region must exist before it has words
    if (el.textContent === text) return;
    clear(el);
    if (lang !== 'ar') { el.textContent = text; return; }
    // split() with a capturing group puts the matched runs at the odd positions
    text.split(/((?:\/|[A-Za-z0-9])[A-Za-z0-9/-]*(?: [A-Za-z0-9][A-Za-z0-9/-]*)*|\[\]|\?)/).forEach(function (part, i) {
      if (part) el.appendChild(i % 2 ? h('bdi', { dir: 'ltr', text: part }) : document.createTextNode(part));
    });
  }

  function renderCard() {
    var id = failed || current();
    card.el.hidden = !id;
    if (!id) { say(card.result, '', 'en'); return; }
    var lang = App.learn.lang, words = LEARN_TEXT[lang], step = stepById(id), text = step.text[lang];
    var n = LESSON.steps.indexOf(step), result = failed ? null : active.result, finished = result === 'done';
    var last = n === LESSON.steps.length - 1;
    var ending = !firstUnfinished() && (last || (!!active && active.completed)); // say the lesson is finished, and offer no Next
    card.el.lang = lang;
    card.el.dir = lang === 'ar' ? 'rtl' : 'ltr';
    say(card.title, words.stepOf.replace('{n}', n + 1).replace('{total}', LESSON.steps.length) + ': ' + text.title, lang);
    say(card.text, failed || finished ? '' : text.task, lang);
    var message = '';
    if (failed) message = trying ? '' : words.noServer;
    else if (finished) message = words.success + ' ' + text.explain + (ending ? ' ' + words.finished : '');
    else if (result === 'filled') message = words.filled;
    else if (result) message = result === 'hint' ? text.hint : words.elsewhere;
    card.result.setAttribute('aria-live', quiet ? 'off' : 'polite'); // set before the words change
    say(card.result, message, lang);
    card.el.classList.toggle('hinted', !failed && result === 'hint'); // a narrow editor then shows the hint alone: it repeats what to do
    card.result.classList.toggle('warn-text', !!message && !finished && result !== 'filled');
    card.result.classList.toggle('success-text', !!message && finished); // styles.css draws the check mark, so it is not read out
    var was = document.activeElement; // read before any button is hidden: hiding the focused one blurs it at once
    card.close.title = words.close;
    card.close.setAttribute('aria-label', words.close);
    card.doIt.textContent = words.doIt;
    card.doIt.hidden = !!failed || finished || !step.solution;
    card.next.textContent = words.next;
    card.next.hidden = !finished || ending;
    card.retry.textContent = words.retry;
    card.retry.hidden = !failed;
    card.retry.setAttribute('aria-disabled', String(trying)); // not `disabled`, which would drop the focus
    // a button just hidden (Next, Do it for me, Try again) must not take the focus with it. It goes to a button, not the card,
    // whose description would read the result a second time.
    if (was !== card.el && card.el.contains(was) && was.hidden) (card.next.hidden ? card.close : card.next).focus();
  }

  function initCard() {
    card.el = document.getElementById('learn-card');
    card.el.setAttribute('aria-describedby', 'learn-card-text learn-card-result');
    card.title = h('h2', { id: 'learn-card-title' });
    card.text = h('p', { id: 'learn-card-text' });
    card.result = h('p', { id: 'learn-card-result', attrs: { 'aria-live': 'polite' } });
    card.close = h('button', { class: 'icon-btn', id: 'learn-close', text: '×', onclick: close });
    card.doIt = h('button', { class: 'btn', id: 'learn-do', onclick: doIt });
    card.next = h('button', { class: 'btn primary', id: 'learn-next', onclick: next });
    card.retry = h('button', { class: 'btn primary', id: 'learn-retry', onclick: function () { if (!trying) openStep(failed, true); } });
    appendKids(card.el, [h('div', { class: 'learn-card-head' }, card.title, card.close), card.text, card.result,
      h('div', { class: 'learn-card-actions' }, card.doIt, card.next, card.retry)]);
  }

  function render() {
    if (!content) return;
    renderCard();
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
      if (r.step.id === current()) r.button.setAttribute('aria-current', 'step'); else r.button.removeAttribute('aria-current');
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
    Editor.relabelLessonPrompt(promptWords());
  }

  function startAgain() {
    App.learn.done[LESSON.id] = [];
    App.saveWorkspace();
    render();
    startBtn.focus(); // the pressed button is gone
  }

  function start() {
    var step = firstUnfinished();
    if (step) openStep(step.id);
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
    initCard();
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

  return { init: init, render: render, openStep: openStep, current: current, loadNumber: loadNumber, leave: leave, onResult: onResult };
})();
