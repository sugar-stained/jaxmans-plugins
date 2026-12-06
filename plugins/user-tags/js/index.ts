/**
 * User Tags: like StaffTags, but you choose the tag and who gets it.
 *
 * Hold a message and tap "Tag this person" to give its author a tag with your own text and color.
 * The tag shows next to their name in chat, in the same spot and style Discord uses for its own
 * tags (like BOT). Tags are saved on your phone and only you can see them.
 *
 * JavaScript and Discord components only, so it works on Android and iOS.
 */

import { ActionSheetActionCreators, AlertActionCreators, ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { getModuleWithImportedPath } from '@valenced/discord/utils/modules/finders'
import { getJsonStorage, pluginStoragePathFor } from '@valenced/json-storage'
import { lookupModule, waitForModules } from '@valenced/modules/finders'
import { withDefaultExport, withName } from '@valenced/modules/finders/filters'
import { after, before } from '@valenced/patcher'
import { React, ReactNative } from '@valenced/react'

const ID = 'jaxman.usertags'
const SHEET_PATH = 'modules/messages/native/long_press/LongPressMessageActionSheet.tsx'
const h = React.createElement as any
const D: any = Design

type Tag = { text: string; color: string; name?: string }
type Data = { tags: Record<string, Tag> }
const storage = getJsonStorage<Data>(pluginStoragePathFor(ID, 'tags.json'), { default: { tags: {} } })
const tags = (): Record<string, Tag> => (storage.cache as Data | undefined)?.tags ?? {}
const saveTag = (userId: string, tag: Tag | null) => {
	const next: Record<string, Tag> = {}
	for (const [k, v] of Object.entries(tags())) if (k !== userId) next[k] = v
	if (tag) next[userId] = tag
	// Replace instead of merge: Valenced storage merges saves into what's there, which brought removed tags back.
	;(storage as any).set({ tags: next }, true)
	refreshChat(!!tag)
}

const DEFAULT_COLOR = '#5865f2'
/** Discord's picker hands colors back as numbers; tags store them as #rrggbb. */
function toHex(c: any): string | null {
	if (typeof c === 'number' && Number.isFinite(c)) return `#${(c >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`
	if (typeof c === 'string' && /^#?[0-9a-f]{6}$/i.test(c.trim())) return `#${c.trim().replace('#', '').toLowerCase()}`
	if (c && typeof c === 'object') return toHex(c.hex ?? c.color ?? c.value)
	return null
}
const toInt = (hex: string) => parseInt(hex.replace('#', ''), 16)

/**
 * Discord's own color picker (the color square, hue slider and hex box from role and profile
 * colors). It's found when Discord has it loaded; the settings page says if it isn't yet.
 */
let pickerStatus = 'not looked for yet'
function findColorPicker(): { open: (props: any) => void } | null {
	const tryLookup = (name: string) => {
		try {
			const [ns] = lookupModule(withDefaultExport(withName(name))) as any
			if (ns?.default) return ns.default
			const [direct] = lookupModule(withName(name)) as any
			return direct ?? null
		} catch {
			return null
		}
	}
	const show = tryLookup('showCustomColorPickerActionSheet')
	if (typeof show === 'function') {
		pickerStatus = 'Discord color picker ✓'
		return { open: props => show(props) }
	}
	const Sheet = tryLookup('CustomColorPickerActionSheet')
	if (Sheet) {
		pickerStatus = 'Discord color picker sheet ✓'
		return { open: props => (ActionSheetActionCreators as any).openLazy(Promise.resolve({ default: Sheet }), 'usertags-color', props, 'stack') }
	}
	pickerStatus = 'Discord hasn’t loaded its color picker yet'
	return null
}

/** White or black text, whichever reads better on the tag color. */
function textColorFor(hex: string): string {
	const n = parseInt(hex.replace('#', ''), 16)
	const r = (n >> 16) & 255
	const g = (n >> 8) & 255
	const b = n & 255
	return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#000000' : '#ffffff'
}

const stats = { rows: 0, tagged: 0, menu: '', errors: [] as string[], chat: 'waiting' }
/** Runs one part of the plugin; if it fails, the rest still starts and the error shows in settings. */
function safely(label: string, fn: () => void) {
	try {
		fn()
	} catch (e: any) {
		stats.errors.push(`${label}: ${String(e?.message ?? e).slice(0, 120)}`)
	}
}
const cleanups: Array<() => unknown> = []

function toast(text: string) {
	try {
		;(ToastActionCreators as any).open('usertags-toast', { text })
	} catch {}
}

/**
 * Chat messages are drawn natively from rows Discord builds in JavaScript. Each message row can
 * carry a tag (that's how BOT and APP tags work), so the tag goes into the row of anyone tagged.
 */
const hookedProtos = new WeakSet<object>()
function hookRowManager(RowManager: any) {
	const proto = RowManager?.prototype
	if (!proto || typeof proto.generate !== 'function' || hookedProtos.has(proto)) return
	hookedProtos.add(proto)
	stats.chat = 'hooked'
	cleanups.push(
		after(proto, 'generate', function (this: any, result: any) {
			try {
				const m = result?.message
				if (!m || typeof m !== 'object') return result
				stats.rows++
				const authorId = m.authorId ?? m.author?.id
				const tag = authorId ? tags()[authorId] : undefined
				if (!tag) {
					// A removed tag: Discord can hand back the same message data, so take ours off it.
					if (m.__userTag) {
						delete m.tagText
						delete m.tagBackgroundColor
						delete m.tagTextColor
						delete m.__userTag
					}
					return result
				}
				// Keep Discord's own tags (BOT, APP, OP) where they are.
				if (m.tagText && !m.__userTag) return result
				const RN: any = ReactNative
				m.tagText = tag.text
				m.tagBackgroundColor = RN.processColor(tag.color)
				m.tagTextColor = RN.processColor(textColorFor(tag.color))
				m.__userTag = true
				stats.tagged++
			} catch {}
			return result
		}),
	)
}

/** Messages already on screen get their tag the next time Discord redraws them. */
function refreshChat(added: boolean) {
	toast(added ? 'Tag saved. Reopen the chat to see it on older messages.' : 'Tag removed. Reopen the chat to clear it from older messages.')
}

// ── Editing a tag ──────────────────────────────────────────────────────
/** What you're typing stays put while the color picker is open. */
const drafts: Record<string, { text: string; color: string }> = {}

function TagAlert({ userId, name }: { userId: string; name: string }) {
	const existing = tags()[userId]
	const draft = drafts[userId]
	const [text, setText] = React.useState(draft?.text ?? existing?.text ?? '')
	const [color, setColor] = React.useState(draft?.color ?? existing?.color ?? DEFAULT_COLOR)
	const [hexInput, setHexInput] = React.useState('')
	const [noPicker, setNoPicker] = React.useState(false)
	const close = () => {
		delete drafts[userId]
		AlertActionCreators.dismissAlert('usertags-edit')
	}
	const save = () => {
		const t = text.trim()
		if (!t) return
		saveTag(userId, { text: t.slice(0, 24), color, name })
		close()
	}
	const pickColor = () => {
		const picker = findColorPicker()
		if (!picker) {
			setNoPicker(true)
			return
		}
		drafts[userId] = { text, color }
		AlertActionCreators.dismissAlert('usertags-edit')
		const done = (c: any) => {
			const hex = toHex(c)
			if (hex) drafts[userId] = { text: drafts[userId]?.text ?? text, color: hex }
			try {
				;(ActionSheetActionCreators as any).hideActionSheet()
			} catch {}
			setTimeout(() => AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId, name })), 300)
		}
		let finished = false
		const once = (c: any) => {
			if (finished) return
			finished = true
			done(c)
		}
		// Discord's picker has used different option names over time, so all of them are given.
		const n = toInt(color)
		setTimeout(
			() =>
				safely('color picker', () =>
					picker.open({
						color: n,
						initialColor: n,
						defaultColor: n,
						selectedColor: n,
						value: n,
						title: 'Tag color',
						onSelect: once,
						onSelectColor: once,
						onSave: once,
						onConfirm: once,
						onClose: () => once(null),
						onDismiss: () => once(null),
					}),
				),
			250,
		)
	}
	return h(D.AlertModal, {
		title: existing ? `Edit ${name}’s tag` : `Tag ${name}`,
		content: 'Only you can see this tag.',
		extraContent: h(
			D.Stack,
			{ spacing: 12 },
			h(D.TextInput, {
				placeholder: 'Tag text, like Bestie',
				value: text,
				maxLength: 24,
				onChange: (t: string) => setText(t),
			}),
			h(
				ReactNative.View,
				{ style: { flexDirection: 'row', alignItems: 'center', gap: 12 } },
				// Preview of the tag in its color.
				h(
					ReactNative.View,
					{ style: { backgroundColor: color, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 } },
					h(D.Text, { variant: 'text-xs/bold', style: { color: textColorFor(color) } }, (text.trim() || 'TAG').slice(0, 24)),
				),
				h(D.Button, { text: 'Choose color', size: 'sm', variant: 'secondary', onPress: pickColor }),
			),
			noPicker
				? h(D.TextInput, {
						placeholder: 'Discord’s color picker isn’t loaded. Type a hex color, like #ff0033',
						value: hexInput,
						onChange: (t: string) => {
							setHexInput(t)
							const hx = toHex(t)
							if (hx) setColor(hx)
						},
					})
				: null,
		),
		actions: h(
			D.Stack,
			{ spacing: 8 },
			h(D.AlertActionButton, { text: 'Save tag', variant: 'primary', disabled: !text.trim(), onPress: save }),
			existing
				? h(D.AlertActionButton, {
						text: 'Remove tag',
						variant: 'destructive',
						onPress: () => {
							saveTag(userId, null)
							close()
						},
					})
				: null,
			h(D.AlertActionButton, { text: 'Cancel', variant: 'secondary', onPress: close }),
		),
	})
}

