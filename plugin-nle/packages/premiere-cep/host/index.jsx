/*
 * Lulu Revisao — ExtendScript host (ES3).
 * Nao usar const, let, arrow functions, template strings ou virgula sobrando.
 * A tag de idempotencia fica em marker.comments: [lulu:<comment_id>]
 * Marcador SEM a tag e do editor: nenhuma funcao daqui o altera ou remove.
 * Funcoes chamadas pelo painel: luluHostPing, getActiveSequenceInfo, seekToTicks,
 * syncLuluMarkers, updateSingleMarker, luluListMarkerIds, luluRemoveMarkers.
 * Cores: 0 verde, 1 vermelho, 2 roxo, 3 laranja, 4 amarelo, 5 branco, 6 azul, 7 ciano.
 */

function luluHostPing() {
  return "ok";
}

/*
 * JSON em ES3 puro. O ExtendScript do Premiere NAO tem o objeto JSON global (so aparece, por acaso, quando o painel
 * CC Libraries esta aberto; a Adobe manda nao contar com ele). Por isso este arquivo nunca usa o JSON do ambiente:
 * luluJsonStringify e luluJsonParse abaixo bastam. O parse e recursivo descendente, sem eval e sem Function.
 */
var LULU_HEX = "0123456789abcdef";

function luluHex4(code) {
  return (
    LULU_HEX.charAt((code >> 12) & 15) +
    LULU_HEX.charAt((code >> 8) & 15) +
    LULU_HEX.charAt((code >> 4) & 15) +
    LULU_HEX.charAt(code & 15)
  );
}

function luluQuote(text) {
  var out = '"';
  var i;
  for (i = 0; i < text.length; i = i + 1) {
    var code = text.charCodeAt(i);
    if (code === 34) {
      out = out + '\\"';
    } else if (code === 92) {
      out = out + "\\\\";
    } else if (code === 8) {
      out = out + "\\b";
    } else if (code === 12) {
      out = out + "\\f";
    } else if (code === 10) {
      out = out + "\\n";
    } else if (code === 13) {
      out = out + "\\r";
    } else if (code === 9) {
      out = out + "\\t";
    } else if (code < 32 || code > 126) {
      // Controles e tudo fora do ASCII viram \uXXXX: a resposta atravessa o evalScript sem depender da codificacao.
      out = out + "\\u" + luluHex4(code);
    } else {
      out = out + text.charAt(i);
    }
  }
  return out + '"';
}

function luluIsArray(value) {
  return Object.prototype.toString.call(value) === "[object Array]";
}

function luluStringifyValue(value, depth) {
  if (depth > 100) {
    throw new Error("json_depth");
  }
  if (value === null) {
    return "null";
  }
  var kind = typeof value;
  if (kind === "string") {
    return luluQuote(value);
  }
  if (kind === "number") {
    return isFinite(value) ? String(value) : "null";
  }
  if (kind === "boolean") {
    return value ? "true" : "false";
  }
  if (kind !== "object") {
    return undefined;
  }
  var parts = [];
  var i;
  if (luluIsArray(value)) {
    for (i = 0; i < value.length; i = i + 1) {
      var element = luluStringifyValue(value[i], depth + 1);
      parts.push(element === undefined ? "null" : element);
    }
    return "[" + parts.join(",") + "]";
  }
  var key;
  for (key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      var member = luluStringifyValue(value[key], depth + 1);
      if (member !== undefined) {
        parts.push(luluQuote(String(key)) + ":" + member);
      }
    }
  }
  return "{" + parts.join(",") + "}";
}

function luluJsonStringify(value) {
  var text = luluStringifyValue(value, 0);
  return text === undefined ? "null" : text;
}

var luluJsonSource = "";
var luluJsonPos = 0;

function luluJsonError(message) {
  throw new Error("json_parse: " + message + " @" + luluJsonPos);
}

function luluSkipSpace() {
  var c = luluJsonSource.charAt(luluJsonPos);
  while (c === " " || c === "\t" || c === "\n" || c === "\r") {
    luluJsonPos = luluJsonPos + 1;
    c = luluJsonSource.charAt(luluJsonPos);
  }
}

