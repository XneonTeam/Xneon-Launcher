import { withArchiveEntries } from "../read.js";
export async function inspectModSide(input) {
  const budget = { left: 256 * 1024 ** 2 };
  const report = await analyzeJar(input, "mod.jar", 0, budget);
  if (budget.left < 0) throw new Error("Archive budget exceeded");
  return decide(report);
}

function emptyStats() {
  return {
    totalClasses: 0,
    clientRefs: 0,          // классы со ссылкой net/minecraft/client/*
    serverRefs: 0,          // классы со ссылкой net/minecraft/server/*
    mcServerRefs: 0,        // net/minecraft/server/MinecraftServer
    dedicatedRefs: 0,       // DedicatedServer
    serverLevelPlayerRefs: 0, // ServerLevel / ServerPlayer
    legacyServerRefs: 0,    // WorldServer / EntityPlayerMP / NetHandlerPlayServer
    tileEntityRefs: 0,      // TileEntity / BlockEntity
    sideOnly: 0,            // @SideOnly (legacy Forge)
    sideCheck: 0,           // getSide()/FMLCommonHandler/DistExecutor
    hasClientHandler: false,
    hasServerHandler: false,
    proxiesClient: [],
    proxiesCommon: [],
    modDistClient: [],
    eventBusClient: [],
    modIds: [],
    fmlRefs: 0,             // классы со ссылкой на cpw/mods/fml (Forge 1.3–1.4.x без mcmod.info)
    softClientRefs: 0,      // классы с упоминанием client-целей без net/minecraft/client/*
    softServerRefs: 0,      // классы с упоминанием server-целей без net/minecraft/server/*
    dynClientRefs: 0,       // классы, загружающие клиентский класс MC по dot-имени через reflection
    dynServerRefs: 0,       // классы, загружающие серверный класс MC по dot-имени через reflection
  };
}

function parseManifest(text) {
  const out = {};
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let lastKey = null;
  for (const raw of lines) {
    if (/^ /.test(raw) && lastKey) {
      out[lastKey] += raw.slice(1);
      continue;
    }
    const idx = raw.indexOf(':');
    if (idx <= 0) continue;
    let k = raw.slice(0, idx).trim();
    const v = raw.slice(idx + 1).trim();
    lastKey = k;
    out[k] = v;
  }
  return out;
}

function parseJsonLoose(text) {
  const clean = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(clean);
  } catch (_) {
    // Некоторые fabric.mod.json содержат «сырые» переводы строк/табы внутри строк
    // (например, многострочное description) — экранируем их и пробуем ещё раз.
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inStr) {
        if (esc) { out += ch; esc = false; continue; }
        if (ch === '\\') { out += ch; esc = true; continue; }
        if (ch === '"') { out += ch; inStr = false; continue; }
        if (ch === '\n') { out += '\\n'; continue; }
        if (ch === '\r') { out += '\\r'; continue; }
        if (ch === '\t') { out += '\\t'; continue; }
        out += ch;
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    try {
      return JSON.parse(out);
    } catch (_2) {
      return null;
    }
  }
}

// ───────────────────────────── аннотации класса ─────────────────────────────
// Минимальный парсер class-файла: достаёт только аннотации уровня класса
// (RuntimeVisible/InvisibleAnnotations), чтобы точно отличать @Mod(dist = Dist.CLIENT)
// от обычного упоминания Dist.CLIENT где-то в коде класса.

function parseClassAnnotations(buf) {
  try {
    if (!buf || buf.length < 10 || buf.readUInt32BE(0) !== 0xcafebabe) return [];
    let p = 8;
    const cpCount = buf.readUInt16BE(p);
    p += 2;
    const utf8 = new Array(cpCount);
    for (let i = 1; i < cpCount; i++) {
      const tag = buf[p++];
      switch (tag) {
        case 1: { const len = buf.readUInt16BE(p); p += 2; utf8[i] = buf.toString('utf8', p, p + len); p += len; break; }
        case 3: case 4: p += 4; break;
        case 5: case 6: p += 8; i++; break;
        case 7: case 8: case 16: case 19: case 20: p += 2; break;
        case 15: p += 3; break;
        case 9: case 10: case 11: case 12: case 17: case 18: p += 4; break;
        default: return [];
      }
    }
    p += 6; // access_flags, this_class, super_class
    const ifCount = buf.readUInt16BE(p);
    p += 2 + ifCount * 2;
    const skipMembers = () => {
      const n = buf.readUInt16BE(p);
      p += 2;
      for (let i = 0; i < n; i++) {
        p += 6; // access, name, descriptor
        const ac = buf.readUInt16BE(p);
        p += 2;
        for (let j = 0; j < ac; j++) {
          p += 2;
          const len = buf.readUInt32BE(p);
          p += 4 + len;
        }
      }
    };
    skipMembers(); // поля
    skipMembers(); // методы
    const attrCount = buf.readUInt16BE(p);
    p += 2;
    const out = [];

    const readElementValue = () => {
      const tag = String.fromCharCode(buf[p++]);
      if (tag === 'e') {
        const t = buf.readUInt16BE(p);
        const c = buf.readUInt16BE(p + 2);
        p += 4;
        return { tag, type: utf8[t], constName: utf8[c] };
      }
      if (tag === 'c') { const idx = buf.readUInt16BE(p); p += 2; return { tag, class: utf8[idx] }; }
      if (tag === 's' || 'BCDFIJSZ'.includes(tag)) { const idx = buf.readUInt16BE(p); p += 2; return { tag, value: utf8[idx] }; }
      if (tag === '@') return { tag, annotation: readAnnotation() };
      if (tag === '[') {
        const n = buf.readUInt16BE(p);
        p += 2;
        const values = [];
        for (let i = 0; i < n; i++) values.push(readElementValue());
        return { tag, values };
      }
      return { tag };
    };
    const readAnnotation = () => {
      const typeIdx = buf.readUInt16BE(p);
      p += 2;
      const type = utf8[typeIdx];
      const n = buf.readUInt16BE(p);
      p += 2;
      const elems = {};
      for (let i = 0; i < n; i++) {
        const nameIdx = buf.readUInt16BE(p);
        p += 2;
        elems[utf8[nameIdx]] = readElementValue();
      }
      return { type, elems };
    };

    for (let i = 0; i < attrCount; i++) {
      const nameIdx = buf.readUInt16BE(p);
      const len = buf.readUInt32BE(p + 2);
      p += 6;
      const name = utf8[nameIdx];
      const end = p + len;
      if ((name === 'RuntimeVisibleAnnotations' || name === 'RuntimeInvisibleAnnotations') && end <= buf.length) {
        const n = buf.readUInt16BE(p);
        p += 2;
        for (let j = 0; j < n; j++) out.push(readAnnotation());
      }
      p = end;
    }
    return out;
  } catch (_) {
    return [];
  }
}

// ───────────────────────────── разбор class-файла (constant pool) ─────────────────────────────
// Отделяет настоящие ссылки на типы (CONSTANT_Class, дескрипторы, сигнатуры/аннотации)
// от строковых литералов (CONSTANT_String): упоминание класса в логе — не ссылка на класс.
// Возвращает null, если файл не разбирается (тогда используется грубое сканирование байтов).

