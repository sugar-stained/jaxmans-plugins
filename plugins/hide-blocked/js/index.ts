/**
 * Hide Blocked: hides blocked and ignored people everywhere in chat. Their messages, replies
 * to their messages, and the "is typing" line are left out as they arrive. Only on your phone.
 * JavaScript only, so it works on Android and iOS.
 */

import { Design } from '@valenced/discord/design'
import { onAnyFluxEventDispatched } from '@valenced/discord/flux'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.hideblocked'
const h = React.createElement as any
const D: any = Design

type Data = { blocked: boolean; ignored: boolean; messages: boolean; replies: boolean; typing: boolean }
const DEFAULTS: Data = { blocked: true, ignored: true, messages: true, replies: true, typing: true }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'settings.json'), { default: DEFAULTS })
const data = (): Data => ({ ...DEFAULTS, ...((storage.cache as Data | undefined) ?? {}) })

let RelationshipStore: any
let MessageStore: any
let UserStore: any

/** True if this user is someone you blocked or ignored (whichever the settings cover). */
function hidden(id: any, d: Data): boolean {
	if (!id || !RelationshipStore) return false
	const uid = String(id)
	try {
		if (d.blocked) {
			if (typeof RelationshipStore.isBlocked === 'function' ? RelationshipStore.isBlocked(uid) : RelationshipStore.getRelationshipType?.(uid) === 2) return true
		}
		if (d.ignored && typeof RelationshipStore.isIgnored === 'function' && RelationshipStore.isIgnored(uid)) return true
	} catch {}
	return false
}

/** Whether a chat message should be left out. */
function hideMessage(m: any, d: Data): boolean {
	if (!m || typeof m !== 'object') return false
	if (d.messages && hidden(m.author?.id, d)) return true
	if (!d.replies) return false
	// Your own messages always stay, so nothing you send looks like it vanished.
	try {
		const me = UserStore?.getCurrentUser?.()?.id
		if (me && String(m.author?.id) === String(me)) return false
	} catch {}
	let target = m.referenced_message?.author?.id ?? m.referencedMessage?.author?.id
	if (!target) {
		// Only the reply's link came with it: look the original up in the chat Discord already has.
		const ref = m.message_reference ?? m.messageReference
		const id = ref?.message_id ?? ref?.messageId
		const ch = ref?.channel_id ?? ref?.channelId ?? m.channel_id ?? m.channelId
		try {
			if (id && ch) target = MessageStore?.getMessage?.(String(ch), String(id))?.author?.id
		} catch {}
	}
	return hidden(target, d)
}

const cleanups: Array<() => unknown> = []

function Settings() {
	const s = { ...DEFAULTS, ...((storage.use() as Data | undefined) ?? {}) }
	const set = (k: keyof Data) => (v: boolean) => storage.set({ ...data(), [k]: v }, true as any)
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, gap: 16 } },
		h(
			D.TableRowGroup,
			{ title: 'Who to hide' },
			h(D.TableSwitchRow, { label: 'Blocked people', value: s.blocked, onValueChange: set('blocked') }),
			h(D.TableSwitchRow, { label: 'Ignored people', value: s.ignored, onValueChange: set('ignored') }),
		),
		h(
			D.TableRowGroup,
			{ title: 'What to hide' },
			h(D.TableSwitchRow, { label: 'Their messages', value: s.messages, onValueChange: set('messages') }),
			h(D.TableSwitchRow, { label: 'Replies to them', subLabel: 'Other people’s replies to their messages', value: s.replies, onValueChange: set('replies') }),
			h(D.TableSwitchRow, { label: 'Typing', subLabel: '“Someone is typing…”', value: s.typing, onValueChange: set('typing') }),
		),
		h(D.Text, { variant: 'text-sm/normal', color: 'text-muted' }, 'Reopen a chat after changing these. Only you see the difference.'),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		storage.get().catch(() => {})
		cleanups.push(
			getModuleWithImportedPath('stores/RelationshipStore.tsx', (e: any) => {
				RelationshipStore = e?.default ?? e
			}) as unknown as () => unknown,
			getModuleWithImportedPath('stores/MessageStore.tsx', (e: any) => {
				MessageStore = e?.default ?? e
			}) as unknown as () => unknown,
			getModuleWithImportedPath('stores/UserStore.tsx', (e: any) => {
				UserStore = e?.default ?? e
			}) as unknown as () => unknown,
			onAnyFluxEventDispatched((p: any) => {
				try {
					const t = String(p?.type ?? '')
					if (t === 'TYPING_START') return data().typing && hidden(p.userId ?? p.user_id, data()) ? undefined : p
					if (!/MESSAGE|LOAD_MESSAGES|SEARCH/.test(t)) return p
					const d = data()
					if (t === 'MESSAGE_CREATE' && hideMessage(p.message, d)) return undefined
					if (Array.isArray(p.messages) && p.messages.some((m: any) => (Array.isArray(m) ? m.some(x => hideMessage(x, d)) : hideMessage(m, d))))
						p.messages = p.messages.filter((m: any) => (Array.isArray(m) ? !m.some(x => hideMessage(x, d)) : !hideMessage(m, d)))
				} catch {}
				return p
			}) as unknown as () => unknown,
		)
	},
	stop() {
		RelationshipStore = undefined
		MessageStore = undefined
		UserStore = undefined
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
