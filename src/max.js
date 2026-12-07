// Обвязка для объектов v8 / js в Max for Live. Идёт последней при сборке.
//
// JavaScript в Max всегда работает в низкоприоритетном потоке, поэтому он не
// стоит на пути нот: после каждой команды скрипт заливает таблицу шагов в coll,
// а играют её объекты Max. Номера шагов в сообщениях Max: 1..16.
//
// Outlet 0 (в coll): 16 списков "шаг нота velocity длительность(тики)";
//                    молчащий шаг: "шаг -1 0 0".
// Outlet 1:          длина паттерна.
//
// Интерфейс девайса (scripts/device.js) - объекты live.* с именами
// "<поле>_<шаг>" и "pattern_length". Они и хранят паттерн в Live-сете:
//   интерфейс -> скрипт: сообщение "ui <имя> <значение>";
//   скрипт -> интерфейс: "set" в объект по имени (без вывода из объекта).
// Столбики высот - live.step с именем "bars" (слой extra1, значение = нота + 1,
// чтобы у C тоже был виден столбик). Он ничего не хранит: это второй способ
// редактировать меню note_*. Правка мышью приходит сообщением "bars".
// Так же устроена дорожка включения шагов "gates" (1 = играет, 0 = пауза):
// второй способ редактировать скрытые rest_*; правка приходит сообщением "gates".
// И дорожка октав "octaves" (-1 вниз, 0, 1 вверх) для скрытых меню oct_*.

inlets = 1;
outlets = 2;
autowatch = 1;

var jsthisRef = this; // patcher берём отсюда позже: в глобальном коде его ещё нет

