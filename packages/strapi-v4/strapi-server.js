'use strict';

const server = require('./dist/server');
module.exports = server.default || server;