function editTag(userId: string, name: string) {
	try {
		;(ActionSheetActionCreators as any).hideActionSheet()
	} catch {}
	setTimeout(() => AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId, name })), 250)
}

const displayName = (author: any) => author?.globalName ?? author?.global_name ?? author?.username ?? 'this person'

/** Puts "Tag this person" into the message long-press menu, using Discord's own row type. */
function addRow(tree: any, message: any): boolean {
	const author = message?.author
	const userId = author?.id
	if (!userId) return false
	const looksLikeRow = (el: any) => React.isValidElement(el) && typeof (el.props as any)?.label === 'string' && typeof (el.props as any)?.onPress === 'function'
	const visit = (el: any): boolean => {
		if (!React.isValidElement(el)) return false
		const props: any = el.props
		const kids = props?.children
		if (Array.isArray(kids) && kids.some(looksLikeRow)) {
			if (kids.some((k: any) => k?.key === 'jaxman-usertags')) return true
			const RowType = (kids.find(looksLikeRow) as any).type
			const has = tags()[userId]
			const name = displayName(author)
			kids.push(
				h(RowType, {
					key: 'jaxman-usertags',
					label: has ? 'Edit tag' : 'Tag this person',
					subLabel: has ? `${name}: ${has.text}` : `Give ${name} your own tag`,
					onPress: () => editTag(userId, name),
				}),
			)
			return true
		}
		if (Array.isArray(kids)) return kids.some(visit)
		return visit(kids)
	}
	return visit(tree)
}

