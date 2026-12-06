/**
 * Clean Chat: hides Discord's system messages you don't care about (joins, boosts, pins, new
 * threads) by leaving them out as messages arrive. Only on your phone; nobody else is affected.
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { onAnyFluxEventDispatched } from '@valenced/discord/flux'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.cleanchat'
const h = React.createElement as any
const D: any = Design

// Discord's system message types, grouped the way people think of them.
const KINDS = [
	{ id: 'joins', label: 'Join messages', sub: '“Someone just joined the server”', types: [7] },
	{ id: 'boosts', label: 'Boost messages', sub: '“Someone just boosted the server”', types: [8, 9, 10, 11] },
	{ id: 'pins', label: 'Pin notices', sub: '“Someone pinned a message”', types: [6] },
	{ id: 'threads', label: 'New thread notices', sub: '“Someone started a thread”', types: [18] },
	{ id: 'follows', label: 'Follow notices', sub: '“Someone added an announcement channel”', types: [12] },
]
type Data = Record<string, boolean>
const DEFAULTS: Data = { joins: true, boosts: true, pins: false, threads: false, follows: false }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: DEFAULTS })
const data = (): Data => ({ ...DEFAULTS, ...((storage.cache as Data | undefined) ?? {}) })

function hiddenTypes(): Set<number> {
	const d = data()
	return new Set(KINDS.filter(k => d[k.id]).flatMap(k => k.types))
}
const hide = (m: any, set: Set<number>) => !!m && typeof m === 'object' && set.has(Number(m.type))

const cleanups: Array<() => unknown> = []

function Settings() {
	const saved = { ...DEFAULTS, ...((storage.use() as Data | undefined) ?? {}) }
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Hide these in chat' },
			...KINDS.map(k =>
				h(D.TableSwitchRow, { key: k.id, label: k.label, subLabel: k.sub, value: !!saved[k.id], onValueChange: (v: boolean) => storage.set({ ...data(), [k.id]: v }, true as any) }),
			),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Reopen a chat after changing these. Only you see the difference.'),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		cleanups.push(
			onAnyFluxEventDispatched((p: any) => {
				try {
					const t = String(p?.type ?? '')
					if (!/MESSAGE|LOAD_MESSAGES/.test(t)) return p
					const set = hiddenTypes()
					if (!set.size) return p
					// A single new message: leave it out entirely.
					if (t === 'MESSAGE_CREATE' && hide(p.message, set)) return undefined
					// Loaded history: filter the list.
					if (Array.isArray(p.messages) && p.messages.some((m: any) => hide(m, set))) p.messages = p.messages.filter((m: any) => !hide(m, set))
				} catch {}
				return p
			}) as unknown as () => unknown,
		)
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
