# Jawab for VS Code

**Your first API lesson, inside VS Code, in English or Arabic.** Jawab (جواب, Arabic for "answer") is a free API client
for HTTP and GraphQL, with no account.

<!-- The two codes keep the Arabic sentence in right-to-left order on a left-to-right page. -->
&#x2067;**بالعربي:** اتعلّم أول API ليك جوا VS Code، خطوة بخطوة، مجانًا ومن غير حساب.&#x2069;

![The first lesson in Jawab, inside VS Code: step 1 of 5 is ticked, and the 200 OK answer below it shows a list of books](https://raw.githubusercontent.com/amahallawy/jawab/main/docs/images/vscode.png)

## New to APIs?

Click the **Jawab icon in the activity bar** and choose **Start the first lesson** or **ابدأ الدرس الأول**: the lesson
opens in that language. These buttons show while you have no collections. At any time you can run
**Jawab: Open First Lesson** from the Command Palette (`Ctrl+Shift+P`), or open the **Learn** tab in Jawab's sidebar.

"Your first API" has five steps: send a request, filter with a parameter, read an error, send data and use a token.
You work in the real request editor.

It needs no internet, because its requests go to a practice server that Jawab runs on your own computer.

## English or Arabic

![The same lesson in Arabic, laid out right to left](https://raw.githubusercontent.com/amahallawy/jawab/main/docs/images/vscode-ar.png)

Choose **English** or **العربية** in the language menu at the top of Jawab's tab. Everything in the tab changes at once, the
lesson included, and what you are working on stays open. In Arabic the layout runs right to left.

API terms such as Headers, Body and JSON stay in English, and so do some detailed messages, such as the notes after an
import. So does what Jawab adds to VS Code itself: its commands, settings and the collections list in the activity bar,
apart from the Arabic lesson button that list shows while it is empty. A server's own messages are shown as they arrive, and the language never changes the requests you send.

Until you choose, Jawab starts in Arabic when VS Code is in Arabic, and in English otherwise.

## Your own requests

Click the **Jawab icon in the activity bar** to see your collections, and click a request to open it. Jawab opens in an
editor tab and follows your VS Code theme.

- Requests with headers, query parameters, auth (Basic, Bearer, API key, OAuth2) and bodies
- Collections, environments and `{{variable}}` chaining
- Response extraction into variables, history, cookies
- cURL, Postman and OpenAPI import, cURL export, GraphQL with schema fetch

Your data is stored in one folder on your computer:

| System | Data folder |
|--------|-------------|
| Windows | `%APPDATA%\api-tester\data` |
| macOS | `~/Library/Application Support/api-tester/data` |
| Linux | `~/.config/api-tester/data` |

On Windows the Jawab desktop app uses the same folder, so both show the same collections, environments and history.
Nothing is sent anywhere except the requests you send.

## MCP server for chat agents (off by default)

Jawab includes an MCP server. With the `jawab.mcp.enabled` setting on, VS Code offers it to its chat agent, which can
then list and edit your collections and environments and send requests.

- Secret values (tokens, passwords, secret variables) are masked before the agent sees them.
- Requests only go to hosts in the allow-list, which starts as `localhost`, `127.0.0.1` and `::1`. Run
  **Jawab: Open MCP Allow-List** to review or change it before you turn the setting on.
- The setting is per user. A workspace cannot turn it on.

## Feedback

Run **Jawab: Send Feedback**, or open an issue at <https://github.com/amahallawy/jawab/issues>. Jawab collects no usage
data.

Website: <https://amahallawy.github.io/jawab/> (Arabic: <https://amahallawy.github.io/jawab/ar/>).

Jawab is open source (MIT). There is also a Windows desktop app that shares the same data:
<https://github.com/amahallawy/jawab>.