// ── Settings: everyone you've tagged ───────────────────────────────────
function Settings() {
	const saved = storage.use() as Data | undefined
	const list = Object.entries(saved?.tags ?? {})
	const [newId, setNewId] = React.useState('')
	const [, tick] = React.useState(0)
	React.useEffect(() => {
		const t = setInterval(() => tick(x => x + 1), 1500)
		return () => clearInterval(t)
	}, [])
	const idOk = /^\d{15,21}$/.test(newId.trim())
	return h(
		ReactNative.ScrollView,
		{ contentContainerStyle: { padding: 16, paddingBottom: 48 } },
		h(
			D.Stack,
			{ spacing: 16 },
			h(D.Text, { variant: 'text-md/normal' }, 'Hold any message and tap “Tag this person”. Their tag shows next to their name in chat, and only you can see it.'),
			h(
				D.TableRowGroup,
				{ title: list.length ? `Tagged (${list.length})` : 'Tagged' },
				...(list.length
					? list.map(([uid, t]) =>
							h(D.TableRow, {
								key: uid,
								label: t.text,
								subLabel: `${t.name ?? 'Unknown'} · ${uid}`,
								onPress: () => AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId: uid, name: t.name ?? 'this person' })),
								trailing: h(D.Button, { text: 'Remove', size: 'sm', variant: 'destructive', onPress: () => saveTag(uid, null) }),
							}),
						)
					: [h(D.TableRow, { key: 'none', label: 'No one tagged yet' })]),
			),
			h(
				D.TableRowGroup,
				{ title: 'Tag by user ID' },
				h(
					ReactNative.View,
					{ style: { padding: 12, gap: 8 } },
					h(D.TextInput, { placeholder: 'User ID (turn on Developer Mode, then Copy User ID)', value: newId, onChange: (t: string) => setNewId(t) }),
					h(D.Button, {
						text: 'Add tag',
						variant: 'primary',
						disabled: !idOk,
						onPress: () => {
							const uid = newId.trim()
							setNewId('')
							AlertActionCreators.openAlert('usertags-edit', h(TagAlert, { userId: uid, name: tags()[uid]?.name ?? 'this person' }))
						},
					}),
				),
			),
			h(
				D.Text,
				{ variant: 'text-xs/normal', color: 'text-muted' },
				`Color picker: ${pickerStatus} · Chat: ${stats.chat} · rows seen: ${stats.rows} · tags shown: ${stats.tagged}${stats.menu ? ` · ${stats.menu}` : ''}${stats.errors.length ? ` · problems: ${stats.errors.join(' | ')}` : ''}`,
			),
		),
	)
}