function luluParseString() {
  // luluJsonPos esta na aspa de abertura
  luluJsonPos = luluJsonPos + 1;
  var out = "";
  while (true) {
    if (luluJsonPos >= luluJsonSource.length) {
      luluJsonError("string sem fim");
    }
    var c = luluJsonSource.charAt(luluJsonPos);
    var code = luluJsonSource.charCodeAt(luluJsonPos);
    if (c === '"') {
      luluJsonPos = luluJsonPos + 1;
      return out;
    }
    if (code < 32) {
      luluJsonError("controle na string");
    }
    if (c === "\\") {
      luluJsonPos = luluJsonPos + 1;
      var e = luluJsonSource.charAt(luluJsonPos);
      if (e === '"' || e === "\\" || e === "/") {
        out = out + e;
      } else if (e === "b") {
        out = out + "\b";
      } else if (e === "f") {
        out = out + "\f";
      } else if (e === "n") {
        out = out + "\n";
      } else if (e === "r") {
        out = out + "\r";
      } else if (e === "t") {
        out = out + "\t";
      } else if (e === "u") {
        var hex = luluJsonSource.substring(luluJsonPos + 1, luluJsonPos + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          luluJsonError("escape \\u invalido");
        }
        out = out + String.fromCharCode(parseInt(hex, 16));
        luluJsonPos = luluJsonPos + 4;
      } else {
        luluJsonError("escape invalido");
      }
      luluJsonPos = luluJsonPos + 1;
    } else {
      out = out + c;
      luluJsonPos = luluJsonPos + 1;
    }
  }
}

function luluParseNumber() {
  var match = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(luluJsonSource.substring(luluJsonPos));
  if (!match) {
    luluJsonError("numero invalido");
  }
  luluJsonPos = luluJsonPos + match[0].length;
  return Number(match[0]);
}

function luluParseValue(depth) {
  if (depth > 100) {
    luluJsonError("profundidade");
  }
  luluSkipSpace();
  var c = luluJsonSource.charAt(luluJsonPos);
  if (c === "{") {
    luluJsonPos = luluJsonPos + 1;
    var obj = {};
    luluSkipSpace();
    if (luluJsonSource.charAt(luluJsonPos) === "}") {
      luluJsonPos = luluJsonPos + 1;
      return obj;
    }
    while (true) {
      luluSkipSpace();
      if (luluJsonSource.charAt(luluJsonPos) !== '"') {
        luluJsonError("chave esperada");
      }
      var key = luluParseString();
      luluSkipSpace();
      if (luluJsonSource.charAt(luluJsonPos) !== ":") {
        luluJsonError("':' esperado");
      }
      luluJsonPos = luluJsonPos + 1;
      var member = luluParseValue(depth + 1);
      // "__proto__" e descartada: nunca mexe no prototipo do objeto lido.
      if (key !== "__proto__") {
        obj[key] = member;
      }
      luluSkipSpace();
      var after = luluJsonSource.charAt(luluJsonPos);
      luluJsonPos = luluJsonPos + 1;
      if (after === "}") {
        return obj;
      }
      if (after !== ",") {
        luluJsonPos = luluJsonPos - 1;
        luluJsonError("',' ou '}' esperado");
      }
    }
  }
  if (c === "[") {
    luluJsonPos = luluJsonPos + 1;
    var arr = [];
    luluSkipSpace();
    if (luluJsonSource.charAt(luluJsonPos) === "]") {
      luluJsonPos = luluJsonPos + 1;
      return arr;
    }
    while (true) {
      arr.push(luluParseValue(depth + 1));
      luluSkipSpace();
      var next = luluJsonSource.charAt(luluJsonPos);
      luluJsonPos = luluJsonPos + 1;
      if (next === "]") {
        return arr;
      }
      if (next !== ",") {
        luluJsonPos = luluJsonPos - 1;
        luluJsonError("',' ou ']' esperado");
      }
    }
  }
  if (c === '"') {
    return luluParseString();
  }
  if (luluJsonSource.substring(luluJsonPos, luluJsonPos + 4) === "true") {
    luluJsonPos = luluJsonPos + 4;
    return true;
  }
  if (luluJsonSource.substring(luluJsonPos, luluJsonPos + 5) === "false") {
    luluJsonPos = luluJsonPos + 5;
    return false;
  }
  if (luluJsonSource.substring(luluJsonPos, luluJsonPos + 4) === "null") {
    luluJsonPos = luluJsonPos + 4;
    return null;
  }
  if (c === "-" || (c >= "0" && c <= "9" && c !== "")) {
    return luluParseNumber();
  }
  luluJsonError("valor inesperado");
}

function luluJsonParse(text) {
  luluJsonSource = String(text);
  luluJsonPos = 0;
  try {
    var value = luluParseValue(0);
    luluSkipSpace();
    if (luluJsonPos < luluJsonSource.length) {
      luluJsonError("texto depois do valor");
    }
    return value;
  } finally {
    luluJsonSource = "";
    luluJsonPos = 0;
  }
}

function luluJson(value) {
  return luluJsonStringify(value);
}

function luluFail(message) {
  // Nao pode falhar: se ate a serializacao falhar, devolve um JSON minimo escrito a mao.
  try {
    return luluJsonStringify({ ok: false, error: String(message) });
  } catch (failError) {
    return '{"ok":false,"error":"host_error"}';
  }
}

