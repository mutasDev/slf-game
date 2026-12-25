# slf-game

Stadt, Land, Fluss as a realtime multiplayer browser game: an Angular client and a zero-dependency Node backend (Server-Sent Events).

```bash
npm install
npm run multiplayer   # builds the app and serves everything on http://localhost:3000
npm run check         # plays a short game against the server and asserts the rules
```

Docker: `docker compose up -d --build` joins the existing `nginx_default` network (Nginx Proxy Manager forwards to `http://stadt-land-fluss:3000`). Run exactly one container, lobbies live in its memory.
`ROUND_SECONDS` sets the round length (default 30). Categories are in `public/kategorien.txt`.
