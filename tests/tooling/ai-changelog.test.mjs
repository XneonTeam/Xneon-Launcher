import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dir, '../..')
const ai = () => import('../../scripts/ai-changelog.ts')
const notes = () => import('../../scripts/release-notes.ts')
const read = file => fs.readFile(path.join(root, file), 'utf8')

const context = {
  version: '1.0.9',
  channel: 'stable',
  previousVersion: '1.0.8',
  range: 'v1.0.8..HEAD',
  commits: [
    { hash: 'abc1234', subject: 'feat(servers): удалённое управление по коду-приглашению', body: 'Друг видит консоль и файлы.' },
    { hash: 'def5678', subject: 'fix(launch): не перебивать -Xmx чужими аргументами', body: '' },
  ],
  diffStat: ' 42 files changed, 1200 insertions(+), 300 deletions(-)',
  worktree: null,
  previousChangelog: '## ✨ Что нового\n\n- 🧩 **MCP-серверы** — подключение внешних серверов.\n',
}

const response = content => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify({
    model: 'fixture-model',
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  }),
})

async function withServer(handler, run) {
  const server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    return await run(server.address().port)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('конфиг AI-changelog берётся из env, ключ не обязателен для остальных настроек', async () => {
  const { aiChangelogConfig, resolveBaseUrl, chatCompletionsUrl } = await ai()

  assert.equal(aiChangelogConfig({}), null, 'без ключа генерация выключена')
  assert.equal(aiChangelogConfig({ XNLC_AI_CHANGELOG_API_KEY: '  ' }), null)
  assert.equal(aiChangelogConfig({ XNLC_AI_CHANGELOG_API_KEY: 'key', XNLC_AI_CHANGELOG_DISABLE: '1' }), null)

  const config = aiChangelogConfig({ XNLC_AI_CHANGELOG_API_KEY: 'key' })
  assert.equal(config.apiKey, 'key')
  assert.equal(config.baseUrl, 'https://relay.fast/v1')
  assert.equal(config.model, 'deepseek-v4.1-flash-1017')
  assert.equal(config.retries, 2)
  assert.equal(config.maxTokens, 32_000)
  assert.ok(config.timeoutMs > 0)

  const custom = aiChangelogConfig({
    XNLC_AI_CHANGELOG_API_KEY: 'key',
    XNLC_AI_CHANGELOG_BASE_URL: 'https://example.test/v1/',
    XNLC_AI_CHANGELOG_MODEL: 'other-model',
    XNLC_AI_CHANGELOG_RETRIES: '0',
  })
  assert.equal(custom.baseUrl, 'https://example.test/v1')
  assert.equal(custom.model, 'other-model')
  assert.equal(custom.retries, 0)

  // Ключ уходит только на HTTPS-origin; HTTP допустим лишь для локальной заглушки.
  assert.throws(() => resolveBaseUrl('http://relay.fast/v1'), /HTTPS/)
  assert.equal(resolveBaseUrl('http://127.0.0.1:8787/v1'), 'http://127.0.0.1:8787/v1')
  assert.throws(() => resolveBaseUrl('https://relay.fast/v1?x=1'), /query/)
  assert.equal(chatCompletionsUrl('https://relay.fast/v1'), 'https://relay.fast/v1/chat/completions')
  assert.equal(chatCompletionsUrl('https://relay.fast/v1/chat/completions'), 'https://relay.fast/v1/chat/completions')
})

test('промпт передаёт коммиты и образец стиля, но не секрет', async () => {
  const { buildPrompt, CHANGELOG_SECTIONS } = await ai()
  const { system, user } = buildPrompt(context)

  assert.match(system, /Xneon Launcher/)
  assert.match(system, /Не придумывай/)
  for (const section of CHANGELOG_SECTIONS) assert.ok(system.includes(section), section)
  assert.match(user, /v1\.0\.8\.\.HEAD/)
  assert.match(user, /удалённое управление по коду-приглашению/)
  assert.match(user, /fix\(launch\)/)
  assert.match(user, /MCP-серверы/, 'предыдущий changelog идёт как образец')
  assert.match(user, /42 files changed/)
  // Префикс ключа собираем из частей: в исходнике нет строки, похожей на ключ.
  const keyPrefix = ['s', 'k-'].join('')
  assert.ok(!new RegExp(`Bearer|authorization|${keyPrefix}`, 'i').test(`${system}${user}`), 'промпт не содержит ни ключа, ни заголовка авторизации')
})

test('sanitizeChangelog убирает обёртки модели и посторонние заголовки', async () => {
  const { sanitizeChangelog } = await ai()

  const cleaned = sanitizeChangelog([
    'Вот changelog:',
    '```markdown',
    '# Xneon Launcher 1.0.9',
    '## ✨ Что нового',
    '- 🧩 **MCP** — подключение серверов.',
    '### Подробности',
    '## 🎨 Интерфейс',
    '- 🖼 **Темы** — обновлённые карточки.',
    '## 🐛 Исправления',
    '- 🔧 **Память** — аргументы -Xmx больше не перебиваются.',
    '## Неизвестный раздел',
    '- лишнее',
    '```',
  ].join('\n'))

  assert.match(cleaned, /^## ✨ Что нового/)
  assert.match(cleaned, /## 🐛 Исправления/)
  // Порядок разделов задаёт код, даже если модель выдала их вперемешку.
  assert.ok(cleaned.indexOf('## 🐛 Исправления') < cleaned.indexOf('## 🎨 Интерфейс'))
  assert.ok(!cleaned.includes('```'))
  assert.ok(!cleaned.includes('Неизвестный раздел'))
  assert.ok(!cleaned.includes('### Подробности'))
  assert.ok(!cleaned.includes('# Xneon Launcher'))

  assert.throws(() => sanitizeChangelog('```\n```'), /пустой/)
  assert.throws(() => sanitizeChangelog('## ✨ Что нового\n\nбез пунктов'), /пустой/)
})

test('redactSecrets вычищает ключ и похожие строки из сообщений об ошибке', async () => {
  const { redactSecrets } = await ai()
  // Фиктивные значения собираются из частей: настоящего ключа и строк, похожих на него, в тестах нет.
  const key = ['s', 'k-test-redaction-fixture-0123456789abcdef'].join('')
  const shortKey = ['s', 'k-abcdefghijklmnop'].join('')
  assert.ok(!redactSecrets(`Bearer ${key}`, key).includes(key))
  assert.equal(redactSecrets(`Authorization: ${key}`, key), 'Authorization: [redacted]')
  assert.ok(!redactSecrets(`chave ${shortKey}`).includes(shortKey))
  assert.equal(redactSecrets('обычный текст'), 'обычный текст')
})

test('generateChangelog отправляет запрос на chat/completions и не кладёт ключ в тело', async () => {
  const { generateChangelog } = await ai()
  const seen = []
  let body = ''
  const apiKey = 'test-key-1234567890'

  await withServer((request, reply) => {
    seen.push({ url: request.url, authorization: request.headers.authorization })
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      reply.writeHead(200, { 'content-type': 'application/json' })
      reply.end(JSON.stringify({
        model: 'fixture-model',
        choices: [{ message: { content: '```markdown\n## ✨ Что нового\n- 🧩 **MCP** — серверы.\n```' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }))
    })
  }, async port => {
    const result = await generateChangelog(context, {
      apiKey,
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'deepseek-v4.1-flash-1017',
      timeoutMs: 5_000,
      retries: 0,
      temperature: 0.3,
      maxTokens: 1_000,
    })
    assert.equal(result.markdown, '## ✨ Что нового\n\n- 🧩 **MCP** — серверы.\n')
    assert.equal(result.usage.prompt_tokens, 10)
    assert.equal(result.attempts, 1)
  })

  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, '/v1/chat/completions')
  assert.equal(seen[0].authorization, `Bearer ${apiKey}`)
  assert.ok(!body.includes(apiKey), 'ключ идёт только в заголовке Authorization')
  const payload = JSON.parse(body)
  assert.equal(payload.model, 'deepseek-v4.1-flash-1017')
  assert.equal(payload.messages[0].role, 'system')
  assert.match(payload.messages[1].content, /удалённое управление/)
})

test('generateChangelog повторяет временный сбой и сдаётся на явной ошибке', async () => {
  const { generateChangelog } = await ai()
  const config = { apiKey: 'test-key-1234567890', baseUrl: 'https://relay.test/v1', model: 'm', timeoutMs: 1000, retries: 1, temperature: 0.3, maxTokens: 1_000 }
  let calls = 0

  const retried = await generateChangelog(context, config, {
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) return { ok: false, status: 503, text: async () => 'busy' }
      return response('## ✨ Что нового\n- 🧩 **MCP** — серверы.')
    },
    sleep: async () => {},
  })
  assert.equal(calls, 2)
  assert.equal(retried.attempts, 2)

  calls = 0
  await assert.rejects(generateChangelog(context, { ...config, retries: 3 }, {
    fetchImpl: async () => {
      calls += 1
      return { ok: false, status: 400, text: async () => `bad key ${config.apiKey}` }
    },
    sleep: async () => {},
  }), /400/)
  assert.equal(calls, 1, 'явная ошибка клиента не повторяется')

  await assert.rejects(generateChangelog(context, { ...config, retries: 0 }, {
    fetchImpl: async () => response('нет разделов'),
  }), /пустой/)
})

test('незакоммиченные правки попадают в контекст отдельным блоком промпта', async () => {
  const { buildPrompt, collectWorktree } = await ai()
  const git = args => {
    if (args[0] === 'status') return ' M scripts/release-notes.ts\n?? .github/workflows/changelog.yml\n'
    if (args.includes('--cached')) return ' 1 file changed, 10 insertions(+)'
    return ' 2 files changed, 30 insertions(+), 4 deletions(-)'
  }
  const worktree = collectWorktree(git)
  assert.deepEqual(worktree.files, ['scripts/release-notes.ts', '.github/workflows/changelog.yml'])
  assert.match(worktree.summary, /changelog\.yml/)
  assert.match(worktree.diffStat, /30 insertions/)

  const { user } = buildPrompt({ ...context, worktree })
  assert.match(user, /Незакоммиченные изменения \(часть этого же релиза\)/)
  assert.match(user, /changelog\.yml/)

  assert.equal(collectWorktree(() => '  \n'), null, 'чистое дерево не добавляет блок')
  assert.ok(!buildPrompt(context).user.includes('Незакоммиченные'), 'без правок блок не появляется')
})

test('тело релиза: загрузки и служебные файлы детерминированы, разделы приходят от модели', async () => {
  const { releaseNotes, releaseNotesWithChangelog } = await notes()
  const repository = 'XneonTeam/Xneon-Launcher'
  const changelog = '## ✨ Что нового\n\n- 🧩 **MCP** — подключение серверов.\n'

  const fallback = releaseNotes('1.0.9', ['feat: Новая возможность', 'fix: Исправление'], repository)
  assert.ok(fallback.startsWith('## Downloads'))
  assert.match(fallback, /## ✨ Что нового[\s\S]*## 🐛 Исправления/)
  assert.ok(fallback.indexOf('<details>') > fallback.indexOf('## 🐛 Исправления'))

  const body = releaseNotesWithChangelog('1.0.9', changelog, repository)
  assert.ok(body.startsWith('## Downloads'))
  assert.ok(body.includes(changelog.trim()))
  assert.equal((body.match(/## ✨ Что нового/g) ?? []).length, 1, 'разделы модели не дублируются списком коммитов')
  assert.ok(body.indexOf('## ✨ Что нового') < body.indexOf('<details>'))
  assert.match(body, /SHA256SUMS\.txt/)
  assert.match(body, /releases\/download\/v1\.0\.9\//)
})

test('встроенный генератор раскладывает conventional commits по разделам и пропускает служебное', async () => {
  const { deterministicChangelog } = await ai()
  const markdown = deterministicChangelog([
    'feat(servers): удалённое управление',
    'fix(launch): не перебивать -Xmx',
    'perf: кэш скинов',
    'refactor(ui): общий DeleteButton',
    'style: отступы',
    'revert: откат эксперимента',
    'docs: readme',
    'test: покрытие',
    'chore: зависимости',
    'ci: workflow',
    'feat(servers): удалённое управление',
  ])

  assert.match(markdown, /## ✨ Что нового\n\n- Удалённое управление/)
  assert.match(markdown, /## 🐛 Исправления\n\n- Не перебивать -Xmx/)
  assert.match(markdown, /## ⚡ Производительность\n\n- Кэш скинов/)
  assert.match(markdown, /## ⚙️ Улучшения\n\n- Общий DeleteButton/)
  assert.match(markdown, /## 🎨 Интерфейс\n\n- Отступы/)
  assert.match(markdown, /## 🗑️ Удалено или заменено\n\n- Откат эксперимента/)
  assert.ok(!markdown.includes('readme') && !markdown.includes('покрытие') && !markdown.includes('зависимости') && !markdown.includes('workflow'), 'служебные коммиты не попадают')
  assert.equal((markdown.match(/Удалённое управление/g) ?? []).length, 1, 'повторы схлопываются')

  assert.equal(deterministicChangelog([]), '## ⚙️ Улучшения\n\n- Нет изменений в этой категории.\n')
  assert.match(deterministicChangelog(['chore: только служебное']), /## ⚙️ Улучшения\n\n- Только служебное/, 'если нечего показать, коммиты не теряются')
})

test('git-контекст релиза читает коммиты и терпит отсутствие предыдущего тега', async () => {
  const { collectCommits, collectChangelogContext, gitRunner, parseLog, parseNameOnly, pathHint, previousReleaseTag } = await ai()

  assert.deepEqual(parseLog('a1\x1ffeat: Один\x1fТело\x1e\nb2\x1ffix: Два\x1f\x1e'), [
    { hash: 'a1', subject: 'feat: Один', body: 'Тело', paths: [] },
    { hash: 'b2', subject: 'fix: Два', body: '', paths: [] },
  ])
  assert.equal(previousReleaseTag(() => { throw new Error('no tags') }), null)

  // Стабильный релиз сравнивается с прошлым стабильным: иначе диапазон обрезался бы до беты.
  const describeArgs = []
  previousReleaseTag(args => { describeArgs.push(args); return 'v1.0.8\n' }, 'stable')
  assert.ok(describeArgs[0].includes('v*-pre*') && describeArgs[0].includes('v*-beta*'))
  assert.equal(describeArgs[0].at(-1), 'HEAD^')
  previousReleaseTag(args => { describeArgs.push(args); return 'v1.0.9-pre1\n' }, 'canary')
  assert.ok(!describeArgs[1].includes('v*-pre*'), 'canary видит ближайший pre-тег')

  assert.equal(pathHint('components/launcher/share/view.tsx'), 'components/launcher')
  assert.deepEqual([...parseNameOnly('\x00a1\n\ncomponents/launcher/a.tsx\ncomponents/launcher/b.tsx\x00b2\n\npackages/xnlc-parser/x.ts')], [
    ['a1', ['components/launcher']],
    ['b2', ['packages/xnlc-parser']],
  ])

  const commits = collectCommits(gitRunner(root), 'HEAD~2..HEAD')
  assert.ok(commits.length >= 1)
  assert.ok(commits.every(commit => commit.hash && commit.subject))

  // Первый релиз без тегов описывает всю историю и не падает.
  const first = await collectChangelogContext({
    version: '9.9.9',
    cwd: root,
    git: args => {
      if (args[0] === 'describe') throw new Error('no tags')
      return ''
    },
  })
  assert.equal(first.range, 'HEAD')
  assert.equal(first.previousVersion, null)
  assert.equal(first.channel, 'stable')
  assert.ok(first.previousChangelog.length > 0, 'образец стиля берётся из ближайшего CHANGELOG-*.md')
})

test('оба релизных workflow получают ключ модели только в шаге changelog', async () => {
  for (const file of ['release.yml', 'pre-release.yml']) {
    const source = await read(`.github/workflows/${file}`)
    const doc = Bun.YAML.parse(source)
    const steps = doc.jobs.release.steps
    const step = steps.find(item => item.name === 'Generate changelog')
    assert.ok(step, file)
    assert.equal(step.env.XNLC_AI_CHANGELOG_API_KEY, '${{ secrets.XNLC_AI_CHANGELOG_API_KEY }}', file)
    assert.equal(step.env.XNLC_AI_CHANGELOG_BASE_URL, '${{ vars.XNLC_AI_CHANGELOG_BASE_URL }}', file)
    assert.equal(step.env.XNLC_AI_CHANGELOG_MODEL, '${{ vars.XNLC_AI_CHANGELOG_MODEL }}', file)
    assert.match(step.run, /scripts\/release-notes\.ts/, file)
    assert.match(step.run, /--document "CHANGELOG-\$\{version\}\.md" --index CHANGELOG\.md/, `${file} пишет полноценный файл и индекс`)

    // Файл коммитит бот после публикации; сбой push не отменяет подписанный релиз.
    const commit = steps.find(item => item.name === 'Commit changelog to main')
    assert.ok(commit, file)
    assert.equal(commit['continue-on-error'], true, file)
    assert.match(commit.run, /git push --quiet origin HEAD:main/, file)
    assert.match(commit.run, /CHANGELOG-\$\{version\}\.md/, file)
  }

  const preview = Bun.YAML.parse(await read('.github/workflows/changelog.yml'))
  assert.ok(Object.hasOwn(preview.on, 'workflow_dispatch'), 'предпросмотр запускается вручную')
  assert.equal(preview.permissions.contents, 'read')
  const previewSteps = preview.jobs.changelog.steps
  const generate = previewSteps.find(step => step.name === 'Generate release body and changelog file with the AI changelog')
  assert.equal(generate.env.XNLC_AI_CHANGELOG_API_KEY, '${{ secrets.XNLC_AI_CHANGELOG_API_KEY }}')
  assert.match(generate.run, /--document/, 'предпросмотр показывает и файл CHANGELOG-<version>.md')
  const upload = previewSteps.find(step => step.uses === 'actions/upload-artifact@v7')
  assert.ok(upload)
  assert.match(upload.with.path, /CHANGELOG-\*\.md/, 'артефакт содержит оба файла')
})

test('splitIntro вынимает вступление модели и отбрасывает служебные фразы', async () => {
  const { splitIntro } = await ai()

  const intro = 'В этом обновлении лаунчер получил удалённое управление серверами и совместную работу над сборками. Темы теперь могут быть приурочены к событиям, а обновления стали заметно легче.'
  assert.equal(splitIntro(`${intro}\n\n## ✨ Что нового\n\n- 🧩 **MCP** — серверы.\n`), intro)

  assert.equal(
    splitIntro('```markdown\nВ этом обновлении появились задачи на панели задач Windows: последняя сборка запускается сразу из контекстного меню значка. Ещё лаунчер научился подхватывать правки уже выпущенных версий Minecraft.\n```\n## ✨ Что нового\n\n- 🧩 **MCP** — серверы.\n'),
    'В этом обновлении появились задачи на панели задач Windows: последняя сборка запускается сразу из контекстного меню значка. Ещё лаунчер научился подхватывать правки уже выпущенных версий Minecraft.',
    'обёртка модели снимается',
  )

  assert.equal(splitIntro('## ✨ Что нового\n\n- 🧩 **MCP** — серверы.\n'), null, 'без вступления нет')
  assert.equal(splitIntro(`Вот changelog для версии 1.0.9 со всеми изменениями, которые вошли в этот выпуск и будут полезны игрокам.\n\n## ✨ Что нового\n`), null)
  assert.equal(splitIntro('Коротко.\n\n## ✨ Что нового\n'), null, 'слишком короткое вступление')
  assert.equal(
    splitIntro('В обновлении появились новые возможности для игроков. Лаунчер стал быстрее. Темы получили события. Серверы можно передавать друзьям. Агент научился искать в интернете.\n\n## ✨ Что нового\n'),
    null,
    'больше четырёх предложений',
  )
})

test('полный CHANGELOG-<version>.md собирается из шапки, вступления и разделов модели', async () => {
  const { changelogDocument } = await notes()
  const repository = 'XneonTeam/Xneon-Launcher'
  const changelog = '## ✨ Что нового\n\n- 🧩 **MCP** — подключение серверов.\n'
  const intro = 'В этом обновлении лаунчер получил подключение MCP-серверов и новые веб-инструменты агента.'

  const document = changelogDocument('1.0.9', '1.0.8', changelog, repository, intro)
  assert.ok(document.startsWith('# Xneon Launcher 1.0.9\n'), 'заголовок версии')
  assert.ok(document.indexOf(intro) > document.indexOf('# Xneon Launcher'))
  assert.ok(document.indexOf(intro) < document.indexOf('## ✨ Что нового'))
  assert.match(document, /Изменения перечислены относительно версии \*\*1\.0\.8\*\*\./)
  assert.match(document, /releases\/tag\/v1\.0\.9/)
  assert.match(document, /launcher\.xneon\.org/)
  assert.ok(document.includes('---\n\n## ✨ Что нового'))
  assert.match(document, /- 🧩 \*\*MCP\*\* — подключение серверов\./)

  const canary = changelogDocument('1.0.9-pre1', '1.0.8', changelog, repository)
  assert.match(canary, /# Xneon Launcher 1\.0\.9-pre1/)
  assert.match(canary, /предварительная сборка.*beta/)
  assert.match(canary, /releases\/tag\/v1\.0\.9-pre1/)

  const first = changelogDocument('1.0.0', null, changelog, repository)
  assert.ok(!first.includes('Изменения перечислены относительно версии'), 'первый релиз без предыдущей версии')
})

test('updateChangelogIndex ставит запись сверху и не дублирует её при повторе', async () => {
  const { updateChangelogIndex } = await notes()
  const index = '# Changelog\n\nТекущая версия лаунчера — **1.0.8** (см. `package.json`).\n\nИсторические записи о выпусках:\n\n- [1.0.8](CHANGELOG-1.0.8.md)\n- [1.0.7](CHANGELOG-1.0.7.md)\n'

  const stable = updateChangelogIndex(index, '1.0.9')
  assert.match(stable, /Текущая версия лаунчера — \*\*1\.0\.9\*\*/)
  assert.ok(stable.indexOf('- [1.0.9](CHANGELOG-1.0.9.md)') < stable.indexOf('- [1.0.8](CHANGELOG-1.0.8.md)'))
  assert.equal(updateChangelogIndex(stable, '1.0.9'), stable, 'повторный прогон идемпотентен')

  const canary = updateChangelogIndex(index, '1.0.9-pre1')
  assert.match(canary, /- \[1\.0\.9-pre1\]\(CHANGELOG-1\.0\.9-pre1\.md\) — pre-release/)
  assert.match(canary, /Текущая версия лаунчера — \*\*1\.0\.8\*\*/, 'pre-release не меняет текущую версию')
  assert.equal(updateChangelogIndex(canary, '1.0.9-pre1'), canary)

  // Существующая строка той же версии переписывается, а не добавляется второй раз.
  const stale = '# Changelog\n\n- [1.0.9](CHANGELOG-1.0.9.md) — pre-release\n'
  const promoted = updateChangelogIndex(stale, '1.0.9')
  assert.equal(promoted.match(/CHANGELOG-1\.0\.9\.md/g).length, 1)
  assert.ok(!promoted.includes('pre-release'))

  const empty = updateChangelogIndex('# Changelog\n', '1.0.9')
  assert.match(empty, /# Changelog\n\n- \[1\.0\.9\]\(CHANGELOG-1\.0\.9\.md\)/)
})

test('CLI release-notes пишет тело, файл версии и индекс за один прогон', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xnlc-changelog-'))
  const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version
  const bodyPath = path.join(dir, 'release-notes.md')
  const documentPath = path.join(dir, `CHANGELOG-${version}.md`)
  const indexPath = path.join(dir, 'CHANGELOG.md')
  await fs.writeFile(indexPath, '# Changelog\n\nИсторические записи о выпусках:\n\n- [1.0.7](CHANGELOG-1.0.7.md)\n')

  const intro = 'В этом обновлении лаунчер получил задачи на панели задач Windows и стал подхватывать правки уже выпущенных версий Minecraft.'
  const content = [
    intro,
    '',
    '## ✨ Что нового',
    '',
    '- 🪟 **Задачи на панели задач Windows** — последняя сборка запускается сразу из контекстного меню.',
    '',
    '## 🐛 Исправления',
    '',
    '- 🔄 **Уже выпущенные версии** — исправления Mojang доходят без переустановки.',
    '',
  ].join('\n')

  await withServer((request, reply) => {
    request.on('data', () => {})
    request.on('end', () => {
      reply.writeHead(200, { 'content-type': 'application/json' })
      reply.end(JSON.stringify({ model: 'fixture-model', choices: [{ message: { content } }] }))
    })
  }, async port => {
    const child = Bun.spawn(
      ['bun', 'scripts/release-notes.ts', bodyPath, '--document', documentPath, '--index', indexPath],
      {
        cwd: root,
        env: {
          ...process.env,
          XNLC_AI_CHANGELOG_API_KEY: 'test-local-fixture-1234567890',
          XNLC_AI_CHANGELOG_BASE_URL: `http://127.0.0.1:${port}/v1`,
          XNLC_AI_CHANGELOG_RETRIES: '0',
          XNLC_AI_CHANGELOG_MAX_TOKENS: '2000',
        },
        stdout: 'ignore',
        stderr: 'pipe',
      },
    )
    const code = await child.exited
    assert.equal(code, 0, await new Response(child.stderr).text())
  })

  const body = await fs.readFile(bodyPath, 'utf8')
  assert.ok(body.startsWith('## Downloads'))
  assert.ok(body.includes('## ✨ Что нового'))
  assert.ok(!body.includes(intro), 'вступление остаётся только в файле версии')

  const document = await fs.readFile(documentPath, 'utf8')
  assert.ok(document.startsWith(`# Xneon Launcher ${version}`))
  assert.ok(document.includes(intro))
  // Точная предыдущая версия зависит от git-тегов окружения: после релиза
  // changelog-коммит бота стоит поверх тега, и `HEAD^` указывает на сам тег.
  // Поэтому проверяем наличие строки, а не конкретную версию.
  assert.match(document, /Изменения перечислены относительно версии \*\*[^*]+\*\*/)
  assert.ok(document.includes('---\n\n## ✨ Что нового'))

  const index = await fs.readFile(indexPath, 'utf8')
  assert.ok(index.indexOf(`- [${version}](CHANGELOG-${version}.md)`) < index.indexOf('- [1.0.7](CHANGELOG-1.0.7.md)'))

  await fs.rm(dir, { recursive: true, force: true })
})

test('CLI без ключа модели всё равно пишет CHANGELOG-<version>.md и обновляет индекс', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xnlc-changelog-fallback-'))
  const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version
  const bodyPath = path.join(dir, 'release-notes.md')
  const documentPath = path.join(dir, `CHANGELOG-${version}.md`)
  const indexPath = path.join(dir, 'CHANGELOG.md')
  await fs.writeFile(indexPath, '# Changelog\n\n- [1.0.7](CHANGELOG-1.0.7.md)\n')

  const child = Bun.spawn(
    ['bun', 'scripts/release-notes.ts', bodyPath, '--document', documentPath, '--index', indexPath],
    {
      cwd: root,
      env: {
        ...process.env,
        // Пустое значение перекрывает и .env, и переменные окружения машины.
        XNLC_AI_CHANGELOG_API_KEY: '',
        XNLC_AI_CHANGELOG_DISABLE: '',
        XNLC_AI_CHANGELOG_REQUIRED: '',
      },
      stdout: 'ignore',
      stderr: 'pipe',
    },
  )
  const code = await child.exited
  const stderr = await new Response(child.stderr).text()
  assert.equal(code, 0, stderr)
  assert.match(stderr, /встроенный генератор/, 'без ключа работает детерминированный путь')

  const body = await fs.readFile(bodyPath, 'utf8')
  assert.ok(body.startsWith('## Downloads'))
  assert.match(body, /## (?:✨|🐛|⚙️|⚡|🎨|🗑️)/, 'тело релиза получает разделы встроенного генератора')

  const document = await fs.readFile(documentPath, 'utf8')
  assert.ok(document.startsWith(`# Xneon Launcher ${version}`))
  assert.match(document, /---\n\n## /, 'файл версии содержит разделы')

  const index = await fs.readFile(indexPath, 'utf8')
  assert.ok(index.indexOf(`- [${version}](CHANGELOG-${version}.md)`) < index.indexOf('- [1.0.7](CHANGELOG-1.0.7.md)'))

  await fs.rm(dir, { recursive: true, force: true })
})
