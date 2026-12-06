/**
 * Exact Time: messages show the full date and time (like 12/6/2026 5:27 PM) instead of
 * "Today at" or "Yesterday at". Chat rows are built in JavaScript before Discord draws them, so
 * the time text is swapped there.
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule, waitForModules } from '@valenced/modules/finders'
import { withDefaultExport, withName } from '@valenced/modules/finders/filters'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.exacttime'
const h = React.createElement as any
const D: any = Design
type Data = { h24: boolean; seconds: boolean }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { h24: false, seconds: false } })
const data = (): Data => ({ h24: false, seconds: false, ...((storage.cache as Data | undefined) ?? {}) })

/** The message's real time, however Discord keeps it (Date, moment, or text). */
function toDate(t: any): Date | null {
	if (!t) return null
	if (t instanceof Date) return t
	if (typeof t.toDate === 'function') return t.toDate()
	if (typeof t.valueOf === 'function' && typeof t.valueOf() === 'number') return new Date(t.valueOf())
	const d = new Date(t)
	return Number.isNaN(d.getTime()) ? null : d
}
function format(d: Date): string {
	const s = data()
	const date = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`
	const hh = d.getHours()
	const mm = String(d.getMinutes()).padStart(2, '0')
	const ss = s.seconds ? `:${String(d.getSeconds()).padStart(2, '0')}` : ''
	const time = s.h24 ? `${String(hh).padStart(2, '0')}:${mm}${ss}` : `${hh % 12 || 12}:${mm}${ss} ${hh < 12 ? 'AM' : 'PM'}`
	return `${date} ${time}`
}
/** Discord's time text on a message, like "Today at 5:27 PM" or "12/6/26, 5:27 PM". */
const looksLikeTime = (v: any) => typeof v === 'string' && /\d{1,2}[:.]\d{2}/.test(v) && v.length < 40

const cleanups: Array<() => unknown> = []
const hooked = new WeakSet<object>()

function hookRowManager(RowManager: any) {
	const proto = RowManager?.prototype
	if (!proto || typeof proto.generate !== 'function' || hooked.has(proto)) return
	hooked.add(proto)
	let input: any = null
	cleanups.push(
		before(proto, 'generate', (args: any) => {
			input = args?.[0]
			return args
		}),
		after(proto, 'generate', (result: any) => {
			try {
				const m = result?.message
				const real = toDate(input?.message?.timestamp)
				if (!m || !real) return result
				const text = format(real)
				for (const k of Object.keys(m)) if (/timestamp/i.test(k) && !/edited/i.test(k) && looksLikeTime(m[k])) m[k] = text
			} catch {}
			return result
		}),
	)
}

function Settings() {
	const saved = { h24: false, seconds: false, ...((storage.use() as Data | undefined) ?? {}) }
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(D.Text, { variant: 'text-md/normal' }, `Messages show the full date and time, like ${format(new Date())}.`),
		h(
			D.TableRowGroup,
			{ title: 'Format' },
			h(D.TableSwitchRow, { label: '24-hour time', value: saved.h24, onValueChange: (v: boolean) => storage.set({ ...data(), h24: v }) }),
			h(D.TableSwitchRow, { label: 'Show seconds', value: saved.seconds, onValueChange: (v: boolean) => storage.set({ ...data(), seconds: v }) }),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Reopen a chat to see the change on older messages.'),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		try {
			const [direct] = ((lookupModule(withName('RowManager')) as any) ?? []) as any
			if (direct) hookRowManager(direct)
			const [ns] = ((lookupModule(withDefaultExport(withName('RowManager'))) as any) ?? []) as any
			if (ns?.default) hookRowManager(ns.default)
		} catch {}
		try {
			cleanups.push(waitForModules(withName('RowManager'), (e: any) => hookRowManager(e)) as unknown as () => unknown)
			cleanups.push(waitForModules(withDefaultExport(withName('RowManager')), (e: any) => hookRowManager(e?.default)) as unknown as () => unknown)
		} catch {}
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