export default plugin({
	SettingsComponent: Settings,
	start() {
		safely('storage', () => {
			storage.get().catch(() => {})
		})
		// Discord's row builder is a class called RowManager, exported either directly or as default.
		// It's usually loaded already (chat is open at start), so look for it first, then wait for it.
		safely('chat lookup', () => {
			const [direct] = lookupModule(withName('RowManager')) as any
			if (direct) hookRowManager(direct)
			const [ns] = lookupModule(withDefaultExport(withName('RowManager'))) as any
			if (ns?.default) hookRowManager(ns.default)
		})
		safely('chat', () => {
			cleanups.push(waitForModules(withName('RowManager'), (exports: any) => safely('chat hook', () => hookRowManager(exports))) as unknown as () => unknown)
		})
		safely('chat (default)', () => {
			cleanups.push(
				waitForModules(withDefaultExport(withName('RowManager')), (exports: any) => safely('chat hook', () => hookRowManager(exports?.default))) as unknown as () => unknown,
			)
		})
		safely('menu', () => {
			cleanups.push(
				getModuleWithImportedPath(SHEET_PATH, (exports: any) =>
					safely('menu hook', () => {
						let current: any = null
						const patch = (target: any, key: string) =>
							cleanups.push(
								before(target, key, (args: any) => {
									current = args?.[0]?.message ?? null
									return args
								}),
								after(target, key, (result: any) => {
									if (current)
										safely('menu row', () => {
											stats.menu = addRow(result, current) ? 'menu ✓' : 'menu not found'
										})
									return result
								}),
							)
						const exp = exports?.default
						if (typeof exp === 'function') patch(exports, 'default')
						else if (exp && typeof exp.type === 'function') patch(exp, 'type')
					}),
				) as unknown as () => unknown,
			)
		})
	},
	stop() {
		for (const c of cleanups.splice(0)) {
			try {
				c()
			} catch {}
		}
	},
})
