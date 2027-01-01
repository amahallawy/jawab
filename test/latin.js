'use strict';

// Read by test/text.test.js (the Arabic texts) and by the smoke run in main.js (the words on screen in Arabic), so that there
// is one list. It is not loaded by the page.
const { TEXT } = require('../ui/text.js');

/** Latin words that are not API terms, each allowed in these texts only. */
module.exports = {
  'auth.keyExample': ['X-API-Key'],
  'auth.noneNote': ['Authorization'], // the header
  'curl.example': [TEXT.en['curl.example']],
  'curl.paste': ['bash', 'Windows cmd', 'PowerShell'],
  'editor.linkedTitle': ['Ctrl+S'],
  'extract.help': ['$.a.b', '$.items[0]', '$.items[-1]', "$['key with spaces']", '$.items.length'],
  'extract.jsonPlaceholder': ['$.data.token', '$.items[0].id'],
  'graphql.noSchemaYet': ['introspection'],
  'graphql.queryExample': [TEXT.en['graphql.queryExample']],
  'graphql.variablesExample': [TEXT.en['graphql.variablesExample']],
  'headers.sentTitle': ['Host', 'Connection', 'Range'], // header names
  'history.mcpTitle': ['Claude', 'Cursor'],
  'import.notRecognised': ['Jawab'],
  'import.postmanV1': ['Collection v2.1'], // the name of the choice in Postman
  'oauth.tokenUrlExample': [TEXT.en['oauth.tokenUrlExample']],
  'openapi.addressBad': ['http://', 'https://'],
  'openapi.addressExample': [TEXT.en['openapi.addressExample']],
  'openapi.addressPath': ['Jawab'],
  'openapi.addressSkip': ['baseUrl'], // the variable
  'openapi.callback': ['Callback'], // OpenAPI's own words for them
  'openapi.webhook': ['Webhook'],
  'request.saveAsTitle': ['Ctrl+Shift+S'],
  'request.saveTitle': ['Ctrl+S'],
  'request.urlPlaceholder': ['https://api.example.com/path?query=1'],
  'response.start': ['Ctrl+Enter'],
  'topbar.language': ['Language'], // said in both languages, so that someone in the wrong one finds it
  'topbar.feedbackTitle': ['Jawab', 'GitHub'],
  'topbar.toggleSidebar': ['Ctrl+B'],
  'topbar.versionTitle': ['Jawab'],
  'update.ready': ['Jawab'],
  'update.upToDate': ['Jawab'],
};
