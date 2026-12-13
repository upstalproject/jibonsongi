'use strict';
const { handleEvent } = require('../lib/adapter');
exports.handler = async (event) => handleEvent(event);
