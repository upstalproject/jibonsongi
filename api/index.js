'use strict';
/*
  Vercel serverless entry point. Vercel treats every file under api/ as a
  function; vercel.json rewrites all non-static routes here. The real
  request handler lives in ../server.js, which only listens on a port when
  run directly (local / Docker / Render), never when required as a module.
  Production data lives in Turso over HTTP, so no local disk or node:sqlite
  is needed here.
*/
const { handleRequest } = require('../server');

module.exports = handleRequest;
