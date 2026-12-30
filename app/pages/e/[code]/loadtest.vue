<script setup lang="ts">
import { ArrowDownTrayIcon, PlayIcon, StopIcon, TrashIcon } from '@heroicons/vue/24/outline'
import type { LoadTestResult, NetworkProfile, Progress } from '~/loadtest/engine.mjs'
import { runLoadTest } from '~/loadtest/engine.mjs'
import { describe, reportName, toHtml } from '~/loadtest/report.mjs'

// Load test on a phone (or any browser). {code} is the temporary test event;
// the access code arrives as #key=… like the moderation link.
const MAX_CLIENTS = 500

const route = useRoute()
const code = String(route.params.code).toUpperCase()
const { t, locale } = useI18n()
const api = useApi()
const pb = usePb()
const showError = useErrorToast()
const keyStore = loadTestKey(code)

useHead({ title: () => t('loadTest.title'), meta: [{ name: 'robots', content: 'noindex' }] })

const status = ref<'loading' | 'ready' | 'running' | 'invalid' | 'error' | 'gone'>('loading')
const key = ref<string | null>(null)
const form = reactive({ clients: 50, seconds: 60, network: 'real' as NetworkProfile })
const progress = ref<Progress | null>(null)
const result = shallowRef<LoadTestResult | null>(null)
const summary = computed(() => (result.value ? describe(result.value, locale.value) : null))

const durations = computed(() => [
  { value: '30', label: t('loadTest.seconds', { count: 30 }) },
  ...[1, 3, 5].map(m => ({ value: String(m * 60), label: t('loadTest.minutes', { count: m }) })),
])
const duration = computed({ get: () => String(form.seconds), set: value => (form.seconds = Number(value)) })
const networks = computed(() => [
  { value: 'real' as const, label: t('loadTest.networkReal') },
  { value: 'weak' as const, label: t('loadTest.networkWeak') },
  { value: 'poor' as const, label: t('loadTest.networkPoor') },
])
const networkHint = computed(() => ({
  real: t('loadTest.networkRealHint'), weak: t('loadTest.networkWeakHint'), poor: t('loadTest.networkPoorHint'),
}[form.network]))
const phaseText = computed(() => {
  switch (progress.value?.phase) {
    case 'probe': return t('loadTest.phase.probe')
    case 'join': return t('loadTest.phase.join')
    case 'activity': return t('loadTest.phase.activity')
    case 'burst': return t('loadTest.phase.burst')
    case 'reconnect': return t('loadTest.phase.reconnect')
    case 'done': return t('loadTest.phase.done')
    default: return t('loadTest.phase.baseline')
  }
})

function isGone(err: unknown) {
  return err instanceof ApiError && (err.code === 'load_test_invalid' || err.code === 'event_not_found')
}

onMounted(async () => {
  const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('key')
  if (fromHash) {
    // Keep the secret out of the address bar; a reload finds it in storage.
    history.replaceState(history.state, '', window.location.pathname + window.location.search)
    keyStore.set(fromHash)
  }
  key.value = fromHash || keyStore.get()
  try {
    await api.get(`/events/${code}/load-test`, { loadTest: key.value })
    status.value = 'ready'
  } catch (err) {
    status.value = isGone(err) ? 'invalid' : 'error'
    if (isGone(err)) keyStore.set(null)
  }
})

// --- running ---------------------------------------------------------------------------
let controller: AbortController | null = null
let wakeLock: WakeLockSentinel | null = null
let wasHidden = false

// A phone that falls asleep would cut the test short.
async function keepAwake() {
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) || null
  } catch {
    wakeLock = null
  }
}
function onVisibility() {
  if (status.value !== 'running') return
  if (document.hidden) wasHidden = true
  else keepAwake()
}
onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  controller?.abort()
})

async function start() {
  if (!key.value || status.value === 'running') return
  status.value = 'running'
  result.value = null
  progress.value = null
  wasHidden = false
  controller = new AbortController()
  await keepAwake()
  const connection = (navigator as Navigator & { connection?: { type?: string, effectiveType?: string } }).connection
  const outcome = await runLoadTest({
    baseUrl: pb.baseURL,
    code,
    key: key.value,
    clients: Math.min(MAX_CLIENTS, form.clients),
    seconds: form.seconds,
    network: form.network,
    limitedConnections: true,
    runner: {
      kind: 'browser',
      name: navigator.userAgent,
      connection: [connection?.type, connection?.effectiveType].filter(Boolean).join(', ') || undefined,
    },
    signal: controller.signal,
    onProgress: value => (progress.value = value),
  })
  outcome.background = wasHidden
  result.value = outcome
  wakeLock?.release().catch(() => {})
  const gone = outcome.status === 'destroyed' || outcome.failure === 'load_test_invalid'
  if (gone) keyStore.set(null)
  status.value = gone ? 'gone' : 'ready'
}

function downloadReport(format: 'html' | 'json') {
  if (!result.value) return
  const name = reportName(result.value)
  if (format === 'html') download(`${name}.html`, toHtml(result.value, locale.value), 'text/html')
  else download(`${name}.json`, JSON.stringify(result.value, null, 2), 'application/json')
}

const destroying = ref(false)
async function destroy() {
  if (!confirm(t('loadTest.destroyConfirm'))) return
  destroying.value = true
  try {
    await api.del(`/events/${code}/load-test`, { loadTest: key.value })
    keyStore.set(null)
    status.value = 'gone'
  } catch (err) {
    if (isGone(err)) status.value = 'gone'
    else showError(err)
  }
  destroying.value = false
}

