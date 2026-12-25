// Only runs when no static file matches. `public/_headers` would mark the 404 of a hashed file as
// immutable too, and a browser that asked for it in the middle of a deploy would keep that for a year.
export default {
  fetch: () => new Response('Not Found', {status: 404, headers: {'Cache-Control': 'no-store'}}),
};
