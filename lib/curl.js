/* cURL command <-> request model. Handles bash, Windows cmd (^) and PowerShell (`) flavours. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis, function () {
  var IS_NODE = typeof module === 'object' && module && module.exports;
  function lib(name) { return IS_NODE ? require('./' + name) : globalThis; }

  /* ------------------------------------------------------------ tokenizer */

  function ansiC(s, i) { // s[i] is the char after the backslash; returns [text, consumed]
    var c = s[i];
    var simple = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?', e: '\x1b' };
    if (c in simple) return [simple[c], 1];
    var m;
    if (c === 'x' && (m = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i + 1)))) return [String.fromCharCode(parseInt(m[0], 16)), 1 + m[0].length];
    if (c === 'u' && (m = /^[0-9a-fA-F]{1,4}/.exec(s.slice(i + 1)))) return [String.fromCharCode(parseInt(m[0], 16)), 1 + m[0].length];
    if (c === 'U' && (m = /^[0-9a-fA-F]{1,8}/.exec(s.slice(i + 1)))) return [String.fromCodePoint(parseInt(m[0], 16)), 1 + m[0].length];
    if ((m = /^[0-7]{1,3}/.exec(s.slice(i)))) return [String.fromCharCode(parseInt(m[0], 8)), m[0].length];
    return ['\\' + c, 1];
  }

  /** mode: 'bash' | 'cmd' | 'ps'. Unquoted backslashes only escape in bash mode (Windows paths stay intact). */
  function tokenize(s, mode) {
    var toks = [], cur = null, i = 0, ps = mode === 'ps';
    function flush() { if (cur !== null) { toks.push(cur); cur = null; } }
    while (i < s.length) {
      var c = s[i];
      if (/\s/.test(c)) { flush(); i++; continue; }
      if (cur === null) cur = '';
      if (c === "'") {
        i++;
        while (i < s.length) {
          if (s[i] === "'") { if (ps && s[i + 1] === "'") { cur += "'"; i += 2; continue; } break; }
          cur += s[i++];
        }
        i++;
      } else if (c === '$' && s[i + 1] === "'" && mode === 'bash') {
        i += 2;
        while (i < s.length && s[i] !== "'") {
          if (s[i] === '\\' && i + 1 < s.length) { var r = ansiC(s, i + 1); cur += r[0]; i += 1 + r[1]; }
          else cur += s[i++];
        }
        i++;
      } else if (c === '"') {
        i++;
        while (i < s.length) {
          var d = s[i];
          if (d === '"') { if (ps && s[i + 1] === '"') { cur += '"'; i += 2; continue; } break; }
          if (ps && d === '`' && i + 1 < s.length) {
            var e = s[i + 1];
            cur += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e === '0' ? '\0' : e;
            i += 2;
          } else if (!ps && d === '\\' && '"\\$`\n'.indexOf(s[i + 1]) >= 0 && i + 1 < s.length) {
            cur += s[i + 1]; i += 2;
          } else cur += s[i++];
        }
        i++;
      } else if (mode === 'bash' && c === '\\') {
        if (i + 1 < s.length) cur += s[i + 1];
        i += 2;
      } else if (ps && c === '`') {
        if (i + 1 < s.length) cur += s[i + 1];
        i += 2;
      } else { cur += c; i++; }
    }
    flush();
    return toks;
  }

  /**
   * True when the command is written for Windows cmd: a "^" that escapes a quote or continues
   * the line, found where bash would not be inside a quote. A "^" inside a bash quote is data
   * ('{"re":"^abc"}'), so the command is read with bash's quoting rules up to the first such "^".
   * A command that leaves a quote open under those rules is not bash: in cmd an apostrophe is an
   * ordinary character and a backslash does not escape a quote. There such a "^" counts anywhere.
   */
  function isCmdStyle(s) {
    var i = 0, n = s.length, anywhere = /\^[ \t]*\r?\n|\^"/;
    while (i < n) {
      var c = s[i];
      if (c === '^') {
        if (s[i + 1] === '"') return true;
        var j = i + 1;
        while (j < n && (s[j] === ' ' || s[j] === '\t')) j++;
        if (s[j] === '\n' || (s[j] === '\r' && s[j + 1] === '\n')) return true;
        i++;
      } else if (c === "'") {
        var close = s.indexOf("'", i + 1);
        if (close < 0) return anywhere.test(s);
        i = close + 1;
      } else if (c === '$' && s[i + 1] === "'") {
        i += 2;
        while (i < n && s[i] !== "'") i += s[i] === '\\' ? 2 : 1;
        if (i >= n) return anywhere.test(s);
        i++;
      } else if (c === '"') {
        i++;
        while (i < n && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
        if (i >= n) return anywhere.test(s);
        i++;
      } else if (c === '\\') i += 2;
      else i++;
    }
    return false;
  }

  /* ------------------------------------------------------------ option tables */

  var SHORT = { X: 'request', H: 'header', d: 'data', u: 'user', F: 'form', A: 'user-agent', b: 'cookie', e: 'referer', m: 'max-time', I: 'head', G: 'get' };
  var SHORT_IGNORED_ARG = 'oTxcwKEDrCyYztPQU';
  var LONG_ARG = {
    request: 1, header: 1, data: 1, 'data-raw': 1, 'data-binary': 1, 'data-ascii': 1, 'data-urlencode': 1, form: 1, 'form-string': 1,
    user: 1, 'user-agent': 1, cookie: 1, referer: 1, url: 1, 'max-time': 1, json: 1, 'oauth2-bearer': 1
  };
  var LONG_IGNORED_ARG = ('output proxy proxy-user cacert capath cert key pass max-redirs connect-timeout retry retry-delay retry-max-time ' +
    'write-out cookie-jar dump-header limit-rate resolve upload-file config interface local-port range continue-at time-cond proto ' +
    'proto-redir cert-type key-type ciphers expect100-timeout keepalive-time dns-servers netrc-file unix-socket connect-to trace ' +
    'trace-ascii stderr variable aws-sigv4 proxy-header tls-max http-version noproxy preproxy ' +
    'max-filesize speed-limit speed-time rate pinnedpubkey crlfile curves engine tls13-ciphers tlsuser tlspassword tlsauthtype ' +
    'socks4 socks4a socks5 socks5-hostname socks5-gssapi-service proxy-cacert proxy-capath proxy-cert proxy-cert-type proxy-ciphers ' +
    'proxy-crlfile proxy-key proxy-key-type proxy-pass proxy-pinnedpubkey proxy-service-name proxy-tls13-ciphers proxy-tlsauthtype ' +
    'proxy-tlspassword proxy-tlsuser proxy1.0 abstract-unix-socket alt-svc hsts doh-url dns-interface dns-ipv4-addr dns-ipv6-addr ' +
    'happy-eyeballs-timeout-ms haproxy-clientip keepalive-cnt delegation service-name sasl-authzid login-options krb pubkey ' +
    'hostpubmd5 hostpubsha256 etag-compare etag-save output-dir create-file-mode parallel-max libcurl trace-config quote ' +
    'request-target url-query proto-default ipfs-gateway ip-tos vlan-priority ech random-file egd-file telnet-option tftp-blksize ' +
    'mail-auth mail-from mail-rcpt ftp-account ftp-alternative-to-user ftp-method ftp-port ftp-ssl-ccc-mode').split(' ')
    .reduce(function (o, k) { o[k] = 1; return o; }, {});
  /* Long options known to take no value. Any other long option is "unknown": a bare word after it may be its value. */
  var LONG_FLAG = ('compressed insecure location location-trusted silent show-error verbose include fail fail-with-body fail-early globoff ' +
    'http0.9 http1.0 http1.1 http2 http2-prior-knowledge http3 http3-only ipv4 ipv6 progress-bar remote-name remote-name-all ' +
    'remote-header-name remote-time tlsv1 tlsv1.0 tlsv1.1 tlsv1.2 tlsv1.3 sslv2 sslv3 ssl ssl-reqd ssl-allow-beast ssl-no-revoke ' +
    'ssl-revoke-best-effort ssl-auto-client-cert anyauth basic digest ntlm ntlm-wb negotiate path-as-is raw tr-encoding disable netrc ' +
    'netrc-optional crlf create-dirs junk-session-cookies list-only manual next parallel parallel-immediate post301 post302 post303 ' +
    'proxy-anyauth proxy-basic proxy-digest proxy-insecure proxy-negotiate proxy-ntlm proxytunnel retry-all-errors retry-connrefused ' +
    'styled-output suppress-connect-headers tcp-fastopen tcp-nodelay use-ascii xattr cert-status false-start doh-insecure ' +
    'doh-cert-status disallow-username-in-url compressed-ssh append ca-native proxy-ca-native form-escape mptcp trace-ids trace-time ' +
    'metalink ignore-content-length haproxy-protocol socks5-basic socks5-gssapi socks5-gssapi-nec version ' +
    'ftp-pasv ftp-create-dirs ftp-skip-pasv-ip ftp-pret ftp-ssl-ccc ftp-ssl-control disable-eprt disable-epsv tls-earlydata ' +
    'mail-rcpt-allowfails proxy-http2 proxy-ssl-allow-beast proxy-ssl-auto-client-cert proxy-tlsv1 sasl-ir ' +
    'keepalive buffer sessionid alpn npn').split(' ')
    .reduce(function (o, k) { o[k] = 1; return o; }, {});

  /* ------------------------------------------------------------ helpers */

  function decodeForm(s) {
    s = s.replace(/\+/g, ' ');
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  function encForm(s) { return encodeURIComponent(s); }
  function looksJson(s) {
    var t = s.trim();
    if (!/^[[{]/.test(t)) return false;
    try { JSON.parse(t); return true; } catch (e) { return false; }
  }
  function rawTypeFromCT(ct) {
    ct = ct.toLowerCase();
    if (ct.indexOf('json') >= 0) return 'json';
    if (ct.indexOf('xml') >= 0) return 'xml';
    if (ct.indexOf('html') >= 0) return 'html';
    if (ct.indexOf('javascript') >= 0 || ct.indexOf('ecmascript') >= 0) return 'javascript';
    if (ct.indexOf('text/plain') >= 0) return 'text';
    return null;
  }
  function basename(p) { return String(p).split(/[\\/]/).pop(); }
  function clip(s) { s = String(s).replace(/\s+/g, ' '); return s.length > 40 ? s.slice(0, 40) + '...' : s; }
  function row(k, v) { return { key: k, value: v, enabled: true }; }

  var LINE_BREAK = /[\n\r\u2028\u2029]/;
  /**
   * The token of a trimmed "Bearer <token>" value, or null: what /^Bearer\s+(.+)$/i captured. That pattern took time
   * growing with the square of a long run of spaces followed by a line break (issue 58); the token itself must not
   * hold a line break, as before.
   */
  function bearerToken(v) {
    var m = /^Bearer\s+/i.exec(v);
    if (!m || m[0].length === v.length) return null;
    var rest = v.slice(m[0].length);
    return LINE_BREAK.test(rest) ? null : rest;
  }
  /**
   * The file path of a -F "name=@path;type=..." value: cut at the first ";type=", ";filename=" or ";headers=" after
   * the last line break. Same result as .replace(/;(type|filename|headers)=.*$/i, ''), which restarted at every
   * ";type=" before a line break and took time growing with the square of their number (issue 58).
   */
  function formFilePath(p) {
    var from = Math.max(p.lastIndexOf('\n'), p.lastIndexOf('\r'), p.lastIndexOf('\u2028'), p.lastIndexOf('\u2029')) + 1;
    var m = /;(?:type|filename|headers)=/i.exec(p.slice(from));
    return m ? p.slice(0, from + m.index) : p;
  }

  /* ------------------------------------------------------------ parseCurl */

  function parseCurl(cmd) {
    var s = String(cmd == null ? '' : cmd).trim();
    s = s.replace(/^(?:PS [^>\r\n]*>|\$|>)\s+(?=curl)/i, '');
    var mode = 'bash';
    if (isCmdStyle(s)) {
      mode = 'cmd';
      s = s.replace(/\^(\r?\n|[\s\S])/g, function (m, ch) { return /^\r?\n$/.test(ch) ? ' ' : ch; });
    } else if (/`\s*\r?\n/.test(s)) {
      mode = 'ps';
      s = s.replace(/`[ \t]*\r?\n/g, ' ');
    } else {
      s = s.replace(/\\[ \t]*\r?\n/g, ' ');
    }
    var toks = tokenize(s, mode);
    if (toks.length && /^curl(\.exe)?$/i.test(toks[0])) toks.shift();
    if (!toks.length) throw new Error('No curl command found');

    var warnings = [];
    var url = '', method = '', headers = [], dataParts = [], formRows = [], auth = null, settings = {};
    var isGet = false, isHead = false;
    var bare = [], unknownOpt = ''; // bare words (URL candidates), and the unknown long option just before the current token

    function addData(val, how) {
      if (how === 'urlencode') {
        var i = val.indexOf('=');
        if (i < 0) dataParts.push(encForm(val));
        else if (i === 0) dataParts.push(encForm(val.slice(1)));
        else if (val.indexOf('@') > 0 && val.indexOf('@') < i) { warnings.push('--data-urlencode name@file is not supported: ' + val); }
        else dataParts.push(val.slice(0, i) + '=' + encForm(val.slice(i + 1)));
        return;
      }
      if (how !== 'raw' && val[0] === '@') warnings.push('Data from a file/stdin is not supported (' + val + '); kept as literal text');
      dataParts.push(val);
    }
    function addHeader(val) {
      var i = val.indexOf(':');
      if (i < 0) return; // "Name;" (empty header) or junk
      var k = val.slice(0, i).trim(), v = val.slice(i + 1).trim();
      if (!k || v === '') return; // "Name:" means remove the header in curl
      if (/^authorization$/i.test(k)) {
        var token = bearerToken(v);
        if (token !== null) { auth = { type: 'bearer', token: token }; return; }
        var m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(v);
        if (m) {
          var dec;
          try { dec = IS_NODE ? Buffer.from(m[1], 'base64').toString('utf8') : decodeURIComponent(escape(atob(m[1]))); } catch (e) { dec = null; }
          if (dec !== null && dec.indexOf(':') >= 0) {
            var j = dec.indexOf(':');
            auth = { type: 'basic', username: dec.slice(0, j), password: dec.slice(j + 1) };
            return;
          }
        }
      }
      headers.push(row(k, v));
    }
    function addForm(val, literal) {
      var i = val.indexOf('=');
      if (i <= 0) { warnings.push('Ignored malformed -F value: ' + val); return; }
      var k = val.slice(0, i), v = val.slice(i + 1);
      if (!literal && v[0] === '@') {
        var path = formFilePath(v.slice(1));
        formRows.push({ key: k, value: basename(path), type: 'file', path: path, enabled: true });
      } else {
        if (!literal && v[0] === '<') warnings.push('-F "' + k + '=<file" reads a file as text; kept as literal text');
        if (!literal) v = v.replace(/;type=[^;]*$/i, '');
        formRows.push({ key: k, value: v, type: 'text', path: '', enabled: true });
      }
    }
    function apply(name, val) {
      switch (name) {
        case 'request': method = val.toUpperCase(); break;
        case 'header': addHeader(val); break;
        case 'data': case 'data-ascii': case 'data-binary': addData(val, 'data'); break;
        case 'data-raw': addData(val, 'raw'); break;
        case 'data-urlencode': addData(val, 'urlencode'); break;
        case 'json':
          addData(val, 'data');
          if (!headers.some(function (h) { return /^content-type$/i.test(h.key); })) headers.push(row('Content-Type', 'application/json'));
          break;
        case 'form': addForm(val, false); break;
        case 'form-string': addForm(val, true); break;
        case 'user': {
          var i = val.indexOf(':');
          auth = { type: 'basic', username: i < 0 ? val : val.slice(0, i), password: i < 0 ? '' : val.slice(i + 1) };
          break;
        }
        case 'oauth2-bearer': auth = { type: 'bearer', token: val }; break;
        case 'user-agent': headers.push(row('User-Agent', val)); break;
        case 'referer': headers.push(row('Referer', val)); break;
        case 'cookie':
          if (val.indexOf('=') >= 0) headers.push(row('Cookie', val)); else warnings.push('-b cookie file is not supported: ' + val);
          break;
        case 'url': url = val; break;
        case 'max-time': {
          var sec = parseFloat(val);
          if (!isFinite(sec) || sec <= 0) break;
          var read = lib('request').readTimeout(sec * 1000);
          settings.timeoutMs = read.ms;
          if (read.clamped) warnings.push('--max-time ' + clip(val) + ' is above the limit; set to ' + read.ms / 1000 + ' s (1 hour)');
          break;
        }
        case 'head': isHead = true; break;
        case 'get': isGet = true; break;
        default: break; // ignored flag
      }
    }

    for (var n = 0; n < toks.length; n++) {
      var t = toks[n];
      var afterUnknown = unknownOpt;
      unknownOpt = '';
      if (t === '--') { for (n++; n < toks.length; n++) bare.push({ text: toks[n], after: '' }); break; }
      if (t.indexOf('--') === 0) {
        var name = t.slice(2), val = null, eq = name.indexOf('=');
        if (eq > 0 && (name.slice(0, eq) in LONG_ARG || name.slice(0, eq) in LONG_IGNORED_ARG)) { val = name.slice(eq + 1); name = name.slice(0, eq); }
        if (name in LONG_ARG) { if (val === null) val = toks[++n]; if (val === undefined) val = ''; apply(name, val); }
        else if (name in LONG_IGNORED_ARG) { if (val === null) n++; }
        else if (name === 'head' || name === 'get') apply(name, '');
        else if (eq < 0 && !(name in LONG_FLAG) && name.indexOf('no-') !== 0) unknownOpt = t;
        // everything else: a flag without argument (--compressed, --insecure, --location, --silent, ...)
      } else if (t.length > 1 && t[0] === '-') {
        for (var k = 1; k < t.length; k++) {
          var ch = t[k];
          if (SHORT[ch] && (SHORT[ch] in LONG_ARG)) {
            var rest = t.slice(k + 1);
            var v2 = rest !== '' ? rest : toks[++n];
            apply(SHORT[ch], v2 === undefined ? '' : v2);
            break;
          } else if (SHORT[ch]) apply(SHORT[ch], '');
          else if (SHORT_IGNORED_ARG.indexOf(ch) >= 0) { if (k === t.length - 1) n++; break; }
          // else: no-arg flag such as k L s S v i f
        }
      } else if (t !== '-') bare.push({ text: t, after: afterUnknown });
    }

    // --url wins. Otherwise the first bare word that has a scheme or does not follow an unknown option
    // (which may have taken it as its value); failing that, the first of all.
    if (!url && bare.length) {
      var pick = -1, b;
      for (b = 0; b < bare.length && pick < 0; b++) if (!bare[b].after || /^[a-z][a-z0-9+.-]*:\/\//i.test(bare[b].text)) pick = b;
      if (pick < 0) pick = 0;
      url = bare[pick].text;
      for (b = 0; b < pick; b++) if (bare[b].after) warnings.push('Ignored "' + clip(bare[b].text) + '" after the unknown option ' + clip(bare[b].after));
    }
    if (!url) throw new Error('No URL found in cURL command');
    // user:password@ in the URL goes to the Auth tab (issue 46). -u or an Authorization header wins, as in curl.
    // A name with no password stays in the URL: it is often a token ("https://ghp_...@host"), which the MCP server masks
    // there (lib/mask.js maskUrl) and would show as a Basic user name. The app sends it as Basic auth all the same.
    var cred = lib('request').splitUrlCredentials(url);
    if (cred && cred.password !== '') {
      url = cred.url;
      if (auth || headers.some(function (r) { return /^authorization$/i.test(r.key); })) {
        warnings.push('The user name and password in the URL were left out: the command also sets -u or an Authorization header, which curl uses instead');
      } else auth = { type: 'basic', username: cred.username, password: cred.password };
    }

    var hasData = dataParts.length > 0, hasForm = formRows.length > 0;
    if (isGet && hasData) { // -G: data goes into the query string
      var hi = url.indexOf('#');
      var hash = hi >= 0 ? url.slice(hi) : '';
      var base = hi >= 0 ? url.slice(0, hi) : url;
      url = base + (base.indexOf('?') < 0 ? '?' : (/[?&]$/.test(base) ? '' : '&')) + dataParts.join('&') + hash;
      hasData = false;
      dataParts = [];
    }
    if (!method) method = isHead ? 'HEAD' : isGet ? 'GET' : (hasData || hasForm) ? 'POST' : 'GET';
    if (lib('request').METHODS.indexOf(method) < 0) { // say so here: normalizeRequest would turn it into GET silently
      warnings.push('Method ' + clip(method) + ' is not supported; imported as GET');
      method = 'GET';
    }

    var body = { mode: 'none', rawType: 'json', raw: '', urlencoded: [], formdata: [] };
    var ctIdx = -1;
    headers.forEach(function (h, i) { if (/^content-type$/i.test(h.key)) ctIdx = i; });
    var ct = ctIdx >= 0 ? headers[ctIdx].value : '';
    function dropCtIf(canonical) {
      if (ctIdx >= 0 && ct.trim().toLowerCase() === canonical) headers.splice(ctIdx, 1);
    }
    if (hasForm) {
      body.mode = 'formdata';
      body.formdata = formRows;
      if (/^multipart\/form-data\s*$/i.test(ct.trim())) headers.splice(ctIdx, 1);
    } else if (hasData) {
      var raw = dataParts.join('&');
      var types = lib('request').RAW_TYPES;
      if (/x-www-form-urlencoded/i.test(ct)) {
        body.mode = 'urlencoded';
        dropCtIf(lib('request').URLENCODED);
      } else if (ct && rawTypeFromCT(ct)) {
        body.mode = 'raw'; body.rawType = rawTypeFromCT(ct); body.raw = raw;
        dropCtIf(types[body.rawType]);
      } else if (ct) {
        body.mode = 'raw'; body.rawType = looksJson(raw) ? 'json' : 'text'; body.raw = raw;
      } else if (looksJson(raw)) {
        body.mode = 'raw'; body.rawType = 'json'; body.raw = raw;
      } else if (raw.indexOf('=') >= 0) {
        body.mode = 'urlencoded';
      } else {
        body.mode = 'raw'; body.rawType = 'text'; body.raw = raw;
        headers.push(row('Content-Type', lib('request').URLENCODED)); // what curl would send for -d
      }
      if (body.mode === 'urlencoded') {
        body.urlencoded = dataParts.join('&').split('&').filter(function (p) { return p !== ''; }).map(function (p) {
          var i = p.indexOf('=');
          return i < 0 ? row(decodeForm(p), '') : row(decodeForm(p.slice(0, i)), decodeForm(p.slice(i + 1)));
        });
      }
    }

    if (body.mode === 'raw' && body.rawType === 'json') { // a JSON body that is a plain GraphQL request -> GraphQL mode
      var gql = lib('graphql').parseGraphqlRequestBody(body.raw);
      if (gql) { body.mode = 'graphql'; body.graphql = gql; body.raw = ''; }
    }

    var model = { method: method, url: url, headers: headers, body: body, auth: auth || { type: 'none' }, warnings: warnings };
    if (settings.timeoutMs) model.settings = settings;
    return model;
  }

  /* ------------------------------------------------------------ toCurl */

  function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

  /** model should already be resolved (resolveModel). Auth and auto headers are applied via buildSpec. */
  function toCurl(model) {
    var R = lib('request');
    var spec = R.buildSpec(R.normalizeRequest(model));
    var head = ['curl'], parts = [];
    var hasBody = spec.body.mode !== 'none';
    if (spec.method === 'HEAD') head.push('-I');
    else if (spec.method !== 'GET' || hasBody) head.push('-X ' + spec.method);
    head.push(q(spec.url));
    spec.headers.forEach(function (h) { parts.push('-H ' + q(h[0] + ': ' + h[1])); });
    if (spec.body.mode === 'raw') parts.push('--data-raw ' + q(spec.body.raw));
    else if (spec.body.mode === 'urlencoded') {
      spec.body.fields.forEach(function (f) {
        // curl's --data-urlencode encodes only what follows the first "=": a name that needs encoding (or is empty)
        // would be sent as something else. Such a field goes out already encoded, exactly as the app sends it.
        if (/^[A-Za-z0-9._-]+$/.test(f.key)) parts.push('--data-urlencode ' + q(f.key + '=' + f.value));
        else parts.push('--data-raw ' + q(new URLSearchParams([[f.key, f.value == null ? '' : String(f.value)]]).toString()));
      });
    }
    else if (spec.body.mode === 'formdata') {
      spec.body.fields.forEach(function (f) {
        if (f.type === 'file') parts.push('-F ' + q(f.key + '=@' + f.path));
        else if (/^[@<]/.test(f.value) || /;type=/i.test(f.value)) parts.push('--form-string ' + q(f.key + '=' + f.value));
        else parts.push('-F ' + q(f.key + '=' + f.value));
      });
    }
    if (spec.followRedirects) parts.push('-L');
    if (spec.timeoutMs && spec.timeoutMs !== 30000) parts.push('-m ' + spec.timeoutMs / 1000);
    return [head.join(' ')].concat(parts).join(' \\\n  ');
  }

  return { parseCurl: parseCurl, toCurl: toCurl, tokenizeCurl: tokenize };
});
