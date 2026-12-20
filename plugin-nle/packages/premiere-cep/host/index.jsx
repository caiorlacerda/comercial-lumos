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

function luluJson(value) {
  return JSON.stringify(value);
}

function luluFail(message) {
  return luluJson({ ok: false, error: String(message) });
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
    var zero = "0";
    if (seq.zeroPoint && seq.zeroPoint.ticks !== undefined) {
      zero = String(seq.zeroPoint.ticks);
    }
    var playhead = "0";
    var pos = seq.getPlayerPosition();
    if (pos && pos.ticks !== undefined) {
      playhead = String(pos.ticks);
    }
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
  var ticks = "";
  if (marker.start && marker.start.ticks !== undefined) {
    ticks = String(marker.start.ticks);
  }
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
    var payload = JSON.parse(payloadJson);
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
    var payload = JSON.parse(payloadJson);
    var marker = payload.marker || payload;
    if (!marker || !marker.commentId) {
      return luluFail("missing_marker");
    }
    return syncLuluMarkers(JSON.stringify({ markers: [marker] }));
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
    var payload = JSON.parse(payloadJson);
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
