# Jawab for VS Code

Jawab (جواب, Arabic for "answer") sends HTTP and GraphQL requests from inside VS Code.

Run **Jawab: Open** from the Command Palette (`Ctrl+Shift+P`). It opens in an editor tab.

- Requests with headers, query parameters, auth (Basic, Bearer, API key, OAuth2) and bodies
- Collections, environments and `{{variable}}` chaining
- Response extraction into variables, history, cookies
- cURL import and export, GraphQL with schema fetch

Your data is stored in `%APPDATA%\api-tester\data`, the same folder the Jawab desktop app uses, so both show the
same collections, environments and history. Nothing is sent anywhere except the requests you send.

This version does not register Jawab's MCP server with VS Code.
