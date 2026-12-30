<script setup lang="ts">
import { ArrowDownTrayIcon, ArrowPathIcon, PresentationChartBarIcon, TrashIcon } from '@heroicons/vue/24/outline'
import { toast } from 'vue-sonner'
import { buildScript, scriptName } from '~/loadtest/script'

const props = defineProps<{ code: string, accessKey: string | null }>()

interface Test { code: string, expiresAt: string, presence: number }

const { t, d, locale } = useI18n()
const api = useApi()
const pb = usePb()
const showError = useErrorToast()

// The whole section stays hidden unless this person may create load tests.
const allowed = ref(false)
const test = ref<Test | null>(null)
const key = ref<string | null>(null)
const origin = ref('')
const busy = ref(false)

const path = `/events/${props.code}/admin/load-test`
const auth = computed(() => ({ key: props.accessKey }))
const link = computed(() => (test.value && key.value ? `${origin.value}/e/${test.value.code}/loadtest#key=${key.value}` : ''))

async function load() {
  const result = await api.get<{ allowed: boolean, test: Test | null }>(path, auth.value)
  allowed.value = result.allowed
  test.value = result.test
  key.value = result.test ? loadTestKey(result.test.code).get() : null
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  origin.value = window.location.origin
  load().catch(() => {})
  // Shows connected devices, and notices when a phone deletes the load test.
  timer = setInterval(() => {
    if (test.value && !busy.value) load().catch(() => {})
  }, 5000)
})
onBeforeUnmount(() => clearInterval(timer))

async function create() {
  if (test.value && !confirm(t('loadTest.replaceConfirm'))) return
  busy.value = true
  try {
    const created = await api.post<{ code: string, key: string, expiresAt: string }>(path, {}, auth.value)
    if (test.value) loadTestKey(test.value.code).set(null)
    loadTestKey(created.code).set(created.key)
    test.value = { code: created.code, expiresAt: created.expiresAt, presence: 0 }
    key.value = created.key
  } catch (err) {
    showError(err)
  }
  busy.value = false
}

async function destroy() {
  if (!test.value || !confirm(t('loadTest.destroyConfirm'))) return
  busy.value = true
  try {
    await api.del(path, auth.value)
    loadTestKey(test.value.code).set(null)
    test.value = null
    toast.success(t('loadTest.destroyed'))
  } catch (err) {
    showError(err)
  }
  busy.value = false
}

function downloadScript() {
  if (!test.value || !key.value) return
  const content = buildScript({
    baseUrl: pb.baseURL.replace(/\/$/, ''), code: test.value.code, key: key.value, lang: locale.value,
  })
  download(scriptName(test.value.code), content, 'text/javascript')
}
</script>

<template>
  <section v-if="allowed" class="card p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-2xl font-bold text-ink">{{ t('loadTest.title') }}</h3>
      <span v-if="test" class="rounded-full bg-ink-soft px-2.5 py-0.5 text-sm font-bold text-ink-deep">{{ t('loadTest.connected', { count: test.presence }) }}</span>
    </div>
    <p class="mt-1 text-muted">{{ t('loadTest.intro') }}</p>
    <p class="mt-4 rounded-xl bg-honey-soft px-3 py-2 text-sm text-honey">{{ t('loadTest.warning') }}</p>

    <AppButton v-if="!test" class="mt-4" :loading="busy" @click="create">{{ t('loadTest.create') }}</AppButton>

    <template v-else>
      <div v-if="link" class="mt-5 grid gap-6 md:grid-cols-2">
        <div class="min-w-0 space-y-3">
          <h4 class="text-xl font-bold text-ink">{{ t('loadTest.phoneTitle') }}</h4>
          <p class="text-sm text-muted">{{ t('loadTest.phoneText') }}</p>
          <QrCode :value="link" class="size-40" />
          <CopyField :label="t('loadTest.link')" :value="link" :hint="t('loadTest.linkHint')" secret />
        </div>
        <div class="min-w-0 space-y-3">
          <h4 class="text-xl font-bold text-ink">{{ t('loadTest.laptopTitle') }}</h4>
          <p class="text-sm text-muted">{{ t('loadTest.laptopText') }}</p>
          <AppButton variant="soft" size="sm" @click="downloadScript"><ArrowDownTrayIcon />{{ t('loadTest.download') }}</AppButton>
          <CopyField :label="t('loadTest.command')" :value="`node ${scriptName(test.code)}`" />
          <p class="hint">{{ t('loadTest.scriptSecret') }}</p>
        </div>
      </div>
      <p v-else class="mt-4 text-muted">{{ t('loadTest.noKey') }}</p>

      <div class="mt-5 flex flex-wrap gap-2">
        <AppButton variant="soft" size="sm" :href="`/e/${test.code}/present`"><PresentationChartBarIcon />{{ t('loadTest.watch') }}</AppButton>
        <AppButton variant="soft" size="sm" :disabled="busy" @click="create"><ArrowPathIcon />{{ t('loadTest.replace') }}</AppButton>
        <AppButton variant="danger" size="sm" :disabled="busy" @click="destroy"><TrashIcon />{{ t('loadTest.destroy') }}</AppButton>
      </div>
      <p class="hint">{{ t('loadTest.expires', { date: d(new Date(test.expiresAt), 'long') }) }}</p>
    </template>
  </section>
</template>
