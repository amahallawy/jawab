/*
 * The first lesson: its steps and words in English and Arabic, the check after each send, and the saved progress. UMD-lite.
 * A text names a button, tab or box of the interface as [[key]]: fillNames in ui/text.js puts the words on screen there.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var NEW_BOOK = { mode: 'raw', rawType: 'json', raw: '{\n  "title": "My first book",\n  "author": "A student"\n}' };

  // `start` and `solution` are request fields with a path for a url; lessonRequest puts the server's address in front.
  var LESSON = {
    id: 'first-api',
    title: { en: 'Your first API', ar: 'أول API لك' },
    steps: [
      {
        id: 'send',
        start: { method: 'GET', url: '/books' },
        solution: null,
        text: {
          en: {
            title: 'Send your first request',
            task: 'A request is a message to a server, a program that answers. Press the [[request.send]] button next to the address to ask the server for a list of books.',
            explain: '200 means it worked. The reply is a list of books written in JSON, a simple way to write data as text.',
            hint: 'Keep GET chosen and keep /books at the end of the address. Then press [[request.send]].'
          },
          ar: {
            title: 'إرسال طلبك الأول',
            task: 'الطلب (request) رسالة تُرسَل إلى الخادم، وهو برنامج يردّ عليها. اضغط زر [[request.send]] بجانب العنوان لتطلب من الخادم قائمة كتب.',
            explain: 'الرقم 200 يعني أن الطلب نجح. الرد قائمة كتب مكتوبة بصيغة JSON، وهي طريقة بسيطة لكتابة البيانات في شكل نص.',
            hint: 'اترك GET كما هو، وأبقِ /books في آخر العنوان. ثم اضغط [[request.send]].'
          }
        }
      },
      {
        id: 'filter',
        start: { method: 'GET', url: '/books' },
        solution: { method: 'GET', url: '/books?author=Taha' },
        text: {
          en: {
            title: 'Filter with a parameter',
            task: 'Open the [[tab.params]] tab under the address. Type author under [[common.key]] and Taha under [[common.value]], then press [[request.send]].',
            explain: 'The part after ? in the address is called a parameter. It asks the server for a narrower answer, here only the books by that author, and an empty list [] means no book matched.',
            hint: 'In the [[tab.params]] tab, type author under [[common.key]] and a name, such as Taha, under [[common.value]]. Then press [[request.send]].'
          },
          ar: {
            title: 'التصفية بمُعامِل (parameter)',
            task: 'افتح تبويب [[tab.params]] تحت العنوان. اكتب author في خانة [[common.key]] وكلمة Taha في خانة [[common.value]]، ثم اضغط [[request.send]].',
            explain: 'الجزء الذي يأتي بعد علامة ? في العنوان يسمى مُعامِلًا. وهو يطلب من الخادم ردًا أكثر تحديدًا، أي كتب هذا المؤلف فقط، أما القائمة الفارغة [] فتعني أنه لا يوجد كتاب مطابق.',
            hint: 'في تبويب [[tab.params]]، اكتب author في خانة [[common.key]] واسمًا مثل Taha في خانة [[common.value]]. ثم اضغط [[request.send]].'
          }
        }
      },
      {
        id: 'error',
        start: { method: 'GET', url: '/books/1' },
        solution: { method: 'GET', url: '/books/99' },
        text: {
          en: {
            title: 'Read an error',
            task: 'Ask for a book that does not exist. In the address box, change the 1 at the very end to 99 and press [[request.send]].',
            explain: '404 means the server has nothing at that address. The error is useful: it tells you what went wrong.',
            hint: 'Keep GET chosen and make the address end in /books/99. Then press [[request.send]].'
          },
          ar: {
            title: 'قراءة رسالة خطأ',
            task: 'اطلب كتابًا غير موجود. غيّر الرقم 1 الذي في آخر العنوان إلى 99 ثم اضغط [[request.send]].',
            explain: 'الرقم 404 يعني أنه لا يوجد لدى الخادم شيء في هذا العنوان. رسالة الخطأ مفيدة لأنها تخبرك بسبب المشكلة.',
            hint: 'اترك GET كما هو، واجعل العنوان ينتهي بـ /books/99. ثم اضغط [[request.send]].'
          }
        }
      },
      {
        id: 'create',
        start: { method: 'GET', url: '/books', body: NEW_BOOK },
        solution: { method: 'POST', url: '/books', body: NEW_BOOK },
        text: {
          en: {
            title: 'Send data',
            task: 'In the box to the left of the address, change GET to POST, then press [[request.send]]. The new book is already written in the [[tab.body]] tab.',
            explain: 'POST sends new data to the server. 201 means something new was created, in this case a book.',
            hint: 'Choose POST to the left of the address and keep /books at the end. Leave the text in the [[tab.body]] tab as it was, then press [[request.send]].'
          },
          ar: {
            title: 'إرسال بيانات',
            task: 'من القائمة الموجودة على يمين العنوان، غيّر GET إلى POST ثم اضغط [[request.send]]. بيانات الكتاب الجديد مكتوبة مسبقًا في تبويب [[tab.body]].',
            explain: 'يُستخدم POST لإرسال بيانات جديدة إلى الخادم. الرقم 201 يعني أن شيئًا جديدًا أُنشئ، وهو هنا كتاب.',
            hint: 'اختر POST على يمين العنوان، وأبقِ /books في آخره. اترك النص في تبويب [[tab.body]] كما كان، ثم اضغط [[request.send]].'
          }
        }
      },
      {
        id: 'token',
        start: { method: 'GET', url: '/me', auth: { type: 'none' } },
        solution: { method: 'GET', url: '/me', auth: { type: 'bearer', token: 'practice-token' } },
        text: {
          en: {
            title: 'Use a token',
            task: 'Press [[request.send]] and read the answer. Then open the [[tab.auth]] tab, choose [[auth.bearer]] under [[common.type]], type practice-token in the [[auth.token]] box and press [[request.send]] again.',
            explain: '401 means the server does not know who you are. A token is a kind of pass that tells it who you are, so this time it let you in.',
            hint: 'A 401 answer is expected on the first try. Open the [[tab.auth]] tab, choose [[auth.bearer]], type only practice-token in the [[auth.token]] box, without the word Bearer, and press [[request.send]] again.'
          },
          ar: {
            title: 'استخدام رمز الدخول',
            task: 'اضغط [[request.send]] واقرأ الرد. ثم افتح تبويب [[tab.auth]]، واختر [[auth.bearer]] من قائمة [[common.type]]، واكتب practice-token في خانة [[auth.token]]، واضغط [[request.send]] مرة أخرى.',
            explain: 'الرقم 401 يعني أن الخادم لا يعرف من أنت. رمز الدخول (token) يشبه تصريح المرور الذي يعرّفه بك، ولذلك سمح لك بالدخول هذه المرة.',
            hint: 'ظهور الرقم 401 في المحاولة الأولى أمر متوقع. افتح تبويب [[tab.auth]]، واختر [[auth.bearer]]، واكتب في خانة [[auth.token]] النص practice-token فقط دون كلمة Bearer، ثم اضغط [[request.send]] مرة أخرى.'
          }
        }
      }
    ]
  };

  // {n} and {total} are filled in by the page.
  var LEARN_TEXT = {
    en: {
      progress: '{n} of {total} done',
      start: 'Start lesson',
      again: 'Start again',
      next: 'Next step',
      doIt: 'Do it for me',
      filled: 'Done for you. Now press [[request.send]].',
      success: 'Correct.',
      close: 'Close',
      done: 'Done',
      finished: 'You finished the lesson. You can now send a request and read the answer.',
      elsewhere: 'That request went to another address, so it does not count. To get the practice address back, choose this step again in the [[sidebar.learn]] tab.',
      noServer: 'The practice server could not start, so this step cannot run yet.',
      retry: 'Try again',
      replaceAsk: 'Replace the request in the editor? Unsaved changes will be lost.',
      replace: 'Replace',
      cancel: 'Cancel',
      stepOf: 'Step {n} of {total}'
    },
    ar: {
      progress: 'اكتمل {n} من {total}',
      start: 'ابدأ الدرس',
      again: 'ابدأ من جديد',
      next: 'الخطوة التالية',
      doIt: 'عدِّل الطلب بدلًا مني',
      filled: 'عُدِّل الطلب. اضغط [[request.send]] الآن.',
      success: 'أحسنت.',
      close: 'إغلاق',
      done: 'اكتملت',
      finished: 'أكملت الدرس. يمكنك الآن إرسال طلب وقراءة الرد.',
      elsewhere: 'ذهب هذا الطلب إلى عنوان آخر، لذلك لا يُحتسب. لاستعادة عنوان التدريب، اختر هذه الخطوة مرة أخرى من تبويب [[sidebar.learn]].',
      noServer: 'تعذّر تشغيل خادم التدريب، لذلك لا يمكن تنفيذ هذه الخطوة الآن.',
      retry: 'أعد المحاولة',
      replaceAsk: 'هل تريد استبدال الطلب الموجود في المحرر؟ ستُفقد التغييرات غير المحفوظة.',
      replace: 'استبدال',
      cancel: 'إلغاء',
      stepOf: 'الخطوة {n} من {total}'
    }
  };

  /** The step's request, started or solved, on the practice server at `origin`. A fresh copy: callers may change it. */
  function lessonRequest(step, origin, solved) {
    var request = JSON.parse(JSON.stringify(solved && step.solution ? step.solution : step.start));
    request.url = origin + request.url;
    return request;
  }

  function parseUrl(url) {
    try { return new URL(url); } catch (e) { return null; }
  }

  /** The practice server is the given origin, or the same port on localhost. */
  function isPractice(url, origin) {
    var home = parseUrl(origin);
    return !!url && !!home && url.protocol === home.protocol && url.port === home.port &&
      (url.hostname === home.hostname || url.hostname === 'localhost');
  }

  function isBookPath(path) {
    var m = /^\/books\/([^/]+)$/.exec(path);
    if (!m) return false;
    try { return /^\p{Nd}+$/u.test(decodeURIComponent(m[1])); } catch (e) { return false; }
  }

  // What finishes each step: method, path (and for the filter its author) and status. Never the response text.
  var DONE = {
    send: function (method, path, url, status) { return method === 'GET' && path === '/books' && status === 200; },
    filter: function (method, path, url, status) {
      return method === 'GET' && path === '/books' && status === 200 && (url.searchParams.get('author') || '').trim() !== '';
    },
    error: function (method, path, url, status) { return method === 'GET' && isBookPath(path) && status === 404; },
    create: function (method, path, url, status) { return method === 'POST' && path === '/books' && status === 201; },
    token: function (method, path, url, status) { return method === 'GET' && path === '/me' && status === 200; }
  };

  /** 'done', 'hint' (try again) or 'elsewhere' (not sent to the practice server), from the sent spec and its response. */
  function checkStep(step, spec, res, origin) {
    var url = parseUrl(spec.url);
    if (!isPractice(url, origin)) return 'elsewhere';
    var path = url.pathname.replace(/(.)\/$/, '$1'); // as the server reads it: one trailing slash is the same address
    return res.ok && DONE[step.id](spec.method, path, url, res.status) ? 'done' : 'hint';
  }

  function own(object, key) {
    return object !== null && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
  }

  /** The `learn` entry of the stored workspace, whatever the file held: known step ids, in lesson order. */
  function cleanLearn(raw) {
    var saved = own(own(raw, 'done'), LESSON.id);
    var done = {};
    done[LESSON.id] = LESSON.steps.map(function (s) { return s.id; })
      .filter(function (id) { return Array.isArray(saved) && saved.indexOf(id) >= 0; });
    return { done: done };
  }

  return { LESSON: LESSON, LEARN_TEXT: LEARN_TEXT, lessonRequest: lessonRequest, checkStep: checkStep, cleanLearn: cleanLearn };
});