/*
 * Ticks (String de digitos) a partir do que o Premiere devolver: String ou numero (seq.zeroPoint) ou objeto Time
 * ({ ticks }). Qualquer outra coisa vira "".
 */
function luluTicksOf(value) {
  if (value === null || value === undefined) {
    return "";
  }
  var kind = typeof value;
  if (kind === "string" || kind === "number") {
    return String(value);
  }
  if (kind === "object" && value.ticks !== undefined && value.ticks !== null) {
    return String(value.ticks);
  }
  return "";
}

function luluTicksOrZero(value) {
  var ticks = luluTicksOf(value);
  return /^-?[0-9]+$/.test(ticks) ? ticks : "0";
}

function getActiveSequenceInfo() {
  try {
    if (!app || !app.project) {
      return luluFail("no_project");
    }
    var seq = app.project.activeSequence;
    if (!seq) {
      return luluFail("no_sequence");
    }
    // seq.zeroPoint e uma String de ticks (nao um objeto Time); luluTicksOf aceita as duas formas.
    var zero = luluTicksOrZero(seq.zeroPoint);
    var playhead = luluTicksOrZero(seq.getPlayerPosition());
    var displayFormat = -1;
    try {
      var settings = seq.getSettings();
      if (settings && settings.videoDisplayFormat !== undefined) {
        displayFormat = settings.videoDisplayFormat;
      }
    } catch (settingsError) {
      displayFormat = -1;
    }
    var id = "";
    if (seq.sequenceID !== undefined && seq.sequenceID !== null) {
      id = String(seq.sequenceID);
    }
    if (!id) {
      id = String(seq.name);
    }
    return luluJson({
      ok: true,
      name: String(seq.name),
      id: id,
      zeroPointTicks: zero,
      timebaseTicks: String(seq.timebase),
      playheadTicks: playhead,
      videoDisplayFormat: displayFormat
    });
  } catch (err) {
    return luluFail(err);
  }
}

function seekToTicks(ticksString) {
  try {
    if (!app || !app.project || !app.project.activeSequence) {
      return luluFail("no_sequence");
    }
    app.project.activeSequence.setPlayerPosition(String(ticksString));
    return luluJson({ ok: true });
  } catch (err2) {
    return luluFail(err2);
  }
}

function luluExtractId(comments) {
  if (!comments) {
    return "";
  }
  var text = String(comments);
  var token = "[lulu:";
  var start = text.indexOf(token);
  if (start < 0) {
    return "";
  }
  var end = text.indexOf("]", start);
  if (end < 0) {
    return "";
  }
  return text.substring(start + token.length, end);
}

function luluExtractIds(comments) {
  var ids = [];
  if (!comments) {
    return ids;
  }
  var text = String(comments);
  var token = "[lulu:";
  var from = 0;
  var guard = 0;
  while (guard < 200) {
    var start = text.indexOf(token, from);
    if (start < 0) {
      break;
    }
    var end = text.indexOf("]", start);
    if (end < 0) {
      break;
    }
    var id = text.substring(start + token.length, end);
    if (id) {
      ids.push(id);
    }
    from = end + 1;
    guard = guard + 1;
  }
  return ids;
}

function luluMarkerList(collection) {
  var list = [];
  if (!collection || !collection.numMarkers) {
    return list;
  }
  var marker = collection.getFirstMarker();
  var guard = 0;
  while (marker && guard < 10000) {
    list.push(marker);
    marker = collection.getNextMarker(marker);
    guard = guard + 1;
  }
  return list;
}

function luluApplyMarker(marker, item) {
  marker.name = item.name;
  marker.comments = item.comments;
  if (typeof marker.setColorByIndex === "function") {
    marker.setColorByIndex(item.colorIndex);
  }
  try {
    if (marker.start) {
      marker.start.ticks = String(item.ticks);
    }
  } catch (moveError) {
    moveError = null;
  }
  try {
    if (marker.end) {
      marker.end.ticks = String(item.ticks);
    }
  } catch (endError) {
    endError = null;
  }
}

function luluSameMarker(marker, item) {
  var color = null;
  if (typeof marker.getColorByIndex === "function") {
    color = marker.getColorByIndex();
  }
  var ticks = luluTicksOf(marker.start);
  if (String(marker.name) !== String(item.name)) {
    return false;
  }
  if (String(marker.comments) !== String(item.comments)) {
    return false;
  }
  if (color !== null && String(color) !== String(item.colorIndex)) {
    return false;
  }
  if (ticks && String(item.ticks) !== ticks) {
    return false;
  }
  return true;
}

