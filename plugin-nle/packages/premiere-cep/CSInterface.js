/* CEP bridge used by the Premiere panel. Safe to load in a normal browser: it no-ops without __adobe_cep__. */
var SystemPath = {
  USER_DATA: "userData",
  COMMON_FILES: "commonFiles",
  MY_DOCUMENTS: "myDocuments",
  APPLICATION: "application",
  EXTENSION: "extension",
  HOST_APPLICATION: "hostApplication"
};

function CSInterface() {}

CSInterface.prototype.getSystemPath = function (pathType) {
  var cep = window.__adobe_cep__;
  if (!cep || !cep.getSystemPath) {
    return "";
  }
  return cep.getSystemPath(pathType);
};

CSInterface.prototype.evalScript = function (script, callback) {
  var done = callback || function () {};
  var cep = window.__adobe_cep__;
  if (!cep || !cep.evalScript) {
    done("EvalScript error.");
    return;
  }
  cep.evalScript(script, done);
};

CSInterface.prototype.openURLInDefaultBrowser = function (url) {
  if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) {
    window.cep.util.openURLInDefaultBrowser(url);
    return;
  }
  if (window.__adobe_cep__ && window.__adobe_cep__.openURLInDefaultBrowser) {
    window.__adobe_cep__.openURLInDefaultBrowser(url);
  }
};

CSInterface.prototype.getHostEnvironment = function () {
  var cep = window.__adobe_cep__;
  if (!cep || !cep.getHostEnvironment) {
    return null;
  }
  try {
    return JSON.parse(cep.getHostEnvironment());
  } catch (error) {
    return null;
  }
};

CSInterface.prototype.addEventListener = function (type, listener) {
  var cep = window.__adobe_cep__;
  if (cep && cep.addEventListener) {
    cep.addEventListener(type, listener);
  }
};

CSInterface.prototype.removeEventListener = function (type, listener) {
  var cep = window.__adobe_cep__;
  if (cep && cep.removeEventListener) {
    cep.removeEventListener(type, listener);
  }
};
