/*
 * The words Jawab's interface shows, in English and Arabic, and how they are put together. The lesson's own words are in
 * lib/lessons.js. UMD-lite: Node gets the exports, the page gets one global, UIText.
 *
 * An entry is a string, or { zero?, one, two, few, many, other } chosen by the number in values.n. {name} is a place for a
 * value; {{name}} is one of Jawab's own variables and is always shown as written.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.UIText = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  // Grouped by area; each key is in both languages.
  var TEXT = {
    en: {
      // General
      'list.separator': ', ',
      // Words used in more than one place
      'common.cancel': 'Cancel',
      'common.close': 'Close',
      'common.confirm': 'Click again to confirm',
      'common.copyFailed': 'Copy failed',
      'common.delete': 'Delete',
      'common.deleteRow': 'Delete row',
      'common.detail': '{detail}',
      'common.done': 'Done',
      'common.dragResize': 'Drag to resize',
      'common.duplicate': 'Duplicate',
      'common.enabled': 'Enabled',
      'common.header': 'Header',
      'common.import': 'Import',
      'common.key': 'Key',
      'common.name': 'Name',
      'common.noMatches': 'No matches.',
      'common.ok': 'OK',
      'common.save': 'Save',
      'common.saved': 'Saved "{name}"',
      'common.text': 'Text',
      'common.type': 'Type',
      'common.value': 'Value',
      // Counts
      'count.folders': { one: '{n} folder', other: '{n} folders' },
      'count.requests': { one: '{n} request', other: '{n} requests' },
      'count.variables': { one: '{n} variable', other: '{n} variables' },
      // Names Jawab suggests: they become the person's own data, so none takes a value (no isolate characters in a saved name)
      'name.copySuffix': ' copy',
      'name.myCollection': 'My collection',
      'name.newCollection': 'New collection',
      'name.newEnvironment': 'New environment',
      'name.newFolder': 'New folder',
      'name.newRequest': 'New request',
      // Top bar
      'topbar.toggleSidebar': 'Toggle sidebar (Ctrl+B)',
      'topbar.versionTitle': 'The version of Jawab you are running',
      'topbar.environment': 'Environment',
      'topbar.environmentTitle': 'Active environment (Globals always apply)',
      'topbar.manage': 'Manage',
      'topbar.importCurl': 'Import cURL',
      'topbar.copyCurl': 'Copy as cURL',
      'topbar.feedback': 'Feedback',
      'topbar.feedbackTitle': "Report a problem or suggest something. Opens Jawab's issue page on GitHub in your browser.",
      // Sidebar
      'sidebar.searchPlaceholder': 'Search name, URL or method',
      'sidebar.collections': 'Collections',
      'sidebar.history': 'History',
      'sidebar.learn': 'Learn',
      // Collections
      'collections.actions': 'Actions',
      'collections.deleted': 'Deleted "{name}"',
      'collections.empty': 'No collections yet. Create one, import one, or save the current request.',
      'collections.export': 'Export',
      'collections.exported': 'Exported to {file}',
      'collections.exportFailed': 'Export failed: {why}',
      'collections.learnLink': 'New to APIs? Start the first lesson.',
      'collections.new': '+ New collection',
      'collections.newFolder': 'New folder',
      'collections.rename': 'Rename',
      // Import
      'import.addedToGlobals': { one: '{n} variable added to Globals', other: '{n} variables added to Globals' },
      'import.counts': '{requests} in {folders}',
      'import.emptyValues': { one: '{count}, {n} with an empty value', other: '{count}, {n} with empty values' },
      'import.envAdded': 'Environment "{name}" added. "{active}" is still the active environment: switch to "{name}" to use these values.',
      'import.envAddedActive': 'Environment "{name}" added and made active.',
      'import.envAddedCount': 'Environment "{name}" added ({count}). "{active}" is still the active environment: switch to "{name}" to use these values.',
      'import.envAddedCountActive': 'Environment "{name}" added ({count}) and made active.',
      'import.failed': 'Import failed: {why}',
      'import.fromPostman': 'Imported "{name}" from Postman',
      'import.imported': 'Imported "{name}" ({count})',
      'import.keptGlobals': 'Already in Globals and left as they were: {names}',
      'import.namesMore': '{names}, and {n} more',
      'import.notImported': 'Not imported',
      'import.notJson': '{name} is not valid JSON',
      'import.notRecognised': 'Not a Jawab or Postman file.',
      'import.overridden': 'These Globals are now overridden by it: {names}',
      'import.postmanV1': 'This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that.',
      'import.usesActive': 'Requests will use the active environment "{name}".',
      // Save dialog
      'save.chooseWhere': 'Choose where to save it.',
      'save.createCollection': '+ Create collection',
      'save.failed': 'Could not save there.',
      'save.needCollectionName': 'Enter a name for the new collection.',
      'save.needRequestName': 'Enter a request name.',
      'save.newCollectionPlaceholder': 'New collection name',
      'save.noCollections': 'No collections yet.',
      'save.requestName': 'Request name',
      'save.saveTo': 'Save to',
      'save.title': 'Save request',
      // History
      'history.clear': 'Clear history',
      'history.deleteEntry': 'Delete entry',
      'history.empty': 'No requests sent yet.',
      'history.err': 'ERR',
      'history.mcpTitle': 'Sent by an MCP client (Claude, Cursor, ...)',
      'history.noUrl': '(no URL)',
      'history.today': 'Today',
      'history.yesterday': 'Yesterday',
      // Environments
      'env.globals': 'Globals',
      'env.globalsHint': 'Always applied; the active environment overrides these',
      'env.globalsNote': 'Applied to every request. Variables with the same name in the active environment win.',
      'env.manageTitle': 'Manage environments',
      'env.namePlaceholder': 'Environment name',
      'env.new': '+ New environment',
      'env.none': 'No environment',
      'env.unnamed': '(unnamed)',
      // Saved data: the documents' names, then what can go wrong with them
      'data.collections': 'collections',
      'data.environments': 'environments',
      'data.history': 'history',
      'data.workspace': 'workspace',
      'data.changedOutside': 'Changed outside the app — your last change to {name} was not saved',
      'data.migrationFailed': 'Migration from old storage failed: {why}',
      'data.readFailed': 'Could not read {name}: {why} (changes to it will not be saved)',
      'data.reloadFailed': 'Could not reload {name}: {why}',
      'data.reloadFailedLost': 'Could not reload {name}: {why} Your last change to {name} was not saved.',
      'data.saveFailed': 'Could not save {name}: {why}',
      'data.updated': 'Updated by an external tool',
      // Editor bar
      'editor.unsavedChanges': 'Unsaved changes',
      'editor.unsavedRequest': 'Unsaved request',
      'editor.mcpBannerTitle': 'An MCP client created or changed this request. Check the URL, headers and auth, then save it in the app to clear this notice.',
      'editor.discard': 'Discard',
      'editor.discardQuestion': 'Discard unsaved changes to this request? ',
      'editor.linkedTitle': 'Linked to a saved request. Ctrl+S overwrites it; Save as creates a new one.',
      'editor.mcpEdited': 'Edited by MCP — review before sending',
      'editor.mcpEditedClient': 'Edited by MCP — review before sending (sent by an MCP client)',
      'editor.mcpEditedVars': 'Edited by MCP — review before sending (variable {names})',
      'editor.notSavedTitle': 'Not saved to a collection',
      'editor.path': '{collection} / {request}',
      // The question before sending somewhere an MCP client decided
      'mcp.question': 'Edited by MCP: {reasons}. This goes to {key}. ',
      'mcp.reasonHistory': 'this request was sent by an MCP client (opened from the history)',
      'mcp.reasonSeparator': '; ',
      'mcp.reasonTargetBefore': 'this request was edited by MCP and now goes to {key} (before: {prev})',
      'mcp.reasonTargetNew': 'this request was edited by MCP and now goes to {key} (a new target)',
      'mcp.reasonVars': {
        one: 'variable {vars} was changed by an MCP client (Manage environments: edit it to clear this)',
        other: 'variables {vars} were changed by an MCP client (Manage environments: edit it to clear this)'
      },
      'mcp.schemaAnyway': 'Fetch schema anyway',
      'mcp.sendAnyway': 'Send anyway',
      'mcp.tokenAnyway': 'Get new token anyway',
      'mcp.varWas': '{name} (was: {value})',
      'mcp.varWasEmpty': '{name} (was: empty)',
      // Request line
      'request.method': 'HTTP method',
      'request.urlPlaceholder': 'https://api.example.com/path?query=1  (use {{variables}})',
      'request.send': 'Send',
      'request.saveTitle': 'Save (Ctrl+S)',
      'request.saveAs': 'Save as',
      'request.saveAsTitle': 'Save as (Ctrl+Shift+S)',
      'request.enterUrl': 'Enter a URL',
      'request.enterUrlFirst': 'Enter a URL first',
      'request.resolvedUrl': 'Resolved URL: {url}',
      'request.bodyProblem': '{detail}', // what stops a send, from lib/
      // Tabs of the request and of the response
      'tab.auth': 'Auth',
      'tab.body': 'Body',
      'tab.cookies': 'Cookies',
      'tab.headers': 'Headers',
      'tab.params': 'Params',
      'tab.settings': 'Settings',
      'tab.vars': 'Vars',
      // Headers added for the person
      'headers.auto': 'auto',
      'headers.autoTitle': 'Automatic headers (set by Body / Auth; add your own row above to override)',
      'headers.fixedTip': 'Set by the network layer; a row of your own does not replace it',
      'headers.generatedTip': 'Generated by the network layer when sent',
      'headers.sentTitle': 'Sent with every request (add your own row above to replace one; Host, Connection and Content-Length are added too, and a few rows such as Range change these)',
      // Request body
      'body.beautify': 'Beautify',
      'body.modeFormData': 'form-data',
      'body.modeGraphql': 'GraphQL',
      'body.modeNone': 'none',
      'body.modeRaw': 'raw',
      'body.modeUrlencoded': 'x-www-form-urlencoded',
      'body.none': 'This request has no body.',
      'body.notJson': 'Not valid JSON: {why}',
      'body.notSent': 'GET and HEAD requests are sent without a body. Choose another method, such as POST, to send this one.',
      'body.placeholder': 'Request body',
      'body.typeHtml': 'HTML',
      'body.typeJavascript': 'JavaScript',
      'body.typeJson': 'JSON',
      'body.typeXml': 'XML',
      // Authorization
      'auth.addTo': 'Add to',
      'auth.apiKey': 'API Key',
      'auth.basic': 'Basic Auth',
      'auth.bearer': 'Bearer Token',
      'auth.keyExample': 'X-API-Key',
      'auth.none': 'No Auth',
      'auth.noneNote': 'No authorization header will be added.',
      'auth.oauth2': 'OAuth 2.0 (Client Credentials)',
      'auth.password': 'Password',
      'auth.queryParams': 'Query params',
      'auth.token': 'Token',
      'auth.tokenExample': '{{token}}',
      'auth.username': 'Username',
      // OAuth 2.0
      'oauth.accessToken': 'Access token (sent as Bearer)',
      'oauth.clientAuth': 'Client authentication',
      'oauth.clientId': 'Client ID',
      'oauth.clientSecret': 'Client secret',
      'oauth.enterClientId': 'Enter the client ID.',
      'oauth.enterTokenUrl': 'Enter the access token URL.',
      'oauth.getToken': 'Get new token',
      'oauth.inBody': 'Send client credentials in body',
      'oauth.inHeader': 'Send as Basic Auth header',
      'oauth.noAccessToken': 'HTTP {status} - no access_token. {detail}',
      'oauth.noToken': 'No token yet',
      'oauth.requestFailed': 'Token request failed: {why}',
      'oauth.requesting': 'Requesting token…',
      'oauth.scope': 'Scope',
      'oauth.scopeHint': 'optional, space separated',
      'oauth.tokenUrl': 'Access token URL',
      'oauth.tokenUrlExample': 'https://auth.example.com/oauth/token',
      // Request settings
      'settings.followRedirects': 'Follow redirects',
      'settings.timeout': 'Request timeout (ms, 0 = none)',
      'settings.timeoutInvalid': 'Enter milliseconds from 0 to {limit} (0 = no timeout). Still using {current} ms.',
      'settings.timeoutLongest': 'The longest timeout is {limit} ms (1 hour). Using that.',
      // Key and value rows
      'kv.changedByMcp': 'Changed by an MCP client. Edit this row to confirm you reviewed it.',
      'kv.changedByMcpWas': 'Changed by an MCP client (was: {value}). Edit this row to confirm you reviewed it.',
      'kv.changedByMcpWasEmpty': 'Changed by an MCP client (was: empty). Edit this row to confirm you reviewed it.',
      'kv.chooseFile': 'Choose file…',
      'kv.chooseFileTitle': 'Choose a file',
      'kv.file': 'File',
      'kv.pickFailed': 'File picker failed: {why}',
      'kv.reveal': 'Show / hide the value',
      'kv.secret': 'Secret',
      'kv.secretRow': 'Secret: masked for MCP agents and hidden here until revealed',
      'kv.secretTitle': 'Secret values are masked for MCP agents',
      // Vars tab
      'extract.cookie': 'Cookie',
      'extract.cookiePlaceholder': 'Cookie name',
      'extract.environment': 'Environment',
      'extract.headerPlaceholder': 'Header name',
      'extract.help': "After every response (any HTTP status), copy values into variables and use them later as {{name}}. JSON paths: $.a.b, $.items[0], $.items[-1], $['key with spaces'], $.items.length.",
      'extract.jsonBody': 'JSON body',
      'extract.jsonPlaceholder': '$.data.token  or  $.items[0].id',
      'extract.path': 'Path / name',
      'extract.saveTo': 'Save to',
      'extract.source': 'Source',
      'extract.statusCode': 'Status code',
      'extract.statusPlaceholder': '(not used)',
      'extract.storedTitle': 'Where the value is stored',
      'extract.variable': 'Variable',
      'extract.variablePlaceholder': 'variable name',
      // GraphQL
      'graphql.errorCount': 'GraphQL errors: {n}',
      'graphql.explorer': 'Schema explorer',
      'graphql.fetch': 'Fetch schema',
      'graphql.fetchFailed': 'Schema fetch failed: {why}',
      'graphql.fetching': 'Fetching schema…',
      'graphql.httpError': 'HTTP {status} - {why}',
      'graphql.implementedBy': 'Implemented by',
      'graphql.insert': 'Insert "{name}"',
      'graphql.insertSkeleton': 'Insert a skeleton for {name}',
      'graphql.kindHead': '{name} · {kind}',
      'graphql.noMatchingRoot': 'No matching root fields.',
      'graphql.noRoot': 'This schema has no root fields.',
      'graphql.noSchema': 'No schema for this URL',
      'graphql.noSchemaYet': 'No schema for this URL yet. "Fetch schema" sends an introspection query with the current headers and auth.',
      'graphql.notJson': 'HTTP {status} - the response is not JSON',
      'graphql.open': 'Open {name}',
      'graphql.operationName': 'Operation name (optional)',
      'graphql.queryExample': 'query {\n  ...\n}',
      'graphql.root': 'Root',
      'graphql.rootHead': '{type} ({n})',
      'graphql.searchFields': 'Search fields',
      'graphql.status': 'Schema: {n} types, fetched {time}',
      'graphql.typeMissing': 'Type {name} is not in this schema.',
      'graphql.unionMembers': 'Union members',
      'graphql.variables': 'Variables (JSON)',
      'graphql.variablesExample': '{ "id": 1 }',
      // Response
      'response.binary': 'Binary response ({n} bytes)',
      'response.binaryCopy': 'Binary body cannot be copied as text',
      'response.bodyCopied': 'Body copied',
      'response.cancelled': 'Cancelled',
      'response.code': 'Code: {code}',
      'response.copy': 'Copy',
      'response.emptyBody': 'The response body is empty.',
      'response.error': 'Error',
      'response.htmlPreview': 'HTML preview (scripts disabled)',
      'response.image': 'Response image',
      'response.noCookies': 'No cookies were set by this response.',
      'response.noHeaders': 'No headers.',
      'response.noName': '(no name)',
      'response.none': 'No response yet',
      'response.pretty': 'Pretty',
      'response.preview': 'Preview',
      'response.raw': 'Raw',
      'response.redirected': 'Redirected to {url}',
      'response.requestFailed': 'Request failed',
      'response.saveFailed': 'Save failed: {why}',
      'response.savedTo': 'Saved to {path}',
      'response.sending': 'Sending…',
      'response.sentAsWritten': '{names} — sent as written.',
      'response.start': 'Enter a URL and press Send (Ctrl+Enter) to see the response here.',
      'response.timeout': 'Timeout',
      'response.tooDeep': 'Body is nested too deeply, or too long once indented, to format: shown as received.',
      'response.tooLarge': 'Body is larger than 1 MB: formatting and highlighting skipped.',
      'response.unknownType': 'unknown content type',
      'response.unresolved': 'Unresolved variables: ',
      'response.varError': '{name}: {why}',
      'response.varTitle': '{scope}: {name} = {value}',
      'response.varsSet': 'Variables set',
      'response.waiting': 'Waiting for response…',
      // Cookies table
      'cookie.domain': 'Domain',
      'cookie.expires': 'Expires',
      'cookie.false': 'false',
      'cookie.httpOnly': 'HttpOnly',
      'cookie.maxAge': 'Max-Age {seconds} s',
      'cookie.path': 'Path',
      'cookie.secure': 'Secure',
      'cookie.session': 'Session',
      'cookie.true': 'true',
      // Why a send failed: the system's own words, under a key for each kind (errorKey)
      'error.cancelled': '{detail}',
      'error.certificate': '{detail}',
      'error.notFound': '{detail}',
      'error.other': '{detail}',
      'error.refused': '{detail}',
      'error.timeout': '{detail}',
      // cURL
      'curl.copied': 'cURL command copied',
      'curl.example': 'curl -X POST \'https://api.example.com/items\' \\\n  -H \'Content-Type: application/json\' \\\n  -d \'{"name":"x"}\'',
      'curl.imported': 'cURL imported',
      'curl.importedNotes': 'Imported with notes: {notes}',
      'curl.noteSeparator': ' | ',
      'curl.paste': 'Paste a cURL command (bash, Windows cmd or PowerShell). It replaces the current request.',
      // The window
      'app.browserFailed': 'Could not open the browser',
      'app.requestGone': 'That request is no longer in your collections',
      'app.startFailed': 'Startup failed: {why}',
      // Updates
      'update.available': 'Version {version} is available.',
      'update.checkFailed': 'Could not check for updates: {why}',
      'update.downloadFailed': 'The update could not be downloaded: {why}',
      'update.downloading': 'Downloading version {version}… {percent}%',
      'update.failed': 'Update failed: {why}',
      'update.later': 'Later',
      'update.nothingToInstall': 'There is no downloaded update to install',
      'update.ready': 'Version {version} is downloaded. Restart Jawab to finish; it also installs when you close the app.',
      'update.restart': 'Restart now',
      'update.tryAgain': 'Try again',
      'update.unknownError': 'unknown error',
      'update.upToDate': 'Jawab is up to date',
      'update.update': 'Update'
    },
    ar: {
      // General
      'list.separator': '، '
    }
  };

  /** The codes of lib/ and the system that have words of their own; see errorKey. */
  var ERROR_KEYS = {
    CANCELLED: 'error.cancelled',
    TIMEOUT: 'error.timeout', UND_ERR_CONNECT_TIMEOUT: 'error.timeout', UND_ERR_HEADERS_TIMEOUT: 'error.timeout', ETIMEDOUT: 'error.timeout',
    ENOTFOUND: 'error.notFound', EAI_AGAIN: 'error.notFound',
    ECONNREFUSED: 'error.refused',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'error.certificate', SELF_SIGNED_CERT_IN_CHAIN: 'error.certificate',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'error.certificate', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'error.certificate',
    CERT_HAS_EXPIRED: 'error.certificate', ERR_TLS_CERT_ALTNAME_INVALID: 'error.certificate'
  };

  var PLACE = /(\{\{[^{}]*\}\}|\{\w+\})/;
  var ISOLATE_CONTROLS = /[\u2066-\u2069]/g;
  var messages = new WeakSet();
  var plurals = {};

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
  }

  /** A text to be worded later, in whatever language is in use then. */
  function message(key, values) {
    var msg = Object.freeze({ key: key, values: Object.freeze(Object.assign({}, values)) });
    messages.add(msg);
    return msg;
  }

  function isMessage(x) {
    return messages.has(x);
  }

  /** Marks text from lib/ or the system, which is English in both languages. */
  function detail(text) {
    return { detail: String(text) };
  }

  /** The entry for a key, and the language it was found in: the one asked for, else English. */
  function find(lang, key) {
    var inLang = own(TEXT, lang) && own(TEXT[lang], key);
    if (inLang !== undefined) return { lang: lang, entry: inLang };
    var english = own(TEXT.en, key);
    if (english === undefined) throw new Error('No text for key: ' + key);
    return { lang: 'en', entry: english };
  }

  /** The string to use, choosing among an entry's plural forms by n. */
  function form(found, n) {
    var entry = found.entry;
    if (typeof entry === 'string') return entry;
    if (Number(n) === 0 && own(entry, 'zero') !== undefined) return entry.zero;
    var rules = plurals[found.lang] || (plurals[found.lang] = new Intl.PluralRules(found.lang));
    var chosen = own(entry, rules.select(Number(n)));
    return chosen !== undefined ? chosen : entry.other;
  }

  function add(out, text, kind) {
    if (!text) return;
    var last = out[out.length - 1];
    if (kind === 'own' && last && last.kind === 'own') last.text += text; // values stay apart: each is isolated by itself
    else out.push({ text: text, kind: kind });
  }

  function addValue(out, lang, value) {
    if (isMessage(value)) return addMessage(out, lang, value);
    if (Array.isArray(value)) return addList(out, lang, value, 'list.separator');
    if (value !== null && typeof value === 'object') {
      if (Array.isArray(value.items)) return addList(out, lang, value.items, value.separator);
      if (typeof value.detail === 'string') return add(out, value.detail, 'detail');
    }
    add(out, String(value), 'value');
  }

  function addList(out, lang, items, separator) {
    items.forEach(function (item, i) {
      if (i) addMessage(out, lang, message(separator));
      addValue(out, lang, item);
    });
  }

  function addMessage(out, lang, msg) {
    // Splitting on a captured pattern puts the places at the odd positions, so a value is never read for places.
    form(find(lang, msg.key), msg.values.n).split(PLACE).forEach(function (piece, i) {
      var isPlace = i % 2 === 1 && piece.charAt(1) !== '{';
      var value = isPlace ? own(msg.values, piece.slice(1, -1)) : undefined;
      if (value === undefined || value === null) add(out, piece, 'own');
      else addValue(out, lang, value);
    });
  }

  /**
   * The text of a message in pieces: [{ text, kind }], kind being 'own', 'value' or 'detail'. In Arabic each value and detail
   * is to be isolated by whoever shows it, so they come without isolate controls of their own, which could end that isolation
   * early.
   */
  function parts(lang, msg) {
    var out = [];
    addMessage(out, lang, msg);
    if (lang === 'ar') {
      out.forEach(function (part) { if (part.kind !== 'own') part.text = part.text.replace(ISOLATE_CONTROLS, ''); });
    }
    return out;
  }

  /** The text of a message as one string, for attributes and <option>. In Arabic each value and detail is isolated. */
  function plain(lang, msg) {
    return parts(lang, msg).map(function (part) {
      if (lang !== 'ar' || part.kind === 'own') return part.text;
      return '\u2068' + part.text + '\u2069';
    }).join('');
  }

  /** The key of the text for a send that failed with this code. */
  function errorKey(code) {
    return own(ERROR_KEYS, code) || 'error.other';
  }

  return { TEXT: TEXT, message: message, isMessage: isMessage, detail: detail, parts: parts, plain: plain, errorKey: errorKey };
});
