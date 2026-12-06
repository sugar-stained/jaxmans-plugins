/**
 * Quiet Hours: Do Not Disturb turns on at the time you pick and goes back to what you had after.
 * It uses Discord's own status setting, the same as tapping it yourself. If you change your status
 * during quiet hours, that choice is left alone.
 * JavaScript only, so it works on Android and iOS. Discord needs to be open (or in the background)
 * for the switch to happen.
 */

import { ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.quiethours'
const h = React.createElement as any
const D: any = Design
type Data = { on: boolean; start: number; end: number; active: boolean; prev: string }
const DEFAULTS: Data = { on: false, start: 23 * 60, end: 8 * 60, active: false, prev: '' }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: DEFAULTS })
const data = (): Data => ({ ...DEFAULTS, ...((storage.cache as Data | undefined) ?? {}) })
const save = (patch: Partial<Data>) => storage.set({ ...data(), ...patch }, true as any)

let problem = ''
let status: any = null
function statusSetting(): any {
	if (status) return status
	try {
		const [m] = ((lookupModule(withProps('StatusSetting') as any) as any) ?? []) as any
		status = m?.StatusSetting ?? null
	} catch {}
	problem = status ? '' : 'Couldn’t find Discord’s status setting yet.'
	return status
}
const getStatus = (): string => {
	try {
		return String(statusSetting()?.getSetting?.() ?? '')
	} catch {
		return ''
	}
}
const setStatus = (v: string) => {
	try {
		statusSetting()?.updateSetting?.(v)
	} catch (e: any) {
		problem = `Couldn’t change status: ${String(e?.message ?? e).slice(0, 60)}`
	}
}
const toast = (text: string) => {
	try {
		;(ToastActionCreators as any).open('quiethours', { text })
	} catch {}
}

const fmt = (mins: number) => {
	const h24 = Math.floor(mins / 60) % 24
	const m = mins % 60
	return `${h24 % 12 || 12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}
/** True if now is inside the quiet window, including windows that cross midnight. */
function inWindow(start: number, end: number, now = new Date()): boolean {
	const t = now.getHours() * 60 + now.getMinutes()
	if (start === end) return false
	return start < end ? t >= start && t < end : t >= start || t < end
}

function tick() {
	const d = data()
	const quiet = d.on && inWindow(d.start, d.end)
	if (quiet && !d.active) {
		const cur = getStatus()
		if (!statusSetting()) return
		save({ active: true, prev: cur && cur !== 'dnd' ? cur : d.prev || 'online' })
		if (cur !== 'dnd') {
			setStatus('dnd')
			toast('Quiet hours: Do Not Disturb is on.')
		}
	} else if (!quiet && d.active) {
		// Only switch back if it's still Do Not Disturb (you may have changed it yourself).
		if (getStatus() === 'dnd' && d.prev && d.prev !== 'dnd') {
			setStatus(d.prev)
			toast('Quiet hours are over.')
		}
		save({ active: false })
	}
}

let timer: any = null

function TimeSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
	const [v, setV] = React.useState(value)
	return h(
		ReactNative.View,
		{ style: { paddingHorizontal: 16, paddingVertical: 10 } },
		h(D.Text, { variant: 'text-md/semibold' }, `${label}: ${fmt(v)}`),
		h(
			ReactNative.View,
			{ style: { height: 36, justifyContent: 'center' } },
			h(D.Slider, {
				value: v,
				minimumValue: 0,
				maximumValue: 24 * 60 - 15,
				step: 15,
				onValueChange: (x: number) => setV(Math.round(x)),
				onSlidingComplete: (x: number) => onChange(Math.round(x)),
			}),
		),
	)
}

function Settings() {
	const saved = { ...DEFAULTS, ...((storage.use() as Data | undefined) ?? {}) }
	statusSetting()
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Quiet Hours' },
			h(D.TableSwitchRow, {
				label: 'Turn on Do Not Disturb automatically',
				subLabel: `Every day from ${fmt(saved.start)} to ${fmt(saved.end)}. Your status goes back to what it was after.`,
				value: saved.on,
				onValueChange: (v: boolean) => {
					save({ on: v })
					setTimeout(tick, 100)
				},
			}),
		),
		h(
			D.TableRowGroup,
			{ title: 'Times' },
			h(TimeSlider, { key: 's', label: 'Starts', value: saved.start, onChange: v => (save({ start: v }), setTimeout(tick, 100)) }),
			h(TimeSlider, { key: 'e', label: 'Ends', value: saved.end, onChange: v => (save({ end: v }), setTimeout(tick, 100)) }),
		),
		h(
			D.Text,
			{ variant: 'text-sm/normal', color: 'text-muted' },
			problem || 'Discord needs to be open or in the background at those times for your status to change.',
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage
			.get()
			.catch(() => {})
			.finally(() => setTimeout(tick, 3000))
		timer = setInterval(tick, 30000)
	},
	stop() {
		if (timer) clearInterval(timer)
		timer = null
	},
})