const levelClass = { good: 'bg-mint-soft text-mint', borderline: 'bg-honey-soft text-honey', problem: 'bg-berry-soft text-berry' }
</script>

<template>
  <div class="container-app max-w-xl space-y-6 py-8">
    <div v-if="status === 'loading'" class="py-16 text-center text-muted">{{ t('common.loading') }}</div>
    <EmptyState v-else-if="status === 'invalid'" emoji="⏳" :title="t('loadTest.title')" :text="t('errors.load_test_invalid')" class="py-16" />
    <EmptyState v-else-if="status === 'error'" emoji="🥺" :title="t('errors.server_error_title')" :text="t('errors.server_error')" class="py-16" />

    <template v-else>
      <EmptyState v-if="status === 'gone'" emoji="💜" :title="t('loadTest.goneTitle')" :text="t('loadTest.goneText')" />

      <div v-else>
        <h1 class="text-4xl font-bold text-ink">{{ t('loadTest.title') }}</h1>
        <p class="mt-1 text-muted">{{ t('loadTest.pageIntro') }}</p>
      </div>

      <!-- Running -->
      <section v-if="status === 'running'" class="card p-5">
        <p class="text-lg font-bold" aria-live="polite">{{ phaseText }}</p>
        <progress class="mt-3 h-3 w-full accent-ink" :value="progress?.progress || 0" max="1" :aria-label="phaseText" />
        <dl class="mt-4 grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
          <div><dt class="hint">{{ t('loadTest.joined') }}</dt><dd class="text-2xl font-bold">{{ progress?.joined || 0 }}</dd></div>
          <div><dt class="hint">{{ t('loadTest.live') }}</dt><dd class="text-2xl font-bold">{{ progress?.live || 0 }}</dd></div>
          <div><dt class="hint">{{ t('loadTest.requests') }}</dt><dd class="text-2xl font-bold">{{ progress?.requests || 0 }}</dd></div>
          <div><dt class="hint">{{ t('loadTest.errors') }}</dt><dd class="text-2xl font-bold">{{ progress?.errors || 0 }}</dd></div>
        </dl>
        <AppButton class="mt-5" variant="danger" block @click="controller?.abort()"><StopIcon />{{ t('loadTest.stop') }}</AppButton>
      </section>

      <!-- Result -->
      <section v-if="summary" class="card p-5" data-testid="result">
        <h2 class="text-3xl font-bold text-ink">{{ summary.headline }}</h2>
        <p class="mt-1 text-muted">{{ summary.participants }}</p>
        <ul class="mt-4 divide-y divide-ink-soft">
          <li v-for="check in summary.checks" :key="check.id" class="flex items-start justify-between gap-3 py-2.5">
            <div class="min-w-0">
              <p class="font-bold">{{ check.label }}</p>
              <p class="text-sm text-muted">{{ check.value }}</p>
            </div>
            <span class="shrink-0 rounded-full px-2.5 py-0.5 text-sm font-bold" :class="levelClass[check.level]">{{ summary.levels[check.level] }}</span>
          </li>
        </ul>
        <ul class="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li v-for="note in summary.notes" :key="note">{{ note }}</li>
        </ul>
        <div class="mt-5 flex flex-wrap gap-2">
          <AppButton @click="downloadReport('html')"><ArrowDownTrayIcon />{{ t('loadTest.report') }}</AppButton>
          <AppButton variant="soft" @click="downloadReport('json')"><ArrowDownTrayIcon />{{ t('loadTest.reportJson') }}</AppButton>
        </div>
        <p class="hint">{{ t('loadTest.reportHint') }}</p>
      </section>

      <!-- Setup -->
      <form v-if="status === 'ready'" class="card space-y-5 p-5" @submit.prevent="start">
        <div>
          <label for="lt-clients" class="label">{{ t('loadTest.clients') }}</label>
          <input id="lt-clients" v-model.number="form.clients" type="number" inputmode="numeric" class="field" min="1" :max="MAX_CLIENTS" step="1" required>
          <p class="hint">{{ form.clients > 100 ? t('loadTest.clientsMany') : t('loadTest.clientsHint', { max: MAX_CLIENTS }) }}</p>
        </div>
        <div>
          <p class="label">{{ t('loadTest.duration') }}</p>
          <SegmentedControl v-model="duration" :label="t('loadTest.duration')" :options="durations" />
        </div>
        <div>
          <p class="label">{{ t('loadTest.network') }}</p>
          <SegmentedControl v-model="form.network" :label="t('loadTest.network')" :options="networks" />
          <p class="hint">{{ networkHint }}</p>
        </div>
        <p class="rounded-xl bg-pink-wash px-3 py-2 text-sm text-ink-deep">{{ t('loadTest.dataHint') }}</p>
        <AppButton type="submit" size="lg" block><PlayIcon />{{ result ? t('loadTest.again') : t('loadTest.start') }}</AppButton>
      </form>

      <section v-if="status === 'ready'" class="card border-2 border-berry-soft p-5">
        <h2 class="text-2xl font-bold text-berry">{{ t('loadTest.doneTitle') }}</h2>
        <p class="mt-1 text-muted">{{ t('loadTest.doneText') }}</p>
        <AppButton class="mt-4" variant="danger" :loading="destroying" @click="destroy"><TrashIcon />{{ t('loadTest.destroy') }}</AppButton>
      </section>
    </template>
  </div>
</template>
