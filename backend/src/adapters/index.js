'use strict';
const instamart = require('./instamart');
const registry = { [instamart.name]: instamart };
module.exports = { get: (n) => registry[n], default: instamart, names: () => Object.keys(registry) };
