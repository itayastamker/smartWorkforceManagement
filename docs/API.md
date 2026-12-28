# Using the server from a terminal

The examples run against the demo. Start it with `node demo.mjs` and use the address that it prints.

```bash
SITE=http://localhost:3020
```

## Is it well?

```bash
curl -i $SITE/healthz
```

`200` with `ok`, or `503` with `unavailable` when the database does not answer.

## Signing in and opening a page

People use pages and forms, so a session is a cookie and the answers are HTML. A form is accepted only with the `Origin` of the site itself, which is what stops other sites from sending forms in a visitor's name.

```bash
curl -i -c cookies.txt -H "Origin: $SITE" \
  --data-urlencode 'identifier=owner@example.test' \
  --data-urlencode 'password=demo-main-manager' \
  $SITE/login

curl -b cookies.txt $SITE/overview
```

The first answers `303` to `/overview`. A wrong password answers `401`, and too many attempts `429` with `Retry-After`.

## Reading data as JSON

`POST /mcp` is the interface for programs. It follows the [Model Context Protocol](https://modelcontextprotocol.io), which is JSON-RPC over HTTP. A manager creates a key on the page "עוזר AI". The key sees only what that manager may see.

```bash
KEY=the-key-from-the-page

curl $SITE/mcp -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

curl $SITE/mcp -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_status","arguments":{}}}'
```

Among the tools: `get_schedule`, `list_people`, `get_workload`, `list_leave_requests`, `find_problems` and `find_replacements`. `tools/list` describes the fields of each one. A key that may also prepare changes gets more tools, but a change happens only after the manager approves it on the site.

| Answer | Meaning |
| --- | --- |
| `200` | A result, or a JSON-RPC error with a reason |
| `401` | No key, or one that expired or was cut off |
| `403` | The request came from a web page. Only programs may use this address |
| `413` | The message is larger than 64 KB |
| `429` | More than 120 messages in a minute |
