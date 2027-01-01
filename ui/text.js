/*
 * The words Jawab's interface shows, in English and Arabic, and how they are put together. The lesson's own words are in
 * lib/lessons.js, and name the interface's buttons and tabs by key (fillNames). UMD-lite: Node gets the exports, the page gets one global, UIText.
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
      'common.address': '{address}',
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
      'topbar.language': 'Language / اللغة',
      // Desktop menu and file dialog (main.js). The English words of the items with a role are Electron's own.
      'menu.edit': 'Edit',
      'menu.view': 'View',
      'menu.help': 'Help',
      'menu.undo': 'Undo',
      'menu.redo': 'Redo',
      'menu.cut': 'Cut',
      'menu.copy': 'Copy',
      'menu.paste': 'Paste',
      'menu.selectAll': 'Select All',
      'menu.reload': 'Reload',
      'menu.devTools': 'Toggle Developer Tools',
      'menu.zoomIn': 'Zoom In',
      'menu.zoomOut': 'Zoom Out',
      'menu.actualSize': 'Actual Size',
      'menu.checkUpdates': 'Check for Updates',
      'menu.checkAutomatically': 'Check for Updates Automatically',
      'menu.feedback': 'Send Feedback',
      'menu.allFiles': 'All files',
      'menu.json': 'JSON',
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
      'import.notRecognised': 'Not a Jawab, Postman or OpenAPI file.',
      'import.overridden': 'These Globals are now overridden by it: {names}',
      'import.postmanV1': 'This is a Postman v1 collection. In Postman, export it as Collection v2.1 and import that.',
      'import.usesActive': 'Requests will use the active environment "{name}".',
      // Import of an OpenAPI file
      'import.fromOpenapi': 'Imported "{name}" from OpenAPI',
      'import.openapiVersion': 'This OpenAPI version is not supported yet. Jawab reads 3.0 and 3.1.',
      'import.swagger2': 'This is a Swagger 2.0 file. Convert it to OpenAPI 3 and import that.',
      'import.yaml': 'This is a YAML file. Export it as JSON and import that.',
      'openapi.address': 'Where does this API run?',
      'openapi.addressExample': 'http://localhost:8000',
      'openapi.addressBad': 'Enter an address that starts with http:// or https://',
      'openapi.addressSkip': 'Leave it empty to set baseUrl in the environment later.',
      'openapi.fill': 'Fill in before sending: {names}',
      'openapi.inUse': 'You already have variables with these names, and requests may use their values: {names}',
      'openapi.check': 'Check these',
      'openapi.more': 'More: {n}',
      'openapi.sampleBody': 'Bodies filled with sample values: {n}',
      'openapi.pathValue': 'Requests that need a value in the URL, such as {detail}: {n}',
      'openapi.serverOwn': 'Requests that go to another server, {detail}: {n}',
      'openapi.serverIgnored': '"{name}": its own server was not used: {detail}',
      'openapi.tokenHost': '{name} is sent to another address: {detail}',
      'openapi.formEmpty': '"{name}": the file does not list the form fields',
      'openapi.goesTo': 'Requests go to {address}',
      'openapi.addressPath': 'Jawab adds {path} to this address.',
      'openapi.serverOther': 'Another server in the file: {detail}',
      'openapi.serverCredentials': 'A user name or password was removed from the server address.',
      'openapi.authToken': 'Get a token first, then put it in {name}.',
      'openapi.authChoice': 'Requests with other ways to sign in that were not used: {n}',
      'openapi.objectParam': '"{name}": the parameter {detail} was left empty',
      'openapi.bodyOnGet': '"{name}" has a body, which Jawab does not send on GET or HEAD',
      'openapi.fileRow': 'Files to choose: {n}',
      'openapi.braces': 'Requests where double braces in the file were separated: {n}',
      'openapi.nameCut': 'Names cut to 200 characters: {n}',
      'openapi.method': '"{name}" uses the method {detail}: skipped',
      'openapi.cookie': '"{name}": the cookie {detail}',
      'openapi.auth': '"{name}": the sign-in type {detail}, set to No auth',
      'openapi.bodyType': '"{name}": a body of type {detail}',
      'openapi.bodyLarge': '"{name}": a body that is too large',
      'openapi.reference': '"{name}": a reference that could not be followed, {detail}',
      'openapi.webhook': 'Webhooks: {n}',
      'openapi.callback': 'Callbacks: {n}',
      'openapi.docs': 'Descriptions and response documentation',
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
      'list.separator': '، ',
      // Words used in more than one place
      'common.cancel': 'إلغاء',
      'common.close': 'إغلاق',
      'common.confirm': 'اضغط مرة أخرى للتأكيد',
      'common.copyFailed': 'تعذّر النسخ',
      'common.delete': 'حذف',
      'common.deleteRow': 'حذف الصف',
      'common.address': '\u2066{address}\u2069',
      'common.detail': '{detail}',
      'common.done': 'تم',
      'common.dragResize': 'اسحب لتغيير الحجم',
      'common.duplicate': 'إنشاء نسخة',
      'common.enabled': 'مفعّل',
      'common.header': 'Header',
      'common.import': 'استيراد',
      'common.key': 'Key',
      'common.name': 'الاسم',
      'common.noMatches': 'لا توجد نتائج.',
      'common.ok': 'حسنًا',
      'common.save': 'حفظ',
      'common.saved': 'تم حفظ «{name}»',
      'common.text': 'نص',
      'common.type': 'النوع',
      'common.value': 'Value',
      // Counts. The folders are only ever said after the requests (import.counts), so their forms carry the word "in".
      'count.folders': { zero: '(بدون مجلدات)', one: 'في مجلد واحد', two: 'في مجلدين', few: 'في {n} مجلدات', many: 'في {n} مجلدًا', other: 'في {n} مجلد' },
      'count.requests': { zero: 'لا توجد طلبات', one: 'طلب واحد', two: 'طلبان', few: '{n} طلبات', many: '{n} طلبًا', other: '{n} طلب' },
      'count.variables': { zero: 'لا توجد متغيرات', one: 'متغير واحد', two: 'متغيران', few: '{n} متغيرات', many: '{n} متغيرًا', other: '{n} متغير' },
      // Names Jawab suggests: they become the person's own data, so none takes a value (no isolate characters in a saved name)
      'name.copySuffix': ' (نسخة)',
      'name.myCollection': 'مجموعتي',
      'name.newCollection': 'مجموعة جديدة',
      'name.newEnvironment': 'بيئة جديدة',
      'name.newFolder': 'مجلد جديد',
      'name.newRequest': 'طلب جديد',
      // Top bar
      'topbar.toggleSidebar': 'إظهار الشريط الجانبي أو إخفاؤه (Ctrl+B)',
      'topbar.versionTitle': 'إصدار Jawab الذي تستخدمه',
      'topbar.environment': 'البيئة',
      'topbar.environmentTitle': 'البيئة النشطة (تُطبَّق المتغيرات العامة دائمًا)',
      'topbar.manage': 'إدارة',
      'topbar.importCurl': 'استيراد cURL',
      'topbar.copyCurl': 'نسخ كأمر cURL',
      'topbar.feedback': 'ملاحظاتك',
      'topbar.feedbackTitle': 'أبلغ عن مشكلة أو اقترح فكرة. تُفتح صفحة ملاحظات Jawab على GitHub في متصفحك.',
      'topbar.language': 'Language / اللغة',
      // Desktop menu and file dialog (main.js). The English words of the items with a role are Electron's own.
      'menu.edit': 'تحرير',
      'menu.view': 'عرض',
      'menu.help': 'مساعدة',
      'menu.undo': 'تراجع',
      'menu.redo': 'إعادة',
      'menu.cut': 'قص',
      'menu.copy': 'نسخ',
      'menu.paste': 'لصق',
      'menu.selectAll': 'تحديد الكل',
      'menu.reload': 'إعادة التحميل',
      'menu.devTools': 'إظهار أدوات المطوّر أو إخفاؤها',
      'menu.zoomIn': 'تكبير',
      'menu.zoomOut': 'تصغير',
      'menu.actualSize': 'الحجم الفعلي',
      'menu.checkUpdates': 'التحقق من وجود تحديثات',
      'menu.checkAutomatically': 'التحقق من وجود تحديثات تلقائيًا',
      'menu.feedback': 'أرسل ملاحظاتك',
      'menu.allFiles': 'كل الملفات',
      'menu.json': 'JSON',
      // Sidebar
      'sidebar.searchPlaceholder': 'ابحث بالاسم أو URL أو الطريقة',
      'sidebar.collections': 'المجموعات',
      'sidebar.history': 'السجل',
      'sidebar.learn': 'تعلّم',
      // Collections
      'collections.actions': 'إجراءات',
      'collections.deleted': 'تم حذف «{name}»',
      'collections.empty': 'لا توجد مجموعات بعد. أنشئ مجموعة أو استورد واحدة، أو احفظ الطلب الحالي.',
      'collections.export': 'تصدير',
      'collections.exported': 'تم التصدير إلى الملف «{file}»',
      'collections.exportFailed': 'تعذّر التصدير: {why}',
      'collections.learnLink': 'أول مرة تستخدم API؟ ابدأ الدرس الأول.',
      'collections.new': '+ مجموعة جديدة',
      'collections.newFolder': 'مجلد جديد',
      'collections.rename': 'إعادة تسمية',
      // Import
      'import.addedToGlobals': {
        zero: 'لم يُضَف أي متغير إلى المتغيرات العامة',
        one: 'تمت إضافة متغير واحد إلى المتغيرات العامة',
        two: 'تمت إضافة متغيرين إلى المتغيرات العامة',
        few: 'تمت إضافة {n} متغيرات إلى المتغيرات العامة',
        many: 'تمت إضافة {n} متغيرًا إلى المتغيرات العامة',
        other: 'تمت إضافة {n} متغير إلى المتغيرات العامة'
      },
      'import.counts': '{requests} {folders}',
      'import.emptyValues': {
        one: '{count}، والقيمة فارغة في متغير واحد',
        two: '{count}، والقيمة فارغة في متغيرين',
        few: '{count}، والقيمة فارغة في {n} متغيرات',
        many: '{count}، والقيمة فارغة في {n} متغيرًا',
        other: '{count}، والقيمة فارغة في {n} متغير'
      },
      'import.envAdded': 'تمت إضافة البيئة «{name}». ما زالت «{active}» هي البيئة النشطة. لاستخدام هذه القيم، اختر «{name}».',
      'import.envAddedActive': 'تمت إضافة البيئة «{name}» وأصبحت هي البيئة النشطة.',
      'import.envAddedCount': 'تمت إضافة البيئة «{name}» ({count}). ما زالت «{active}» هي البيئة النشطة. لاستخدام هذه القيم، اختر «{name}».',
      'import.envAddedCountActive': 'تمت إضافة البيئة «{name}» ({count}) وأصبحت هي البيئة النشطة.',
      'import.failed': 'تعذّر الاستيراد: {why}',
      'import.fromPostman': 'تم استيراد «{name}» من Postman',
      'import.imported': 'تم استيراد «{name}» ({count})',
      'import.keptGlobals': {
        one: 'متغير موجود من قبل في المتغيرات العامة وبقي كما هو: {names}',
        two: 'متغيران موجودان من قبل في المتغيرات العامة وبقيا كما هما: {names}',
        few: 'متغيرات موجودة من قبل في المتغيرات العامة وبقيت كما هي: {names}',
        many: 'متغيرات موجودة من قبل في المتغيرات العامة وبقيت كما هي: {names}',
        other: 'متغيرات موجودة من قبل في المتغيرات العامة وبقيت كما هي: {names}'
      },
      'import.namesMore': {
        one: '{names}، واسم آخر',
        two: '{names}، واسمان آخران',
        few: '{names}، و{n} أسماء أخرى',
        many: '{names}، و{n} اسمًا آخر',
        other: '{names}، و{n} اسم آخر'
      },
      'import.notImported': 'عناصر لم تُستورد',
      'import.notJson': 'الملف «{name}» ليس JSON صالحًا',
      'import.notRecognised': 'هذا الملف ليس من Jawab ولا من Postman وليس ملف OpenAPI.',
      'import.overridden': {
        one: 'تُستخدم الآن القيمة الموجودة في هذه البيئة بدلًا من قيمة المتغير العام التالي: {names}',
        two: 'تُستخدم الآن القيم الموجودة في هذه البيئة بدلًا من قيم المتغيرين العامين التاليين: {names}',
        few: 'تُستخدم الآن القيم الموجودة في هذه البيئة بدلًا من قيم المتغيرات العامة التالية: {names}',
        many: 'تُستخدم الآن القيم الموجودة في هذه البيئة بدلًا من قيم المتغيرات العامة التالية: {names}',
        other: 'تُستخدم الآن القيم الموجودة في هذه البيئة بدلًا من قيم المتغيرات العامة التالية: {names}'
      },
      'import.postmanV1': 'هذه مجموعة Postman من الإصدار v1. صدِّرها من Postman بصيغة Collection v2.1 ثم استورد الملف الجديد.',
      'import.usesActive': 'ستستخدم الطلبات البيئة النشطة «{name}».',
      // Import of an OpenAPI file
      'import.fromOpenapi': 'تم استيراد «{name}» من OpenAPI',
      'import.openapiVersion': 'إصدار OpenAPI هذا غير مدعوم بعد. الإصداران المدعومان هما 3.0 و3.1.',
      'import.swagger2': 'هذا ملف Swagger 2.0. حوِّله إلى OpenAPI 3 ثم استورد الملف الجديد.',
      'import.yaml': 'هذا ملف YAML. صدِّره بصيغة JSON ثم استورد الملف الجديد.',
      'openapi.address': 'ما عنوان الخادم الذي تعمل عليه هذه الـ API؟',
      'openapi.addressExample': 'http://localhost:8000',
      'openapi.addressBad': 'أدخل عنوانًا يبدأ بـ http:// أو https://',
      'openapi.addressSkip': 'اتركه فارغًا إن أردت ضبط baseUrl في البيئة لاحقًا.',
      'openapi.fill': 'املأ هذه القيم قبل الإرسال: {names}',
      'openapi.inUse': 'لديك متغيرات بهذه الأسماء، وقد تستخدم الطلبات قيمها: {names}',
      'openapi.check': 'راجع ما يلي',
      'openapi.more': 'عناصر أخرى: {n}',
      'openapi.sampleBody': 'طلبات مُلئ فيها Body بقيم تجريبية: {n}',
      'openapi.pathValue': 'طلبات تحتاج إلى قيمة في URL مثل {detail}: {n}',
      'openapi.serverOwn': 'طلبات تُرسل إلى خادم آخر، {detail}: {n}',
      'openapi.serverIgnored': 'الطلب «{name}»: لم يُستخدم خادمه الخاص: {detail}',
      'openapi.tokenHost': 'تُرسل قيمة {name} إلى عنوان آخر: {detail}',
      'openapi.formEmpty': 'الطلب «{name}»: الملف لا يذكر حقول النموذج',
      'openapi.goesTo': 'تُرسل الطلبات إلى {address}',
      'openapi.addressPath': 'يضيف Jawab المسار {path} إلى هذا العنوان.',
      'openapi.serverOther': 'خادم آخر في الملف: {detail}',
      'openapi.serverCredentials': 'حُذف اسم مستخدم أو كلمة مرور من عنوان الخادم.',
      'openapi.authToken': 'احصل على Token أولًا، ثم ضعه في {name}.',
      'openapi.authChoice': 'طلبات لها طرق دخول أخرى لم تُستخدم: {n}',
      'openapi.objectParam': 'الطلب «{name}»: تُرك المعامل {detail} فارغًا',
      'openapi.bodyOnGet': 'الطلب «{name}» فيه Body لا يُرسل مع GET أو HEAD',
      'openapi.fileRow': 'ملفات عليك اختيارها: {n}',
      'openapi.braces': 'طلبات فُصلت فيها الأقواس المزدوجة الواردة في الملف: {n}',
      'openapi.nameCut': 'أسماء اختُصرت إلى 200 حرف: {n}',
      'openapi.method': 'الطلب «{name}» يستخدم {detail}، فلم يُستورد',
      'openapi.cookie': 'الطلب «{name}»: ملف Cookie باسم {detail}',
      'openapi.auth': 'الطلب «{name}»: طريقة الدخول {detail}، وبقي الطلب بدون Auth',
      'openapi.bodyType': 'الطلب «{name}»: Body من النوع {detail}',
      'openapi.bodyLarge': 'الطلب «{name}»: Body كبير جدًا',
      'openapi.reference': 'الطلب «{name}»: مرجع تعذّر الوصول إليه، {detail}',
      'openapi.webhook': 'طلبات Webhook: {n}',
      'openapi.callback': 'طلبات Callback: {n}',
      'openapi.docs': 'الأوصاف وتوثيق الردود',
      // Save dialog
      'save.chooseWhere': 'اختر مكان الحفظ.',
      'save.createCollection': '+ إنشاء مجموعة',
      'save.failed': 'تعذّر الحفظ في هذا المكان.',
      'save.needCollectionName': 'أدخل اسمًا للمجموعة الجديدة.',
      'save.needRequestName': 'أدخل اسمًا للطلب.',
      'save.newCollectionPlaceholder': 'اسم المجموعة الجديدة',
      'save.noCollections': 'لا توجد مجموعات بعد.',
      'save.requestName': 'اسم الطلب',
      'save.saveTo': 'مكان الحفظ',
      'save.title': 'حفظ الطلب',
      // History
      'history.clear': 'مسح السجل',
      'history.deleteEntry': 'حذف من السجل',
      'history.empty': 'لم تُرسَل أي طلبات بعد.',
      'history.err': 'خطأ',
      'history.mcpTitle': 'أرسله برنامج متصل عبر MCP (مثل Claude أو Cursor)',
      'history.noUrl': '(بدون URL)',
      'history.today': 'اليوم',
      'history.yesterday': 'أمس',
      // Environments
      'env.globals': 'المتغيرات العامة',
      'env.globalsHint': 'تُطبَّق دائمًا، لكن قيم البيئة النشطة تحل محلها عند تطابق الأسماء',
      'env.globalsNote': 'تُطبَّق على كل الطلبات. إذا كان في البيئة النشطة متغير بالاسم نفسه، تُستخدم القيمة الموجودة في البيئة.',
      'env.manageTitle': 'إدارة البيئات',
      'env.namePlaceholder': 'اسم البيئة',
      'env.new': '+ بيئة جديدة',
      'env.none': 'بدون بيئة',
      'env.unnamed': '(بدون اسم)',
      // Saved data: the documents' names, then what can go wrong with them
      'data.collections': 'المجموعات',
      'data.environments': 'البيئات',
      'data.history': 'السجل',
      'data.workspace': 'مساحة العمل',
      'data.changedOutside': 'تغيّرت البيانات من خارج التطبيق، ولم يُحفظ آخر تغيير أجريته في {name}',
      'data.migrationFailed': 'تعذّر نقل البيانات من التخزين القديم: {why}',
      'data.readFailed': 'تعذّرت قراءة {name}: {why} (لن يُحفظ أي تغيير تجريه في {name})',
      'data.reloadFailed': 'تعذّرت إعادة تحميل {name}: {why}',
      'data.reloadFailedLost': 'تعذّرت إعادة تحميل {name}، ولم يُحفظ آخر تغيير أجريته في {name}: {why}',
      'data.saveFailed': 'تعذّر حفظ {name}: {why}',
      'data.updated': 'تم تحديث البيانات من خارج التطبيق',
      // Editor bar
      'editor.unsavedChanges': 'تغييرات غير محفوظة',
      'editor.unsavedRequest': 'طلب غير محفوظ',
      'editor.mcpBannerTitle': 'أنشأ برنامج متصل عبر MCP هذا الطلب أو غيّره. راجع URL وHeaders وAuth، ثم احفظ الطلب في التطبيق لإزالة هذا التنبيه.',
      'editor.discard': 'تجاهل التغييرات',
      'editor.discardQuestion': 'هل تريد تجاهل التغييرات غير المحفوظة في هذا الطلب؟ ',
      'editor.linkedTitle': 'مرتبط بطلب محفوظ. اضغط Ctrl+S لاستبدال الطلب المحفوظ، أو «حفظ باسم» لإنشاء طلب جديد.',
      'editor.mcpEdited': 'تعديل عبر MCP: راجعه قبل الإرسال',
      'editor.mcpEditedClient': 'تعديل عبر MCP: راجعه قبل الإرسال (هذا الطلب أرسله برنامج متصل عبر MCP)',
      'editor.mcpEditedVars': {
        one: 'تعديل عبر MCP: راجعه قبل الإرسال (المتغير {names})',
        two: 'تعديل عبر MCP: راجعه قبل الإرسال (المتغيران {names})',
        few: 'تعديل عبر MCP: راجعه قبل الإرسال (المتغيرات {names})',
        many: 'تعديل عبر MCP: راجعه قبل الإرسال (المتغيرات {names})',
        other: 'تعديل عبر MCP: راجعه قبل الإرسال (المتغيرات {names})'
      },
      'editor.notSavedTitle': 'غير محفوظ في أي مجموعة',
      'editor.path': '{collection} / {request}',
      // The question before sending somewhere an MCP client decided
      'mcp.question': 'تعديل عبر MCP: {reasons}. سيُرسَل هذا إلى {key}. ',
      'mcp.reasonHistory': 'هذا الطلب أرسله برنامج متصل عبر MCP (فُتح من السجل)',
      'mcp.reasonSeparator': '؛ ',
      'mcp.reasonTargetBefore': 'هذا الطلب عُدِّل عبر MCP وأصبح يُرسَل إلى {key} (سابقًا: {prev})',
      'mcp.reasonTargetNew': 'هذا الطلب عُدِّل عبر MCP وأصبح يُرسَل إلى {key} (وجهة جديدة)',
      'mcp.reasonVars': {
        one: 'المتغير {vars} غيّره برنامج متصل عبر MCP (لإزالة هذا التنبيه، عدِّل المتغير في «إدارة البيئات»)',
        two: 'المتغيران {vars} غيّرهما برنامج متصل عبر MCP (لإزالة هذا التنبيه، عدِّل المتغيرين في «إدارة البيئات»)',
        few: 'المتغيرات {vars} غيّرها برنامج متصل عبر MCP (لإزالة هذا التنبيه، عدِّل المتغيرات في «إدارة البيئات»)',
        many: 'المتغيرات {vars} غيّرها برنامج متصل عبر MCP (لإزالة هذا التنبيه، عدِّل المتغيرات في «إدارة البيئات»)',
        other: 'المتغيرات {vars} غيّرها برنامج متصل عبر MCP (لإزالة هذا التنبيه، عدِّل المتغيرات في «إدارة البيئات»)'
      },
      'mcp.schemaAnyway': 'جلب Schema رغم ذلك',
      'mcp.sendAnyway': 'إرسال رغم ذلك',
      'mcp.tokenAnyway': 'الحصول على Token جديد رغم ذلك',
      'mcp.varWas': '{name} (القيمة السابقة: {value})',
      'mcp.varWasEmpty': '{name} (القيمة السابقة: فارغة)',
      // Request line. The hints of a box or button that runs left to right are isolated, right to left; those of the GraphQL fields too.
      'request.method': 'طريقة HTTP',
      'request.urlPlaceholder': 'https://api.example.com/path?query=1  \u2067(استخدم {{variables}})\u2069',
      'request.send': 'إرسال',
      'request.saveTitle': 'حفظ (Ctrl+S)',
      'request.saveAs': 'حفظ باسم',
      'request.saveAsTitle': 'حفظ باسم (Ctrl+Shift+S)',
      'request.enterUrl': '\u2067أدخل URL\u2069',
      'request.enterUrlFirst': 'أدخل URL أولًا',
      'request.resolvedUrl': '\u2067URL بعد وضع قيم المتغيرات: {url}\u2069',
      'request.bodyProblem': 'خطأ في Body: {detail}', // what stops a send, from lib/
      // Tabs of the request and of the response
      'tab.auth': 'Auth',
      'tab.body': 'Body',
      'tab.cookies': 'Cookies',
      'tab.headers': 'Headers',
      'tab.params': 'Params',
      'tab.settings': 'الإعدادات',
      'tab.vars': 'المتغيرات',
      // Headers added for the person
      'headers.auto': 'تلقائي',
      'headers.autoTitle': 'Headers تلقائية (مصدرها Body أو Auth؛ لاستبدال أحدها، أضف صفًا في الأعلى)',
      'headers.fixedTip': 'تحدده طبقة الشبكة، ولا يحل محله صف تضيفه أنت',
      'headers.generatedTip': 'تنشئه طبقة الشبكة عند الإرسال',
      'headers.sentTitle': 'تُرسَل مع كل طلب (لاستبدال أحدها، أضف صفًا في الأعلى؛ تُضاف أيضًا Host وConnection وContent-Length، وبعض الصفوف مثل Range تغيّر هذه القائمة)',
      // Request body
      'body.beautify': 'تنسيق',
      'body.modeFormData': 'form-data',
      'body.modeGraphql': 'GraphQL',
      'body.modeNone': 'بدون',
      'body.modeRaw': 'raw',
      'body.modeUrlencoded': 'x-www-form-urlencoded',
      'body.none': 'هذا الطلب بدون Body.',
      'body.notJson': 'النص ليس JSON صالحًا: {why}',
      'body.notSent': 'تُرسَل طلبات GET وHEAD بدون Body. لإرسال Body، اختر طريقة أخرى مثل POST.',
      'body.placeholder': 'اكتب Body هنا',
      'body.typeHtml': 'HTML',
      'body.typeJavascript': 'JavaScript',
      'body.typeJson': 'JSON',
      'body.typeXml': 'XML',
      // Authorization
      'auth.addTo': 'مكان الإضافة',
      'auth.apiKey': 'API Key',
      'auth.basic': 'Basic Auth',
      'auth.bearer': 'Bearer Token',
      'auth.keyExample': 'X-API-Key',
      'auth.none': 'بدون Auth',
      'auth.noneNote': 'لن يُضاف Header باسم Authorization.',
      'auth.oauth2': 'OAuth 2.0 (Client Credentials)',
      'auth.password': 'كلمة المرور',
      'auth.queryParams': 'Query params',
      'auth.token': 'Token',
      'auth.tokenExample': '{{token}}',
      'auth.username': 'اسم المستخدم',
      // OAuth 2.0
      'oauth.accessToken': 'Access token (يُرسَل بصيغة Bearer)',
      'oauth.clientAuth': 'Client authentication',
      'oauth.clientId': 'Client ID',
      'oauth.clientSecret': 'Client secret',
      'oauth.enterClientId': 'أدخل Client ID.',
      'oauth.enterTokenUrl': 'أدخل Access token URL.',
      'oauth.getToken': 'الحصول على Token جديد',
      'oauth.inBody': 'إرسال Client ID وClient secret في Body',
      'oauth.inHeader': 'إرسال Client ID وClient secret في Header (Basic Auth)',
      'oauth.noAccessToken': 'لا يوجد access_token في الرد (رمز الحالة {status}). {detail}',
      'oauth.noToken': 'لا يوجد Token بعد',
      'oauth.requestFailed': 'تعذّر الحصول على Token: {why}',
      'oauth.requesting': 'جارٍ الحصول على Token…',
      'oauth.scope': 'Scope',
      'oauth.scopeHint': 'اختياري، ضع مسافة بين كل قيمة وأخرى',
      'oauth.tokenUrl': 'Access token URL',
      'oauth.tokenUrlExample': 'https://auth.example.com/oauth/token',
      // Request settings
      'settings.followRedirects': 'متابعة إعادة التوجيه',
      'settings.timeout': 'مهلة الطلب (\u2066ms\u2069، 0 = بدون مهلة)',
      'settings.timeoutInvalid': 'أدخل المهلة بوحدة ms من 0 إلى {limit} (0 = بدون مهلة). ما زالت المهلة المستخدمة \u2066{current} ms\u2069.',
      'settings.timeoutLongest': 'أطول مهلة ممكنة هي \u2066{limit} ms\u2069 (ساعة واحدة)، وستُستخدم هذه المهلة.',
      // Key and value rows
      'kv.changedByMcp': 'غيّره برنامج متصل عبر MCP. عدِّل هذا الصف لتأكيد أنك راجعته.',
      'kv.changedByMcpWas': 'غيّره برنامج متصل عبر MCP (القيمة السابقة: {value}). عدِّل هذا الصف لتأكيد أنك راجعته.',
      'kv.changedByMcpWasEmpty': 'غيّره برنامج متصل عبر MCP (القيمة السابقة: فارغة). عدِّل هذا الصف لتأكيد أنك راجعته.',
      'kv.chooseFile': 'اختيار ملف…',
      'kv.chooseFileTitle': 'اختيار ملف',
      'kv.file': 'ملف',
      'kv.pickFailed': 'تعذّر اختيار الملف: {why}',
      'kv.reveal': 'إظهار القيمة أو إخفاؤها',
      'kv.secret': 'سري',
      'kv.secretRow': 'قيمة سرية: محجوبة عن البرامج المتصلة عبر MCP، ومخفية هنا حتى تُظهرها',
      'kv.secretTitle': 'القيم السرية محجوبة عن البرامج المتصلة عبر MCP',
      // Vars tab. The paths are isolated, left to right: they begin and end with signs that would move in an Arabic sentence.
      'extract.cookie': 'Cookie',
      'extract.cookiePlaceholder': 'اسم Cookie',
      'extract.environment': 'البيئة',
      'extract.headerPlaceholder': 'اسم Header',
      'extract.help': "بعد كل رد (مهما كان رمز الحالة)، تُنسخ منه القيم إلى متغيرات لتستخدمها لاحقًا بالشكل \u2066{{name}}\u2069. أمثلة على مسارات JSON: \u2066$.a.b\u2069، \u2066$.items[0]\u2069، \u2066$.items[-1]\u2069، \u2066$['key with spaces']\u2069، \u2066$.items.length\u2069.",
      'extract.jsonBody': 'Body (JSON)',
      'extract.jsonPlaceholder': '$.data.token  أو  $.items[0].id',
      'extract.path': 'المسار / الاسم',
      'extract.saveTo': 'مكان الحفظ',
      'extract.source': 'المصدر',
      'extract.statusCode': 'رمز الحالة',
      'extract.statusPlaceholder': '(غير مستخدم)',
      'extract.storedTitle': 'المكان الذي تُحفظ فيه القيمة',
      'extract.variable': 'المتغير',
      'extract.variablePlaceholder': 'اسم المتغير',
      // GraphQL
      'graphql.errorCount': 'أخطاء GraphQL: {n}',
      'graphql.explorer': 'مستكشف Schema',
      'graphql.fetch': 'جلب Schema',
      'graphql.fetchFailed': 'تعذّر جلب Schema: {why}',
      'graphql.fetching': 'جارٍ جلب Schema…',
      'graphql.httpError': 'رمز الحالة {status} - {why}',
      'graphql.implementedBy': 'أنواع تنفّذ هذا النوع',
      'graphql.insert': '\u2067إدراج «{name}»\u2069',
      'graphql.insertSkeleton': '\u2067إدراج هيكل جاهز للحقل «{name}»\u2069',
      'graphql.kindHead': '{name} · {kind}',
      'graphql.noMatchingRoot': 'لا توجد حقول رئيسية مطابقة.',
      'graphql.noRoot': 'لا توجد حقول رئيسية في Schema.',
      'graphql.noSchema': 'لا يوجد Schema لعنوان URL هذا',
      'graphql.noSchemaYet': 'لا يوجد Schema لعنوان URL هذا بعد. زر «جلب Schema» يرسل Query من نوع introspection مع Headers وAuth الحالية.',
      'graphql.notJson': 'رمز الحالة {status} - الرد ليس بصيغة JSON',
      'graphql.open': '\u2067فتح «{name}»\u2069',
      'graphql.operationName': 'اسم العملية (اختياري)',
      'graphql.queryExample': 'query {\n  ...\n}',
      'graphql.root': 'الرئيسية',
      'graphql.rootHead': '{type} ({n})',
      'graphql.searchFields': 'ابحث في الحقول',
      'graphql.status': {
        zero: 'Schema: لا توجد أنواع، جُلب الساعة {time}',
        one: 'Schema: نوع واحد، جُلب الساعة {time}',
        two: 'Schema: نوعان، جُلب الساعة {time}',
        few: 'Schema: {n} أنواع، جُلب الساعة {time}',
        many: 'Schema: {n} نوعًا، جُلب الساعة {time}',
        other: 'Schema: {n} نوع، جُلب الساعة {time}'
      },
      'graphql.typeMissing': 'النوع «{name}» غير موجود في Schema.',
      'graphql.unionMembers': 'أنواع يضمها هذا النوع',
      'graphql.variables': 'Variables (JSON)',
      'graphql.variablesExample': '{ "id": 1 }',
      // Response
      'response.binary': 'رد غير نصي ({n} بايت)',
      'response.binaryCopy': 'لا يمكن نسخ Body غير نصي',
      'response.bodyCopied': 'تم نسخ Body',
      'response.cancelled': 'أُلغي',
      'response.code': 'رمز الخطأ: {code}',
      'response.copy': 'نسخ',
      'response.emptyBody': 'وصل الرد، لكن Body فارغ.',
      'response.error': 'خطأ',
      'response.htmlPreview': 'معاينة HTML (بدون تشغيل JavaScript)',
      'response.image': 'صورة من الرد',
      'response.noCookies': 'لا توجد Cookies في هذا الرد.',
      'response.noHeaders': 'لا توجد Headers.',
      'response.noName': '(بدون اسم)',
      'response.none': 'لا يوجد رد بعد',
      'response.pretty': 'منسّق',
      'response.preview': 'معاينة',
      'response.raw': 'خام',
      'response.redirected': 'أُعيد التوجيه إلى {url}',
      'response.requestFailed': 'فشل الطلب',
      'response.saveFailed': 'تعذّر الحفظ: {why}',
      'response.savedTo': 'تم الحفظ في {path}',
      'response.sending': 'جارٍ الإرسال…',
      // Shown right after response.unresolved, which is in bold: "Unresolved variables: a، b. Sent as written."
      'response.sentAsWritten': {
        one: '{names}. أُرسل كما كُتب.',
        two: '{names}. أُرسلا كما كُتبا.',
        few: '{names}. أُرسلت كما كُتبت.',
        many: '{names}. أُرسلت كما كُتبت.',
        other: '{names}. أُرسلت كما كُتبت.'
      },
      'response.start': 'أدخل URL واضغط «إرسال» (Ctrl+Enter) ليظهر الرد هنا.',
      'response.timeout': 'انتهت المهلة',
      'response.tooDeep': 'تعذّر تنسيق Body لأن فيه مستويات متداخلة كثيرة أو لأنه يصبح طويلًا جدًا بعد التنسيق، لذلك يظهر كما وصل.',
      'response.tooLarge': 'حجم Body أكبر من \u20661 MB\u2069، لذلك يظهر بدون تنسيق أو تلوين.',
      'response.unknownType': 'نوع محتوى غير معروف',
      'response.unresolved': {
        one: 'متغير غير معرّف: ',
        two: 'متغيران غير معرّفين: ',
        few: 'متغيرات غير معرّفة: ',
        many: 'متغيرات غير معرّفة: ',
        other: 'متغيرات غير معرّفة: '
      },
      'response.varError': '{name}: {why}',
      'response.varTitle': '{scope}: {name} = {value}',
      'response.varsSet': 'النسخ إلى المتغيرات',
      'response.waiting': 'في انتظار الرد…',
      // Cookies table
      'cookie.domain': 'Domain',
      'cookie.expires': 'Expires',
      'cookie.false': 'لا',
      'cookie.httpOnly': 'HttpOnly',
      'cookie.maxAge': 'Max-Age بالثواني: {seconds}',
      'cookie.path': 'Path',
      'cookie.secure': 'Secure',
      'cookie.session': 'حتى نهاية الجلسة',
      'cookie.true': 'نعم',
      // Why a send failed: the cause in Arabic, then on its own line the system's own words, under a key for each kind (errorKey)
      'error.cancelled': 'أُلغي الطلب.\n{detail}',
      'error.certificate': 'تعذّر التحقق من شهادة الأمان الخاصة بالخادم.\n{detail}',
      'error.notFound': 'تعذّر العثور على الخادم. تأكد من صحة عنوانه ومن اتصالك بالإنترنت.\n{detail}',
      'error.other': 'فشل الطلب.\n{detail}',
      'error.refused': 'رُفض الاتصال بالخادم. تأكد من أن الخادم يعمل ومن رقم المنفذ في العنوان.\n{detail}',
      'error.timeout': 'انتهت المهلة قبل اكتمال الرد.\n{detail}',
      // cURL
      'curl.copied': 'تم نسخ أمر cURL',
      'curl.example': 'curl -X POST \'https://api.example.com/items\' \\\n  -H \'Content-Type: application/json\' \\\n  -d \'{"name":"x"}\'',
      'curl.imported': 'تم استيراد أمر cURL',
      'curl.importedNotes': 'تم الاستيراد مع ملاحظات: {notes}',
      'curl.noteSeparator': ' | ',
      'curl.paste': 'الصق أمر cURL (من bash أو Windows cmd أو PowerShell). سيحل محل الطلب الحالي.',
      // The window
      'app.browserFailed': 'تعذّر فتح المتصفح',
      'app.requestGone': 'لم يعد هذا الطلب موجودًا في مجموعاتك',
      'app.startFailed': 'تعذّر بدء التشغيل: {why}',
      // Updates
      'update.available': 'الإصدار {version} متاح.',
      'update.checkFailed': 'تعذّر البحث عن تحديثات: {why}',
      'update.downloadFailed': 'تعذّر تنزيل التحديث: {why}',
      'update.downloading': 'جارٍ تنزيل الإصدار {version}… \u2066{percent}%\u2069',
      'update.failed': 'تعذّر التحديث: {why}',
      'update.later': 'لاحقًا',
      'update.nothingToInstall': 'لا يوجد تحديث جاهز للتثبيت',
      'update.ready': 'تم تنزيل الإصدار {version}. أعد تشغيل Jawab لإكمال التحديث، وسيُثبَّت أيضًا عند إغلاق التطبيق.',
      'update.restart': 'إعادة التشغيل الآن',
      'update.tryAgain': 'إعادة المحاولة',
      'update.unknownError': 'خطأ غير معروف',
      'update.upToDate': 'لديك أحدث إصدار من Jawab',
      'update.update': 'تحديث'
    }
  };

  /**
   * What stays in English in the Arabic texts, as the design lists it: terms of APIs, not ordinary words. After the list of the
   * design come the names of protocols found while translating. A name that is also an ordinary word (Host, Range) is not here:
   * test/text.test.js allows it in the one text that needs it.
   */
  var API_TERMS = [
    'Params', 'Headers', 'Body', 'Auth', 'Cookies', 'Key', 'Value', 'Token', 'Bearer Token', 'Basic Auth', 'API Key',
    'OAuth 2.0', 'Client ID', 'Client secret', 'Scope', 'Access token URL', 'JSON', 'XML', 'HTML',
    'GraphQL', 'Query', 'Variables', 'Schema', 'form-data', 'x-www-form-urlencoded', 'raw', 'URL', 'cURL',
    'HTTP', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'DEL', 'OPT', 'JavaScript', 'MCP', 'Postman',
    'Domain', 'Path', 'Expires', 'HttpOnly', 'Secure', 'Query params', 'Client authentication', 'ms', 'KB', 'MB',
    'Header', 'Cookie', 'API', 'Access token', 'access_token', 'Bearer', 'Client Credentials', 'Max-Age',
    'Content-Length', 'OpenAPI', 'YAML', 'Swagger'
  ];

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
  // eslint-disable-next-line no-control-regex -- the information separators are the characters meant
  var LINE_ENDS = /[\n\r\u001c-\u001e\u0085\u2028\u2029]/g;
  var ORDER_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/g;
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
      // a number that Arabic writes with its thousands grouped, as the limit beside it; English writes it plain
      if (typeof value.grouped === 'number') return add(out, lang === 'ar' ? value.grouped.toLocaleString('en-US') : String(value.grouped), 'value');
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

  /** A name or address without controls of direction. Only for showing it; parts() does this for the values of a message. */
  function withoutControls(text) {
    return String(text === undefined || text === null ? '' : text).replace(ORDER_CONTROLS, '');
  }

  /**
   * The text of a message in pieces: [{ text, kind }], kind being 'own', 'value' or 'detail'. Values and details come without
   * controls of direction, so that the sentence reads in its own order. In
   * Arabic each is also to be isolated by whoever shows it, so line and paragraph ends, which would end that, become spaces.
   * This is for showing only.
   */
  function parts(lang, msg) {
    var out = [];
    addMessage(out, lang, msg);
    out.forEach(function (part) {
      if (part.kind === 'own') return;
      part.text = withoutControls(part.text);
      if (lang === 'ar') part.text = part.text.replace(LINE_ENDS, ' ');
    });
    return out;
  }

  /** The text of a message as one string, for attributes and <option>. In Arabic each value and detail is isolated. */
  function plain(lang, msg) {
    return parts(lang, msg).map(function (part) {
      if (lang !== 'ar' || part.kind === 'own') return part.text;
      return '\u2068' + part.text + '\u2069';
    }).join('');
  }

  /** The interface's language: a saved choice ('en' or 'ar'), else Arabic for an Arabic system, else English. */
  function pickLang(saved, system) {
    if (saved === 'en' || saved === 'ar') return saved;
    return /^ar\b/i.test(system) ? 'ar' : 'en';
  }

  /**
   * A lesson text with each [[key]] replaced by that key's text, so that it names a button or tab by the words on screen. In
   * Arabic, a name written in Arabic letters is set off in «». A key with no text throws.
   */
  function fillNames(lang, text) {
    return text.replace(/\[\[([^[\]]+)\]\]/g, function (place, key) {
      var name = find(lang, key).entry;
      return lang === 'ar' && /[\u0621-\u064a]/.test(name) ? '«' + name + '»' : name;
    });
  }

  /** The key of the text for a send that failed with this code. */
  function errorKey(code) {
    return own(ERROR_KEYS, code) || 'error.other';
  }

  return { TEXT: TEXT, message: message, isMessage: isMessage, detail: detail, parts: parts, plain: plain, withoutControls: withoutControls, errorKey: errorKey, pickLang: pickLang, fillNames: fillNames, API_TERMS: API_TERMS };
});