var Device = (function () {
  var FIELDS = ['note', 'oct', 'accent', 'slide', 'tie', 'rest'];
  var pattern = Pattern.create();
  var config = {};
  var quiet = false; // во время sync таблица выдаётся один раз в конце
  var dimmed = [];   // на каких шагах кнопка ACC сейчас затемнена

  function control(name) {
    return jsthisRef.patcher ? jsthisRef.patcher.getnamed(name) : null;
  }

  // Значение для объекта интерфейса. Меню октавы: 0 вниз, 1 нет, 2 вверх.
  function uiValue(step, field) {
    if (field === 'note') return step.note;
    if (field === 'oct') return step.octUp ? 2 : (step.octDown ? 0 : 1);
    return step[field] ? 1 : 0;
  }

  // Дорожки live.step. Значения лежат в слое extra1.
  function showLane(name, valueOf) {
    var lane = control(name);
    if (!lane) return;
    var args = ['extra1', 1]; // с первого шага
    pattern.steps.forEach(function (step) { args.push(valueOf(step)); });
    lane.message.apply(lane, args);
  }

  function showBars() {
    showLane('bars', function (step) { return step.note + 1; });
  }

  function showGates() {
    showLane('gates', function (step) { return step.rest ? 0 : 1; });
  }

  function showOctaves() {
    showLane('octaves', function (step) { return uiValue(step, 'oct') - 1; });
  }

  // все значения дорожки после правки мышью
  function laneValues(values) {
    if (values.length < Pattern.MAX_STEPS) {
      throw new Error('expected ' + Pattern.MAX_STEPS + ' values, got ' + values.length);
    }
    return values.slice(0, Pattern.MAX_STEPS).map(function (v) {
      if (typeof v !== 'number' || !isFinite(v)) throw new Error('bad lane value: ' + v);
      return v;
    });
  }

  function applyBars(values) {
    var raw = laneValues(values);
    var notes = raw.map(function (v) {
      return Math.max(0, Math.min(12, Math.round(v) - 1));
    });
    notes.forEach(function (note, i) {
      var step = pattern.steps[i];
      if (note === step.note) return;
      pattern = Pattern.setStep(pattern, i,
        { note: note, octUp: step.octUp, octDown: step.octDown });
      var menu = control('note_' + (i + 1));
      if (menu) menu.message('set', note);
    });
    // вернуть на место только то, что вышло за диапазон: не мешать мыши
    var outside = notes.some(function (note, i) { return raw[i] !== note + 1; });
    if (outside) showBars();
  }

  function applyGates(values) {
    laneValues(values).forEach(function (v, i) {
      var rest = !(v > 0);
      if (rest === pattern.steps[i].rest) return;
      pattern = Pattern.setStep(pattern, i, { rest: rest });
      var stored = control('rest_' + (i + 1));
      if (stored) stored.message('set', rest ? 1 : 0);
    });
  }

  function applyOctaves(values) {
    laneValues(values).forEach(function (v, i) {
      var octave = Math.max(-1, Math.min(1, Math.round(v)));
      if (octave === uiValue(pattern.steps[i], 'oct') - 1) return;
      pattern = Pattern.setStep(pattern, i,
        { octUp: octave === 1, octDown: octave === -1 });
      var stored = control('oct_' + (i + 1));
      if (stored) stored.message('set', octave + 1);
    });
  }

  // У шага с tie нет своего note-on, поэтому акцент на нём не работает:
  // кнопка ACC затемняется. Значение акцента при этом сохраняется.
  function showAccents() {
    pattern.steps.forEach(function (step, i) {
      var button = control('accent_' + (i + 1));
      if (!button) return;
      var wasDimmed = dimmed[i];
      dimmed[i] = step.tie;
      button.message('active', step.tie ? 0 : 1);
      // пока кнопка была неактивна, она ничего не присылала: перечитать
      if (wasDimmed && !step.tie) button.message('outputvalue');
    });
  }

  function show() {
    showOctaves();
    showBars();
    showGates();
    var length = control('pattern_length');
    if (length) length.message('set', pattern.length);
    pattern.steps.forEach(function (step, i) {
      FIELDS.forEach(function (field) {
        var obj = control(field + '_' + (i + 1));
        if (obj) obj.message('set', uiValue(step, field));
      });
    });
    showAccents(); // только после записи значений в кнопки
  }

  // Значение из интерфейса пишется как есть. Все поля независимы, поэтому
  // порядок, в котором Live восстанавливает их из сета, не важен.
  function applyControl(name, value) {
    if (name === 'pattern_length') {
      pattern = Pattern.setLength(pattern, value);
      return;
    }
    var match = /^([a-z]+)_([0-9]+)$/.exec(name);
    var field = match ? match[1] : '';
    var index = match ? Number(match[2]) - 1 : -1;
    if (FIELDS.indexOf(field) === -1 || !(index >= 0 && index < Pattern.MAX_STEPS)) {
      throw new Error('unknown control: ' + name);
    }
    var step = pattern.steps[index];
    var changes = {};
    if (field === 'note') {
      // октаву передаём явно: она видна в интерфейсе и не должна сбрасываться
      changes = { note: value, octUp: step.octUp, octDown: step.octDown };
    } else if (field === 'oct') {
      if (value !== 0 && value !== 1 && value !== 2) {
        throw new Error('oct must be 0, 1 or 2, got ' + value);
      }
      changes = { octUp: value === 2, octDown: value === 0 };
    } else {
      changes[field] = value;
    }
    pattern = Pattern.setStep(pattern, index, changes);
  }

  // "ключ значение ключ значение ..." -> объект
  function pairs(args) {
    if (args.length % 2 !== 0) throw new Error('expected name/value pairs');
    var out = {};
    for (var i = 0; i < args.length; i += 2) out[args[i]] = args[i + 1];
    return out;
  }

  function emit() {
    var events = Midi.toMidiEvents(pattern, config);
    var rows = [];
    var i;
    for (i = 0; i < Pattern.MAX_STEPS; i++) rows.push([i + 1, -1, 0, 0]);
    events.forEach(function (e) {
      rows[e.step] = [e.step + 1, e.note, e.velocity, e.duration];
    });
    outlet(1, pattern.length); // правый outlet первым, как принято в Max
    for (i = 0; i < rows.length; i++) outlet(0, rows[i]);
  }

  // Выполняет команду и выдаёт таблицу. При ошибке состояние не меняется.
  // updateUi - показать новый паттерн в интерфейсе.
  function run(name, command, updateUi) {
    try {
      command();
      if (updateUi) show();
      if (!quiet) emit();
    } catch (e) {
      error('td3 ' + name + ': ' + e.message + '\n');
    }
  }

  return {
    ui: function (name, value) {
      run('ui', function () {
        applyControl(name, value);
        if (!quiet && name.indexOf('note_') === 0) showBars();
        if (!quiet && name.indexOf('rest_') === 0) showGates();
        if (!quiet && name.indexOf('oct_') === 0) showOctaves();
        if (!quiet && name.indexOf('tie_') === 0) showAccents();
      });
    },
    bars: function (values) {
      run('bars', function () {
        applyBars(values);
      });
    },
    gates: function (values) {
      run('gates', function () {
        applyGates(values);
      });
    },
    octaves: function (values) {
      run('octaves', function () {
        applyOctaves(values);
      });
    },
    // Читает все значения из интерфейса. В хранящие объекты ничего не пишет,
    // иначе пустой паттерн затёр бы сохранённый. Можно вызывать повторно.
    // Не bang: он переключает кнопки live.text.
    sync: function () {
      var names = ['pattern_length'];
      for (var i = 1; i <= Pattern.MAX_STEPS; i++) {
        FIELDS.forEach(function (field) { names.push(field + '_' + i); });
      }
      quiet = true;
      names.forEach(function (name) {
        var obj = control(name);
        if (obj) obj.message('outputvalue');
      });
      quiet = false;
      run('sync', function () {
        ['bars', 'octaves', 'gates'].forEach(function (name) {
          var lane = control(name);
          if (lane) lane.message('nstep', Pattern.MAX_STEPS);
        });
        showBars();
        showOctaves();
        showGates();
        showAccents();
      });
    },
    refresh: function () {
      run('bang', function () {});
    },
    setStep: function (args) {
      run('setstep', function () {
        var step = args[0];
        if (!(step >= 1 && step <= Pattern.MAX_STEPS && Math.floor(step) === step)) {
          throw new Error('step must be 1..16, got ' + step);
        }
        if (args.length < 3) throw new Error('usage: setstep <step> <field> <value> [<field> <value>]');
        pattern = Pattern.setStep(pattern, step - 1, pairs(args.slice(1)));
      }, true);
    },
    setLength: function (length) {
      run('setlength', function () {
        pattern = Pattern.setLength(pattern, length);
      }, true);
    },
    clear: function () {
      run('clear', function () {
        pattern = Pattern.clear(pattern);
      }, true);
    },
    randomize: function (args) {
      run('randomize', function () {
        var options = pairs(args);
        if (options.random !== undefined) throw new Error('unknown randomize option: random');
        pattern = Pattern.randomize(pattern, options);
      }, true);
    },
    configure: function (args) {
      run('config', function () {
        var changes = pairs(args);
        // часы в патче считают шаг равным 120 тикам
        if (changes.stepLength !== undefined) {
          throw new Error('stepLength is fixed by the patch clock');
        }
        var next = {};
        Object.keys(config).forEach(function (key) { next[key] = config[key]; });
        Object.keys(changes).forEach(function (key) { next[key] = changes[key]; });
        Midi.toMidiEvents(pattern, next); // проверка до сохранения
        config = next;
      });
    }
  };
})();

// Обработчики сообщений Max: имя функции = имя сообщения.
function bang() {
  Device.refresh();
}

function ui(name, value) {
  Device.ui(name, value);
}

function bars() {
  Device.bars(Array.prototype.slice.call(arguments));
}

function gates() {
  Device.gates(Array.prototype.slice.call(arguments));
}

function octaves() {
  Device.octaves(Array.prototype.slice.call(arguments));
}

function sync() {
  Device.sync();
}

function setstep() {
  Device.setStep(Array.prototype.slice.call(arguments));
}

function setlength(length) {
  Device.setLength(length);
}

function clear() {
  Device.clear();
}

function randomize() {
  Device.randomize(Array.prototype.slice.call(arguments));
}

function config() {
  Device.configure(Array.prototype.slice.call(arguments));
}

// После перезагрузки скрипта (autowatch) перечитать интерфейс.
if (typeof Task === 'function') {
  new Task(function () { Device.sync(); }).schedule(100);
}