function parseClassInfo(buf) {
  try {
    if (!buf || buf.length < 10 || buf.readUInt32BE(0) !== 0xcafebabe) return null;
    const cpCount = buf.readUInt16BE(8);
    let p = 10;
    const utf8 = new Array(cpCount);
    const classIdx = [];
    const stringIdx = [];
    const nat = [];
    for (let i = 1; i < cpCount; i++) {
      const tag = buf[p++];
      switch (tag) {
        case 1: {
          const len = buf.readUInt16BE(p); p += 2;
          utf8[i] = buf.toString('utf8', p, p + len);
          p += len;
          break;
        }
        case 3: case 4: p += 4; break;
        case 5: case 6: p += 8; i++; break;
        case 7: classIdx.push(buf.readUInt16BE(p)); p += 2; break;
        case 8: stringIdx.push(buf.readUInt16BE(p)); p += 2; break;
        case 9: case 10: case 11: case 12:
          if (tag === 12) nat.push({ nameIdx: buf.readUInt16BE(p), descIdx: buf.readUInt16BE(p + 2) });
          p += 4; break;
        case 15: p += 3; break;
        case 16: p += 2; break;
        case 17: case 18: p += 4; break;
        case 19: case 20: p += 2; break;
        default: return null;
      }
    }
    p += 6; // access_flags, this_class, super_class
    const ifCount = buf.readUInt16BE(p);
    p += 2 + ifCount * 2;
    const descriptorIdxs = [];
    const declaredMethodNames = [];
    const readMembers = (isMethod) => {
      const n = buf.readUInt16BE(p); p += 2;
      for (let i = 0; i < n; i++) {
        p += 2;
        const nameIdx = buf.readUInt16BE(p); p += 2;
        const descIdx = buf.readUInt16BE(p); p += 2;
        descriptorIdxs.push(descIdx);
        if (isMethod) declaredMethodNames.push(nameIdx);
        const ac = buf.readUInt16BE(p); p += 2;
        for (let j = 0; j < ac; j++) {
          p += 2;
          const len = buf.readUInt32BE(p);
          p += 4 + len;
        }
      }
    };
    readMembers(false);
    readMembers(true);
    const names = new Set();
    for (const n of nat) {
      if (utf8[n.nameIdx] && /^\(/.test(utf8[n.descIdx] || '')) names.add(utf8[n.nameIdx]);
    }
    for (const n of declaredMethodNames) if (utf8[n]) names.add(utf8[n]);
    const classNames = [];
    for (const idx of classIdx) if (utf8[idx]) classNames.push(utf8[idx]);
    const stringLits = [];
    for (const idx of stringIdx) if (utf8[idx] != null) stringLits.push(utf8[idx]);
    const descTexts = [];
    for (const idx of descriptorIdxs) if (utf8[idx]) descTexts.push(utf8[idx]);
    for (const n of nat) if (utf8[n.descIdx]) descTexts.push(utf8[n.descIdx]);
    // дескрипторы из аннотаций/сигнатур/class-литералов (не попадают в Class/NameAndType)
    const extraTypes = [];
    for (let i = 1; i < cpCount; i++) {
      const u = utf8[i];
      if (typeof u === 'string' && /^\[*L[^;]+;$/.test(u)) extraTypes.push(u);
    }
    const typeText = classNames.join('\n') + '\n' + descTexts.join('\n') + '\n' + extraTypes.join('\n');
    const reflectLoader =
      (classNames.includes('java/lang/Class') && names.has('forName')) ||
      names.has('loadClass') ||
      classNames.includes('java/lang/invoke/MethodHandles') ||
      classNames.includes('java/lang/invoke/MethodType') ||
      (classNames.includes('java/lang/reflect/Method') && names.has('getMethod') && names.has('invoke'));
    return { typeText, stringLits, names, classNames, reflectLoader };
  } catch (_) {
    return null;
  }
}

// Класс-подобные цели client/server (для coremod/ASM и старых модов без net/minecraft/* в типах):
// только имена вида a.b.client.ClassName / a/b/client/ClassName, а не URL и не любые подстроки.
function findSoftSideTargets(text) {
  let client = false, server = false;
  const slashRe = /(?:^|[^A-Za-z0-9_$/])((?:[A-Za-z_$][A-Za-z0-9_$]*\/)+(client|server)\/[A-Z][A-Za-z0-9_$]*)(?![A-Za-z0-9_$/])/g;
  const dotRe = /(?:^|[^A-Za-z0-9_$.])((?:[A-Za-z_$][A-Za-z0-9_$]*\.)+(client|server)\.[A-Z][A-Za-z0-9_$]*)/g;
  let m;
  while ((m = slashRe.exec(text))) { if (m[2] === 'client') client = true; else server = true; }
  while ((m = dotRe.exec(text))) { if (m[2] === 'client') client = true; else server = true; }
  return { client, server };
}

// ───────────────────────────── анализ одного jar ─────────────────────────────

async function analyzeJar(buf, label, depth, budget) {
  return withArchiveEntries(buf, async (entries, read) => {
  // (см. ниже: разбор метаданных, constant-pool-сканирование классов, вложенные jar)
  const index = new Map(entries.map(e => [e.name, e]));
  const zip = { entries: index, async read(name) {
    const entry = index.get(name);
    if (!entry) return null;
    budget.left -= entry.size;
    if (budget.left < 0) throw new Error("Archive budget exceeded");
    return read(entry);
  }};
  const names = Array.from(zip.entries.keys());
  const nameSet = new Set(names);

  const readText = async (n) => {
    try {
      const b = await zip.read(n);
      return b ? b.toString('utf8').replace(/^\uFEFF/, '') : null;
    } catch (_) {
      return null;
    }
  };
  const readJson = async (n) => {
    const t = await readText(n);
    return t == null ? null : parseJsonLoose(t);
  };

  const info = {
    label,
    depth,
    loader: null,
    fabric: null,
    toml: null,
    mcmod: null,
    manifest: null,
    mixins: [],
    stats: emptyStats(),
    nested: [],
    notes: [],
    warnings: [],
    brokenMeta: [],
    fmlLibrary: false,
    hasPluginYml: nameSet.has('plugin.yml') || nameSet.has('paper-plugin.yml') || nameSet.has('bungee.yml'),
    where: {},
  };

  // манифест
  const mfText = await readText('META-INF/MANIFEST.MF');
  if (mfText) info.manifest = parseManifest(mfText);

  // Fabric
  const fmjText = await readText('fabric.mod.json');
  if (fmjText != null) {
    const fmj = parseJsonLoose(fmjText);
    if (!fmj || typeof fmj !== 'object' || Array.isArray(fmj)) {
      info.brokenMeta.push({ file: 'fabric.mod.json', why: 'файл не парсится как JSON-объект' });
    } else if (typeof fmj.id !== 'string' || !fmj.id.trim()) {
      info.brokenMeta.push({ file: 'fabric.mod.json', why: 'не указан обязательный id мода' });
      info.fabricRaw = fmj; // может пригодиться только для диагностики
    } else {
      info.fabric = fmj;
      info.fabric._quilt = false;
      info.fabric._file = 'fabric.mod.json';
      info.loader = 'Fabric';
      info.stats.modIds.push(fmj.id);
      if (fmj.environment) info.where.environment = 'fabric.mod.json';
      if (fmj.entrypoints) info.where.entrypoints = 'fabric.mod.json';
    }
  }

  // Quilt (quilt.mod.json) — если нет валидного fabric.mod.json
  if (!info.fabric) {
    const qmjText = await readText('quilt.mod.json');
    const qmj = qmjText != null ? parseJsonLoose(qmjText) : null;
    const ql = qmj && typeof qmj === 'object' && !Array.isArray(qmj) ? qmj.quilt_loader : null;
    if (qmjText != null && (!ql || typeof ql !== 'object' || typeof ql.id !== 'string' || !ql.id.trim())) {
      info.brokenMeta.push({ file: 'quilt.mod.json', why: 'нет quilt_loader.id / файл не парсится' });
    } else if (ql && typeof ql === 'object') {
      let qenv = null;
      const fromObj = (o) => {
        if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
        const e = o.environment;
        if (typeof e === 'string') return e === 'dedicated_server' ? 'server' : e;
        if (o.minecraft && typeof o.minecraft === 'object' && !Array.isArray(o.minecraft) && typeof o.minecraft.environment === 'string') {
          return o.minecraft.environment === 'dedicated_server' ? 'server' : o.minecraft.environment;
        }
        return null;
      };
      qenv = fromObj(ql) || fromObj(ql.depends) || fromObj(qmj.minecraft) || fromObj(qmj);
      if (!qenv && Array.isArray(ql.depends)) {
        const dmc = ql.depends.find((d) => d && typeof d === 'object' && (d.id === 'minecraft' || d.id === 'minecraft-environment'));
        if (dmc && typeof dmc.environment === 'string') qenv = dmc.environment === 'dedicated_server' ? 'server' : dmc.environment;
      }
      const qMixins = [];
      if (typeof qmj.mixin === 'string') qMixins.push(qmj.mixin);
      else if (Array.isArray(qmj.mixin)) for (const x of qmj.mixin) if (typeof x === 'string') qMixins.push(x);
      const qAdapted = {
        id: ql.id || '?',
        version: ql.version || '?',
        name: ql.metadata && ql.metadata.name,
        environment: qenv || undefined,
        entrypoints: ql.entrypoints || {},
        mixins: qMixins,
        _quilt: true,
        _file: 'quilt.mod.json',
      };
      info.fabric = qAdapted;
      info.loader = 'Quilt';
      if (qAdapted.id && qAdapted.id !== '?') info.stats.modIds.push(qAdapted.id);
      if (qenv) info.where.environment = 'quilt.mod.json';
      if (ql.entrypoints) info.where.entrypoints = 'quilt.mod.json';
    }
  }

  // NeoForge / Forge toml
  const nt = await readText('META-INF/neoforge.mods.toml');
  const ft = await readText('META-INF/mods.toml');
  const tomlText = nt || ft;
  const tomlFile = nt ? 'META-INF/neoforge.mods.toml' : 'META-INF/mods.toml';
  if (tomlText) {
    const t = { raw: tomlText, kind: nt ? 'NeoForge' : 'Forge/NeoForge', modIds: [], displayTest: null, mixins: [], file: tomlFile };
    const idRe = /^\s*modId\s*=\s*["']([^"']+)["']/gm;
    let m;
    while ((m = idRe.exec(tomlText))) { if (m[1] && m[1].trim()) t.modIds.push(m[1].trim()); }
    const dt = /^\s*displayTest\s*=\s*["']([^"']+)["']/m.exec(tomlText);
    if (dt) t.displayTest = dt[1];
    // [[mixins]] config = "..."
    const mixRe = /\[\[mixins\]\][\s\S]*?(?=\n\[|\s*$)/g;
    let mm;
    while ((mm = mixRe.exec(tomlText))) {
      const cm = /config\s*=\s*["']([^"']+)["']/.exec(mm[0]);
      if (cm) t.mixins.push(cm[1]);
    }
    if (t.modIds.length) {
      info.toml = t;
      if (!info.loader) info.loader = t.kind;
      for (const id of t.modIds) info.stats.modIds.push(id);
    } else {
      info.brokenMeta.push({ file: tomlFile, why: 'не найден modId (секция [[mods]]) — файл не является валидными метаданными Forge/NeoForge' });
    }
  }

  // legacy mcmod.info
  const mcText = await readText('mcmod.info');
  if (mcText) {
    let parsed = parseJsonLoose(mcText);
    if (parsed) {
      const arr = Array.isArray(parsed) ? parsed : (parsed.modList || [parsed]);
      info.mcmod = arr.map((x) => ({ modid: x.modid || x.modId, name: x.name, version: x.version, mcversion: x.mcversion }));
      for (const x of arr) {
        if (x.modid || x.modId) info.stats.modIds.push(x.modid || x.modId);
      }
    } else {
      const mid = /["']modid["']\s*:\s*["']([^"']+)["']/.exec(mcText);
      info.mcmod = [{ modid: mid ? mid[1] : '?' }];
      if (mid) info.stats.modIds.push(mid[1]);
    }
    if (!info.loader) info.loader = 'Forge (legacy)';
  }

  // mixin-конфиги
  const addMixin = (file, j, fromMeta, envOverride) => {
    if (info.mixins.some((x) => x.file === file)) return;
    info.mixins.push({
      file,
      fromMeta: !!fromMeta,
      environment: envOverride || (j && j.environment ? j.environment : null),
      client: j && Array.isArray(j.client) ? j.client.length : 0,
      server: j && Array.isArray(j.server) ? j.server.length : 0,
      common: j && Array.isArray(j.mixins) ? j.mixins.length : 0,
    });
  };
  const findMixinJson = async (cf) => {
    if (!cf) return null;
    let j = await readJson(cf);
    if (j && typeof j === 'object') return { file: cf, j };
    const alt = names.find((n) => n === cf || n.endsWith('/' + cf));
    if (alt) {
      j = await readJson(alt);
      if (j && typeof j === 'object') return { file: alt, j };
    }
    return null;
  };
  const mixinFiles = names.filter((n) => !n.includes('/') && /mixins?.*\.json$/i.test(n) && !/refmap/i.test(n));
  for (const mf of mixinFiles) {
    const j = await readJson(mf);
    if (!j || typeof j !== 'object') continue;
    if (!('mixins' in j) && !('client' in j) && !('server' in j) && !('package' in j)) continue;
    addMixin(mf, j, false);
  }
  if (info.fabric && Array.isArray(info.fabric.mixins)) {
    for (const mx of info.fabric.mixins) {
      if (typeof mx === 'string') {
        const found = await findMixinJson(mx);
        addMixin(found ? found.file : mx, found ? found.j : null, true);
      } else if (mx && typeof mx === 'object') {
        const cf = mx.config;
        const found = cf ? await findMixinJson(cf) : null;
        addMixin(cf || '(inline)', found ? found.j : null, true, mx.environment || null);
      }
    }
  }
  if (info.toml) {
    for (const cf of info.toml.mixins) {
      const found = await findMixinJson(cf);
      addMixin(found ? found.file : cf, found ? found.j : null, true);
    }
  }
  // Манифест Forge/Legacy: MixinConfigs: a.json,b.json (иногда с подкаталогом)
  if (info.manifest && typeof info.manifest['MixinConfigs'] === 'string') {
    for (const raw of info.manifest['MixinConfigs'].split(',')) {
      const cf = raw.trim();
      if (!cf) continue;
      const found = await findMixinJson(cf);
      if (found) addMixin(found.file, found.j, true);
    }
  }

  // FMLModType: LIBRARY/GAMELIBRARY — это встроенная библиотека, а не мод.
  const modTypeVal = info.manifest && info.manifest['FMLModType'] ? String(info.manifest['FMLModType']).trim() : '';
  info.fmlLibrary = /^(LIBRARY|GAMELIBRARY)$/i.test(modTypeVal);
  const manifestFml = !!(info.manifest && !info.fmlLibrary && (info.manifest['FMLCorePlugin'] || info.manifest['TweakClass'] || /FML/i.test(modTypeVal)));
  let looksLikeMod = !!(info.fabric || info.toml || info.mcmod || manifestFml);

  // ── сканирование классов ──
  // Сканируем всегда (нужно для детекта старых Forge 1.3–1.4.x без mcmod.info по ссылкам на cpw/mods/fml).
  const st = info.stats;
  const seenNested = new Set();

  for (const name of names) {
    if (!name.endsWith('.class') || name.endsWith('module-info.class')) continue;
    let raw;
    try {
      raw = await zip.read(name);
    } catch (_) {
      continue;
    }
    if (!raw || raw.length < 10) continue;
    st.totalClasses++;
    const s = raw.toString('latin1');
    const ci = parseClassInfo(raw);
    // Настоящие ссылки на типы — из constant pool (CONSTANT_Class, дескрипторы),
    // а не из строковых литералов (CONSTANT_String).
    const tt = ci ? ci.typeText : s;

    if (ci) {
      if (tt.includes('cpw/mods/fml')) st.fmlRefs++;
    } else if (s.includes('cpw/mods/fml')) {
      st.fmlRefs++;
    }

    let hasClient = tt.includes('net/minecraft/client/');
    let hasServer = tt.includes('net/minecraft/server/');
    // Reflection: dot-имена классов MC в строковых литералах учитываются только в классе,
    // который действительно умеет динамически грузить классы (Class.forName/loadClass/...).
    let dynClient = false, dynServer = false;
    if (ci && ci.reflectLoader && ci.stringLits.length) {
      const lits = ci.stringLits.join('\n');
      if (/(?:^|[^A-Za-z0-9_$])net\.minecraft\.client\.[A-Za-z_$][A-Za-z0-9_$.$]*/.test(lits)) dynClient = true;
      if (/(?:^|[^A-Za-z0-9_$])net\.minecraft\.server\.[A-Za-z_$][A-Za-z0-9_$.$]*/.test(lits)) dynServer = true;
    }
    if (dynClient) { st.dynClientRefs++; hasClient = true; }
    if (dynServer) { st.dynServerRefs++; hasServer = true; }
    if (hasClient) st.clientRefs++;
    if (hasServer) st.serverRefs++;

    const dotLits = ci && ci.reflectLoader ? ci.stringLits.join('\n') : '';
    const hasServerType = (slash, dot) => tt.includes(slash) || (dynServer && dotLits.includes(dot));
    if (hasServer) {
      if (hasServerType('net/minecraft/server/MinecraftServer', 'net.minecraft.server.MinecraftServer')) st.mcServerRefs++;
      if (hasServerType('net/minecraft/server/dedicated/DedicatedServer', 'net.minecraft.server.dedicated.DedicatedServer')) st.dedicatedRefs++;
      if (hasServerType('net/minecraft/server/level/ServerPlayer', 'net.minecraft.server.level.ServerPlayer') ||
          hasServerType('net/minecraft/server/level/ServerLevel', 'net.minecraft.server.level.ServerLevel')) st.serverLevelPlayerRefs++;
    }
    if (tt.includes('net/minecraft/world/WorldServer') || tt.includes('net/minecraft/entity/player/EntityPlayerMP') || tt.includes('NetHandlerPlayServer')) st.legacyServerRefs++;
    if (tt.includes('net/minecraft/tileentity/TileEntity') || tt.includes('net/minecraft/world/level/block/entity/BlockEntity')) st.tileEntityRefs++;
    if (tt.includes('SideOnly;')) st.sideOnly++;

    // «Мягкие» цели client/server (coremod/ASM и старые моды без net/minecraft/* в типах):
    // только в строковых литералах и только имена классов вида pkg.client.ClassName / pkg/client/ClassName
    // (URL вроде https://example.com/client/docs/api сюда не попадают: последний сегмент со строчной буквы).
    if (ci) {
      if (!hasClient && ci.stringLits.length && findSoftSideTargets(ci.stringLits.join('\n')).client) st.softClientRefs++;
      if (!hasServer && ci.stringLits.length && findSoftSideTargets(ci.stringLits.join('\n')).server) st.softServerRefs++;
    } else {
      if (!hasClient && (s.includes('/client/') || s.includes('.client.'))) st.softClientRefs++;
      if (!hasServer && (s.includes('/server/') || s.includes('.server.'))) st.softServerRefs++;
    }

    // Проверка стороны: только настоящий вызов/объявление getSide()/getEffectiveSide()
    // или ссылка на класс DistExecutor/FMLEnvironment, а не подстрока в строке/имени метода getSides().
    let sideCheckHit = false;
    if (ci) {
      if (ci.names.has('getSide') || ci.names.has('getEffectiveSide')) sideCheckHit = true;
      if (ci.classNames.some((c) => c.endsWith('/DistExecutor') || c === 'net/minecraftforge/fml/loading/FMLEnvironment')) sideCheckHit = true;
    } else if (s.includes('getSide') || s.includes('FMLCommonHandler') || s.includes('DistExecutor')) {
      sideCheckHit = true;
    }
    if (sideCheckHit) st.sideCheck++;

    const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.class$/, '');
    if (/^ClientHandler$/.test(base)) st.hasClientHandler = true;
    if (/^ServerHandler$/.test(base)) st.hasServerHandler = true;
    // только настоящие прокси (ClientProxy / CommonProxy / ProxyClient / ProxyCommon / ProxyCommonClient / EnderStorageClientProxy / BuilderProxy и т.п.)
    // (интерфейсы вроде IBlockColorProxy отсеиваем по префиксу I+заглавная)
    if (!base.includes('$') && !/^I[A-Z]/.test(base) && /(?:Proxy(?:Client|Common|Server){0,2}|(?:Client|Common|Server)Proxy)$/.test(base)) {
      if (/client/i.test(base)) st.proxiesClient.push(name);
      else st.proxiesCommon.push(name);
    }

    // @Mod(... dist = Dist.CLIENT / dist = [Dist.CLIENT]) и @EventBusSubscriber(value = [Dist.CLIENT])
    // Проверяем саму аннотацию через парсер class-файла, а не просто текст класса.
    if (s.includes('/Mod;') || s.includes('EventBusSubscriber')) {
      const isClientDist = (el) => {
        if (!el) return false;
        if (el.tag === 'e') return el.constName === 'CLIENT';
        if (el.tag === '[') return el.values.length > 0 && el.values.every((v) => v.tag === 'e' && v.constName === 'CLIENT');
        return false;
      };
      for (const an of parseClassAnnotations(raw)) {
        if (!an || !an.type) continue;
        const simple = an.type.slice(an.type.lastIndexOf('/') + 1).replace(/;$/, '');
        if (simple === 'Mod' && isClientDist(an.elems && an.elems.dist)) st.modDistClient.push(name);
        else if (simple === 'EventBusSubscriber' && isClientDist(an.elems && an.elems.value)) st.eventBusClient.push(name);
      }
    }
  }

  // Forge 1.3–1.4.x: mcmod.info и манифеста ещё нет, но классы ссылаются на cpw/mods/fml
  if (!looksLikeMod && !info.fmlLibrary && st.fmlRefs > 0 && !info.fabric && !info.toml && !info.mcmod) {
    info.legacyFml = true;
    if (!info.loader) info.loader = 'Forge (legacy)';
    looksLikeMod = true;
  }

  if (!looksLikeMod) return info;

  // ── вложенные jar (только на 1 уровень) ──
  if (depth < 1) {
    const nestedFiles = [];
    if (info.fabric && Array.isArray(info.fabric.jars)) {
      for (const j of info.fabric.jars) {
        if (j && typeof j.file === 'string') nestedFiles.push(j.file);
      }
    }
    for (const n of names) {
      if (/^META-INF\/jarjar\/.*\.jar$/i.test(n) || /^META-INF\/jars\/.*\.jar$/i.test(n)) {
        if (!nestedFiles.includes(n)) nestedFiles.push(n);
      }
    }
    for (const nf of nestedFiles) {
      if (seenNested.has(nf)) continue;
      seenNested.add(nf);
      try {
        const nb = await zip.read(nf);
        if (!nb) continue;
        info.nested.push(await analyzeJar(nb, label + '!' + nf, depth + 1, budget));
      } catch (e) {
        info.warnings.push('вложенный jar ' + nf + ' не прочитан: ' + e.message);
      }
    }
  }

  return info;
  }, {maxEntrySize: 64 * 1024 ** 2, maxTotalSize: 256 * 1024 ** 2});
}

// ───────────────────────────── агрегация ─────────────────────────────

function flatten(a) {
  const out = [];
  const stack = [a];
  while (stack.length) {
    const x = stack.pop();
    out.push(x);
    if (x.nested) for (const n of x.nested) stack.push(n);
  }
  return out;
}

function aggregate(a) {
  const all = flatten(a);
  const s = emptyStats();
  // В статистику стороны входят ТОЛЬКО классы самого jar: вложенные библиотеки/модули
  // (log4j, flatlaf, Reflect и т.п.) не должны размывать вердикт внешнего мода.
  // Метаданные вложенных jar учитываются отдельно (конфликты/пояснения в decide).
  const y = a.stats;
  s.totalClasses = y.totalClasses;
  s.clientRefs = y.clientRefs;
  s.serverRefs = y.serverRefs;
  s.mcServerRefs = y.mcServerRefs;
  s.dedicatedRefs = y.dedicatedRefs;
  s.serverLevelPlayerRefs = y.serverLevelPlayerRefs;
  s.legacyServerRefs = y.legacyServerRefs;
  s.tileEntityRefs = y.tileEntityRefs;
  s.sideOnly = y.sideOnly;
  s.sideCheck = y.sideCheck;
  s.fmlRefs = y.fmlRefs;
  s.softClientRefs = y.softClientRefs;
  s.softServerRefs = y.softServerRefs;
  s.dynClientRefs = y.dynClientRefs;
  s.dynServerRefs = y.dynServerRefs;
  s.hasClientHandler = y.hasClientHandler;
  s.hasServerHandler = y.hasServerHandler;
  s.proxiesClient = y.proxiesClient.slice();
  s.proxiesCommon = y.proxiesCommon.slice();
  s.modDistClient = y.modDistClient.slice();
  s.eventBusClient = y.eventBusClient.slice();
  s.modIds = y.modIds.slice();
  return { s, all };
}

// ───────────────────────────── вердикт ─────────────────────────────

// Ищет пару «клиентский прокси ↔ общий прокси» (ClientProxy/CommonProxy, ArmorProxyClient/ArmorProxyCommon и т.п.).
// Одиночные классы вроде BlockColorProxy из JourneyMap парой не считаются.
function findProxyPair(clientProxies, commonProxies) {
  const base = (c) => c.split('/').pop().replace(/\.class$/, '');
  const stem = (b) => b.replace(/Client|Common|Server/g, '');
  const commons = commonProxies.map((c) => ({ base: base(c), stem: stem(base(c)) }));
  for (const cp of clientProxies) {
    const cb = base(cp);
    const cstem = stem(cb);
    const match = commons.find((m) => m.stem === cstem);
    if (match) return { client: cb, common: match.base };
  }
  return null;
}

function decide(a) {
  const { s, all } = aggregate(a);
  const reasons = [];
  const warnings = [];
  const fabric = a.fabric;
  const toml = a.toml;
  const mf = a.manifest || {};
  const fsrc = fabric ? (fabric._file || 'fabric.mod.json') : 'fabric.mod.json';
  const fname = fabric && fabric._quilt ? 'Quilt Loader' : 'Fabric Loader';
  const fabricEnv = fabric ? (fabric.environment || '*') : null;

  const fmlMarker = !!(a.fmlLibrary ? false : (mf['FMLCorePlugin'] || mf['TweakClass'] || /FML/i.test(mf['FMLModType'] || '')));
  const isLegacy = !toml && !fabric && (!!a.mcmod || !!a.legacyFml || fmlMarker);

  const clientMixinEnvs = a.mixins.filter((m) => m.environment === 'client');
  const serverMixinEnvs = a.mixins.filter((m) => m.environment === 'server');
  const mixinClientEntries = a.mixins.reduce((n, m) => n + m.client, 0);
  const mixinServerEntries = a.mixins.reduce((n, m) => n + m.server, 0);
  const mixinCommonEntries = a.mixins.reduce((n, m) => n + (m.common || 0), 0);
  // один-единственный миксин в client/server-секции не решает сторону всего мода;
  // нужно минимум два или явный environment="client"/"server" у конфига.
  const clientMixinStrong = clientMixinEnvs.length > 0 || mixinClientEntries >= 2;
  const serverMixinStrong = serverMixinEnvs.length > 0 || mixinServerEntries >= 2;

  // повреждённые/неполные метаданные — всегда предупреждение, даже если мод распознан по другому файлу
  if (a.brokenMeta && a.brokenMeta.length) {
    warnings.push('повреждённые/неполные метаданные: ' + a.brokenMeta.map((b) => b.file + ' (' + b.why + ')').join('; '));
  }

  // несколько семейств загрузчиков в одном jar — всегда предупреждение
  // (TweakClass/MixinConfigs/FMLCorePlugin у одного legacy-Forge мода — это одно семейство, не конфликт)
  const loaderParts = [];
  const loaderFamilies = [];
  if (fabric) { loaderFamilies.push('Fabric/Quilt'); loaderParts.push(fsrc); }
  const forgeParts = [];
  if (toml) forgeParts.push(toml.file || 'mods.toml');
  if (a.mcmod) forgeParts.push('mcmod.info');
  if (mf['FMLCorePlugin']) forgeParts.push('манифест FMLCorePlugin');
  if (mf['TweakClass']) forgeParts.push('манифест TweakClass');
  if (a.legacyFml) forgeParts.push('FML-ссылки в классах');
  if (forgeParts.length) { loaderFamilies.push('Forge'); loaderParts.push(...forgeParts); }
  const multiLoaders = loaderFamilies.length > 1;
  const strongSecond = !!(fabric && (toml || a.mcmod || mf['FMLCorePlugin']));
  if (multiLoaders) {
    warnings.push('обнаружены метаданные нескольких загрузчиков/частей (' + loaderParts.join(', ') + '): сторона определена по ' +
      (fabric ? fsrc : (toml ? (toml.file || 'mods.toml') : 'mcmod.info/классам')) + ' — проверьте, для какого загрузчика предназначен jar');
  }

  // конфликт environment внешнего jar и вложенных Fabric/Quilt-модулей
  if (fabric) {
    for (const n of all.slice(1)) {
      if (!n.fabric) continue;
      const ne = n.fabric.environment || '*';
      if ((fabricEnv === 'client' && ne === 'server') || (fabricEnv === 'server' && ne === 'client')) {
        warnings.push('конфликт метаданных: внешний jar environment="' + fabricEnv + '", вложенный ' +
          String(n.label || '').split('!').pop() + ' environment="' + ne + '" — вложенный модуль не учитывается в стороне внешнего jar');
      }
    }
  }

  const refServerEvidence = s.serverRefs > 0;
  const clientMixinEvidence = clientMixinStrong;
  const serverMixinEvidence = serverMixinStrong;

  // не мод
  if (!fabric && !toml && !isLegacy) {
    if (a.hasPluginYml) {
      return {
        verdict: 'PLUGIN', confidence: 'high',
        reasons: ['Найден plugin.yml/paper-plugin.yml — это серверный плагин Spigot/Paper, а не мод Forge/Fabric/NeoForge (кладётся в plugins/, клиенту не нужен)'],
        warnings, stats: s,
      };
    }
    if (a.manifest && (a.manifest['Premain-Class'] || a.manifest['Agent-Class'])) {
      return {
        verdict: 'NOT_MOD', confidence: 'high',
        reasons: ['Нет метаданных мода, но есть Premain-Class/Agent-Class — это Java-агент (запускается на стороне клиента/лаунчера через -javaagent)'],
        warnings, stats: s,
      };
    }
    if (a.brokenMeta && a.brokenMeta.length) {
      return {
        verdict: 'NOT_MOD', confidence: 'medium',
        reasons: ['Некорректные/неполные метаданные мода: ' + a.brokenMeta.map((b) => b.file + ' — ' + b.why).join('; ') + '; jar не распознан как валидный мод'],
        warnings, stats: s,
      };
    }
    return { verdict: 'NOT_MOD', confidence: 'high', reasons: ['Нет метаданных мода (fabric.mod.json / mods.toml / mcmod.info / FML-манифеста)'], warnings, stats: s };
  }

  // ── 1. Явные маркеры клиент-онли ──
  const distClient = s.modDistClient.length > 0;
  if (fabricEnv === 'client') {
    if (multiLoaders && strongSecond && refServerEvidence) {
      reasons.push('конфликт между загрузчиками: ' + fsrc + ' environment="client", но в jar также есть ' +
        [toml ? (toml.file || 'mods.toml') : null, a.mcmod ? 'mcmod.info' : null, mf['FMLCorePlugin'] ? 'FMLCorePlugin' : null].filter(Boolean).join(', ') +
        ' и серверный код (server-ref ' + s.serverRefs + ') — для второго загрузчика мод может работать на сервере');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    reasons.push(fsrc + ': environment = "client" — ' + fname + ' не загрузит мод на выделенном сервере');
    return { verdict: 'CLIENT_ONLY', confidence: multiLoaders ? 'medium' : 'high', reasons, warnings, stats: s };
  }
  if (distClient) {
    const cls = s.modDistClient.map((c) => c.slice(c.lastIndexOf('/') + 1).replace(/\.class$/, ''));
    reasons.push('@Mod(dist = Dist.CLIENT) в классе ' + cls.slice(0, 3).join(', ') + ' — NeoForge не грузит мод на dedicated-сервере');
    return { verdict: 'CLIENT_ONLY', confidence: 'high', reasons, warnings, stats: s };
  }
  if (fabricEnv === 'server') {
    if (multiLoaders && strongSecond && s.clientRefs > 0) {
      reasons.push('конфликт между загрузчиками: ' + fsrc + ' environment="server", но в jar также есть ' +
        [toml ? (toml.file || 'mods.toml') : null, a.mcmod ? 'mcmod.info' : null, mf['FMLCorePlugin'] ? 'FMLCorePlugin' : null].filter(Boolean).join(', ') +
        ' и клиентский код (client-ref ' + s.clientRefs + ') — для второго загрузчика мод может работать на клиенте');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    reasons.push(fsrc + ': environment = "server"');
    return { verdict: 'SERVER_ONLY', confidence: multiLoaders ? 'medium' : 'high', reasons, warnings, stats: s };
  }

  // ── 2. Fabric environment = "*" ──
  if (fabric && fabricEnv !== 'client' && fabricEnv !== 'server') {
    const ep = fabric.entrypoints && typeof fabric.entrypoints === 'object' ? fabric.entrypoints : {};
    const cnt = (k) => (Array.isArray(ep[k]) ? ep[k].length : 0);
    const isQuilt = !!fabric._quilt;
    const keys = Object.keys(ep).filter((k) => Array.isArray(ep[k]) && ep[k].length > 0);
    // Quilt Loader: init → общая точка входа (как main), client_init → client, server_init → server, pre_launch → preLaunch
    const mainEps = cnt('main') + (isQuilt ? cnt('init') : 0);
    const serverEps = cnt('server') + (isQuilt ? cnt('server_init') : 0);
    const clientEps = cnt('client') + (isQuilt ? cnt('client_init') : 0);
    const prelaunchEps = cnt('preLaunch') + (isQuilt ? cnt('pre_launch') : 0);
    reasons.push(fsrc + ': environment = "' + (fabric.environment || '*') + '"');
    if (keys.length) reasons.push('entrypoints: ' + keys.map((k) => k + '=' + cnt(k)).join(', '));

    const nestedFabric = all.slice(1).filter((x) => x.fabric);
    const nestedClient = nestedFabric.filter((x) => (x.fabric.environment || '*') === 'client').length;
    const nestedServer = nestedFabric.filter((x) => (x.fabric.environment || '*') === 'server').length;
    if (nestedFabric.length) {
      reasons.push('вложенных Fabric-модулей: ' + nestedFabric.length + (nestedClient ? ', из них client-only: ' + nestedClient : '') +
        (nestedServer ? ', server-only: ' + nestedServer : '') + ' (их классы не входят в статистику сторон внешнего jar)');
    }

    // Jar-обёртка (Fabric API, fabric-language-kotlin и т.п.): у внешнего jar нет
    // собственных entrypoints, ссылок на классы MC и миксинов, только вложенные
    // Fabric-модули. Сторону определяют сами модули: загрузчик грузит на
    // dedicated-сервере все, чей environment не "client". Иначе обёртка
    // оставалась UNCERTAIN и пропадала при отборе модов для сервера.
    if (nestedFabric.length > 0 && keys.length === 0
      && s.clientRefs === 0 && s.serverRefs === 0
      && s.dynClientRefs === 0 && s.dynServerRefs === 0
      && mixinClientEntries + mixinServerEntries + mixinCommonEntries === 0) {
      const nestedServerCapable = nestedFabric.filter((x) => {
        const env = x.fabric.environment || '*';
        return env === '*' || env === 'server';
      }).length;
      if (nestedServerCapable > 0) {
        reasons.push('jar-обёртка без собственных entrypoints, ссылок на MC и миксинов: ' + nestedServerCapable + ' из ' + nestedFabric.length +
          ' вложенных Fabric-модулей загружаются и на dedicated-сервере');
        return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
      }
      reasons.push('jar-обёртка без собственных entrypoints, ссылок на MC и миксинов: все ' + nestedFabric.length +
        ' вложенных Fabric-модулей client-only — на dedicated-сервере мод не загружается');
      return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }

    const serverStaticRefs = Math.max(0, s.serverRefs - s.dynServerRefs);
    const clientStaticRefs = Math.max(0, s.clientRefs - s.dynClientRefs);
    const serverEvidence = refServerEvidence || serverMixinEvidence || serverEps > 0;
    const clientEvidence = s.clientRefs > 0 || clientMixinEvidence || clientEps > 0;

    if (refServerEvidence) reasons.push('есть ссылки на серверные классы (' + s.serverRefs + ' классов' +
      (s.dynServerRefs ? ', из них через reflection: ' + s.dynServerRefs : '') + ')');
    if (s.clientRefs) reasons.push('client-ref: ' + s.clientRefs + ' классов' +
      (s.dynClientRefs ? ', из них через reflection: ' + s.dynClientRefs : ''));
    if (serverMixinEvidence) reasons.push('серверные миксины: ' + (mixinServerEntries + serverMixinEnvs.length) + ' (секции server / environment=server)');
    if (clientMixinEvidence) reasons.push('клиентские миксины: ' + (mixinClientEntries + clientMixinEnvs.length) + ' (секция client / environment=client)');

    // общая (main/init/server) точка входа: загрузчик вызывает её в том числе на dedicated-сервере
    if (mainEps > 0 || serverEps > 0) {
      if (clientEvidence || nestedClient > 0) {
        if (!clientEvidence && nestedClient > 0) reasons.push('собственный общий entrypoint есть, но клиентские признаки только у вложенного модуля — уверенность снижена');
        reasons.push('общая/серверная точка входа есть, но также есть клиентские признаки — загружается на обеих сторонах, серверная логика не подтверждена');
        return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
      }
      reasons.push('общая/серверная точка входа (main/init/server) — загрузчик вызывает её и на dedicated-сервере');
      return { verdict: 'BOTH', confidence: 'high', reasons, warnings, stats: s };
    }

    if (clientEps > 0) {
      if (!serverEvidence) {
        reasons.push('entrypoint только client (' + clientEps + '), серверных ссылок/entrypoint/миксинов нет — фактически клиентский мод, хотя environment = "*"');
        return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
      }
      reasons.push('client entrypoint + серверные признаки — мод работает на обеих сторонах');
      return { verdict: 'BOTH', confidence: serverStaticRefs > 0 ? 'high' : 'medium', reasons, warnings, stats: s };
    }

    if (refServerEvidence) {
      if (clientEvidence) {
        reasons.push('есть и серверные ссылки, и клиентские признаки — мод работает на обеих сторонах');
        const conf = serverStaticRefs > 0 && (clientStaticRefs > 0 || clientMixinEvidence) ? 'high' : 'medium';
        return { verdict: 'BOTH', confidence: conf, reasons, warnings, stats: s };
      }
      reasons.push('есть серверный код, клиентских entrypoint/ссылок/миксинов нет — мод работает на сервере и без клиента');
      return { verdict: 'SERVER_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }

    if (prelaunchEps > 0) {
      reasons.push('entrypoint preLaunch выполняется на обеих сторонах (и клиент, и dedicated-сервер)');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }

    if (serverMixinEvidence && clientMixinEvidence) {
      reasons.push('есть и клиентские, и серверные миксины — мод работает на обеих сторонах');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (serverMixinEvidence) {
      reasons.push('серверные миксины без клиентских признаков — загружается на обеих сторонах, но клиенту функционально не нужен');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (clientMixinEvidence) {
      reasons.push('клиентские миксины (' + (mixinClientEntries + clientMixinEnvs.length) + '), серверных entrypoint/ссылок/миксинов нет — клиентский мод, хотя environment = "*"');
      return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (clientEvidence) {
      reasons.push('есть только клиентские ссылки на классы (' + s.clientRefs + '), entrypoint/миксинов нет — вероятно, клиентский мод, хотя environment = "*"');
      return { verdict: 'CLIENT_ONLY', confidence: 'low', reasons, warnings, stats: s };
    }
    if (mixinCommonEntries > 0) {
      reasons.push('общие миксины (' + mixinCommonEntries + ' в секции mixins) применяются на обеих сторонах');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (s.totalClasses === 0 && nestedFabric.length === 0) {
      reasons.push('классов нет — это пустой/мета-jar');
      return { verdict: 'UNCERTAIN', confidence: 'low', reasons, warnings, stats: s };
    }
    const anyMixinEntries = mixinClientEntries + mixinServerEntries + mixinCommonEntries + clientMixinEnvs.length + serverMixinEnvs.length > 0;
    if (nestedFabric.length === 0 && s.totalClasses > 0 && !anyMixinEntries) {
      // Это не вывод «по отсутствию»: environment="*" прямо означает, что загрузчик
      // загрузит мод и на клиенте, и на dedicated-сервере. Но серверная логика не подтверждена.
      reasons.push('environment = "*": загрузчик загрузит мод на обеих сторонах; entrypoints, ссылок на классы MC и миксинов нет — серверная логика не подтверждена, уверенность средняя');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    reasons.push('нет ни entrypoints, ни ссылок на классы MC, ни миксинов — сторону определить нельзя' +
      (nestedClient > 0 ? '; клиентские признаки есть только у вложенных модулей' : ''));
    return { verdict: 'UNCERTAIN', confidence: 'low', reasons, warnings, stats: s };
  }

  // ── 3. Forge / NeoForge (toml) ──
  if (toml) {
    reasons.push((toml.kind === 'NeoForge' ? 'META-INF/neoforge.mods.toml' : 'META-INF/mods.toml') + ' (modId: ' + [...new Set(toml.modIds)].join(', ') + ')');
    if (toml.displayTest) reasons.push('displayTest = ' + toml.displayTest);
    if (a.manifest && a.manifest['FMLModType']) reasons.push('манифест: FMLModType = ' + a.manifest['FMLModType']);

    const serverStrong = s.dedicatedRefs > 0 || s.serverLevelPlayerRefs > 0 || s.legacyServerRefs > 0 ||
      s.serverRefs > s.mcServerRefs || (s.serverRefs > 0 && s.dynServerRefs > 0);
    const serverEvidence = s.serverRefs > 0 || serverMixinEvidence;
    const clientEvidence = s.clientRefs > 0 || s.sideOnly > 0 || s.proxiesClient.length > 0 || s.eventBusClient.length > 0 || clientMixinEvidence;

    if (serverEvidence && clientEvidence) {
      if (serverStrong) {
        if (s.clientRefs) reasons.push('client-ref: ' + s.clientRefs + ' классов');
        if (s.serverRefs) reasons.push('server-ref: ' + s.serverRefs + ' классов');
        if (s.serverLevelPlayerRefs) reasons.push('ServerLevel/ServerPlayer: ' + s.serverLevelPlayerRefs + ' классов');
        if (s.dedicatedRefs) reasons.push('DedicatedServer: ' + s.dedicatedRefs + ' классов');
        if (s.sideOnly) reasons.push('@SideOnly: ' + s.sideOnly + ' классов');
        if (clientMixinEvidence) reasons.push('клиентские миксины: ' + (mixinClientEntries + clientMixinEnvs.length));
        return { verdict: 'BOTH', confidence: 'high', reasons, warnings, stats: s };
      }
      if (s.serverRefs > 0 && s.serverRefs === s.mcServerRefs && !serverMixinEvidence) {
        reasons.push('серверные ссылки слабые (только MinecraftServer: ' + s.mcServerRefs + ' классов — часто это проверка стороны или тип поля), а клиентский код основной' +
          (s.clientRefs ? ' (client-ref ' + s.clientRefs + ')' : '') + ' — мод клиентский');
        return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
      }
      reasons.push('серверные ссылки/миксины + клиентские признаки — мод работает на обеих сторонах');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (serverEvidence && !clientEvidence) {
      if (serverStrong) {
        if (s.serverRefs) reasons.push('server-ref: ' + s.serverRefs + ' классов');
        if (s.dedicatedRefs) reasons.push('DedicatedServer: ' + s.dedicatedRefs + ' классов');
        reasons.push('есть только серверные ссылки/миксины, клиентских классов нет — мод серверный');
        return { verdict: 'SERVER_ONLY', confidence: 'medium', reasons, warnings, stats: s };
      }
      if (serverMixinEvidence) {
        reasons.push('есть только серверные миксины, клиентских классов нет');
        return { verdict: 'SERVER_ONLY', confidence: 'medium', reasons, warnings, stats: s };
      }
      reasons.push('серверные ссылки слабые (только MinecraftServer: ' + s.mcServerRefs + ' классов), клиентских классов нет');
      return { verdict: 'SERVER_ONLY', confidence: 'low', reasons, warnings, stats: s };
    }
    if (!serverEvidence && clientEvidence) {
      reasons.push('серверных ссылок/миксинов нет, есть клиентские — мод клиентский');
      if (s.clientRefs) reasons.push('client-ref: ' + s.clientRefs + ' классов');
      if (s.sideOnly) reasons.push('@SideOnly: ' + s.sideOnly + ' классов');
      if (clientMixinEvidence) reasons.push('клиентские миксины: ' + (mixinClientEntries + clientMixinEnvs.length));
      if (s.eventBusClient.length) reasons.push('@EventBusSubscriber(Dist.CLIENT): ' + s.eventBusClient.length + ' классов');
      return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }
    reasons.push('нет ни клиентских, ни серверных ссылок (возможно, мод только регистрирует данные)');
    return { verdict: 'UNCERTAIN', confidence: 'low', reasons, warnings, stats: s };
  }

  // ── 4. Legacy Forge (1.6.4 / 1.7.10 / 1.12.2) ──
  if (isLegacy) {
    reasons.push('Legacy Forge (' + (a.mcmod ? 'mcmod.info ' + a.mcmod.map((x) => x.modid).join(', ') : 'FML в классах, mcmod.info отсутствует — Forge 1.3–1.4.x') + ')');
    if (a.manifest && a.manifest['FMLCorePlugin']) reasons.push('манифест: FMLCorePlugin = ' + a.manifest['FMLCorePlugin']);
    if (a.manifest && a.manifest['TweakClass']) reasons.push('манифест: TweakClass = ' + a.manifest['TweakClass']);
    warnings.push('старый Forge не хранит сторону мода в метаданных — вывод по коду (эвристика, смотри уверенность)');

    const proxyPair = findProxyPair(s.proxiesClient, s.proxiesCommon);
    if (s.proxiesClient.length || proxyPair) {
      reasons.push('прокси-классы: client=[' + s.proxiesClient.length + '] (например ' + (s.proxiesClient[0] || '-').split('/').pop() + '), common=[' + s.proxiesCommon.length + '] (например ' + (s.proxiesCommon[0] || '-').split('/').pop() + ')');
    }

    if (proxyPair) {
      reasons.push('классический Forge-паттерн прокси: ' + proxyPair.client + ' ↔ ' + proxyPair.common + ' — клиентская часть грузится только на клиенте, логика есть на обеих сторонах (universal-мод)');
      return { verdict: 'BOTH', confidence: 'high', reasons, warnings, stats: s };
    }
    if (s.hasClientHandler && s.hasServerHandler) {
      reasons.push('есть и ClientHandler, и ServerHandler (universal-паттерн): GUI/рецепты на клиенте, серверный обработчик — helper (вывод по именам классов, поэтому не выше medium)');
      return { verdict: 'CLIENT_SAFE', confidence: 'medium', reasons, warnings, stats: s };
    }

    if (s.dedicatedRefs > 0 && s.clientRefs > 0) {
      reasons.push('есть код для выделенного сервера (DedicatedServer: ' + s.dedicatedRefs + ' классов' +
        (s.dynServerRefs ? ', в т.ч. через reflection' : '') + ') и клиентские классы (client-ref: ' + s.clientRefs + ') — universal-мод с серверной частью');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }

    if (clientMixinStrong && serverMixinStrong) {
      reasons.push('есть и клиентские, и серверные миксины (client: ' + mixinClientEntries + ', server: ' + mixinServerEntries + ') — мод работает на обеих сторонах');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (clientMixinStrong && !serverMixinStrong && s.serverRefs === 0) {
      reasons.push('клиентские миксины (' + (mixinClientEntries + clientMixinEnvs.length) + '), серверных ссылок/миксинов нет — мод клиентский');
      return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (serverMixinStrong && !clientMixinStrong && s.clientRefs === 0) {
      reasons.push('серверные миксины (' + (mixinServerEntries + serverMixinEnvs.length) + '), клиентских ссылок/миксинов нет — мод серверный');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }

    const contentEvidence = s.tileEntityRefs > 5 || s.legacyServerRefs > 0 && s.clientRefs === 0;
    if (contentEvidence) {
      if (s.tileEntityRefs) reasons.push('TileEntity/BlockEntity: ' + s.tileEntityRefs + ' классов — блоки/машины существуют на сервере');
      if (s.legacyServerRefs) reasons.push('WorldServer/EntityPlayerMP/NetHandlerPlayServer: ' + s.legacyServerRefs + ' классов');
      if (s.clientRefs) reasons.push('client-ref: ' + s.clientRefs + ' классов (GUI/рендер)');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }

    // MinecraftServer часто упоминается только ради проверки стороны (getSide/FMLCommonHandler),
    // без dedicated/ServerLevel/WorldServer/TileEntity — это ещё не серверная логика.
    const serverOnlyMc = s.serverRefs > 0 && s.serverRefs === s.mcServerRefs && s.mcServerRefs <= 2 && s.dedicatedRefs === 0 && s.serverLevelPlayerRefs === 0 && s.legacyServerRefs === 0;
    if (s.sideCheck > 0 && s.proxiesClient.length === 0 && (s.serverRefs === 0 || (s.clientRefs > 0 && serverOnlyMc))) {
      reasons.push('код проверяет сторону (getSide()/FMLCommonHandler, ' + s.sideCheck + ' классов)' + (s.serverRefs ? '; серверные ссылки — только MinecraftServer для проверки стороны' : '') + ' — клиентские обработчики регистрируются условно');
      return { verdict: 'CLIENT_SAFE', confidence: 'medium', reasons, warnings, stats: s };
    }

    if (serverOnlyMc && s.clientRefs > 0) {
      reasons.push('серверные ссылки — только на MinecraftServer (' + s.mcServerRefs + ' классов) без DedicatedServer/ServerLevel/WorldServer; это слабый признак (тип поля или проверка), а не серверная логика');
      return { verdict: 'CLIENT_ONLY', confidence: 'low', reasons, warnings, stats: s };
    }

    if (s.clientRefs > 0 && s.serverRefs === 0) {
      reasons.push('ссылки только на клиентские классы (client-ref: ' + s.clientRefs + '), серверных нет');
      if (s.sideOnly) reasons.push('@SideOnly: ' + s.sideOnly + ' классов');
      return { verdict: 'CLIENT_ONLY', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (s.clientRefs > 0 && s.serverRefs > 0) {
      if (s.clientRefs >= s.serverRefs * 3) {
        if (s.serverRefs >= 20 || s.legacyServerRefs >= 20) {
          reasons.push('клиентских классов больше (client-ref ' + s.clientRefs + '), но серверная часть заметная (server-ref ' + s.serverRefs + ', WorldServer/EntityPlayerMP: ' + s.legacyServerRefs + ') — universal-мод, на сервере работает как опциональный компаньон');
          return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
        }
        reasons.push('клиентских классов сильно больше, чем серверных (client-ref ' + s.clientRefs + ' против server-ref ' + s.serverRefs + '), прокси/TileEntity нет — похоже на клиентский мод');
        if (s.sideOnly) reasons.push('@SideOnly: ' + s.sideOnly + ' классов');
        return { verdict: 'CLIENT_ONLY', confidence: 'low', reasons, warnings, stats: s };
      }
      reasons.push('есть и клиентские, и серверные ссылки (client-ref ' + s.clientRefs + ', server-ref ' + s.serverRefs + ')');
      return { verdict: 'BOTH', confidence: 'low', reasons, warnings, stats: s };
    }
    if (s.clientRefs === 0 && s.serverRefs > 0) {
      reasons.push('серверные ссылки есть (server-ref ' + s.serverRefs + '), клиентских классов не найдено');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    if (s.clientRefs === 0 && s.serverRefs === 0 && s.softClientRefs > 0 && s.softServerRefs > 0) {
      reasons.push('прямых ссылок на net/minecraft/* нет (coremod/ASM или старый маппинг), но в коде есть и клиентские, и серверные цели (client: ' + s.softClientRefs + ' классов, server: ' + s.softServerRefs + ' классов) — универсальный мод/патчер');
      return { verdict: 'BOTH', confidence: 'medium', reasons, warnings, stats: s };
    }
    reasons.push('нет явных клиентских/серверных ссылок (классы могут быть обфусцированы или мод маленький)');
    if (s.sideOnly) reasons.push('@SideOnly: ' + s.sideOnly + ' классов');
    return { verdict: 'UNCERTAIN', confidence: 'low', reasons, warnings, stats: s };
  }

  return { verdict: 'UNCERTAIN', confidence: 'low', reasons, warnings, stats: s };
}
