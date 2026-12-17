const { createRequestListener } = require('../server');

let cachedListener = null;

function getListener() {
  if (!cachedListener) {
    cachedListener = createRequestListener().listener;
  }
  return cachedListener;
}

module.exports = async (req, res) => {
  return getListener()(req, res);
};