function luluFindById(list, id) {
  var i;
  for (i = 0; i < list.length; i = i + 1) {
    if (luluExtractId(list[i].comments) === id) {
      return list[i];
    }
  }
  return null;
}

function syncLuluMarkers(payloadJson) {
  try {
    if (!app || !app.project || !app.project.activeSequence) {
      return luluFail("no_sequence");
    }
    return luluSyncPayload(luluJsonParse(payloadJson));
  } catch (errParse) {
    return luluFail(errParse);
  }
}

function luluSyncPayload(payload) {
  try {
    if (!app || !app.project || !app.project.activeSequence) {
      return luluFail("no_sequence");
    }
    var markers = app.project.activeSequence.markers;
    var existing = luluMarkerList(markers);
    var created = 0;
    var updated = 0;
    var unchanged = 0;
    var collisions = 0;
    var items = payload.markers || [];
    var i;
    for (i = 0; i < items.length; i = i + 1) {
      var item = items[i];
      if (!item || !item.commentId) {
        collisions = collisions + 1;
      } else {
        var current = luluFindById(existing, item.commentId);
        if (current) {
          if (luluSameMarker(current, item)) {
            unchanged = unchanged + 1;
          } else {
            luluApplyMarker(current, item);
            updated = updated + 1;
          }
        } else {
          var seconds = item.seconds;
          if (typeof seconds !== "number" || seconds < 0) {
            seconds = 0;
          }
          var createdMarker = markers.createMarker(seconds);
          if (!createdMarker) {
            collisions = collisions + 1;
          } else {
            var previousId = luluExtractId(createdMarker.comments);
            var previousName = createdMarker.name ? String(createdMarker.name) : "";
            var previousComments = createdMarker.comments ? String(createdMarker.comments) : "";
            if (previousId && previousId !== item.commentId) {
              collisions = collisions + 1;
            } else if (!previousId && (previousName !== "" || previousComments !== "")) {
              collisions = collisions + 1;
            } else {
              luluApplyMarker(createdMarker, item);
              existing.push(createdMarker);
              created = created + 1;
            }
          }
        }
      }
    }
    return luluJson({
      ok: true,
      created: created,
      updated: updated,
      unchanged: unchanged,
      collisions: collisions
    });
  } catch (err3) {
    return luluFail(err3);
  }
}

function updateSingleMarker(payloadJson) {
  try {
    var payload = luluJsonParse(payloadJson);
    var marker = payload.marker || payload;
    if (!marker || !marker.commentId) {
      return luluFail("missing_marker");
    }
    return luluSyncPayload({ markers: [marker] });
  } catch (err4) {
    return luluFail(err4);
  }
}


function luluListMarkerIds() {
  try {
    if (!app || !app.project || !app.project.activeSequence) {
      return luluFail("no_sequence");
    }
    var list = luluMarkerList(app.project.activeSequence.markers);
    var ids = [];
    var seen = {};
    var i;
    var j;
    for (i = 0; i < list.length; i = i + 1) {
      var found = luluExtractIds(list[i].comments);
      for (j = 0; j < found.length; j = j + 1) {
        if (!seen.hasOwnProperty(found[j])) {
          seen[found[j]] = true;
          ids.push(found[j]);
        }
      }
    }
    return luluJson({ ok: true, ids: ids });
  } catch (err5) {
    return luluFail(err5);
  }
}

function luluRemoveMarkers(payloadJson) {
  try {
    if (!app || !app.project || !app.project.activeSequence) {
      return luluFail("no_sequence");
    }
    var payload = luluJsonParse(payloadJson);
    var wanted = {};
    var count = 0;
    var requested = payload && payload.ids ? payload.ids : [];
    var i;
    var j;
    for (i = 0; i < requested.length; i = i + 1) {
      if (typeof requested[i] === "string" && requested[i] !== "") {
        wanted[requested[i]] = true;
        count = count + 1;
      }
    }
    if (count === 0) {
      return luluJson({ ok: true, removed: 0, failed: 0 });
    }
    var markers = app.project.activeSequence.markers;
    var list = luluMarkerList(markers);
    var removed = 0;
    var failed = 0;
    for (i = 0; i < list.length; i = i + 1) {
      var tagged = luluExtractIds(list[i].comments);
      var hit = false;
      for (j = 0; j < tagged.length; j = j + 1) {
        if (wanted.hasOwnProperty(tagged[j])) {
          hit = true;
        }
      }
      if (hit) {
        try {
          markers.deleteMarker(list[i]);
          removed = removed + 1;
        } catch (deleteError) {
          failed = failed + 1;
        }
      }
    }
    return luluJson({ ok: true, removed: removed, failed: failed });
  } catch (err6) {
    return luluFail(err6);
  }
}
