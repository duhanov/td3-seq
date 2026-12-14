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
// Дорожки интерфейса паттерн не хранят:
//   "pitch"   - v8ui (ui/td3pitch.js), столбики высот; после каждого изменения
//               получает "steps ..." с цветами, правку мышью шлёт как "bars ...";
//   "octaves" - live.step для скрытых меню oct_* (-1 вниз, 0, 1 вверх);
//   "gates"   - live.step PLAY для скрытых rest_* (1 = играет, 0 = пауза).

inlets = 1;
outlets = 2;
autowatch = 1;

var jsthisRef = this; // patcher берём отсюда позже: в глобальном коде его ещё нет

var Device = (function () {
  var FIELDS = ['note', 'oct', 'accent', 'slide', 'tie', 'rest'];
  var pattern = Pattern.create();
  var config = {};
  // настройки генератора: значения ручек и списков; веса - через config
  var generator = {
    root: 0, scale: 'minorPentatonic', density: 0.7, accentProb: 0.25,
    slideProb: 0.2, octaveProb: 0.2, tieProb: 0.1, rhythm: 'random',
    kickMode: 'off'
  };
  // Кик с входа: 16 шагов такта. Хранится числом в скрытом kick_mask (бит i = шаг i+1).
  var kickMask = [];
  var learning = false;  // кнопка LEARN нажата
  var learned = [];      // удары кика, пойманные за время обучения
  var learnBarsSeen = 0; // сколько разных тактов уже слышно за обучение
  var learnLastBar = null;
  var kickConfig = { kickNote: 36, learnBars: 2 }; // kickNote задаёт список Kick Note, -1: любая
  for (var b = 0; b < Pattern.MAX_STEPS; b++) { kickMask.push(false); learned.push(false); }
  var mutateAmount = 0.2;
  // Своя маска лада. Хранится в скрытых mask_0..11, а редактируется кнопками
  // key_0..11, которые не являются параметрами и выводят только по щелчку.
  var customMask = Pattern.scaleMask('minorPentatonic');
  var DIALS = {
    gen_density: 'density', gen_accent: 'accentProb', gen_slide: 'slideProb',
    gen_octave: 'octaveProb', gen_tie: 'tieProb'
  };
  var WEIGHTS = ['rootWeight', 'fifthWeight', 'minorThirdWeight', 'otherWeight',
    'rhythmRotation', 'rhythmSupport', 'rhythmGhost', 'offbeatAccentBoost',
    'kickOffWeight'];
  var GENERATOR_CONTROLS = ['gen_root', 'gen_scale', 'gen_rhythm', 'gen_input', 'gen_kicknote', 'mut_amount'].concat(Object.keys(DIALS));
  var helpOpen = false; // открыта ли подсказка по ладу
  var loaded = false;   // был ли sync: до него щелчков пользователя быть не может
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

  // values - "нота + 1" всех столбиков после правки мышью
  function applyBars(values) {
    laneValues(values).forEach(function (v, i) {
      var note = Math.max(0, Math.min(12, Math.round(v) - 1));
      var step = pattern.steps[i];
      if (note === step.note) return;
      pattern = Pattern.setStep(pattern, i,
        { note: note, octUp: step.octUp, octDown: step.octDown });
      var menu = control('note_' + (i + 1));
      if (menu) menu.message('set', note);
    });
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

  // Ручки в процентах 0..100, списки присылают номер пункта.
  function applyGenerator(name, value) {
    if (name === 'gen_root') {
      if (!(value >= 0 && value <= 11 && Math.floor(value) === value)) {
        throw new Error('root must be 0..11, got ' + value);
      }
      generator.root = value;
      if (!quiet && helpOpen) showHelp();
      return;
    }
    if (name === 'gen_kicknote') {
      if (Rhythms.KICK_NOTES[value] === undefined) throw new Error('unknown kick note index: ' + value);
      kickConfig.kickNote = Rhythms.KICK_NOTES[value];
      return;
    }
    if (name === 'gen_input') {
      if (!Pattern.KICK_MODES[value]) throw new Error('unknown input index: ' + value);
      generator.kickMode = Pattern.KICK_MODES[value];
      return;
    }
    if (name === 'gen_rhythm') {
      if (!Pattern.RHYTHM_NAMES[value]) throw new Error('unknown rhythm index: ' + value);
      generator.rhythm = Pattern.RHYTHM_NAMES[value];
      return;
    }
    if (name === 'gen_scale') {
      if (!Pattern.SCALE_NAMES[value]) throw new Error('unknown scale index: ' + value);
      generator.scale = Pattern.SCALE_NAMES[value];
      // готовый лад заполняет маску (при sync в хранящие объекты не пишем)
      if (generator.scale !== 'custom') {
        customMask = Pattern.scaleMask(generator.scale);
        if (!quiet) storeMask();
      }
      if (!quiet) {
        showKeys();
        if (helpOpen) showHelp();
      }
      return;
    }
    if (typeof value !== 'number' || !(value >= 0 && value <= 100)) {
      throw new Error(name + ' must be 0..100, got ' + value);
    }
    if (name === 'mut_amount') mutateAmount = value / 100;
    else generator[DIALS[name]] = value / 100;
  }

  // Кик на дорожке PITCH: отметки над столбиками. Пока идёт обучение, видны
  // пойманные удары, а не сохранённые.
  function showKick() {
    var view = control('pitch');
    if (!view) return;
    var shown = learning ? learned : kickMask;
    var args = ['kick'];
    shown.forEach(function (on) { args.push(on ? 1 : 0); });
    view.message.apply(view, args);
  }

  function kickValue() {
    var value = 0;
    kickMask.forEach(function (on, i) { if (on) value += Math.pow(2, i); });
    return value;
  }

  function storeKick() {
    var stored = control('kick_mask');
    if (stored) stored.message('set', kickValue());
  }

  // "kick_mask" - восстановление сохранённого числа
  function applyKickMask(value) {
    if (!(value >= 0 && value <= 65535 && Math.floor(value) === value)) {
      throw new Error('kick_mask must be an integer 0..65535, got ' + value);
    }
    kickMask = kickMask.map(function (_, i) { return Math.floor(value / Math.pow(2, i)) % 2 === 1; });
    if (!quiet) showKick();
  }

  // Конец обучения: записанное заменяет прежний кик, а пустой результат
  // (ни одного удара) оставляет его как был.
  function finishLearn() {
    learning = false;
    var button = control('kick_learn');
    if (button) button.message('set', 0);
    if (learned.indexOf(true) !== -1) {
      kickMask = learned.slice();
      storeKick();
    }
    showKick();
  }

  function startLearn() {
    learning = true;
    learned = learned.map(function () { return false; });
    learnBarsSeen = 0;
    learnLastBar = null;
    showKick();
  }

  // Удар с входа: нота, velocity, шаг такта 0..15 и номер такта.
  function learnHit(pitch, velocity, step, bar) {
    if (!learning || !(velocity > 0)) return;
    if (kickConfig.kickNote >= 0 && pitch !== kickConfig.kickNote) return;
    if (!(step >= 0 && step < Pattern.MAX_STEPS && Math.floor(step) === step)) {
      throw new Error('kick step must be 0..15, got ' + step);
    }
    if (typeof bar !== 'number' || !isFinite(bar)) throw new Error('bad kick bar: ' + bar);
    // считаем смены такта, а не разность номеров: так окно работает и в петле Live
    if (bar !== learnLastBar) {
      learnLastBar = bar;
      learnBarsSeen++;
    }
    if (learnBarsSeen > kickConfig.learnBars) {
      finishLearn();
      return;
    }
    learned[step] = true;
    showKick();
  }

  // Маска, по которой играет генератор: у готового лада своя, у custom - наша.
  function currentMask() {
    return generator.scale === 'custom' ? customMask : Pattern.scaleMask(generator.scale);
  }

  // Подсказка по ладу: рисуется в дорожке PITCH вместо столбиков.
  function showHelp() {
    var view = control('pitch');
    if (!view) return;
    if (!helpOpen) {
      view.message('scaleinfo');
      return;
    }
    var scale = Scales.byId(generator.scale);
    var intervals = [];
    currentMask().forEach(function (on, i) { if (on) intervals.push(i); });
    if (!intervals.length) intervals = [0];
    var notes = Scales.noteNames(generator.root, intervals);
    // тоника в заголовке пишется так же, как в списке нот (Bb, а не A#)
    var root = intervals[0] === 0 ? notes[0] : Scales.ROOTS[generator.root];
    var title = root + ' ' + (scale ? scale.name + ' - ' + scale.mood : 'Custom');
    var desc = scale ? scale.desc : 'Свой набор нот, его задают кнопки ступеней.';
    view.message('scaleinfo', title, desc, 'Ноты: ' + notes.join(' '));
  }

  // Кнопка "?" не параметр: её состояние задаёт скрипт.
  function setHelp(open) {
    helpOpen = open;
    var button = control('scale_help');
    if (button) button.message('set', open ? 1 : 0);
    showHelp();
  }

  function showKeys() {
    currentMask().forEach(function (on, i) {
      var key = control('key_' + i);
      if (key) key.message('set', on ? 1 : 0);
    });
  }

  function storeMask() {
    customMask.forEach(function (on, i) {
      var stored = control('mask_' + i);
      if (stored) stored.message('set', on ? 1 : 0);
    });
  }

  // "mask_N" - восстановление сохранённого: только запомнить.
  // "key_N"  - щелчок пользователя: маска становится своей, список - Custom.
  function applyMask(kind, index, value) {
    if (!(index >= 0 && index < 12) || (value !== 0 && value !== 1)) {
      throw new Error('bad mask control: ' + kind + '_' + index + ' ' + value);
    }
    if (kind === 'mask') {
      customMask[index] = value === 1;
    } else {
      customMask = currentMask().slice();
      customMask[index] = value === 1;
      generator.scale = 'custom';
      var menu = control('gen_scale');
      if (menu) menu.message('set', Pattern.SCALE_NAMES.indexOf('custom'));
      storeMask();
    }
    if (!quiet) {
      showKeys();
      if (helpOpen) showHelp();
    }
  }

  // настройки генератора плюс то, что пришло в самой команде
  function generatorOptions(args, extra) {
    var options = pairs(args);
    if (options.random !== undefined) throw new Error('unknown option: random');
    var out = {};
    [generator, { mask: customMask.slice(), kickMask: kickMask.slice() }, extra || {}, options].forEach(function (source) {
      Object.keys(source).forEach(function (key) { out[key] = source[key]; });
    });
    return out;
  }

  // Значение из интерфейса пишется как есть. Все поля независимы, поэтому
  // порядок, в котором Live восстанавливает их из сета, не важен.
  function applyControl(name, value) {
    // всё, что кнопки пришлют во время загрузки, не должно менять лад
    if (!loaded && (name === 'scale_help' || name.indexOf('key_') === 0)) return;
    if (name === 'scale_help') {
      // любой щелчок переключает: не зависим от того, что именно прислала кнопка
      setHelp(!helpOpen);
      return;
    }
    if (GENERATOR_CONTROLS.indexOf(name) !== -1) {
      applyGenerator(name, value);
      return;
    }
    if (name === 'pattern_length') {
      pattern = Pattern.setLength(pattern, value);
      return;
    }
    if (name === 'kick_learn') {
      if (!loaded) return; // кнопку при загрузке никто не нажимал
      if (value === 1) startLearn();
      else finishLearn();
      return;
    }
    if (name === 'kick_mask') {
      applyKickMask(value);
      return;
    }
    var maskMatch = /^(mask|key)_([0-9]+)$/.exec(name);
    if (maskMatch) {
      applyMask(maskMatch[1], Number(maskMatch[2]), value);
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

  // Что на самом деле звучит на каждом шаге - из тех же событий, что и MIDI.
  // owner[i] - с какого шага началась нота, звучащая на шаге i (-1 - тишина).
  // slides[i] - с шага i нота действительно скользит в следующую.
  function analyze(events) {
    var length = pattern.length;
    var loop = config.loop === undefined || !!config.loop;
    var owner = [];
    var slides = [];
    var heads = {};
    for (var i = 0; i < Pattern.MAX_STEPS; i++) owner.push(-1);
    events.forEach(function (e) { heads[e.step] = true; });
    events.forEach(function (e) {
      for (var k = 1; k * Midi.DEFAULTS.stepLength < e.duration; k++) {
        var at = e.step + k;
        if (at >= length) {
          if (!loop) break;
          at %= length;
        }
        if (heads[at]) slides[(at + length - 1) % length] = true;
        else owner[at] = e.step;
      }
    });
    events.forEach(function (e) { owner[e.step] = e.step; });
    return { owner: owner, slides: slides };
  }

  // Флаги столбика, см. FLAG в ui/td3pitch.js
  function showPitch(events) {
    var view = control('pitch');
    if (!view) return;
    var sound = analyze(events);
    var args = ['steps', pattern.length];
    pattern.steps.forEach(function (step, i) {
      var from = sound.owner[i];
      var silent = from === -1;
      var held = !silent && from !== i;
      var locked = held && step.tie; // своей высоты у такого шага не слышно
      var flags = (!silent && !held && step.accent ? 1 : 0)
        + (held ? 2 : 0)
        + (sound.slides[i] ? 4 : 0)
        + (silent ? 8 : 0)
        + (locked ? 16 : 0);
      var shown = held ? pattern.steps[from].note : step.note;
      args.push(step.note, shown, flags, from);
    });
    view.message.apply(view, args);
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
    showPitch(events);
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
        if (!quiet && name.indexOf('rest_') === 0) showGates();
        if (!quiet && name.indexOf('oct_') === 0) showOctaves();
        if (!quiet && name.indexOf('tie_') === 0) showAccents();
      });
    },
    bars: function (values) {
      if (values[0] === 'closehelp') { // щелчок по самой подсказке
        setHelp(false);
        return;
      }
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
      var names = ['pattern_length'].concat(GENERATOR_CONTROLS);
      for (var k = 0; k < 12; k++) names.push('mask_' + k);
      names.push('kick_mask');
      for (var i = 1; i <= Pattern.MAX_STEPS; i++) {
        FIELDS.forEach(function (field) { names.push(field + '_' + i); });
      }
      quiet = true;
      names.forEach(function (name) {
        var obj = control(name);
        if (obj) obj.message('outputvalue');
      });
      quiet = false;
      loaded = true;
      // у готового лада маска всегда его, что бы ни лежало в mask_*
      // (в сете от прежней версии там начальные значения)
      if (generator.scale !== 'custom') customMask = Pattern.scaleMask(generator.scale);
      // кнопка LEARN в сете могла остаться горящей, а обучения после загрузки нет
      learning = false;
      var learnButton = control('kick_learn');
      if (learnButton) learnButton.message('set', 0);
      run('sync', function () {
        ['octaves', 'gates'].forEach(function (name) {
          var lane = control(name);
          if (lane) lane.message('nstep', Pattern.MAX_STEPS);
        });
        showOctaves();
        showGates();
        showAccents();
        showKeys();
        showKick();
        setHelp(helpOpen); // кнопка "?" соответствует тому, что показано
      });
    },
    // Удар кика с входа: сообщение "kick нота velocity шаг такт" от патча.
    // Таблицу шагов не трогает, поэтому без run.
    kick: function (args) {
      try {
        learnHit(args[0], args[1], args[2], args[3]);
      } catch (e) {
        error('td3 kick: ' + e.message + '\n');
      }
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
        pattern = Pattern.randomize(pattern, generatorOptions(args));
      }, true);
    },
    mutate: function (args) {
      run('mutate', function () {
        pattern = Pattern.mutate(pattern,
          generatorOptions(args, { amount: mutateAmount }));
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
        var weights = {};
        var kick = {};
        Object.keys(config).forEach(function (key) { next[key] = config[key]; });
        Object.keys(changes).forEach(function (key) {
          if (key === 'learnBars') kick[key] = changes[key];
          else if (WEIGHTS.indexOf(key) !== -1) weights[key] = changes[key];
          else next[key] = changes[key];
        });
        // проверка всего до сохранения
        Midi.toMidiEvents(pattern, next);
        Pattern.randomize(pattern, weights);
        if (kick.learnBars !== undefined
          && !(kick.learnBars >= 1 && kick.learnBars <= 16 && Math.floor(kick.learnBars) === kick.learnBars)) {
          throw new Error('learnBars must be an integer 1..16, got ' + kick.learnBars);
        }
        Object.keys(kick).forEach(function (key) { kickConfig[key] = kick[key]; });
        config = next;
        Object.keys(weights).forEach(function (key) { generator[key] = weights[key]; });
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

function mutate() {
  Device.mutate(Array.prototype.slice.call(arguments));
}

function kick() {
  Device.kick(Array.prototype.slice.call(arguments));
}

function config() {
  Device.configure(Array.prototype.slice.call(arguments));
}

// После перезагрузки скрипта (autowatch) перечитать интерфейс.
if (typeof Task === 'function') {
  new Task(function () { Device.sync(); }).schedule(100);
}
