/**
 * Hide Words: messages with words you choose get hidden behind a spoiler, so you only see them
 * if you tap. Good for spoilers, topics you'd rather skip, or anything else. Your own messages
 * are never touched. Only on your phone.
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { onAnyFluxEventDispatched } from '@valenced/discord/flux'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule } from '@valenced/modules/finders'
import { withProps } from '@valenced/modules/finders/filters'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.hidewords'
const h = React.createElement as any
const D: any = Design
type Data = { words: string[] }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: { words: [] } })
const words = (): string[] => ((storage.cache as Data | undefined)?.words ?? []).filter(Boolean)

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let cachedKey = ''
let cachedRe: RegExp | null = null
/** One pattern for all words, matching whole words (so "cat" doesn't hide "category"). */
function pattern(): RegExp | null {
	const list = words()
	const key = list.join('\u0000')
	if (key !== cachedKey) {
		cachedKey = key
		cachedRe = list.length ? new RegExp(`(^|[^A-Za-z0-9_\\u00C0-\\u024F])(${list.map(escape).join('|')})(?:e?s)?(?=$|[^A-Za-z0-9_\\u00C0-\\u024F])`, 'i') : null
	}
	return cachedRe
}

let me: string | null = null
function myId(): string | null {
	if (me) return me
	try {
		const [store] = ((lookupModule(withProps('getCurrentUser', 'getUser') as any) as any) ?? []) as any
		me = store?.getCurrentUser?.()?.id ?? null
	} catch {}
	return me
}

/** Wraps a message in a spoiler if it has a hidden word. */
function hideIfNeeded(m: any) {
	if (!m || typeof m !== 'object' || typeof m.content !== 'string' || !m.content) return
	if ((m.author?.id ?? m.author_id) === myId()) return
	const re = pattern()
	if (!re || !re.test(m.content)) return
	if (/^\|\|[\s\S]*\|\|$/.test(m.content.trim())) return
	// Spoiler bars inside would break the outer one, so they're spaced out.
	m.content = `||${m.content.replace(/\|\|/g, '| |')}||`
}

const cleanups: Array<() => unknown> = []

function Settings() {
	const saved = (storage.use() as Data | undefined)?.words ?? []
	const [text, setText] = React.useState('')
	const add = () => {
		const w = text.trim()
		if (!w || saved.some(x => x.toLowerCase() === w.toLowerCase())) return setText('')
		storage.set({ words: [...saved, w] }, true as any)
		setText('')
	}
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(D.Text, { variant: 'text-md/normal' }, 'Messages with these words get hidden behind a spoiler. Tap one to see it. Your own messages are never hidden.'),
		h(
			ReactNative.View,
			{ style: { gap: 8 } },
			h(D.TextInput, { placeholder: 'Add a word or phrase', value: text, onChange: (t: string) => setText(t), onSubmitEditing: add, returnKeyType: 'done' }),
			h(D.Button, { text: 'Add', variant: 'primary', disabled: !text.trim(), onPress: add }),
		),
		h(
			D.TableRowGroup,
			{ title: saved.length ? `Hidden words (${saved.length})` : 'Hidden words' },
			...(saved.length
				? saved.map(w =>
						h(D.TableRow, {
							key: w,
							label: w,
							trailing: h(D.Button, { text: 'Remove', size: 'sm', variant: 'destructive', onPress: () => storage.set({ words: saved.filter(x => x !== w) }, true as any) }),
						}),
					)
				: [h(D.TableRow, { key: 'none', label: 'No words yet' })]),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Reopen a chat to apply changes to older messages.'),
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
					if (!pattern() || !/MESSAGE|LOAD_MESSAGES|SEARCH/.test(t)) return p
					if (p.message) hideIfNeeded(p.message)
					if (Array.isArray(p.messages)) for (const m of p.messages) Array.isArray(m) ? m.forEach(hideIfNeeded) : hideIfNeeded(m)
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
